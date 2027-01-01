/**
 * lily-sketchbooks — Single-URL Cloudflare Worker serving both the React app
 * (via Workers Static Assets) and the R2-backed REST API (`lily` bucket).
 *
 * R2 layout inside bucket `lily` (binding: SKETCHBOOKS_BUCKET):
 * - index.json
 * - sketchbooks/<slug>/book.json
 * - sketchbooks/<slug>/cover.<ext>
 * - sketchbooks/<slug>/pages/<pageId>.<ext>
 * - public/<file>.<ext>
 * - private/inquiries.json
 * - private/subscribers.json
 * - private/locks.json
 */

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
const INDEX_KEY = 'index.json';
const INQUIRIES_KEY = 'private/inquiries.json';
const SUBSCRIBERS_KEY = 'private/subscribers.json';
const LOCKS_KEY = 'private/locks.json';

const ADMIN_SESSION_TTL = 2 * 60 * 60;
const MEDIA_TOKEN_TTL = ADMIN_SESSION_TTL;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB


const ALLOWED_IMAGE_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,95}$/i;
const SAFE_FILE_RE = /^[a-z0-9][a-z0-9._-]{0,120}$/i;

const enc = new TextEncoder();
const dec = new TextDecoder();

function corsHeaders(request) {
  return {
    'Access-Control-Allow-Origin': new URL(request.url).origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Token, X-Premium-Pass, X-Visitor-Id, X-Offer-Receipt, X-Turnstile-Token',
    'Access-Control-Expose-Headers': 'X-Lily-Locked',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    Vary: 'Origin',
  };
}

async function alertStudio(env, event) {
  // Group repeated events by kind and five-minute window, newest first.
  const at = new Date().toISOString();
  logEvent('warn',event);
  if (!env.BACKUPS) return;
  const slot = 999999999 - Math.floor(Date.now()/300000);
  try {
    await env.BACKUPS.put('retained/events/'+slot+'-'+event,JSON.stringify({at,event}),{
      onlyIf:new Headers({'If-None-Match':'*'}),customMetadata:{at,event},
    });
  } catch { logEvent('error','alert_storage_failed'); }
}

async function challenge(request,env,action) {
  const token = request.headers.get('X-Turnstile-Token');
  if (!token || token.length > 2048 || !env.TURNSTILE_SECRET) return false;
  const params = new URLSearchParams({secret:env.TURNSTILE_SECRET,response:token});
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) params.set('remoteip',ip);
  try {
    const result = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
      method:'POST',body:params,signal:AbortSignal.timeout(10000),
    });
    const check = await result.json();
    return result.ok && check.success === true && check.action === action &&
      check.hostname === new URL(request.url).hostname;
  } catch { return false; }
}

async function guardRead(request,env,path) {
  const media = path.startsWith('/api/media/') || path.startsWith('/samples/');
  const registry = path.startsWith('/verify') || path === '/sitemap.xml';
  if (!media && !registry && !path.startsWith('/api/sketchbooks/') && !['/api/index','/api/portfolio'].includes(path)) return;
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const category = media ? 'media' : registry ? 'registry' : 'catalog';
  const key = await passDigest(category+':'+ip);
  if ((media && ['cross-site','same-site'].includes(request.headers.get('Sec-Fetch-Site'))) ||
    (env.READ_LIMIT && !(await env.READ_LIMIT.limit({key})).success)) {
    await alertStudio(env,'Excessive or cross-site '+category+' requests');
    return json({error:'Please slow down and open the portfolio directly.'},429,request,{'Retry-After':'60'});
  }
}

async function guardApi(request, env, url, path) {
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  if (site === 'cross-site' || site === 'same-site' ||
      (origin && origin !== url.origin && !(origin === 'null' && site === 'same-origin'))) {
    return json({ error: 'Open the portfolio to use this feature.' }, 403, request);
  }
  const login = path === '/api/admin/login' || path === '/api/admin/restore';
  const publicForm = ['/api/inquiries', '/api/newsletter'].includes(path)
    || path.endsWith('/feedback') || path.endsWith('/offers');
  const download = path.endsWith('/export') || path.endsWith('/original');
  if ((login || publicForm) && Number(request.headers.get('Content-Length')) > (login ? 2048 : 16384)) {
    return json({ error: 'Request too large.' }, 413, request);
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (((login || publicForm) && request.method === 'POST') || (download && request.method === 'GET')) {
    const limiter = login ? env.STUDIO_LIMIT : env.PUBLIC_LIMIT;
    const category = login ? 'login' : download ? 'export' : 'submission';
    const key = await passDigest(category + ':' + (request.headers.get('CF-Connecting-IP') || 'local'));
    if (limiter && !(await limiter.limit({ key })).success) {
      await alertStudio(env,'Rate limit reached for '+category);
      return json({ error: 'Too many requests. Please try again in one minute.' }, 429, request, { 'Retry-After': '60' });
    }
  }
  if ((login || publicForm) && request.method === 'POST') {
    const action = path.split('/').at(-1);
    if (!await challenge(request,env,action)) {
      await alertStudio(env,'Failed bot check for '+action);
      return json({error:'Security check failed. Refresh the page and try again.'},403,request);
    }
  }
  return null;
}

function json(data, status, request, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request),
      ...extra,
    },
  });
}

function logEvent(level, message, details = {}) {
  const payload = JSON.stringify({ level, message, ...details });
  if (level === 'error') console.error(payload);
  else console.log(payload);
}

function slugify(text) {
  return (
    String(text || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'sketchbook'
  );
}

function b64uEncode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b))),
  ]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

async function signPayload(payloadObj, secret) {
  const body = b64uEncode(enc.encode(JSON.stringify(payloadObj)));
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  return `${body}.${b64uEncode(sig)}`;
}

async function verifySignedPayload(token, secret) {
  if (!token || !secret || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedSig = b64uEncode(
    new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)))
  );
  if (!(await safeEqual(sig, expectedSig))) return null;
  try {
    const parsed = JSON.parse(dec.decode(b64uDecode(body)));
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const LILY_ID = 'sb_lily_2026';
const isLily = (book) => book.id === LILY_ID && book.slug === 'lily';
const platformId = 'SA-P-EDDDD15C17284ECB809B73A212BEC20A';
const accounts = {
  admin: 'SA-U-0F21E8C6AA09409998D1F44B191EF532',
  lily: 'SA-U-D3A1E14B8FFC402EBC9F37F4B53D782C',
};
const assignedId = book => isLily(book) ? accounts.lily : accounts.admin;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const imageId = key => key ? 'SA-I-' + sha(platformId + '/' + key).slice(0,32).toUpperCase() : undefined;
const ledgerKey = id => 'private/registry/' + id + '.json';

async function recordUpload(env, key, bytes, role, kind, book, extra = {}) {
  const record = {
    platformId, imageId: imageId(key), uploaderId: accounts[role], accountId: assignedId(book),
    kind, bookId: book.id || '', bookTitle: book.title || '', uploadedAt: new Date().toISOString(),
    sha256: sha(new Uint8Array(bytes)), ...extra,
  };
  const saved = await env.SKETCHBOOKS_BUCKET.put(ledgerKey(record.imageId), JSON.stringify(record), {
    onlyIf: new Headers({'If-None-Match':'*'}), httpMetadata: {contentType:'application/json'},
  });
  if (!saved) throw new Error('Duplicate image ID');
  return record;
}

const revocationKey = sid => 'private/security/revoked/' + sid;
const generationKey = 'private/security/generation';
async function generation(env) {
  const stored = await env.SKETCHBOOKS_BUCKET.get(generationKey);
  return stored ? (await stored.json()).value : 'initial';
}
async function currentSession(session,env) {
  if (!session?.sid || !session.generation) return false;
  const [revoked,active] = await Promise.all([env.SKETCHBOOKS_BUCKET.head(revocationKey(session.sid)),generation(env)]);
  return !revoked && session.generation === active;
}
async function studioRole(request, env) {
  const provided = request.headers.get('X-Admin-Token');
  if (!provided) return null;
  const session = await verifySignedPayload(provided, env.SIGNING_SECRET);
  if (!await currentSession(session,env)) return null;
  if (session?.role === 'admin') return 'admin';
  if (env.LILY_STUDIO_PASSWORD && session?.role === 'lily' && session.bookId === LILY_ID) return 'lily';
  return null;
}

async function verifyAdmin(request, env) {
  return (await studioRole(request, env)) === 'admin';
}

function mayEdit(role, book) {
  return role === 'admin' || (role === 'lily' && isLily(book));
}

async function readJson(env, key, fallback) {
  const obj = await env.SKETCHBOOKS_BUCKET.get(key);
  if (!obj) return fallback;
  try {
    return await obj.json();
  } catch (error) {
    if (key === LOCKS_KEY || key === INDEX_KEY) throw error;
    return fallback;
  }
}

async function writeJson(env, key, data) {
  await env.SKETCHBOOKS_BUCKET.put(key, JSON.stringify(data), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  });
}

