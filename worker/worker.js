/**
 * lily-sketchbooks Cloudflare Worker
 * Backs the interactive sketchbook portfolio with the private `lily` R2 bucket.
 *
 * Security model:
 * - R2 bucket stays private; every read/write passes through this Worker.
 * - Locked sketchbooks store salted PBKDF2-SHA256 hashes under `locks/{slug}.json`
 *   (never returned by any public endpoint).
 * - Public GET /api/portfolio omits `pages` for every locked sketchbook.
 * - Reading, exporting, updating, deleting, uploading into, or fetching media
 *   for a locked sketchbook requires a valid HMAC-SHA256 unlock token scoped
 *   to that exact slug.
 * - Locked media responses use `Cache-Control: private, no-store`.
 */

const PORTFOLIO_KEY = 'site/portfolio.json';
const LOCK_PREFIX = 'locks/';
const MEDIA_PREFIX = 'media/';
const TOKEN_TTL_SECONDS = 60 * 60 * 12; // 12 hours
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB
const PBKDF2_ITERATIONS = 100_000;

const ALLOWED_IMAGE_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

const SAFE_SCOPE_RE = /^[a-z0-9][a-z0-9_-]{0,95}$/i;
const SAFE_FILE_RE = /^[a-z0-9][a-z0-9._-]{0,120}$/i;

const enc = new TextEncoder();
const dec = new TextDecoder();

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Unlock-Token, X-Admin-Passcode',
    'Access-Control-Expose-Headers': 'X-Lily-Locked',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(data, status, request, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request),
      ...extraHeaders,
    },
  });
}

function logEvent(level, message, details = {}) {
  const payload = JSON.stringify({ level, message, ...details });
  if (level === 'error') console.error(payload);
  else console.log(payload);
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const binary = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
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

async function constantTimeEqualStr(a, b) {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b))),
  ]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

async function hashPasscode(passcode, saltBytes) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(passcode)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

async function createUnlockToken(slug, lockVersion, secret) {
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
  const payload = bytesToBase64Url(enc.encode(JSON.stringify({ s: slug, v: lockVersion, exp })));
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(payload)));
  return { token: `${payload}.${bytesToBase64Url(sig)}`, expiresAt: exp * 1000 };
}

async function verifyUnlockToken(token, expectedSlug, expectedLockVersion, secret) {
  if (!token || !secret || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedSig = bytesToBase64Url(
    new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(payloadB64)))
  );
  const sigMatch = await constantTimeEqualStr(sigB64, expectedSig);
  if (!sigMatch) return false;

  try {
    const parsed = JSON.parse(dec.decode(base64UrlToBytes(payloadB64)));
    if (!parsed || parsed.s !== expectedSlug) return false;
    if (parsed.v !== expectedLockVersion) return false;
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) return false;
    return true;
  } catch {
    return false;
  }
}

async function readPortfolio(env) {
  const obj = await env.LILY_BUCKET.get(PORTFOLIO_KEY);
  if (!obj) return null;
  return obj.json();
}

async function writePortfolio(env, data) {
  await env.LILY_BUCKET.put(PORTFOLIO_KEY, JSON.stringify(data), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  });
}

async function readLock(env, slug) {
  const obj = await env.LILY_BUCKET.get(`${LOCK_PREFIX}${slug}.json`);
  if (!obj) return null;
  return obj.json();
}

async function writeLock(env, slug, record) {
  await env.LILY_BUCKET.put(`${LOCK_PREFIX}${slug}.json`, JSON.stringify(record), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  });
}

async function deleteLock(env, slug) {
  await env.LILY_BUCKET.delete(`${LOCK_PREFIX}${slug}.json`);
}

function getTokenFromRequest(request, url) {
  return request.headers.get('X-Unlock-Token') || url.searchParams.get('t') || '';
}

function bookSlug(book) {
  return book.slug || slugify(book.title) || book.id;
}

function findBook(portfolio, ref) {
  if (!portfolio || !Array.isArray(portfolio.sketchbooks)) return null;
  const lower = String(ref || '').toLowerCase();
  return (
    portfolio.sketchbooks.find(
      (b) => b.id === ref || bookSlug(b).toLowerCase() === lower
    ) || null
  );
}

