import type {
  CommissionInquiry,
  PortfolioData,
  Sketchbook,
  SketchbookPage,
} from './types';
import { getSketchbookSlug } from './db';
import { botCheck } from './turnstile';

// Same-origin when served by the unified Cloudflare Worker
export const API_BASE = '';

function authHeaders(opts: { adminToken?: string } = {}): Record<string, string> {
  const h: Record<string, string> = {};
  if (opts.adminToken) h['X-Admin-Token'] = opts.adminToken;
  return h;
}

async function parseError(res: Response, fallback: string): Promise<string> {
  try {
    const json = (await res.json()) as { error?: string };
    return json?.error || fallback;
  } catch {
    return fallback;
  }
}

export async function adminLoginRemote(passcode: string): Promise<string> {
  const res = await fetch(`${API_BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Turnstile-Token': await botCheck('login') },
    body: JSON.stringify({ passcode }),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(await parseError(res, 'Incorrect admin password.'));
  const data = (await res.json()) as { token: string };
  return data.token;
}

export async function verifyAdminRemote(adminToken: string): Promise<'admin' | 'lily' | null> {
  if (!adminToken) return null;
  const res = await fetch(`${API_BASE}/api/admin/verify`, {
    headers: authHeaders({ adminToken }),
    cache: 'no-store',
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error('Session check unavailable.');
  const { role } = await res.json();
  return role === 'lily' ? 'lily' : 'admin';
}

export async function fetchPortfolioRemote(adminToken?: string): Promise<PortfolioData | null> {
  const res = await fetch(`${API_BASE}/api/index`, { headers: authHeaders({ adminToken }), cache: 'no-store' });
  if (!res.ok) throw new Error(await parseError(res, 'Could not load archive.'));
  const data = (await res.json()) as {
    exists: boolean;
    index: {
      version: number;
      profile: PortfolioData['profile'];
      collections: PortfolioData['collections'];
      cv: PortfolioData['cv'];
      sketchbooks: Array<Omit<Sketchbook, 'pages'> & { pages?: SketchbookPage[] }>;
    } | null;
  };
  if (!data.exists || !data.index) return null;
  return {
    version: data.index.version || 2,
    profile: data.index.profile,
    collections: data.index.collections || [],
    cv: data.index.cv || [],
    sketchbooks: (data.index.sketchbooks || []).map((b) => ({
      ...b,
      pages: b.pages || [],
    })),
    inquiries: [],
    newsletterSubscribers: [],
    visitorMode: true,
  };
}

export async function syncPortfolioMetaRemote(
  data: Pick<PortfolioData, 'profile' | 'collections' | 'cv'>,
  adminToken: string
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/index`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders({ adminToken }) },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not save site changes.'));
}

export async function fetchPrivateInboxRemote(
  adminToken: string
): Promise<{ inquiries: CommissionInquiry[]; subscribers: string[] }> {
  const [inqRes, subRes] = await Promise.all([
    fetch(`${API_BASE}/api/private/inquiries`, {
      headers: authHeaders({ adminToken }),
      cache: 'no-store',
    }),
    fetch(`${API_BASE}/api/private/subscribers`, {
      headers: authHeaders({ adminToken }),
      cache: 'no-store',
    }),
  ]);
  if (!inqRes.ok || !subRes.ok) {
    throw new Error('Could not load private inbox.');
  }
  const inq = (await inqRes.json()) as { inquiries: CommissionInquiry[] };
  const sub = (await subRes.json()) as { subscribers: string[] };
  return { inquiries: inq.inquiries || [], subscribers: sub.subscribers || [] };
}

export async function deleteInquiryRemote(id: string, adminToken: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/private/inquiries/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders({ adminToken }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not delete inquiry.'));
}

export async function deleteSubscriberRemote(email: string, adminToken: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/private/subscribers`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', ...authHeaders({ adminToken }) },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not remove subscriber.'));
}

export async function createSketchbookRemote(
  book: Partial<Sketchbook> & { title: string },
  adminToken: string
): Promise<Sketchbook> {
  const res = await fetch(`${API_BASE}/api/sketchbooks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders({ adminToken }) },
    body: JSON.stringify(book),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not create sketchbook.'));
  const json = (await res.json()) as { sketchbook: Sketchbook };
  return json.sketchbook;
}

