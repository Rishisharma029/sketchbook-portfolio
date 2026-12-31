import type { PortfolioData, Sketchbook, SketchbookPage } from './types';
import { createSeedData } from './seed';

const DB_NAME = 'sketchbook_studio_db';
const DB_VERSION = 1;
const STORE_NAME = 'portfolio';
const STATE_KEY = 'main';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadPortfolio(): Promise<PortfolioData> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(STATE_KEY);
      req.onsuccess = () => {
        if (req.result) {
          const saved = req.result as PortfolioData;
          if ((saved.version || 1) < 2 && saved.profile?.artistName === 'Studio Archive') {
            resolve(createSeedData());
          } else {
            // Normalize legacy leading-slash sample asset paths so subfolder deploys (e.g. GitHub Pages) work
            const fix = (u?: string) => (u && u.startsWith('/samples/') ? `.${u}` : u);
            resolve({
              ...saved,
              profile: { ...saved.profile, aboutPhotoUrl: fix(saved.profile.aboutPhotoUrl) || '' },
              sketchbooks: saved.sketchbooks.map((sb) => ({
                ...sb,
                coverUrl: fix(sb.coverUrl) || '',
                pages: sb.pages.map((p) => ({ ...p, imageUrl: fix(p.imageUrl) || '' })),
              })),
              collections: saved.collections.map((c) => ({
                ...c,
                artworks: c.artworks.map((a) => ({ ...a, imageUrl: fix(a.imageUrl) || '' })),
              })),
            });
          }
        } else {
          resolve(createSeedData());
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return createSeedData();
  }
}

export async function savePortfolio(data: PortfolioData): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(data, STATE_KEY);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function resetPortfolio(): Promise<PortfolioData> {
  const seed = createSeedData();
  await savePortfolio(seed);
  return seed;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'sketchbook';
}

export function getSketchbookSlug(book: Pick<Sketchbook, 'id' | 'slug' | 'title'>): string {
  return book.slug || slugify(book.title) || book.id;
}

export function getSketchbookUrl(book: Pick<Sketchbook, 'id' | 'slug' | 'title'>): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#/sketchbooks/${getSketchbookSlug(book)}`;
}

export function generateId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Compresses & resizes uploaded image files into crisp gallery-quality WebP/JPEG data URLs
 * so even 100+ sketchbook drawings load instantly and fit comfortably inside IndexedDB.
 */
export function processImageFile(
  file: File,
  maxDimension = 1800,
  quality = 0.86
): Promise<{ dataUrl: string; width: number; height: number; isLandscape: boolean }> {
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
            dataUrl: String(reader.result),
            width: img.width,
            height: img.height,
            isLandscape: img.width >= img.height,
          });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const mime = canvas.toDataURL('image/webp', quality).startsWith('data:image/webp')
          ? 'image/webp'
          : 'image/jpeg';
        resolve({
          dataUrl: canvas.toDataURL(mime, quality),
          width,
          height,
          isLandscape: width > height * 1.12,
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export async function filesToSketchbookPages(
  files: FileList | File[],
  preferredMode: 'auto' | 'spread' | 'single' = 'auto'
): Promise<SketchbookPage[]> {
  const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
  const results: SketchbookPage[] = [];
  for (const file of list) {
    const processed = await processImageFile(file);
    const mode =
      preferredMode === 'auto'
        ? processed.isLandscape
          ? 'spread'
          : 'single'
        : preferredMode;
    results.push({
      id: generateId('pg'),
      imageUrl: processed.dataUrl,
      mode,
      rotation: 0,
      caption: file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '),
      createdAt: Date.now(),
    });
  }
  return results;
}

export function exportPortfolioJson(data: PortfolioData): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = data.profile.artistName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  a.href = url;
  a.download = `${slug || 'sketchbook-portfolio'}-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function parseImportedPortfolio(file: File): Promise<PortfolioData> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read backup file.'));
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as PortfolioData;
        if (!parsed || !parsed.profile || !Array.isArray(parsed.sketchbooks)) {
          throw new Error('This file does not look like a valid portfolio backup.');
        }
        resolve(parsed);
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Invalid JSON backup file.'));
      }
    };
    reader.readAsText(file);
  });
}

export function exportSingleSketchbookJson(book: Sketchbook): void {
  const payload = {
    type: 'studio-archive-sketchbook',
    version: 1,
    exportedAt: new Date().toISOString(),
    sketchbook: book,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = book.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  a.href = url;
  a.download = `${slug || 'sketchbook'}.sketchbook.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function parseImportedSketchbook(file: File): Promise<Sketchbook> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read sketchbook file.'));
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as {
          type?: string;
          sketchbook?: Sketchbook;
        } & Partial<Sketchbook>;
        const candidate = parsed?.sketchbook ?? parsed;
        if (!candidate || typeof candidate.title !== 'string' || !Array.isArray(candidate.pages)) {
          throw new Error('This file is not a valid saved sketchbook.');
        }
        resolve({
          ...(candidate as Sketchbook),
          id: generateId('sb'),
          createdAt: Date.now(),
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Invalid sketchbook file.'));
      }
    };
    reader.readAsText(file);
  });
}

/**
 * Computes a SHA-256 hash of a sketchbook passcode using Web Crypto so plaintext
 * passwords are never persisted in browser storage or exported backups.
 */
export async function hashPasscode(passcode: string): Promise<string> {
  const normalized = `studio-archive-sb-lock::${passcode}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(normalized);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Minimal deterministic fallback if crypto.subtle is unavailable on insecure origin
  let h = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16)}`;
}