function sanitizeBookForPublic(book) {
  const { passwordHash: _ph, ...rest } = book;
  if (book.locked) {
    return {
      ...rest,
      locked: true,
      pageCount: Array.isArray(book.pages) ? book.pages.length : 0,
      pages: [], // NEVER expose locked pages, captions, dates, or image URLs publicly
    };
  }
  return {
    ...rest,
    locked: false,
    pageCount: Array.isArray(book.pages) ? book.pages.length : 0,
  };
}

function appendTokenToMediaUrl(rawUrl, token, origin) {
  if (!rawUrl || !token) return rawUrl;
  if (!rawUrl.includes('/api/media/')) return rawUrl;
  const u = new URL(rawUrl, origin);
  u.searchParams.set('t', token);
  return u.toString();
}

function attachTokenToBook(book, token, origin) {
  const { passwordHash: _ph, ...rest } = book;
  return {
    ...rest,
    coverUrl: appendTokenToMediaUrl(book.coverUrl, token, origin),
    pages: (book.pages || []).map((p) => ({
      ...p,
      imageUrl: appendTokenToMediaUrl(p.imageUrl, token, origin),
    })),
  };
}

function stripTokenFromUrl(rawUrl) {
  if (!rawUrl || !rawUrl.includes('/api/media/')) return rawUrl;
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete('t');
    return u.toString();
  } catch {
    return rawUrl;
  }
}