function bookJsonKey(slug) {
  return `sketchbooks/${slug}/book.json`;
}

function mediaUrlForKey(key, origin, token) {
  if (!key) return '';
  const base = `${origin}/api/media/${key}`;
  return token ? `${base}?t=${encodeURIComponent(token)}` : base;
}

function extractKeyFromUrl(urlOrKey) {
  if (!urlOrKey || typeof urlOrKey !== 'string') return '';
  const marker = '/api/media/';
  const idx = urlOrKey.indexOf(marker);
  if (idx >= 0) {
    return urlOrKey.slice(idx + marker.length).split('?')[0];
  }
  if (urlOrKey.startsWith('http://') || urlOrKey.startsWith('https://')) return '';
  return urlOrKey;
}

// Rasterize the Studio Archive book icon and a compact 16x32 alpha glyph atlas
// locally. Cloudflare Images composites this PNG into the final JPEG.
const glyphs = '@abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-';
const alphaAtlas = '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';
const artistCredit = book => /^@[A-Za-z0-9_.-]{1,24}$/.test(book.artistUsername || '')
  ? book.artistUsername : (isLily(book) ? '@lily' : '@studio.archive');

function stampPng(credit, signature = false) {
  const bytes = inflateSync(Buffer.from(alphaAtlas, 'base64'));
  const start = signature ? 14 : 54;
  const width = start + 14 + credit.length * 16;
  const height = 50;
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = y * stride + x * 4 + 1;
      let value = 0;
      if (x >= start && x < width - 14 && y >= 9 && y < 41) {
        const glyph = glyphs.indexOf(credit[Math.floor((x - start) / 16)]);
        value = bytes[glyph * 512 + (y - 9) * 16 + (x - start) % 16] || 0;
      } else if (!signature && x >= 14 && x < 41 && y >= 8 && y < 42) {
        value = x < 16 || x >= 39 || y < 10 || y >= 40 || x === 20 || x === 21 ? 255 : 0;
      }
      raw.fill(24 + Math.round(value * .9), offset, offset + 3);
      raw[offset + 3] = 125 + Math.round(value * .5);
    }
  }
  function chunk(type, content) {
    const part = Buffer.alloc(12 + content.length);
    part.writeUInt32BE(content.length);
    part.write(type, 4);
    part.set(content, 8);
    let crc = -1;
    for (const byte of part.subarray(4, -4)) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    part.writeUInt32BE((crc ^ -1) >>> 0, part.length - 4);
    return part;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function jpeg72(bytes) {
  if (bytes[0] !== 255 || bytes[1] !== 216) throw new Error('Preview encoding failed');
  if (bytes[2] === 255 && bytes[3] === 224 && bytes[6] === 74 && bytes[7] === 70) {
    bytes.set([1, 0, 72, 0, 72], 13);
    return bytes;
  }
  return Buffer.concat([Buffer.from('ffd8ffe000104a46494600010101004800480000', 'hex'), bytes.subarray(2)]);
}

// The artist credit is part of the full-size page, separate from the preview logo.
async function signPage(request, env, book, url, ext, role) {
  const credit = artistCredit(book);
  const expected = url.searchParams.get('artist');
  if (!/[a-z0-9]/i.test(credit) || (expected !== null && expected !== credit))
    return json({ error: 'Check the saved artist username in Settings, then retry.' }, 409, request);
  const corner = url.searchParams.get('corner') || 'bottom-right';
  if (!/^(top|bottom)-(left|right)$/.test(corner))
    return json({ error: 'Choose a signature corner.' }, 400, request);
  const [vertical, horizontal] = corner.split('-');
  const source = await request.arrayBuffer();
  if (source.byteLength > MAX_UPLOAD_BYTES) return json({error:'Drawing too large.'}, 413, request);
  const [inspect, input] = new Blob([source]).stream().tee();
  const info = await env.IMAGES.info(inspect);
  const side = Math.min(info.width, info.height);
  const key = 'sketchbooks/' + book.slug + '/pages/pg_' + crypto.randomUUID() + (ext === 'jpg' ? '.jpg' : '.png');
  const label = credit + '-' + imageId(key).slice(5,17);
  const units = 28 + 16 * label.length;
  if (!Number.isFinite(side) || side < Math.max(120, units * .65))
    return json({ error: 'Upload a larger drawing so the artist name is legible.' }, 422, request);
  const inset = Math.round(side * .025);
  const width = Math.round(Math.min(side * .68, units * Math.max(.55, side / 1050)));
  const mark = env.IMAGES.input(new Blob([stampPng(label, true)]).stream()).transform({ width });
  const format = ext === 'jpg' ? 'image/jpeg' : 'image/png';
  const output = await env.IMAGES.input(input)
    .draw(mark, { [vertical]: inset, [horizontal]: inset, opacity: 1 })
    .output({ format, ...(ext === 'jpg' ? { quality: 97 } : {}) });
  const signed = output.response();
  if (!signed.ok || !signed.body || signed.headers.get('Content-Type')?.split(';')[0] !== format)
    throw new Error('Signature rendering failed');
  const bytes = await signed.arrayBuffer();
  if (!bytes.byteLength) throw new Error('Signature rendering failed');
  const record = await recordUpload(env,key,bytes,role,'page',book,{signedBy:credit,corner,sourceSha256:sha(new Uint8Array(source))});
  await env.SKETCHBOOKS_BUCKET.put(key, bytes, {
    httpMetadata: { contentType: format },
    customMetadata: { signedBy: credit, corner, bookId: String(book.id), uploadedAt: record.uploadedAt, imageId:record.imageId },
  });
  return key;
}

async function drawingPreview(env, key, book) {
  const bucket = env.SKETCHBOOKS_BUCKET;
  const source = await bucket.head(key);
  if (!source) return null;
  const credit = artistCredit(book);
  const cacheKey = 'private/previews/v2/' + await passDigest(JSON.stringify([key, source.etag, credit])) + '.jpg';
  const cached = await bucket.get(cacheKey);
  if (cached) return cached.body;
  const original = await bucket.get(key, { onlyIf: { etagMatches: source.etag } });
  if (!original?.body) throw new Error('Drawing unavailable');
  const png = stampPng(credit);
  const [forInfo, forPreview] = original.body.tee();
  const info = await env.IMAGES.info(forInfo);
  if (!info.width || !info.height) throw new Error('Invalid artwork');
  const target = Math.min(1, 800 / Math.max(info.width, info.height));
  const overlay = env.IMAGES.input(new Blob([png]).stream()).transform({
    width: Math.max(1, Math.floor(Math.min(440, 68 + credit.length * 16, info.width * target * .8, info.height * target * 2))),
  });
  const result = await env.IMAGES.input(forPreview)
    .transform({ width: 800, height: 800, fit: 'scale-down' })
    .draw(overlay, { opacity: .72 })
    .output({ format: 'image/jpeg', quality: 80 });
  const preview = jpeg72(new Uint8Array(await result.response().arrayBuffer()));
  await bucket.put(cacheKey, preview, { httpMetadata: { contentType: 'image/jpeg' } });
  return preview;
}

async function previewResponse(request, env, key, summary) {
  const preview = await drawingPreview(env, key, summary);
  if (!preview) return json({ error: 'Drawing unavailable.' }, 404, request);
  return new Response(preview, { headers: {
    'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, noimageindex',
  } });
}

function validPrices(book) {
  if (book.artistUsername != null && !/^@[A-Za-z0-9_.-]{1,24}$/.test(book.artistUsername)) return false;
  return ['purchasePrice', 'savePrice'].every(key => book[key] == null ||
    (Number.isSafeInteger(book[key]) && book[key] > 0 && book[key] <= 99999999));
}

function protectApp(headers) {
  // Only the static theme initializer in index.html runs inline.
  headers.set('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self' https://challenges.cloudflare.com 'sha256-srvzIoKh8yuD73Rlf+PFfnvUDeMgmPwoFsrY0YCxvUM='",
    "frame-src https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com",
    "frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
  ].join('; '));
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Permissions-Policy', 'display-capture=()');
}

function formatSummary(summary, lockRecord, origin, token = '') {
  const coverUrl = summary.coverKey
    ? mediaUrlForKey(summary.coverKey, origin, token)
    : summary.coverUrl || '';
  return {
    id: summary.id,
    slug: summary.slug,
    title: summary.title,
    artistUsername: artistCredit(summary),
    accountId: assignedId(summary), platformId, coverImageId: imageId(summary.coverKey),
    purchasePrice: summary.purchasePrice ?? null,
    savePrice: summary.savePrice ?? null,
    subtitle: summary.subtitle,
    year: summary.year,
    paperNote: summary.paperNote,
    description: summary.description,
    coverUrl,
    coverKey: summary.coverKey || undefined,
    coverColor: summary.coverColor,
    coverInk: summary.coverInk,
    coverRotation: summary.coverRotation || 0,
    lockMode: lockRecord ? 'complete' : 'partial',
    locked: Boolean(lockRecord),
    pageCount: summary.pageCount ?? 0,
    createdAt: summary.createdAt || Date.now(),
  };
}

