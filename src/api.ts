import type {
  CommissionInquiry,
  PortfolioData,
  Sketchbook,
  SketchbookPage,
} from './types';
import { getSketchbookSlug } from './db';

export const API_BASE = 'https://lily-sketchbooks.i-rishisharma2007.workers.dev';

function tokenHeaders(token?: string): Record<string, string> {
  return token ? { 'X-Unlock-Token': token } : {};
}

async function parseError(res: Response, fallback: string): Promise<string> {
  try {
    const json = (await res.json()) as { error?: string };
    return json?.error || fallback;
  } catch {
    return fallback;
  }
}

export async function fetchPortfolioRemote(): Promise<PortfolioData | null> {
  const res = await fetch(`${API_BASE}/api/portfolio`, { cache: 'no-store' });
  if (!res.ok) throw new Error(await parseError(res, 'Could not load portfolio.'));
  const data = (await res.json()) as { exists: boolean; portfolio: PortfolioData | null };
  return data.exists && data.portfolio ? data.portfolio : null;
}

export async function syncPortfolioMetaRemote(
  data: Pick<PortfolioData, 'profile' | 'collections' | 'cv' | 'inquiries' | 'newsletterSubscribers'>
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/portfolio/meta`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not save portfolio changes.'));
}

export async function createSketchbookRemote(
  book: Partial<Sketchbook> & { title: string }
): Promise<Sketchbook> {
  const res = await fetch(`${API_BASE}/api/sketchbooks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(book),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not create sketchbook.'));
  const json = (await res.json()) as { sketchbook: Sketchbook };
  return json.sketchbook;
}

export async function fetchSketchbookRemote(
  slug: string,
  token?: string
): Promise<Sketchbook> {
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}`, {
    headers: tokenHeaders(token),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not open sketchbook.'));
  const json = (await res.json()) as { sketchbook: Sketchbook };
  return json.sketchbook;
}

export async function updateSketchbookRemote(
  book: Sketchbook,
  token?: string
): Promise<Sketchbook> {
  const slug = getSketchbookSlug(book);
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...tokenHeaders(token) },
    body: JSON.stringify(book),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not save sketchbook changes.'));
  const json = (await res.json()) as { sketchbook: Sketchbook };
  return json.sketchbook;
}

export async function deleteSketchbookRemote(
  slug: string,
  token?: string
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}`, {
    method: 'DELETE',
    headers: tokenHeaders(token),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not delete sketchbook.'));
}

export async function lockSketchbookRemote(
  slug: string,
  passcode: string,
  hint: string,
  token?: string
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}/lock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...tokenHeaders(token) },
    body: JSON.stringify({ passcode, hint }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not lock sketchbook.'));
}

export async function unlockSketchbookRemote(
  slug: string,
  passcode: string
): Promise<{ token?: string; sketchbook: Sketchbook }> {
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Incorrect passcode. Please try again.'));
  const json = (await res.json()) as { token?: string; sketchbook: Sketchbook };
  return json;
}

export async function removeLockRemote(
  slug: string,
  passcode: string
): Promise<Sketchbook | undefined> {
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}/unlock-remove`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Incorrect passcode. Please try again.'));
  const json = (await res.json()) as { sketchbook?: Sketchbook };
  return json.sketchbook;
}

export async function exportSketchbookRemote(
  slug: string,
  title: string,
  token?: string
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/sketchbooks/${encodeURIComponent(slug)}/export`, {
    headers: tokenHeaders(token),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Unlock this sketchbook before saving.'));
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
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(inquiry),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not submit inquiry.'));
  const json = (await res.json()) as { inquiry: CommissionInquiry };
  return json.inquiry;
}

export async function subscribeNewsletterRemote(email: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/newsletter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Could not subscribe email.'));
}

/**
 * Compresses an image file on a canvas to a clean WebP/JPEG Blob and reports orientation.
 */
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
  options: { scope?: string; kind?: 'cover' | 'page'; token?: string; maxDimension?: number } = {}
): Promise<{ url: string; previewUrl: string; isLandscape: boolean }> {
  const { blob, contentType, isLandscape } = await compressImageToBlob(
    file,
    options.maxDimension ?? 1800,
    0.86
  );
  const scope = options.scope || 'public';
  const kind = options.kind || 'page';
  const res = await fetch(
    `${API_BASE}/api/upload?scope=${encodeURIComponent(scope)}&kind=${encodeURIComponent(kind)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        ...tokenHeaders(options.token),
      },
      body: blob,
    }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Could not upload image to Cloudflare R2.'));
  const json = (await res.json()) as { url: string; previewUrl: string };
  return { url: json.url, previewUrl: json.previewUrl || json.url, isLandscape };
}

export async function uploadFilesToSketchbookPages(
  files: FileList | File[],
  preferredMode: 'auto' | 'spread' | 'single',
  scope: string,
  token?: string
): Promise<SketchbookPage[]> {
  const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
  const results: SketchbookPage[] = [];
  for (const file of list) {
    const uploaded = await uploadImageToR2(file, { scope, kind: 'page', token });
    const mode =
      preferredMode === 'auto'
        ? uploaded.isLandscape
          ? 'spread'
          : 'single'
        : preferredMode;
    results.push({
      id: `pg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      imageUrl: uploaded.previewUrl,
      mode,
      rotation: 0,
      fit: 'cover',
      caption: file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '),
      createdAt: Date.now(),
    });
  }
  return results;
}