export async function fetchSketchbookRemote(
  slug: string,
  opts: { adminToken?: string } = {}
): Promise<Sketchbook> {
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}`, {
    headers: authHeaders(opts),
    cache: 'no-store',
  });
  if (res.status === 403) {
    throw new Error('LOCKED');
  }
  if (!res.ok) throw new Error(await parseError(res, 'Could not open sketchbook.'));
  const json = (await res.json()) as { sketchbook: Sketchbook };
  return json.sketchbook;
}

export async function updateSketchbookRemote(
  book: Sketchbook,
  adminToken: string
): Promise<Sketchbook> {
  const slug = getSketchbookSlug(book);
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders({ adminToken }) },
    body: JSON.stringify(book),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not save sketchbook changes.'));
  const json = (await res.json()) as { sketchbook: Sketchbook };
  return json.sketchbook;
}

export async function deleteSketchbookRemote(
  slug: string,
  adminToken: string
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}`, {
    method: 'DELETE',
    headers: authHeaders({ adminToken }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not delete sketchbook.'));
}

export async function setLockModeRemote(
  slug: string,
  complete: boolean,
  adminToken: string
): Promise<Sketchbook> {
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}/lock`, {
    method: complete ? 'POST' : 'DELETE',
    headers: authHeaders({ adminToken }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not change visibility.'));
  const { sketchbook } = await res.json();
  if (!sketchbook) throw new Error('Refresh Studio to check visibility.');
  return sketchbook;
}

export async function exportSketchbookRemote(
  slug: string,
  title: string,
  opts: { adminToken?: string; premiumPass: string }
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}/export`, {
    headers: { ...authHeaders(opts), 'X-Premium-Pass': opts.premiumPass },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not save this sketchbook.'));
  const payload = await res.json();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  a.href = url;
  a.download = `${safeName || 'sketchbook'}.sketchbook.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function submitInquiryRemote(
  inquiry: Omit<CommissionInquiry, 'id' | 'createdAt'>
): Promise<CommissionInquiry> {
  const res = await fetch(`${API_BASE}/api/inquiries`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Turnstile-Token': await botCheck('inquiries') },
    body: JSON.stringify(inquiry),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not submit inquiry.'));
  const json = (await res.json()) as { inquiry: CommissionInquiry };
  return json.inquiry;
}

export async function subscribeNewsletterRemote(email: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/newsletter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Turnstile-Token': await botCheck('newsletter') },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not subscribe email.'));
}

export function compressImageToBlob(
  file: File,
  maxDimension = 1800,
  quality = 0.86
): Promise<{ blob: Blob; contentType: string; isLandscape: boolean }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error(`Unsupported image: ${file.name}`));
      img.onload = () => {
        let { width, height } = img;
        const scale = Math.min(1, maxDimension / Math.max(width, height));
        width = Math.round(width * scale);
        height = Math.round(height * scale);

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({
            blob: file,
            contentType: file.type || 'image/jpeg',
            isLandscape: img.width > img.height * 1.12,
          });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const targetMime = canvas.toDataURL('image/webp', quality).startsWith('data:image/webp')
          ? 'image/webp'
          : 'image/jpeg';
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve({
                blob: file,
                contentType: file.type || 'image/jpeg',
                isLandscape: width > height * 1.12,
              });
              return;
            }
            resolve({ blob, contentType: targetMime, isLandscape: width > height * 1.12 });
          },
          targetMime,
          quality
        );
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadImageToR2(
  file: File,
  options: {
    kind: 'cover' | 'page' | 'public' | 'artwork';
    slug?: string;
    pageId?: string;
    artist?: string;
    corner?: string;
    adminToken: string;
    maxDimension?: number;
  }
): Promise<{ key: string; url: string; previewUrl: string; isLandscape: boolean; imageId: string }> {
  let blob: Blob, contentType: string, isLandscape: boolean;
  if (options.kind === 'page' || options.kind === 'artwork') {
    if (file.size > 15 * 1024 * 1024) throw new Error('Upload a drawing under 15 MB.');
    const bitmap = await createImageBitmap(file);
    isLandscape = bitmap.width > bitmap.height * 1.12;
    bitmap.close();
    blob = file;
    contentType = file.type;
  } else {
    ({ blob, contentType, isLandscape } = await compressImageToBlob(file, options.maxDimension ?? 1800, 0.86));
  }
  const qs = new URLSearchParams({ kind: options.kind });
  if (options.slug) qs.set('slug', options.slug);
  if (options.pageId) qs.set('pageId', options.pageId);
  if (options.artist) qs.set('artist', options.artist);
  if (options.corner) qs.set('corner', options.corner);

  const res = await fetch(`${API_BASE}/api/upload?${qs.toString()}`, {
    method: 'POST',
    headers: {
      'Content-Type': contentType,
      ...authHeaders({ adminToken: options.adminToken }),
    },
    body: blob,
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not upload image to R2.'));
  const json = (await res.json()) as { key: string; url: string; previewUrl: string; imageId: string };
  return {
    key: json.key,
    imageId: json.imageId,
    url: json.url,
    previewUrl: json.previewUrl || json.url,
    isLandscape,
  };
}

export async function uploadFilesToSketchbookPages(
  files: FileList | File[],
  preferredMode: 'auto' | 'spread' | 'single',
  slug: string,
  adminToken: string,
  signing: import('./components/PageSigning').Signing
): Promise<SketchbookPage[]> {
  const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
  const results: SketchbookPage[] = [];
  for (const file of list) {
    const pageId = `pg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const uploaded = await uploadImageToR2(file, {
      kind: 'page',
      artist: signing.artist,
      corner: signing.corners[results.length],
      slug,
      pageId,
      adminToken,
    });
    const mode =
      preferredMode === 'auto'
        ? uploaded.isLandscape
          ? 'spread'
          : 'single'
        : preferredMode;
    results.push({
      id: pageId,
      imageKey: uploaded.key,
      imageId: uploaded.imageId,
      imageUrl: uploaded.previewUrl,
      mode,
      rotation: 0,
      fit: 'cover',
      scale: 1,
      posX: 50,
      posY: 50,
      caption: file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '),
      createdAt: Date.now(),
    });
  }
  return results;
}
