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

const INDEX_KEY = 'index.json';
const INQUIRIES_KEY = 'private/inquiries.json';
const SUBSCRIBERS_KEY = 'private/subscribers.json';
const LOCKS_KEY = 'private/locks.json';

const ADMIN_SESSION_TTL = 60 * 60 * 24 * 30; // 30 days
const UNLOCK_TOKEN_TTL = 60 * 60 * 12; // 12 hours
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB
const PBKDF2_ITERATIONS = 100_000;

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
  const origin = request.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Token, X-Unlock-Token',
    'Access-Control-Expose-Headers': 'X-Lily-Locked',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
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

function toHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b))),
  ]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

async function pbkdf2Hash(passcode, saltBytes) {
  const mat = await crypto.subtle.importKey('raw', enc.encode(String(passcode)), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    mat,
    256
  );
  return toHex(new Uint8Array(bits));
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
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function verifyAdmin(request, env, url) {
  const provided =
    request.headers.get('X-Admin-Token') || (url ? url.searchParams.get('admin') : '') || '';
  if (!provided) return false;
  if (env.ADMIN_TOKEN && (await safeEqual(provided, env.ADMIN_TOKEN))) {
    return true;
  }
  const parsed = await verifySignedPayload(provided, env.SIGNING_SECRET);
  return Boolean(parsed && parsed.role === 'admin');
}

async function readJson(env, key, fallback) {
  const obj = await env.SKETCHBOOKS_BUCKET.get(key);
  if (!obj) return fallback;
  try {
    return await obj.json();
  } catch {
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

function formatSummary(summary, lockRecord, origin) {
  const coverUrl = summary.coverKey
    ? mediaUrlForKey(summary.coverKey, origin, '')
    : summary.coverUrl || '';
  return {
    id: summary.id,
    slug: summary.slug,
    title: summary.title,
    subtitle: summary.subtitle,
    year: summary.year,
    paperNote: summary.paperNote,
    description: summary.description,
    coverUrl,
    coverKey: summary.coverKey || undefined,
    coverColor: summary.coverColor,
    coverInk: summary.coverInk,
    coverRotation: summary.coverRotation || 0,
    locked: Boolean(lockRecord),
    passwordHint: lockRecord?.hint || undefined,
    pageCount: summary.pageCount ?? 0,
    createdAt: summary.createdAt || Date.now(),
  };
}

function formatBookPages(book, origin, token) {
  return (book.pages || []).map((p) => {
    const imageKey = p.imageKey || extractKeyFromUrl(p.imageUrl);
    return {
      ...p,
      imageKey: imageKey || undefined,
      imageUrl: imageKey ? mediaUrlForKey(imageKey, origin, token) : p.imageUrl || '',
    };
  });
}

async function checkUnlockOrAdmin(request, env, url, slug, lockRecord) {
  if (!lockRecord) return { authorized: true, isAdmin: false, unlockToken: '' };
  if (await verifyAdmin(request, env, url)) {
    // Mint a short-lived read token so admin <img> tags can render cleanly
    const adminReadToken = await signPayload(
      { s: slug, v: lockRecord.version, exp: Math.floor(Date.now() / 1000) + UNLOCK_TOKEN_TTL },
      env.SIGNING_SECRET
    );
    return { authorized: true, isAdmin: true, unlockToken: adminReadToken };
  }
  const provided = request.headers.get('X-Unlock-Token') || url.searchParams.get('t') || '';
  const parsed = await verifySignedPayload(provided, env.SIGNING_SECRET);
  if (parsed && parsed.s === slug && parsed.v === lockRecord.version) {
    return { authorized: true, isAdmin: false, unlockToken: provided };
  }
  return { authorized: false, isAdmin: false, unlockToken: '' };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method;

    try {
      // Short redirect helper: /s/<slug> -> /#/sketchbooks/<slug>
      if (method === 'GET' && path.startsWith('/s/')) {
        const slug = decodeURIComponent(path.slice(3));
        return Response.redirect(`${url.origin}/#/sketchbooks/${encodeURIComponent(slug)}`, 302);
      }

      // Non-API routes serve built React SPA via Workers Static Assets (or _app/ in R2)
      if (!path.startsWith('/api/')) {
        if (env.ASSETS) {
          return env.ASSETS.fetch(request);
        }
        const assetPath = path === '/' ? 'index.html' : path.replace(/^\/+/, '');
        if (!assetPath.includes('..')) {
          const obj = await env.SKETCHBOOKS_BUCKET.get(`_app/${assetPath}`);
          if (obj) {
            const headers = new Headers();
            obj.writeHttpMetadata(headers);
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
      if (method === 'POST' && path === '/api/admin/login') {
        const body = await request.json();
        const passcode = String(body.token || body.passcode || '');
        if (!env.ADMIN_TOKEN || !(await safeEqual(passcode, env.ADMIN_TOKEN))) {
          logEvent('warn', 'admin_login_failed');
          return json({ error: 'Incorrect admin password.' }, 401, request);
        }
        const sessionToken = await signPayload(
          { role: 'admin', exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL },
          env.SIGNING_SECRET
        );
        logEvent('info', 'admin_login_success');
        return json({ ok: true, token: sessionToken }, 200, request);
      }

      if (method === 'GET' && path === '/api/admin/verify') {
        const ok = await verifyAdmin(request, env, url);
        if (!ok) return json({ ok: false }, 401, request);
        return json({ ok: true }, 200, request);
      }

      // Admin-only direct object writer (used for seeding & deploying static _app/ bundle)
      if (method === 'PUT' && path === '/api/admin/object') {
        if (!(await verifyAdmin(request, env, url))) {
          return json({ error: 'Admin sign-in required.' }, 401, request);
        }
        const key = url.searchParams.get('key') || '';
        if (!key || key.includes('..') || key.startsWith('/')) {
          return json({ error: 'Invalid object key.' }, 400, request);
        }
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
        const sketchbooks = (index.sketchbooks || []).map((s) =>
          formatSummary(s, locks[s.slug], url.origin)
        );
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
        if (!(await verifyAdmin(request, env, url))) {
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
        if (!(await verifyAdmin(request, env, url))) {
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
        if (!(await verifyAdmin(request, env, url))) {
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
        let isLockedPage = false;

        // Enforce server-side lock on sketchbooks/<slug>/pages/<file>
        if (segments.length === 4 && segments[0] === 'sketchbooks' && segments[2] === 'pages') {
          const slug = segments[1];
          const file = segments[3];
          if (!SAFE_SLUG_RE.test(slug) || !SAFE_FILE_RE.test(file)) {
            return json({ error: 'Invalid media path' }, 400, request);
          }
          const locks = await readJson(env, LOCKS_KEY, {});
          const lockRecord = locks[slug];
          if (lockRecord) {
            isLockedPage = true;
            const auth = await checkUnlockOrAdmin(request, env, url, slug, lockRecord);
            if (!auth.authorized) {
              return json(
                { error: 'This sketchbook is locked.', locked: true },
                403,
                request,
                { 'X-Lily-Locked': '1' }
              );
            }
          }
        } else if (segments.length === 3 && segments[0] === 'sketchbooks') {
          // Covers are public (blurred in UI when locked)
          if (!SAFE_SLUG_RE.test(segments[1]) || !SAFE_FILE_RE.test(segments[2])) {
            return json({ error: 'Invalid media path' }, 400, request);
          }
        } else if (segments.length === 2 && segments[0] === 'public') {
          if (!SAFE_FILE_RE.test(segments[1])) {
            return json({ error: 'Invalid media path' }, 400, request);
          }
        } else {
          return json({ error: 'Forbidden' }, 403, request);
        }

        const obj = await env.SKETCHBOOKS_BUCKET.get(key);
        if (!obj) return json({ error: 'Media not found' }, 404, request);
        const headers = new Headers(corsHeaders(request));
        obj.writeHttpMetadata(headers);
        headers.set('ETag', obj.httpEtag);
        headers.set(
          'Cache-Control',
          isLockedPage ? 'private, no-store' : 'public, max-age=31536000, immutable'
        );
        return new Response(obj.body, { status: 200, headers });
      }

      // ── ADMIN: STREAMING IMAGE UPLOAD INTO R2 ─────────────────────
      if ((method === 'POST' || method === 'PUT') && path === '/api/upload') {
        if (!(await verifyAdmin(request, env, url))) {
          return json({ error: 'Admin sign-in required.' }, 401, request);
        }
        const kind = url.searchParams.get('kind') || 'public';
        const rawSlug = url.searchParams.get('slug') || '';
        const rawPageId = url.searchParams.get('pageId') || '';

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

        if (kind === 'cover') {
          const slug = slugify(rawSlug);
          if (!SAFE_SLUG_RE.test(slug)) return json({ error: 'Invalid slug' }, 400, request);
          key = `sketchbooks/${slug}/cover.${ext}`;
        } else if (kind === 'page') {
          const slug = slugify(rawSlug);
          if (!SAFE_SLUG_RE.test(slug)) return json({ error: 'Invalid slug' }, 400, request);
          const safeId = rawPageId.replace(/[^a-z0-9_-]/gi, '') || `pg_${crypto.randomUUID().slice(0, 8)}`;
          key = `sketchbooks/${slug}/pages/${safeId}.${ext}`;
          const locks = await readJson(env, LOCKS_KEY, {});
          if (locks[slug]) {
            previewToken = await signPayload(
              { s: slug, v: locks[slug].version, exp: Math.floor(Date.now() / 1000) + UNLOCK_TOKEN_TTL },
              env.SIGNING_SECRET
            );
          }
        } else {
          key = `public/${crypto.randomUUID()}.${ext}`;
        }

        await env.SKETCHBOOKS_BUCKET.put(key, request.body, {
          httpMetadata: { contentType },
          customMetadata: { uploadedAt: new Date().toISOString() },
        });
        logEvent('info', 'r2_upload', { key, kind, contentType });

        return json(
          {
            key,
            url: mediaUrlForKey(key, url.origin, ''),
            previewUrl: mediaUrlForKey(key, url.origin, previewToken),
          },
          201,
          request
        );
      }

      // ── ADMIN: CREATE SKETCHBOOK ──────────────────────────────────
      if (method === 'POST' && path === '/api/sketchbooks') {
        if (!(await verifyAdmin(request, env, url))) {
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

        const baseSlug = slugify(body.slug || body.title || 'sketchbook');
        let slug = baseSlug;
        let n = 2;
        const used = new Set((index.sketchbooks || []).map((s) => s.slug));
        while (used.has(slug)) slug = `${baseSlug}-${n++}`;

        const id = body.id || `sb_${crypto.randomUUID().slice(0, 8)}`;
        const pages = Array.isArray(body.pages)
          ? body.pages.map((p) => ({
              ...p,
              imageKey: p.imageKey || extractKeyFromUrl(p.imageUrl) || undefined,
              imageUrl: p.imageKey ? undefined : p.imageUrl,
            }))
          : [];
        const coverKey = body.coverKey || extractKeyFromUrl(body.coverUrl) || undefined;

        const summary = {
          id,
          slug,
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
          pageCount: pages.length,
          createdAt: Date.now(),
        };

        await writeJson(env, bookJsonKey(slug), { id, slug, pages });
        index.sketchbooks = [summary, ...(index.sketchbooks || [])];
        await writeJson(env, INDEX_KEY, index);
        logEvent('info', 'sketchbook_created', { slug });

        return json(
          {
            ok: true,
            sketchbook: {
              ...formatSummary(summary, null, url.origin),
              pages: formatBookPages({ pages }, url.origin, ''),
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
        const lockRecord = locks[slug] || null;

        // Public unlock endpoint (verifies passcode against private/locks.json)
        if (method === 'POST' && action === 'unlock') {
          if (!lockRecord) {
            const book = await readJson(env, bookJsonKey(slug), { id: summary.id, slug, pages: [] });
            return json(
              {
                ok: true,
                locked: false,
                sketchbook: {
                  ...formatSummary(summary, null, url.origin),
                  pages: formatBookPages(book, url.origin, ''),
                },
              },
              200,
              request
            );
          }
          const body = await request.json();
          const derived = await pbkdf2Hash(String(body.passcode || ''), fromHex(lockRecord.salt));
          if (!(await safeEqual(derived, lockRecord.hash))) {
            logEvent('warn', 'unlock_failed', { slug });
            return json({ error: 'Incorrect passcode. Please try again.' }, 403, request);
          }
          const token = await signPayload(
            { s: slug, v: lockRecord.version, exp: Math.floor(Date.now() / 1000) + UNLOCK_TOKEN_TTL },
            env.SIGNING_SECRET
          );
          const book = await readJson(env, bookJsonKey(slug), { id: summary.id, slug, pages: [] });
          logEvent('info', 'unlock_success', { slug });
          return json(
            {
              ok: true,
              token,
              sketchbook: {
                ...formatSummary(summary, lockRecord, url.origin),
                pages: formatBookPages(book, url.origin, token),
              },
            },
            200,
            request
          );
        }

        // Public/authorized GET single sketchbook
        if (method === 'GET' && action === '') {
          const auth = await checkUnlockOrAdmin(request, env, url, slug, lockRecord);
          if (!auth.authorized) {
            return json(
              {
                error: 'This sketchbook is locked.',
                locked: true,
                passwordHint: lockRecord?.hint || undefined,
                sketchbook: { ...formatSummary(summary, lockRecord, url.origin), pages: [] },
              },
              403,
              request,
              { 'X-Lily-Locked': '1' }
            );
          }
          const book = await readJson(env, bookJsonKey(slug), { id: summary.id, slug, pages: [] });
          return json(
            {
              ok: true,
              sketchbook: {
                ...formatSummary(summary, lockRecord, url.origin),
                pages: formatBookPages(book, url.origin, auth.unlockToken),
              },
            },
            200,
            request
          );
        }

        // Public/authorized single-sketchbook JSON export
        if (method === 'GET' && action === 'export') {
          const auth = await checkUnlockOrAdmin(request, env, url, slug, lockRecord);
          if (!auth.authorized) {
            return json({ error: 'Unlock this sketchbook before saving.' }, 403, request);
          }
          const book = await readJson(env, bookJsonKey(slug), { id: summary.id, slug, pages: [] });
          return json(
            {
              type: 'studio-archive-sketchbook',
              version: 1,
              exportedAt: new Date().toISOString(),
              sketchbook: {
                ...formatSummary(summary, lockRecord, url.origin),
                pages: formatBookPages(book, url.origin, auth.unlockToken),
              },
            },
            200,
            request
          );
        }

        // All mutations below are strictly ADMIN ONLY (401 Unauthorized)
        if (!(await verifyAdmin(request, env, url))) {
          return json({ error: 'Admin sign-in required.' }, 401, request);
        }

        // Admin: set/update lock
        if (method === 'POST' && action === 'lock') {
          const body = await request.json();
          const passcode = String(body.passcode || '').trim();
          const hint = String(body.hint || '').trim().slice(0, 120);
          if (passcode.length < 3) {
            return json({ error: 'Passcode must be at least 3 characters.' }, 400, request);
          }
          const salt = new Uint8Array(16);
          crypto.getRandomValues(salt);
          const hash = await pbkdf2Hash(passcode, salt);
          const version = crypto.randomUUID().slice(0, 8);
          locks[slug] = { salt: toHex(salt), hash, version, hint: hint || undefined, updatedAt: Date.now() };
          await writeJson(env, LOCKS_KEY, locks);
          logEvent('info', 'sketchbook_locked', { slug });
          return json({ ok: true, locked: true, passwordHint: hint || undefined }, 200, request);
        }

        // Admin: remove lock
        if ((method === 'DELETE' && action === 'lock') || (method === 'POST' && action === 'unlock-remove')) {
          delete locks[slug];
          await writeJson(env, LOCKS_KEY, locks);
          const book = await readJson(env, bookJsonKey(slug), { id: summary.id, slug, pages: [] });
          logEvent('info', 'sketchbook_lock_removed', { slug });
          return json(
            {
              ok: true,
              locked: false,
              sketchbook: {
                ...formatSummary(summary, null, url.origin),
                pages: formatBookPages(book, url.origin, ''),
              },
            },
            200,
            request
          );
        }

        // Admin: update metadata and/or pages
        if (method === 'PUT' && action === '') {
          const patch = await request.json();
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

          const nextSummary = {
            ...summary,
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

          const adminReadToken = lockRecord
            ? await signPayload(
                { s: slug, v: lockRecord.version, exp: Math.floor(Date.now() / 1000) + UNLOCK_TOKEN_TTL },
                env.SIGNING_SECRET
              )
            : '';

          return json(
            {
              ok: true,
              sketchbook: {
                ...formatSummary(nextSummary, lockRecord, url.origin),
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
        error: error instanceof Error ? error.message : String(error),
      });
      return json({ error: 'Internal server error' }, 500, request);
    }
  },
};