async function authorizeLockedSlug(env, slug, request, url) {
  const lock = await readLock(env, slug);
  if (!lock) return { locked: false, authorized: true, lock: null };
  const token = getTokenFromRequest(request, url);
  const ok = await verifyUnlockToken(token, slug, lock.version, env.TOKEN_SECRET);
  return { locked: true, authorized: ok, lock, token };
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
      // Short redirect: /s/:slug -> public portfolio deep link
      if (method === 'GET' && path.startsWith('/s/')) {
        const slug = decodeURIComponent(path.slice(3));
        const siteBase = (env.SITE_URL || 'https://rishisharma029.github.io/sketchbook-portfolio/').replace(/\/?$/, '/');
        return Response.redirect(`${siteBase}#/sketchbooks/${encodeURIComponent(slug)}`, 302);
      }

      if (method === 'GET' && (path === '/' || path === '/api/health')) {
        return jsonResponse({ ok: true, service: 'lily-sketchbooks', bucket: 'lily' }, 200, request);
      }

      // ── MEDIA STREAMING (SERVER-ENFORCED LOCK) ────────────────────
      if (method === 'GET' && path.startsWith('/api/media/')) {
        const parts = path.slice('/api/media/'.length).split('/');
        if (parts.length !== 2) {
          return jsonResponse({ error: 'Invalid media path' }, 400, request);
        }
        const [scope, file] = parts;
        if (!SAFE_SCOPE_RE.test(scope) || !SAFE_FILE_RE.test(file)) {
          return jsonResponse({ error: 'Invalid media path' }, 400, request);
        }

        let isLocked = false;
        if (scope !== 'public' && !file.startsWith('cover-')) {
          const auth = await authorizeLockedSlug(env, scope, request, url);
          isLocked = auth.locked;
          if (auth.locked && !auth.authorized) {
            return jsonResponse(
              { error: 'This sketchbook is locked on the server.', locked: true },
              401,
              request,
              { 'X-Lily-Locked': '1' }
            );
          }
        }

        const key = `${MEDIA_PREFIX}${scope}/${file}`;
        const obj = await env.LILY_BUCKET.get(key);
        if (!obj) {
          return jsonResponse({ error: 'Media not found' }, 404, request);
        }

        const headers = new Headers(corsHeaders(request));
        obj.writeHttpMetadata(headers);
        headers.set('ETag', obj.httpEtag);
        headers.set(
          'Cache-Control',
          isLocked ? 'private, no-store' : 'public, max-age=31536000, immutable'
        );
        return new Response(obj.body, { status: 200, headers });
      }

      // ── IMAGE UPLOAD (STREAMS DIRECTLY TO LILY R2) ────────────────
      if ((method === 'POST' || method === 'PUT') && path === '/api/upload') {
        const rawScope = url.searchParams.get('scope') || 'public';
        const scope = rawScope === 'public' ? 'public' : slugify(rawScope);
        const kind = url.searchParams.get('kind') === 'cover' ? 'cover' : 'page';

        if (!SAFE_SCOPE_RE.test(scope)) {
          return jsonResponse({ error: 'Invalid upload scope' }, 400, request);
        }

        let unlockToken = '';
        if (scope !== 'public') {
          const auth = await authorizeLockedSlug(env, scope, request, url);
          if (auth.locked && !auth.authorized) {
            return jsonResponse({ error: 'Unlock this sketchbook before uploading.' }, 401, request);
          }
          unlockToken = auth.token || '';
        }

        const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        const ext = ALLOWED_IMAGE_TYPES.get(contentType);
        if (!ext) {
          return jsonResponse({ error: 'Unsupported image type. Use JPEG, PNG, WebP, or GIF.' }, 415, request);
        }

        const contentLength = Number(request.headers.get('Content-Length') || 0);
        if (contentLength > MAX_UPLOAD_BYTES) {
          return jsonResponse({ error: 'Image too large (max 15 MB).' }, 413, request);
        }
        if (!request.body) {
          return jsonResponse({ error: 'Empty upload body.' }, 400, request);
        }

        const fileName = `${kind}-${crypto.randomUUID()}.${ext}`;
        const key = `${MEDIA_PREFIX}${scope}/${fileName}`;
        await env.LILY_BUCKET.put(key, request.body, {
          httpMetadata: { contentType },
          customMetadata: { scope, kind, uploadedAt: new Date().toISOString() },
        });

        const baseMediaUrl = `${url.origin}/api/media/${scope}/${fileName}`;
        const responseUrl =
          unlockToken && kind !== 'cover'
            ? appendTokenToMediaUrl(baseMediaUrl, unlockToken, url.origin)
            : baseMediaUrl;

        logEvent('info', 'r2_upload', { key, scope, contentType });
        return jsonResponse(
          { key, url: baseMediaUrl, previewUrl: responseUrl, scope, fileName },
          201,
          request
        );
      }

      // ── PORTFOLIO PUBLIC GET ───────────────────────────────────────
      if (method === 'GET' && path === '/api/portfolio') {
        const portfolio = await readPortfolio(env);
        if (!portfolio) {
          return jsonResponse({ exists: false, portfolio: null }, 200, request);
        }
        const safe = {
          ...portfolio,
          sketchbooks: (portfolio.sketchbooks || []).map(sanitizeBookForPublic),
        };
        return jsonResponse({ exists: true, portfolio: safe }, 200, request);
      }

      // ── PORTFOLIO PROFILE / COLLECTIONS / CV UPDATE ────────────────
      if (method === 'PUT' && path === '/api/portfolio/meta') {
        const body = await request.json();
        const current = (await readPortfolio(env)) || {
          version: 2,
          sketchbooks: [],
          collections: [],
          cv: [],
          newsletterSubscribers: [],
          inquiries: [],
          visitorMode: false,
          profile: {},
        };

        const updated = {
          ...current,
          version: 2,
          profile: body.profile ? body.profile : current.profile,
          collections: Array.isArray(body.collections) ? body.collections : current.collections,
          cv: Array.isArray(body.cv) ? body.cv : current.cv,
          inquiries: Array.isArray(body.inquiries) ? body.inquiries : current.inquiries,
          newsletterSubscribers: Array.isArray(body.newsletterSubscribers)
            ? body.newsletterSubscribers
            : current.newsletterSubscribers,
        };
        await writePortfolio(env, updated);
        return jsonResponse({ ok: true }, 200, request);
      }

      // ── INITIAL SEED (ONLY WHEN R2 IS EMPTY) ───────────────────────
      if (method === 'POST' && path === '/api/portfolio/seed') {
        const existing = await readPortfolio(env);
        if (existing) {
          return jsonResponse({ ok: true, alreadySeeded: true }, 200, request);
        }
        const seed = await request.json();
        const cleanBooks = (seed.sketchbooks || []).map((b) => ({
          ...b,
          slug: bookSlug(b),
          locked: false,
          passwordHash: undefined,
        }));
        await writePortfolio(env, { ...seed, sketchbooks: cleanBooks });
        logEvent('info', 'portfolio_seeded', { sketchbooks: cleanBooks.length });
        return jsonResponse({ ok: true, seeded: true }, 201, request);
      }

      // ── INQUIRY & NEWSLETTER APPEND ────────────────────────────────
      if (method === 'POST' && path === '/api/inquiries') {
        const body = await request.json();
        const current = await readPortfolio(env);
        if (!current) return jsonResponse({ error: 'Portfolio not initialized' }, 404, request);
        const record = {
          id: `inq_${crypto.randomUUID().slice(0, 8)}`,
          name: String(body.name || '').slice(0, 120),
          email: String(body.email || '').slice(0, 180),
          sizeOrType: String(body.sizeOrType || '').slice(0, 180),
          message: String(body.message || '').slice(0, 3000),
          createdAt: Date.now(),
        };
        current.inquiries = [record, ...(current.inquiries || [])];
        await writePortfolio(env, current);
        return jsonResponse({ ok: true, inquiry: record }, 201, request);
      }

      if (method === 'POST' && path === '/api/newsletter') {
        const body = await request.json();
        const email = String(body.email || '').trim().toLowerCase();
        if (!email || !email.includes('@')) {
          return jsonResponse({ error: 'Valid email required' }, 400, request);
        }
        const current = await readPortfolio(env);
        if (!current) return jsonResponse({ error: 'Portfolio not initialized' }, 404, request);
        const subs = current.newsletterSubscribers || [];
        if (!subs.includes(email)) {
          current.newsletterSubscribers = [email, ...subs];
          await writePortfolio(env, current);
        }
        return jsonResponse({ ok: true }, 201, request);
      }

      // ── SKETCHBOOK CREATE ──────────────────────────────────────────
      if (method === 'POST' && path === '/api/sketchbooks') {
        const body = await request.json();
        const current = await readPortfolio(env);
        if (!current) return jsonResponse({ error: 'Portfolio not initialized' }, 404, request);

        const baseSlug = slugify(body.slug || body.title || 'sketchbook');
        let slug = baseSlug;
        let suffix = 2;
        const existingSlugs = new Set((current.sketchbooks || []).map((b) => bookSlug(b)));
        while (existingSlugs.has(slug)) {
          slug = `${baseSlug}-${suffix++}`;
        }

        const newBook = {
          id: body.id || `sb_${crypto.randomUUID().slice(0, 8)}`,
          slug,
          title: String(body.title || 'Untitled Sketchbook').slice(0, 160),
          subtitle: String(body.subtitle || `Sketchbook ${new Date().getFullYear()}`).slice(0, 120),
          year: String(body.year || new Date().getFullYear()).slice(0, 12),
          coverUrl: stripTokenFromUrl(String(body.coverUrl || '')),
          coverColor: body.coverColor || '#1f1f1e',
          coverInk: body.coverInk || '#f1f0ea',
          paperNote: body.paperNote || undefined,
          description: body.description || undefined,
          pages: Array.isArray(body.pages)
            ? body.pages.map((p) => ({ ...p, imageUrl: stripTokenFromUrl(p.imageUrl) }))
            : [],
          locked: false,
          createdAt: Date.now(),
        };

        current.sketchbooks = [newBook, ...(current.sketchbooks || [])];
        await writePortfolio(env, current);
        logEvent('info', 'sketchbook_created', { slug });
        return jsonResponse({ ok: true, sketchbook: sanitizeBookForPublic(newBook) }, 201, request);
      }

      // ── SINGLE SKETCHBOOK ROUTES ───────────────────────────────────
      const sbMatch = path.match(/^\/api\/sketchbooks\/([^/]+)(?:\/([^/]+))?$/);
      if (sbMatch) {
        const ref = decodeURIComponent(sbMatch[1]);
        const subAction = sbMatch[2] || '';
        const current = await readPortfolio(env);
        if (!current) return jsonResponse({ error: 'Portfolio not initialized' }, 404, request);

        const book = findBook(current, ref);
        if (!book) return jsonResponse({ error: 'Sketchbook not found' }, 404, request);
        const slug = bookSlug(book);

        // Unlock (verify passcode with PBKDF2 + timingSafeEqual, issue HMAC token)
        if (method === 'POST' && subAction === 'unlock') {
          const lock = await readLock(env, slug);
          if (!lock) {
            return jsonResponse({ ok: true, locked: false, sketchbook: book }, 200, request);
          }
          const body = await request.json();
          const passcode = String(body.passcode || '');
          const derived = await hashPasscode(passcode, hexToBytes(lock.salt));
          const ok = await constantTimeEqualStr(derived, lock.hash);
          if (!ok) {
            logEvent('warn', 'unlock_failed', { slug });
            return jsonResponse({ error: 'Incorrect passcode. Please try again.' }, 401, request);
          }
          const { token, expiresAt } = await createUnlockToken(slug, lock.version, env.TOKEN_SECRET);
          logEvent('info', 'unlock_success', { slug });
          return jsonResponse(
            {
              ok: true,
              token,
              expiresAt,
              sketchbook: attachTokenToBook(book, token, url.origin),
            },
            200,
            request
          );
        }

        // Set lock
        if (method === 'POST' && subAction === 'lock') {
          const body = await request.json();
          const passcode = String(body.passcode || '').trim();
          const hint = String(body.hint || '').trim().slice(0, 120);
          if (passcode.length < 3) {
            return jsonResponse({ error: 'Passcode must be at least 3 characters.' }, 400, request);
          }

          const existingLock = await readLock(env, slug);
          if (existingLock) {
            // Require valid token or current passcode to replace an existing lock
            const currentPass = String(body.currentPasscode || '');
            const token = getTokenFromRequest(request, url);
            const hasToken = await verifyUnlockToken(token, slug, existingLock.version, env.TOKEN_SECRET);
            let hasPass = false;
            if (currentPass) {
              const derived = await hashPasscode(currentPass, hexToBytes(existingLock.salt));
              hasPass = await constantTimeEqualStr(derived, existingLock.hash);
            }
            if (!hasToken && !hasPass) {
              return jsonResponse({ error: 'Current passcode required to update lock.' }, 401, request);
            }
          }

          const salt = new Uint8Array(16);
          crypto.getRandomValues(salt);
          const hash = await hashPasscode(passcode, salt);
          const version = crypto.randomUUID().slice(0, 8);
          await writeLock(env, slug, { salt: bytesToHex(salt), hash, version, updatedAt: Date.now() });

          current.sketchbooks = current.sketchbooks.map((b) =>
            b.id === book.id
              ? { ...b, locked: true, passwordHint: hint || undefined, passwordHash: undefined }
              : b
          );
          await writePortfolio(env, current);
          logEvent('info', 'sketchbook_locked', { slug });
          return jsonResponse({ ok: true, locked: true }, 200, request);
        }

        // Remove lock permanently
        if (method === 'POST' && subAction === 'unlock-remove') {
          const lock = await readLock(env, slug);
          if (!lock) {
            return jsonResponse({ ok: true, locked: false }, 200, request);
          }
          const body = await request.json();
          const passcode = String(body.passcode || '');
          const derived = await hashPasscode(passcode, hexToBytes(lock.salt));
          const ok = await constantTimeEqualStr(derived, lock.hash);
          if (!ok) {
            return jsonResponse({ error: 'Incorrect passcode. Please try again.' }, 401, request);
          }
          await deleteLock(env, slug);
          current.sketchbooks = current.sketchbooks.map((b) =>
            b.id === book.id ? { ...b, locked: false, passwordHint: undefined, passwordHash: undefined } : b
          );
          await writePortfolio(env, current);
          logEvent('info', 'sketchbook_lock_removed', { slug });
          return jsonResponse({ ok: true, locked: false, sketchbook: book }, 200, request);
        }

        // Read single sketchbook (server-side protected)
        if (method === 'GET' && subAction === '') {
          const auth = await authorizeLockedSlug(env, slug, request, url);
          if (auth.locked && !auth.authorized) {
            return jsonResponse(
              {
                error: 'This sketchbook is locked.',
                locked: true,
                sketchbook: sanitizeBookForPublic(book),
              },
              401,
              request,
              { 'X-Lily-Locked': '1' }
            );
          }
          return jsonResponse(
            {
              ok: true,
              sketchbook: auth.locked
                ? attachTokenToBook(book, auth.token, url.origin)
                : sanitizeBookForPublic(book),
            },
            200,
            request
          );
        }

        // Export single sketchbook (server-side protected)
        if (method === 'GET' && subAction === 'export') {
          const auth = await authorizeLockedSlug(env, slug, request, url);
          if (auth.locked && !auth.authorized) {
            return jsonResponse({ error: 'Unlock this sketchbook before saving.' }, 401, request);
          }
          const { passwordHash: _ph, ...clean } = book;
          return jsonResponse(
            {
              type: 'studio-archive-sketchbook',
              version: 1,
              exportedAt: new Date().toISOString(),
              sketchbook: auth.locked ? attachTokenToBook(clean, auth.token, url.origin) : clean,
            },
            200,
            request
          );
        }

        // Update single sketchbook (server-side protected if locked)
        if (method === 'PUT' && subAction === '') {
          const auth = await authorizeLockedSlug(env, slug, request, url);
          if (auth.locked && !auth.authorized) {
            return jsonResponse({ error: 'Unlock this sketchbook before editing.' }, 401, request);
          }
          const patch = await request.json();
          const merged = {
            ...book,
            title: patch.title !== undefined ? String(patch.title).slice(0, 160) : book.title,
            subtitle: patch.subtitle !== undefined ? String(patch.subtitle).slice(0, 120) : book.subtitle,
            year: patch.year !== undefined ? String(patch.year).slice(0, 12) : book.year,
            paperNote: patch.paperNote !== undefined ? patch.paperNote : book.paperNote,
            description: patch.description !== undefined ? patch.description : book.description,
            coverUrl: patch.coverUrl !== undefined ? stripTokenFromUrl(patch.coverUrl) : book.coverUrl,
            coverColor: patch.coverColor !== undefined ? patch.coverColor : book.coverColor,
            coverInk: patch.coverInk !== undefined ? patch.coverInk : book.coverInk,
            coverRotation: patch.coverRotation !== undefined ? patch.coverRotation : book.coverRotation,
            pages: Array.isArray(patch.pages)
              ? patch.pages.map((p) => ({ ...p, imageUrl: stripTokenFromUrl(p.imageUrl) }))
              : book.pages,
            // Lock flags can only change via /lock and /unlock-remove
            locked: Boolean(auth.locked),
            passwordHash: undefined,
          };
          current.sketchbooks = current.sketchbooks.map((b) => (b.id === book.id ? merged : b));
          await writePortfolio(env, current);
          return jsonResponse(
            {
              ok: true,
              sketchbook: auth.locked ? attachTokenToBook(merged, auth.token, url.origin) : merged,
            },
            200,
            request
          );
        }

        // Delete sketchbook (server-side protected if locked)
        if (method === 'DELETE' && subAction === '') {
          const auth = await authorizeLockedSlug(env, slug, request, url);
          if (auth.locked && !auth.authorized) {
            return jsonResponse({ error: 'Unlock this sketchbook before deleting.' }, 401, request);
          }
          current.sketchbooks = current.sketchbooks.filter((b) => b.id !== book.id);
          await writePortfolio(env, current);
          await deleteLock(env, slug);

          // Best-effort cleanup of R2 media files under this sketchbook's prefix
          const listed = await env.LILY_BUCKET.list({ prefix: `${MEDIA_PREFIX}${slug}/` });
          if (listed.objects.length > 0) {
            await env.LILY_BUCKET.delete(listed.objects.map((o) => o.key));
          }
          logEvent('info', 'sketchbook_deleted', { slug });
          return jsonResponse({ ok: true }, 200, request);
        }
      }

      return jsonResponse({ error: 'Not found' }, 404, request);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      logEvent('error', 'unhandled_worker_error', { path, method, error: msg });
      return jsonResponse({ error: 'Internal server error' }, 500, request);
    }
  },
};