function formatBookPages(book, origin, token) {
  return (book.pages || []).map((p) => {
    const imageKey = p.imageKey || extractKeyFromUrl(p.imageUrl);
    return {
      ...p,
      imageId: imageId(imageKey),
      imageKey: imageKey || undefined,
      imageUrl: imageKey ? mediaUrlForKey(imageKey, origin, token) : p.imageUrl || '',
    };
  });
}

// Existing passcode records remain private. Only Studio can issue media previews.
function lockFor(summary, locks) {
  return locks[summary.slug] || (summary.lockMode === 'complete' ? { version: summary.id } : null);
}

async function previewTokenFor(request, env, slug, lock) {
  if (!lock) return '';
  const session = await verifySignedPayload(request.headers.get('X-Admin-Token'),env.SIGNING_SECRET);
  if (!session?.sid) return '';
  return signPayload({
    role: 'preview', s: slug, v: lock.version,
    sid:session.sid,generation:session.generation,
    exp: Math.min(session.exp,Math.floor(Date.now() / 1000) + MEDIA_TOKEN_TTL),
  }, env.SIGNING_SECRET);
}

// Feedback lives separately from book data so a visitor can never change a drawing.
async function feedback(request, env, url, summary, moderator) {
  const { method } = request;
  const pageId = url.searchParams.get('page');
  if (pageId !== null) {
    const book = await readJson(env, bookJsonKey(summary.slug), null);
    if (!pageId || !book?.pages?.some(page => page.id === pageId)) {
      return json({ error: 'Drawing not found.' }, 404, request);
    }
  }
  const scope = JSON.stringify([summary.id, summary.slug, pageId]);
  const digest = async value => b64uEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(value))));
  const key = 'private/feedback/' + await digest(scope) + '.json';
  const visitor = request.headers.get('X-Visitor-Id') || '';
  const author = /^[a-f0-9-]{36}$/i.test(visitor) ? await digest(scope + visitor) : null;
  let input;
  if (method !== 'GET') {
    if (method !== 'POST' || !author || !request.headers.get('Content-Type')?.startsWith('application/json')) {
      return json({ error: 'Invalid feedback request.' }, 400, request);
    }
    if (Number(request.headers.get('Content-Length')) > 4096) return json({ error: 'Message too large.' }, 413, request);
    input = await request.json().catch(() => null);
    if (!['like', 'comment', 'remove'].includes(input?.action)) return json({ error: 'Invalid action.' }, 400, request);
  }

  const bucket = env.SKETCHBOOKS_BUCKET;
  for (let attempt = 0; attempt < 5; attempt++) {
    const stored = await bucket.get(key);
    const thread = stored ? await stored.json() : { likes: [], comments: [] };
    const liked = author && thread.likes.includes(author);
    if (input?.action === 'like') {
      if (typeof input.liked !== 'boolean') return json({ error: 'Invalid like.' }, 400, request);
      if (input.liked && !liked) thread.likes.push(author);
      if (!input.liked && liked) thread.likes = thread.likes.filter(id => id !== author);
    } else if (input?.action === 'comment') {
      const text = typeof input.text === 'string' ? input.text.trim() : '';
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (!text || text.length > 500 || name.length > 40) {
        return json({ error: 'Use 1–500 characters and a name up to 40 characters.' }, 400, request);
      }
      const now = Date.now();
      const network = await digest(env.SIGNING_SECRET + scope + (request.headers.get('CF-Connecting-IP') || author));
      if (thread.comments.some(c => (c.author === author || c.network === network) && now - c.createdAt < 10000)) {
        return json({ error: 'Please wait 10 seconds between comments.' }, 429, request);
      }
      thread.comments.unshift({ id: crypto.randomUUID(), name: name || 'Guest', text, author, network, createdAt: now });
    } else if (input?.action === 'remove') {
      const item = thread.comments.find(c => c.id === input.id);
      if (!item || (!moderator && item.author !== author)) return json({ error: 'Cannot remove this comment.' }, 403, request);
      thread.comments = thread.comments.filter(c => c !== item);
    }
    if (input) {
      // Retry conflicting updates instead of overwriting simultaneous comments.
      const saved = await bucket.put(key, JSON.stringify(thread), {
        onlyIf: stored ? { etagMatches: stored.etag } : new Headers({ 'If-None-Match': '*' }),
        httpMetadata: { contentType: 'application/json' },
      });
      if (!saved) continue;
    }
    const limit = Math.max(20, Number(url.searchParams.get('limit')) || 20);
    return json({
      likes: thread.likes.length, liked: Boolean(author && thread.likes.includes(author)),
      count: thread.comments.length,
      comments: thread.comments.slice(0, limit).map(({ id, name, text, createdAt, author: by }) =>
        ({ id, name, text, createdAt, canRemove: moderator || by === author })),
    }, 200, request);
  }
  return json({ error: 'Busy right now. Please try again.' }, 409, request);
}

const PASSES_KEY = 'private/premium-passes.json';

async function passDigest(code) {
  return b64uEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(code))));
}

async function hasPremium(request, env) {
  const code = request.headers.get('X-Premium-Pass') || '';
  if (!/^premium_[a-f0-9-]{36}$/.test(code)) return false;
  const digest = await passDigest(code);
  const passes = await readJson(env, PASSES_KEY, []);
  return passes.some(pass => pass.digest === digest);
}

async function managePasses(request, env) {
  if (!(await verifyAdmin(request, env))) return json({ error: 'Admin only.' }, 403, request);
  const bucket = env.SKETCHBOOKS_BUCKET;
  const stored = await bucket.get(PASSES_KEY);
  let passes = stored ? await stored.json() : [];
  let code;
  if (request.method !== 'GET') {
    const body = await request.json().catch(() => null);
    if (request.method === 'POST') {
      const label = typeof body?.label === 'string' ? body.label.trim() : '';
      if (!label || label.length > 80) return json({ error: 'Enter a member label.' }, 400, request);
      code = 'premium_' + crypto.randomUUID();
      passes.unshift({ id: crypto.randomUUID(), label, digest: await passDigest(code) });
    } else if (request.method === 'DELETE' && passes.some(pass => pass.id === body?.id)) {
      passes = passes.filter(pass => pass.id !== body.id);
    } else return json({ error: 'Invalid request.' }, 400, request);
    const saved = await bucket.put(PASSES_KEY, JSON.stringify(passes), {
      onlyIf: stored ? { etagMatches: stored.etag } : new Headers({ 'If-None-Match': '*' }),
      httpMetadata: { contentType: 'application/json' },
    });
    if (!saved) return json({ error: 'Pass list changed. Refresh and try again.' }, 409, request);
  }
  return json({ passes: passes.map(({ id, label }) => ({ id, label })), code }, 200, request);
}

// Offer receipts are scoped to one book. Buyer contact details never enter the public index.
async function bookOffers(request, env, book, owner) {
  const scope = JSON.stringify([book.id, book.slug, book.createdAt]);
  const key = 'private/offers/' + await passDigest(scope) + '.json';
  const receipt = request.headers.get('X-Offer-Receipt') || '';
  const buyer = /^[a-f0-9-]{36}$/i.test(receipt) ? await passDigest(scope + receipt) : '';
  if (!owner && !buyer) return json({ error: 'A receipt is required.' }, 403, request);
  const bucket = env.SKETCHBOOKS_BUCKET;
  const stored = await bucket.get(key);
  const list = stored ? await stored.json() : [];
  const method = request.method;
  if (new URL(request.url).pathname.endsWith('/original')) {
    if (!buyer || method !== 'GET' || !(await hasPremium(request, env))) {
      return json({ error: 'An active Premium pass and the original receipt are required.' }, 403, request);
    }
    const params = new URL(request.url).searchParams;
    const paid = list.find(o => o.buyer === buyer && o.id === params.get('offer')
      && o.kind === 'download' && o.status === 'paid');
    const page = paid?.files?.find(file => file.id === params.get('page'));
    if (!page || !page.key.startsWith(`sketchbooks/${book.slug}/pages/`)) {
      return json({ error: 'No confirmed payment for this file.' }, 403, request);
    }
    const item = await bucket.get(page.key, { onlyIf: { etagMatches: page.etag } });
    if (!item?.body) return json({ error: 'This file changed. Contact the studio.' }, 409, request);
    return new Response(item.body, { headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="' + page.key.split('/').pop() + '"',
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    } });
  }
  if (method !== 'GET') {
    if (Number(request.headers.get('Content-Length')) > 4096) return json({ error: 'Request too large.' }, 413, request);
    const input = await request.json().catch(() => null);
    if (method === 'POST' && buyer && !owner) {
      const email = typeof input?.email === 'string' ? input.email.trim() : '';
      const name = typeof input?.name === 'string' ? input.name.trim() : '';
      if (!name || name.length > 80 || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
        || !['purchase', 'download'].includes(input.kind) || !Number.isSafeInteger(input.amount)
        || input.amount < 1 || input.amount > 99999999) {
        return json({ error: 'Enter a name, email and a valid offer in whole rupees.' }, 400, request);
      }
      const minimum = input.kind === 'purchase' ? book.purchasePrice : book.savePrice;
      if (minimum && input.amount < minimum) {
        return json({ error: `The starting price is ₹${minimum.toLocaleString('en-IN')}. Offer at least this amount.`, minimum }, 400, request);
      }
      const network = await passDigest(env.SIGNING_SECRET + scope + (request.headers.get('CF-Connecting-IP') || buyer));
      if (list.some(o => o.buyer === buyer && o.kind === input.kind && o.status === 'pending')) {
        return json({ error: 'You already have an offer awaiting a decision.' }, 409, request);
      }
      if (list.filter(o => o.network === network && Date.now() - o.createdAt < 3600000).length >= 6) {
        return json({ error: 'Too many offers. Try again later.' }, 429, request);
      }
      list.unshift({ id: crypto.randomUUID(), buyer, network, email, name, kind: input.kind,
        amount: input.amount, status: 'pending', createdAt: Date.now() });
    } else if (method === 'PATCH' && owner) {
      const offer = list.find(item => item.id === input?.id);
      if (!offer) return json({ error: 'Offer not found.' }, 404, request);
      if (input.status === 'paid') {
        if (offer.status !== 'accepted' || offer.kind !== 'download') {
          return json({ error: 'Accept a digital offer before confirming payment.' }, 409, request);
        }
        const current = await readJson(env, bookJsonKey(book.slug), null);
        const files = [];
        for (const page of current?.pages || []) {
          const fileKey = page.imageKey || extractKeyFromUrl(page.imageUrl);
          const prefix = `sketchbooks/${book.slug}/pages/`;
          if (!fileKey?.startsWith(prefix) || !SAFE_FILE_RE.test(fileKey.slice(prefix.length))) {
            return json({ error: 'Every drawing must be uploaded to this book first.' }, 409, request);
          }
          const source = await bucket.head(fileKey);
          if (!source) return json({ error: 'An original is missing.' }, 409, request);
          files.push({ id: page.id, key: fileKey, etag: source.etag });
        }
        if (!files.length) return json({ error: 'There are no drawings to release.' }, 409, request);
        offer.files = files;
        offer.paidAt = Date.now();
      } else if (offer.status !== 'pending' || !['accepted', 'declined'].includes(input.status)) {
        return json({ error: 'Invalid decision or offer already reviewed.' }, 409, request);
      }
      offer.status = input.status;
    } else return json({ error: 'Not authorized.' }, 403, request);

    const saved = await bucket.put(key, JSON.stringify(list), {
      onlyIf: stored ? { etagMatches: stored.etag } : new Headers({ 'If-None-Match': '*' }),
      httpMetadata: { contentType: 'application/json' },
    });
    if (!saved) return json({ error: 'Offers changed. Refresh and try again.' }, 409, request);
  }
  return json({ offers: list.filter(o => owner || o.buyer === buyer)
    .map(({ id, name, email, amount, kind, status, createdAt, files }) =>
      ({ id, amount, kind, status, createdAt, pages: files?.map(file => file.id), ...(owner ? { name, email } : {}) })) }, 200, request);
}

// Only current public references are searchable. The private ledger is never a
// source for the public catalog, including after a lock or removal.
async function catalog(env, includePrivate = false) {
  const index = await readJson(env, INDEX_KEY, {});
  const locks = await readJson(env, LOCKS_KEY, {});
  const rows = new Map();
  function add(key, title, book, path) {
    if (!key) return;
    const id = imageId(key);
    rows.set(id, {imageId:id, title, artist:artistCredit(book), accountId:assignedId(book), path});
  }
  for (const book of index.sketchbooks || []) {
    if (!includePrivate && lockFor(book, locks)) continue;
    const stored = await readJson(env, bookJsonKey(book.slug), {});
    const path = '/s/' + encodeURIComponent(book.slug);
    add(book.coverKey, book.title + ' · Cover', book, path);
    for (const [i,p] of (stored.pages || []).entries()) {
      const key = p.imageKey || extractKeyFromUrl(p.imageUrl);
      if (key?.startsWith('sketchbooks/' + book.slug + '/pages/'))
        add(key, book.title + ' · ' + (p.caption || 'Drawing ' + (i+1)), book, path);
    }
  }
  for (const collection of index.collections || []) {
    for (const item of collection.artworks || []) {
      const key = extractKeyFromUrl(item.imageUrl);
      if (key?.startsWith('public/')) add(key,item.title,{},'/#/collections');
    }
  }
  if (includePrivate) add(extractKeyFromUrl(index.profile?.aboutPhotoUrl),'Profile',{},'/#/about');
  return [...rows.values()];
}

const escapeText = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
function matchId(row, q) {
  return !q || q === platformId || q === row.accountId || q === row.imageId ||
    (/^[A-F0-9]{12}$/.test(q) && row.imageId.slice(5,17) === q);
}

async function registry(request,env,url,path) {
  const origin = url.origin;
  if (path === '/robots.txt') return new Response('User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: '+origin+'/sitemap.xml\n');
  if (path === '/api/admin/registry') {
    const role = await studioRole(request,env);
    if (!role) return json({error:'Sign in to Studio.'},401,request);
    const q = (url.searchParams.get('id') || '').trim().toUpperCase();
    const accountId = accounts[role];
    const current = (await catalog(env,true)).filter(r => (role === 'admin' || r.accountId === accountId) && matchId(r,q));
    const records = [];
    let cursor = url.searchParams.get('cursor') || undefined;
    const prefix = 'private/registry/';
    const exact = /^SA-I-[0-9A-F]{32}$/.test(q);
    const list = exact ? {objects:[{key:ledgerKey(q)}]} :
      await env.SKETCHBOOKS_BUCKET.list({prefix:prefix + (/^[0-9A-F]{12}$/.test(q) ? 'SA-I-'+q : ''),limit:20,cursor});
    for (const obj of list.objects) {
      const r = await readJson(env,obj.key,null);
      if (r && (role === 'admin' || r.accountId === accountId) && (matchId(r,q) || q === r.uploaderId)) records.push(r);
    }
    return json({platformId,accountId,records,current,cursor:list.truncated?list.cursor:null},200,request);
  }
  const rows = await catalog(env);
  if (path === '/sitemap.xml') {
    const links = ['/verify', ...rows.map(r=>'/verify/'+r.imageId)];
    return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+
      links.map(link=>'<url><loc>'+escapeText(origin+link)+'</loc></url>').join('')+'</urlset>',
      {headers:{'Content-Type':'application/xml; charset=utf-8','Cache-Control':'no-store'}});
  }
  const id = path === '/verify' ? '' : path.slice(8);
  const query = (id || url.searchParams.get('id') || '').trim().toUpperCase();
  const hits = rows.filter(row=>matchId(row,query));
  if (!id && query && hits.length === 1 && query !== hits[0].accountId && query !== platformId)
    return Response.redirect(origin+'/verify/'+hits[0].imageId,302);
  const entry = id && hits.find(r=>r.imageId===id);
  if (id && !entry) return new Response('No public record.',{status:404,headers:{'Cache-Control':'no-store'}});
  const canonical = origin + path;
  const title = entry ? entry.title + ' · ' + entry.imageId : 'Artwork registry';
  const publisher = {'@type':'Organization', name:'Studio Archive', identifier:platformId, url:origin};
  const data = {'@context':'https://schema.org',...(entry ? {
    '@type':'VisualArtwork',name:entry.title,url:canonical,identifier:entry.imageId,publisher,
    creator:{'@type':'Person',name:entry.artist,identifier:entry.accountId},
  } : publisher)};
  const headers = new Headers({'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'X-Robots-Tag': !id && query ? 'noindex' : 'index, follow, noimageindex'});
  protectApp(headers);
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${escapeText(title)} · Studio Archive</title><link rel="canonical" href="${escapeText(canonical)}">
    <script type="application/ld+json">${JSON.stringify(data).replaceAll('<','\\u003c')}</script>
    <style>body{font:15px/1.6 system-ui;color:#20211f;background:#f6f6f4;margin:auto;max-width:720px;padding:5vh 5vw;overflow-wrap:anywhere}
    h1{font:normal clamp(28px,5vw,44px) Georgia}a{color:inherit;text-underline-offset:4px}
    article{background:white;padding:20px;border:1px solid #deded9;border-radius:14px;margin:14px 0}
    form{display:flex;gap:6px}input,button{border:1px solid #ccc;padding:12px;border-radius:9px;font:inherit}
    input{min-width:0;flex:1}button{background:#20211f;color:white;cursor:pointer}code{font-size:13px}small{color:#575952}</style>
    <body><a href="/#/sketchbooks">Studio Archive</a> &nbsp; / &nbsp; <a href="/verify">All records</a>
    <h1>${entry ? escapeText(entry.title) : 'Artwork registry'}</h1>
    <form action="/verify"><input name="id" aria-label="Find a record" placeholder="Image ID, signature code or account ID" maxlength="40"><button>Find</button></form>
    <p>Platform ID &nbsp; <code>${platformId}</code></p>
    ${hits.length ? hits.map(r=>`<article><strong><a href="/verify/${r.imageId}">${escapeText(r.title)}</a></strong>
      <p>Image ID &nbsp; <code>${r.imageId}</code><br>Short code &nbsp; <code>${r.imageId.slice(5,17)}</code></p>
      <p>Current credit &nbsp; ${escapeText(r.artist)}<br>Studio account &nbsp; <code>${r.accountId}</code></p>
      <a href="${escapeText(r.path)}">View collection</a></article>`).join('') : '<p>No public record found.</p>'}
    <small>These records identify published images and their assigned Studio accounts. They do not establish legal ownership.</small></body></html>`,{headers});
}

const backedUp = key => key === INDEX_KEY || key.startsWith('public/') || key.startsWith('sketchbooks/') ||
  (key.startsWith('private/') && !key.startsWith('private/security/') && !key.startsWith('private/previews/'));
const manifestKey = day => 'retained/manifests/'+day+'.json';
const copyKey = (day,key) => 'retained/files/'+day+'/'+key;
const metadataFor = obj => ({httpMetadata:obj.httpMetadata,customMetadata:obj.customMetadata});

// Copy in bounded batches. Publish only completed manifests.
async function snapshot(env) {
  const day = new Date().toISOString().slice(0,10);
  const dest = env.BACKUPS, source = env.SKETCHBOOKS_BUCKET;
  if (await dest.head(manifestKey(day))) return;
  const stateKey = 'retained/jobs/'+day;
  const saved = await dest.get(stateKey);
  const job = saved ? await saved.json() : {day,entries:[],started:new Date().toISOString()};
  const page = await source.list({startAfter:job.after,limit:500});
  let count = 0;
  for (const {key,etag} of page.objects) {
    job.after = key;
    if (!backedUp(key)) continue;
    const item = await source.get(key,{onlyIf:{etagMatches:etag}});
    if (!item?.body) throw new Error('Source changed, retry batch');
    const copy = await dest.put(copyKey(day,key),item.body,metadataFor(item));
    if (!copy || copy.size !== item.size) throw new Error('Backup size mismatch');
    job.entries.push({key,etag:copy.etag,size:copy.size});
    if (++count === 20) break;
  }
  if (page.truncated || count === 20) {
    await dest.put(stateKey,JSON.stringify(job));
    return;
  }
  if (!job.entries.some(o=>o.key===INDEX_KEY)) throw new Error('Missing index');
  job.completed = new Date().toISOString();
  await dest.put(manifestKey(day),JSON.stringify(job),{
    onlyIf:new Headers({'If-None-Match':'*'}),
    customMetadata:{day,count:String(job.entries.length),completed:job.completed},
  });
  logEvent('info','daily_backup_complete',{day,count:job.entries.length});
}

async function securityCenter(request,env,url,path) {
  if (!await verifyAdmin(request,env)) return json({error:'Main administrator only.'},403,request);
  const dest = env.BACKUPS;
  if (path === '/api/admin/security' && request.method === 'GET') {
    const [alerts,snapshots] = await Promise.all([
      dest.list({prefix:'retained/events/',include:['customMetadata'],limit:25}),
      dest.list({prefix:'retained/manifests/',include:['customMetadata'],limit:40}),
    ]);
    return json({alerts:alerts.objects.map(o=>o.customMetadata),
      snapshots:snapshots.objects.map(o=>o.customMetadata).reverse()},200,request);
  }
  const day = url.searchParams.get('day') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({error:'Select a backup date.'},400,request);
  const manifest = await dest.get(manifestKey(day));
  if (!manifest) return json({error:'Backup unavailable.'},404,request);
  const {entries} = await manifest.json();
  if (path === '/api/admin/backup' && request.method === 'GET') {
    return json({keys:entries.map(o=>o.key)},200,request);
  }
  if (path !== '/api/admin/restore' || request.method !== 'POST') return json({error:'Invalid action.'},405,request);
  const {key,passcode} = await request.json();
  if (!env.ADMIN_TOKEN || typeof passcode !== 'string' || !await safeEqual(passcode,env.ADMIN_TOKEN)) {
    await alertStudio(env,'Failed recovery authentication');
    return json({error:'Check your main Studio password.'},403,request);
  }
  const entry = entries.find(o=>o.key===key);
  if (!entry || !backedUp(key)) return json({error:'Unknown backup item.'},404,request);
  const source = await dest.get(copyKey(day,key),{onlyIf:{etagMatches:entry.etag}});
  if (!source?.body || source.size !== entry.size) return json({error:'Backup verification failed.'},409,request);
  const bucket = env.SKETCHBOOKS_BUCKET;
  const existing = await bucket.get(key);
  if (existing) {
    const safety = await dest.put('retained/before-restore/'+new Date().toISOString()+'/'+key,existing.body,metadataFor(existing));
    if (!safety || safety.size !== existing.size) throw new Error('Could not preserve current file');
  }
  const restored = await bucket.put(key,source.body,{...metadataFor(source),
    onlyIf:existing ? {etagMatches:existing.etag} : new Headers({'If-None-Match':'*'})});
  if (!restored) return json({error:'File changed. Review it and retry.'},409,request);
  await alertStudio(env,'Administrator restored a backup file');
  return json({ok:true},200,request);
}

export default {
  async scheduled(_event,env) {
    try { await snapshot(env); }
    catch (e) { await alertStudio(env,'Daily backup interrupted'); throw e; }
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method;

    try {
      if (method === 'GET' || method === 'HEAD') {
        const limited = await guardRead(request,env,path);
        if (limited) return limited;
      }
      if (path.startsWith('/api/')) {
        const blocked = await guardApi(request, env, url, path);
        if (blocked) return blocked;
      }
      if (['/api/admin/security','/api/admin/backup','/api/admin/restore'].includes(path))
        return await securityCenter(request,env,url,path);
      if ((method === 'GET' || method === 'HEAD') && (['/robots.txt','/sitemap.xml','/verify','/api/admin/registry'].includes(path) || path.startsWith('/verify/'))) {
        return await registry(request,env,url,path);
      }
      // Short redirect helper: /s/<slug> -> /#/sketchbooks/<slug>
      if (method === 'GET' && path.startsWith('/s/')) {
        const slug = decodeURIComponent(path.slice(3));
        return Response.redirect(`${url.origin}/#/sketchbooks/${encodeURIComponent(slug)}`, 302);
      }

      // Non-API routes serve built React SPA via Workers Static Assets (or _app/ in R2)
      if (!path.startsWith('/api/')) {
        if (decodeURIComponent(path).startsWith('/samples/spread-')) {
          return await previewResponse(request, env, 'public/' + path.split('/').pop(), {});
        }
        if (env.ASSETS) {
          const response = await env.ASSETS.fetch(request);
          const asset = new Response(response.body, response);
          protectApp(asset.headers);
          return asset;
        }
        const assetPath = path === '/' ? 'index.html' : path.replace(/^\/+/, '');
        if (!assetPath.includes('..')) {
          const obj = await env.SKETCHBOOKS_BUCKET.get(`_app/${assetPath}`);
          if (obj) {
            const headers = new Headers();
            obj.writeHttpMetadata(headers);
            protectApp(headers);
            headers.set('ETag', obj.httpEtag);
            headers.set(
              'Cache-Control',
              assetPath.startsWith('assets/')
                ? 'public, max-age=31536000, immutable'
                : 'no-cache'
            );
            return new Response(obj.body, { status: 200, headers });
          }
          // SPA fallback to index.html for extensionless routes
          if (!assetPath.includes('.')) {
            const htmlObj = await env.SKETCHBOOKS_BUCKET.get('_app/index.html');
            if (htmlObj) {
              const headers = new Headers();
              protectApp(headers);
              headers.set('Content-Type', 'text/html; charset=utf-8');
              headers.set('Cache-Control', 'no-cache');
              return new Response(htmlObj.body, { status: 200, headers });
            }
          }
        }
        return new Response('Not found', { status: 404 });
      }

      // ── HEALTH ────────────────────────────────────────────────────
      if (method === 'GET' && path === '/api/health') {
        return json({ ok: true, service: 'lily-sketchbooks', bucket: 'lily' }, 200, request);
      }

      // ── ADMIN AUTH ────────────────────────────────────────────────
      if (path === '/api/admin/premium') return await managePasses(request, env);

      if (method === 'POST' && path === '/api/admin/login') {
        const body = await request.json().catch(() => null);
        const passcode = body?.token || body?.passcode;
        if (typeof passcode !== 'string' || !passcode || passcode.length > 512) {
          return json({ error: 'Enter a valid Studio password.' }, 400, request);
        }
        const lily = env.LILY_STUDIO_PASSWORD && await safeEqual(passcode, env.LILY_STUDIO_PASSWORD);
        if (!lily && (!env.ADMIN_TOKEN || !(await safeEqual(passcode, env.ADMIN_TOKEN)))) {
          await alertStudio(env,'Incorrect Studio password');
          return json({ error: 'Incorrect admin password.' }, 401, request);
        }
        const sessionToken = await signPayload(
          { ...(lily ? { role: 'lily', bookId: LILY_ID } : { role: 'admin' }), sid:crypto.randomUUID(),
            generation:await generation(env), exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL },
          env.SIGNING_SECRET
        );
        logEvent('info', 'admin_login_success');
        return json({ ok: true, token: sessionToken }, 200, request);
      }

      if (method === 'POST' && ['/api/admin/logout','/api/admin/revoke-all'].includes(path)) {
        const role = await studioRole(request,env);
        if (!role) return json({error:'Session expired.'},401,request);
        if (path.endsWith('revoke-all')) {
          if (role !== 'admin') return json({error:'Admin only.'},403,request);
          await writeJson(env,generationKey,{value:crypto.randomUUID()});
          await alertStudio(env,'All Studio sessions revoked');
        } else {
          const session = await verifySignedPayload(request.headers.get('X-Admin-Token'),env.SIGNING_SECRET);
          await writeJson(env,revocationKey(session.sid),{exp:session.exp});
        }
        return json({ok:true},200,request);
      }
      if (method === 'GET' && path === '/api/admin/verify') {
        const role = await studioRole(request, env);
        if (!role) return json({ ok: false }, 401, request);
        return json({ ok: true, role, accountId: accounts[role], platformId }, 200, request);
      }

      // Admin-only direct object writer (used for seeding & deploying static _app/ bundle)
      if (method === 'PUT' && path === '/api/admin/object') {
        if (!(await verifyAdmin(request, env))) {
          return json({ error: 'Admin sign-in required.' }, 401, request);
        }
        const key = url.searchParams.get('key') || '';
        if (!key || key.includes('..') || key.startsWith('/')) {
          return json({ error: 'Invalid object key.' }, 400, request);
        }
        if (!key.startsWith('_app/')) return json({ error: 'Use the signed page upload flow.' }, 403, request);
        const ct = request.headers.get('Content-Type') || 'application/octet-stream';
        await env.SKETCHBOOKS_BUCKET.put(key, request.body, {
          httpMetadata: { contentType: ct },
        });
        return json({ ok: true, key }, 200, request);
      }

      // ── PUBLIC INDEX (site profile, collections, CV, book summaries) ──
      if (method === 'GET' && (path === '/api/index' || path === '/api/portfolio')) {
        const index = await readJson(env, INDEX_KEY, null);
        if (!index) {
          return json({ exists: false, index: null }, 200, request);
        }
        const locks = await readJson(env, LOCKS_KEY, {});
        const role = await studioRole(request, env);
        const sketchbooks = await Promise.all((index.sketchbooks || [])
          .filter((book) => mayEdit(role, book) || !lockFor(book, locks))
          .map(async (book) => {
            const lock = lockFor(book, locks);
            const token = await previewTokenFor(request, env, book.slug, lock);
            const summary = formatSummary(book, lock, url.origin, token);
            // Studio must have existing pages before an edit can replace them.
            summary.canEdit = mayEdit(role, book);
            if (!summary.canEdit || !book.pageCount) return summary;
            const stored = await readJson(env, bookJsonKey(book.slug), null);
            if (!stored?.pages) throw new Error('Could not load sketchbook pages');
            return { ...summary, pages: formatBookPages(stored, url.origin, token) };
          }));
        return json(
          {
            exists: true,
            index: {
              version: index.version || 2,
              profile: index.profile || {},
              collections: index.collections || [],
              cv: index.cv || [],
              sketchbooks,
            },
          },
          200,
          request
        );
      }

      // ── ADMIN: UPDATE INDEX (profile, collections, CV) ────────────
      if (method === 'PUT' && path === '/api/index') {
        if (!(await verifyAdmin(request, env))) {
          return json({ error: 'Admin sign-in required.' }, 401, request);
        }
        const body = await request.json();
        const current = await readJson(env, INDEX_KEY, {
          version: 2,
          profile: {},
          collections: [],
          cv: [],
          sketchbooks: [],
        });
        const next = {
          ...current,
          version: 2,
          profile: body.profile !== undefined ? body.profile : current.profile,
          collections: Array.isArray(body.collections) ? body.collections : current.collections,
          cv: Array.isArray(body.cv) ? body.cv : current.cv,
        };
        await writeJson(env, INDEX_KEY, next);
        return json({ ok: true }, 200, request);
      }

      // ── PUBLIC: SUBMIT INQUIRY / NEWSLETTER (POST only) ───────────
      if (method === 'POST' && path === '/api/inquiries') {
        const body = await request.json();
        const name = String(body.name || '').trim().slice(0, 120);
        const email = String(body.email || '').trim().slice(0, 180);
        const message = String(body.message || '').trim().slice(0, 3000);
        if (!name || !email || !message) {
          return json({ error: 'Name, email, and message are required.' }, 400, request);
        }
        const record = {
          id: `inq_${crypto.randomUUID().slice(0, 8)}`,
          name,
          email,
          sizeOrType: String(body.sizeOrType || '').trim().slice(0, 180),
          message,
          createdAt: Date.now(),
        };
        const list = await readJson(env, INQUIRIES_KEY, []);
        await writeJson(env, INQUIRIES_KEY, [record, ...list]);
        return json({ ok: true, inquiry: record }, 201, request);
      }

      if (method === 'POST' && path === '/api/newsletter') {
        const body = await request.json();
        const email = String(body.email || '').trim().toLowerCase().slice(0, 180);
        if (!email || !email.includes('@')) {
          return json({ error: 'Please enter a valid email address.' }, 400, request);
        }
        const list = await readJson(env, SUBSCRIBERS_KEY, []);
        if (!list.includes(email)) {
          await writeJson(env, SUBSCRIBERS_KEY, [email, ...list]);
        }
        return json({ ok: true }, 201, request);
      }

      // ── ADMIN: PRIVATE INBOX (inquiries & subscribers) ────────────
      if (path === '/api/private/inquiries' || path.startsWith('/api/private/inquiries/')) {
        if (!(await verifyAdmin(request, env))) {
          return json({ error: 'Admin sign-in required.' }, 401, request);
        }
        if (method === 'GET' && path === '/api/private/inquiries') {
          const inquiries = await readJson(env, INQUIRIES_KEY, []);
          return json({ ok: true, inquiries }, 200, request);
        }
        if (method === 'DELETE' && path.startsWith('/api/private/inquiries/')) {
          const id = decodeURIComponent(path.slice('/api/private/inquiries/'.length));
          const inquiries = await readJson(env, INQUIRIES_KEY, []);
          await writeJson(
            env,
            INQUIRIES_KEY,
            inquiries.filter((i) => i.id !== id)
          );
          return json({ ok: true }, 200, request);
        }
      }

      if (path === '/api/private/subscribers') {
        if (!(await verifyAdmin(request, env))) {
          return json({ error: 'Admin sign-in required.' }, 401, request);
        }
        if (method === 'GET') {
          const subscribers = await readJson(env, SUBSCRIBERS_KEY, []);
          return json({ ok: true, subscribers }, 200, request);
        }
        if (method === 'DELETE') {
          const body = await request.json();
          const email = String(body.email || '').toLowerCase();
          const subscribers = await readJson(env, SUBSCRIBERS_KEY, []);
          await writeJson(
            env,
            SUBSCRIBERS_KEY,
            subscribers.filter((e) => e !== email)
          );
          return json({ ok: true }, 200, request);
        }
      }

      // ── MEDIA STREAMING FROM R2 (SERVER-PROTECTED FOR LOCKED PAGES) ─
      if (method === 'GET' && path.startsWith('/api/media/')) {
        const key = decodeURIComponent(path.slice('/api/media/'.length));
        if (
          key.includes('..') ||
          key.startsWith('private/') ||
          key.startsWith('_app/') ||
          key === INDEX_KEY
        ) {
          return json({ error: 'Forbidden' }, 403, request);
        }

        const segments = key.split('/');
        const bookMedia = segments[0] === 'sketchbooks';
        if (bookMedia) {
          const slug = segments[1];
          const page = segments.length === 4 && segments[2] === 'pages';
          const cover = segments.length === 3 && /^cover(?:-[a-f0-9-]{36})?\.(jpg|jpeg|webp|png|gif|avif)$/i.test(segments[2]);
          if ((!page && !cover) || !SAFE_SLUG_RE.test(slug) || !SAFE_FILE_RE.test(segments.at(-1))) {
            return json({ error: 'Invalid media path' }, 403, request);
          }
          const index = await readJson(env, INDEX_KEY, null);
          const summary = index?.sketchbooks?.find((book) => book.slug === slug);
          if (!summary) return json({ error: 'Not found' }, 404, request);
          const lock = lockFor(summary, await readJson(env, LOCKS_KEY, {}));
          if (lock && !mayEdit(await studioRole(request, env), summary)) {
            const preview = await verifySignedPayload(url.searchParams.get('t'), env.SIGNING_SECRET);
            if (preview?.role !== 'preview' || preview.s !== slug || preview.v !== lock.version || !await currentSession(preview,env)) {
              return json({ error: 'Private sketchbook' }, 403, request);
            }
          }
          if (page) {
            return await previewResponse(request, env, key, summary);
          }
        } else if (segments.length === 2 && segments[0] === 'public') {
          if (!SAFE_FILE_RE.test(segments[1])) {
            return json({ error: 'Invalid media path' }, 400, request);
          }
          if (segments[1] !== 'studio.jpg' && !segments[1].startsWith('profile-')) {
            return await previewResponse(request, env, key, {});
          }
        } else {
          return json({ error: 'Forbidden' }, 403, request);
        }

        const obj = await env.SKETCHBOOKS_BUCKET.get(key);
        if (!obj) return json({ error: 'Media not found' }, 404, request);
        const headers = new Headers(corsHeaders(request));
        obj.writeHttpMetadata(headers);
        if (bookMedia) {
          headers.delete('Access-Control-Allow-Origin');
          headers.set('Cross-Origin-Resource-Policy', 'same-origin');
          headers.set('X-Content-Type-Options', 'nosniff');
          headers.set('X-Robots-Tag', 'noindex, noimageindex');
        }
        headers.set('ETag', obj.httpEtag);
        headers.set(
          'Cache-Control',
          bookMedia ? 'private, no-store' : 'public, max-age=31536000, immutable'
        );
        return new Response(obj.body, { status: 200, headers });
      }

      // ── ADMIN: STREAMING IMAGE UPLOAD INTO R2 ─────────────────────
      if ((method === 'POST' || method === 'PUT') && path === '/api/upload') {
        const role = await studioRole(request, env);
        if (!role) return json({ error: 'Studio sign-in required.' }, 401, request);
        const kind = url.searchParams.get('kind') || 'public';
        if (role === 'lily' && kind !== 'page' && kind !== 'cover') {
          return json({ error: 'Only sketchbook uploads are allowed.' }, 403, request);
        }
        const rawSlug = url.searchParams.get('slug') || '';

        const contentType = (request.headers.get('Content-Type') || '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const ext = ALLOWED_IMAGE_TYPES.get(contentType);
        if (!ext) {
          return json({ error: 'Unsupported image type (use JPEG, PNG, WebP, or GIF).' }, 415, request);
        }
        const contentLength = Number(request.headers.get('Content-Length') || 0);
        if (contentLength > MAX_UPLOAD_BYTES) {
          return json({ error: 'Image too large (max 15 MB).' }, 413, request);
        }
        if (!request.body) {
          return json({ error: 'Empty upload body.' }, 400, request);
        }

        let key = '';
        let previewToken = '';
        let creditBook = {};

        if (kind === 'cover') {
          const slug = slugify(rawSlug);
          if (!SAFE_SLUG_RE.test(slug)) return json({ error: 'Invalid slug' }, 400, request);
          key = `sketchbooks/${slug}/cover-${crypto.randomUUID()}.${ext}`;
        } else if (kind === 'page') {
          const slug = slugify(rawSlug);
          if (!SAFE_SLUG_RE.test(slug)) return json({ error: 'Invalid slug' }, 400, request);
        } else {
          key = `public/${kind === 'artwork' ? 'art-' : 'profile-'}${crypto.randomUUID()}.${ext}`;
        }

        if (kind === 'page' || kind === 'cover') {
          const slug = slugify(rawSlug);
          const index = await readJson(env, INDEX_KEY, null);
          const summary = index?.sketchbooks?.find((book) => book.slug === slug);
          if (!summary) return json({ error: 'Not found' }, 404, request);
          if (!mayEdit(role, summary)) return json({ error: 'Not assigned.' }, 403, request);
          creditBook = summary;
          previewToken = await previewTokenFor(request, env, slug, lockFor(summary, await readJson(env, LOCKS_KEY, {})));
        }

        if (kind === 'page') {
          const result = await signPage(request, env, creditBook, url, ext, role);
          if (result instanceof Response) return result;
          key = result;
        } else {
          const bytes = await request.arrayBuffer();
          if (bytes.byteLength > MAX_UPLOAD_BYTES) return json({error:'Image too large.'}, 413, request);
          const record = await recordUpload(env,key,bytes,role,kind === 'public' ? 'profile' : kind,creditBook);
          await env.SKETCHBOOKS_BUCKET.put(key, bytes, {
            httpMetadata: { contentType },
            customMetadata: { uploadedAt: record.uploadedAt, imageId:record.imageId },
          });
        }
        if (kind === 'page' || kind === 'artwork') {
          await drawingPreview(env, key, creditBook);
        }
        logEvent('info', 'r2_upload', { key, kind, contentType });

        return json(
          {
            key,
            imageId: imageId(key), platformId, uploaderId: accounts[role],
            url: mediaUrlForKey(key, url.origin, ''),
            previewUrl: mediaUrlForKey(key, url.origin, previewToken),
          },
          201,
          request
        );
      }

      // ── ADMIN: CREATE SKETCHBOOK ──────────────────────────────────
      if (method === 'POST' && path === '/api/sketchbooks') {
        if (!(await verifyAdmin(request, env))) {
          return json({ error: 'Admin sign-in required.' }, 401, request);
        }
        const body = await request.json();
        const index = await readJson(env, INDEX_KEY, {
          version: 2,
          profile: {},
          collections: [],
          cv: [],
          sketchbooks: [],
        });

        if (!validPrices(body)) return json({ error: 'Prices must be positive whole rupees or blank.' }, 400, request);
        const baseSlug = slugify(body.slug || body.title || 'sketchbook');
        let slug = baseSlug;
        let n = 2;
        const used = new Set((index.sketchbooks || []).map((s) => s.slug));
        while (used.has(slug)) slug = `${baseSlug}-${n++}`;

        const id = body.id || `sb_${crypto.randomUUID().slice(0, 8)}`;
        if (body.pages?.length) return json({ error: 'Create the book first, then upload drawings for signing.' }, 422, request);
        const pages = [];
        const coverKey = body.coverKey || extractKeyFromUrl(body.coverUrl) || undefined;

        const summary = {
          id,
          slug,
          artistUsername: body.artistUsername || undefined,
          purchasePrice: body.purchasePrice ?? null,
          savePrice: body.savePrice ?? null,
          title: String(body.title || 'Untitled Sketchbook').slice(0, 160),
          subtitle: String(body.subtitle || `Sketchbook ${new Date().getFullYear()}`).slice(0, 120),
          year: String(body.year || new Date().getFullYear()).slice(0, 12),
          paperNote: body.paperNote || undefined,
          description: body.description || undefined,
          coverKey,
          coverUrl: coverKey ? undefined : body.coverUrl || '',
          coverColor: body.coverColor || '#1f1f1e',
          coverInk: body.coverInk || '#f1f0ea',
          coverRotation: body.coverRotation || 0,
          lockMode: body.lockMode === 'complete' ? 'complete' : 'partial',
          pageCount: pages.length,
          createdAt: Date.now(),
        };

        const locks = await readJson(env, LOCKS_KEY, {});
        const lock = lockFor(summary, locks);
        const token = await previewTokenFor(request, env, slug, lock);
        await writeJson(env, bookJsonKey(slug), { id, slug, pages });
        index.sketchbooks = [summary, ...(index.sketchbooks || [])];
        await writeJson(env, INDEX_KEY, index);
        logEvent('info', 'sketchbook_created', { slug });

        return json(
          {
            ok: true,
            sketchbook: {
              ...formatSummary(summary, lock, url.origin, token),
              canEdit: true,
              pages: formatBookPages({ pages }, url.origin, token),
            },
          },
          201,
          request
        );
      }

      // ── PER-SKETCHBOOK ROUTES ─────────────────────────────────────
      const sbMatch = path.match(/^\/api\/sketchbooks\/([^/]+)(?:\/([^/]+))?$/);
      if (sbMatch) {
        const ref = decodeURIComponent(sbMatch[1]);
        const action = sbMatch[2] || '';
        const index = await readJson(env, INDEX_KEY, null);
        if (!index) return json({ error: 'Archive not initialized.' }, 404, request);

        const summary = (index.sketchbooks || []).find(
          (s) => s.slug.toLowerCase() === ref.toLowerCase() || s.id === ref
        );
        if (!summary) return json({ error: 'Sketchbook not found.' }, 404, request);

        const slug = summary.slug;
        const locks = await readJson(env, LOCKS_KEY, {});
        const lockRecord = lockFor(summary, locks);
        const role = await studioRole(request, env);
        const owner = mayEdit(role, summary);
        if (action === 'offers' || action === 'original') {
          if (lockRecord && !owner) return json({ error: 'Private sketchbook.' }, 403, request);
          return await bookOffers(request, env, summary, owner);
        }
        if (action === 'feedback') {
          if (lockRecord && !owner) return json({ error: 'Private sketchbook.' }, 403, request);
          return await feedback(request, env, url, summary, owner);
        }
        if (role === 'lily' && method !== 'GET' && (!owner || (method === 'DELETE' && action === ''))) {
          return json({ error: 'Outside assigned permissions.' }, 403, request);
        }
        if (method === 'GET' && (action === '' || action === 'export')) {
          if (lockRecord && !owner) {
            return json({ error: 'Private sketchbook', locked: true }, 403, request, { 'X-Lily-Locked': '1' });
          }
          if (action === 'export' && !(await hasPremium(request, env))) {
            return json({ error: 'A valid Premium pass is required to save a sketchbook.' }, 403, request);
          }
          const token = action === 'export' ? '' : await previewTokenFor(request, env, slug, lockRecord);
          const book = await readJson(env, bookJsonKey(slug), { pages: [] });
          return json({
            ...(action === 'export'
              ? { type: 'studio-archive-sketchbook', version: 1, exportedAt: new Date().toISOString() }
              : { ok: true }),
            sketchbook: {
              ...formatSummary(summary, lockRecord, url.origin, token),
              canEdit: owner,
              pages: formatBookPages(book, url.origin, token),
            },
          }, 200, request);
        }

        if (!owner) return json({ error: 'Admin sign-in required.' }, 401, request);

        if (action === 'lock' && (method === 'POST' || method === 'DELETE')) {
          const complete = method === 'POST';
          // Keep the restrictive record in place until the index change succeeds.
          if (complete) {
            locks[slug] = { version: crypto.randomUUID(), updatedAt: Date.now() };
            await writeJson(env, LOCKS_KEY, locks);
          }
          summary.lockMode = complete ? 'complete' : 'partial';
          await writeJson(env, INDEX_KEY, index);
          if (!complete && locks[slug]) {
            delete locks[slug];
            await writeJson(env, LOCKS_KEY, locks);
          }
          const lock = lockFor(summary, locks);
          const token = await previewTokenFor(request, env, slug, lock);
          const book = await readJson(env, bookJsonKey(slug), { pages: [] });
          return json({
            ok: true, locked: complete, lockMode: summary.lockMode,
            sketchbook: {
              ...formatSummary(summary, lock, url.origin, token),
              canEdit: true,
              pages: formatBookPages(book, url.origin, token),
            },
          }, 200, request);
        }

        // Admin: update metadata and/or pages
        if (method === 'PUT' && action === '') {
          const patch = await request.json();
          if (!validPrices(patch)) return json({ error: 'Prices must be positive whole rupees or blank.' }, 400, request);
          const existingBook = await readJson(env, bookJsonKey(slug), { id: summary.id, slug, pages: [] });
          const nextPages = Array.isArray(patch.pages)
            ? patch.pages.map((p) => {
                const imageKey = p.imageKey || extractKeyFromUrl(p.imageUrl);
                return {
                  id: p.id,
                  mode: p.mode || 'spread',
                  rotation: p.rotation || 0,
                  fit: p.fit || 'cover',
                  scale: p.scale ?? 1,
                  posX: p.posX ?? 50,
                  posY: p.posY ?? 50,
                  caption: p.caption || undefined,
                  date: p.date || undefined,
                  imageKey: imageKey || undefined,
                  imageUrl: imageKey ? undefined : p.imageUrl || '',
                  createdAt: p.createdAt || Date.now(),
                };
              })
            : existingBook.pages || [];

          const nextCoverKey =
            patch.coverKey !== undefined
              ? patch.coverKey
              : patch.coverUrl !== undefined
                ? extractKeyFromUrl(patch.coverUrl)
                : summary.coverKey;

          if (role === 'lily') {
            const pagePrefix = `sketchbooks/${slug}/pages/`;
            const invalidPage = nextPages.some((page) => !page.imageKey?.startsWith(pagePrefix)
              || !SAFE_FILE_RE.test(page.imageKey.slice(pagePrefix.length)));
            const invalidCover = nextCoverKey
              ? !/^sketchbooks\/lily\/cover(?:-[a-f0-9-]{36})?\.(jpg|jpeg|png|gif|webp|avif)$/i.test(nextCoverKey)
              : Boolean(patch.coverUrl);
            if (invalidPage || invalidCover) return json({ error: 'Use images uploaded to LILY.' }, 400, request);
          }

          if (Array.isArray(patch.pages)) {
            const previous = new Map(existingBook.pages.map(p => [p.id, p.imageKey || extractKeyFromUrl(p.imageUrl) || p.imageUrl]));
            const seen = new Set();
            const prefix = 'sketchbooks/' + slug + '/pages/';
            for (const page of nextPages) {
              if (!page.id || seen.has(page.id)) return json({ error: 'Invalid or repeated page.' }, 422, request);
              seen.add(page.id);
              if (previous.has(page.id) && previous.get(page.id) === (page.imageKey || page.imageUrl)) continue;
              const key = page.imageKey;
              const meta = typeof key === 'string' && key.startsWith(prefix) && SAFE_FILE_RE.test(key.slice(prefix.length))
                ? (await env.SKETCHBOOKS_BUCKET.head(key))?.customMetadata : null;
              if (!meta?.signedBy || meta.bookId !== String(summary.id) || meta.signedBy !== artistCredit(summary))
                return json({ error: 'Every new page must be signed for this sketchbook. Upload the drawing again.' }, 422, request);
            }
          }
          const nextSummary = {
            ...summary,
            artistUsername: patch.artistUsername === undefined ? summary.artistUsername : patch.artistUsername,
            purchasePrice: patch.purchasePrice === undefined ? summary.purchasePrice : patch.purchasePrice,
            savePrice: patch.savePrice === undefined ? summary.savePrice : patch.savePrice,
            title: patch.title !== undefined ? String(patch.title).slice(0, 160) : summary.title,
            subtitle:
              patch.subtitle !== undefined ? String(patch.subtitle).slice(0, 120) : summary.subtitle,
            year: patch.year !== undefined ? String(patch.year).slice(0, 12) : summary.year,
            paperNote: patch.paperNote !== undefined ? patch.paperNote : summary.paperNote,
            description: patch.description !== undefined ? patch.description : summary.description,
            coverKey: nextCoverKey || undefined,
            coverUrl: nextCoverKey
              ? undefined
              : patch.coverUrl !== undefined
                ? patch.coverUrl
                : summary.coverUrl,
            coverColor: patch.coverColor !== undefined ? patch.coverColor : summary.coverColor,
            coverInk: patch.coverInk !== undefined ? patch.coverInk : summary.coverInk,
            coverRotation:
              patch.coverRotation !== undefined ? patch.coverRotation : summary.coverRotation,
            pageCount: nextPages.length,
          };

          await writeJson(env, bookJsonKey(slug), { id: summary.id, slug, pages: nextPages });
          index.sketchbooks = index.sketchbooks.map((s) => (s.id === summary.id ? nextSummary : s));
          await writeJson(env, INDEX_KEY, index);

          const adminReadToken = await previewTokenFor(request, env, slug, lockRecord);
          return json(
            {
              ok: true,
              sketchbook: {
                ...formatSummary(nextSummary, lockRecord, url.origin, adminReadToken),
                canEdit: true,
                pages: formatBookPages({ pages: nextPages }, url.origin, adminReadToken),
              },
            },
            200,
            request
          );
        }

        // Admin: delete sketchbook & its R2 folder
        if (method === 'DELETE' && action === '') {
          index.sketchbooks = (index.sketchbooks || []).filter((s) => s.id !== summary.id);
          await writeJson(env, INDEX_KEY, index);
          if (locks[slug]) {
            delete locks[slug];
            await writeJson(env, LOCKS_KEY, locks);
          }
          const listed = await env.SKETCHBOOKS_BUCKET.list({ prefix: `sketchbooks/${slug}/` });
          if (listed.objects.length > 0) {
            await env.SKETCHBOOKS_BUCKET.delete(listed.objects.map((o) => o.key));
          }
          logEvent('info', 'sketchbook_deleted', { slug });
          return json({ ok: true }, 200, request);
        }
      }

      return json({ error: 'Not found' }, 404, request);
    } catch (error) {
      logEvent('error', 'unhandled_error', {
        path,
        method,
        error: error instanceof Error ? error.name : 'UnknownError',
      });
      return json({ error: 'Internal server error' }, 500, request);
    }
  },
};
