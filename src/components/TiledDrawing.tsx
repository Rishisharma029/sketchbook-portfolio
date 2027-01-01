import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { detailMap, enhance, type Detail } from '../detail';
import { Sparkles } from 'lucide-react';

export function DetailControl({ level, change }: { level: Detail; change: (level: Detail) => void }) {
  return <div className="detail-control" role="group" aria-label="Detail enhancer">
    <Sparkles size={13} aria-hidden="true" /> Detail
    {([0, 1, 2] as const).map(value =>
      <button type="button" key={value} aria-pressed={level === value}
        onClick={() => change(value)}>{['Original', 'Fine', 'Ultra'][value]}</button>)}
  </div>;
}

type DrawingProps = {
  src: string;
  alt: string;
  className: string;
  style: CSSProperties;
  draggable?: boolean;
  detail?: Detail;
};

// Each canvas holds only a small crop of the server-watermarked preview.
export function TiledDrawing({ src, alt, className, style, detail = 1 }: DrawingProps) {
  const level = useRef(detail);
  const repaint = useRef<((strength: Detail) => void) | null>(null);
  useEffect(() => {
    level.current = detail;
    repaint.current?.(detail);
  }, [detail]);
  const target = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const root = target.current;
    if (!root) return;
    const abort = new AbortController();
    const surface = document.createElement('div');
    surface.className = 'tile-surface';
    root.replaceChildren(surface);
    setError(false);
    let observer: ResizeObserver | undefined;
    void (async () => {
      const url = new URL(src, location.href);
      if (url.origin !== location.origin) throw new Error();
      url.searchParams.set('preview', '2');
      const res = await fetch(url, { signal: abort.signal, cache: 'no-store' });
      if (!res.ok || !res.headers.get('Content-Type')?.startsWith('image/')) throw new Error();
      const bitmap = await createImageBitmap(await res.blob());
      try {
        if (abort.signal.aborted) return;
        const { width, height } = bitmap;
        const columns = Math.ceil(width / 96);
        const rows = Math.ceil(height / 96);
        const buffer = document.createElement('canvas');
        buffer.width = width;
        buffer.height = height;
        const source = buffer.getContext('2d');
        if (!source) throw new Error();
        source.drawImage(bitmap, 0, 0);
        const pixels = source.getImageData(0, 0, width, height);
        const raw = pixels.data.slice();
        const map = detailMap(raw, width, height);
        const sizes = (n: number, count: number) => Array.from({length: count},
          (_, i) => Math.round((i+1)*n/count) - Math.round(i*n/count));
        const widths = sizes(width, columns), heights = sizes(height, rows);
        surface.style.gridTemplateColumns = widths.map(w => w+'fr').join(' ');
        surface.style.gridTemplateRows = heights.map(h => h+'fr').join(' ');
        const tiles: Array<{ctx: CanvasRenderingContext2D; x: number; y: number}> = [];
        for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
          const tile = document.createElement('canvas');
          tile.width = widths[x];
          tile.height = heights[y];
          const ctx = tile.getContext('2d');
          if (!ctx) throw new Error();
          tiles.push({ctx, x: Math.round(x * width / columns), y: Math.round(y * height / rows)});
          surface.append(tile);
        }
        buffer.width = 0;
        const paint = (strength: Detail) => {
          pixels.data.set(enhance(raw, map, strength));
          for (const {ctx, x, y} of tiles)
            ctx.putImageData(pixels, -x, -y, x, y, ctx.canvas.width, ctx.canvas.height);
        };
        paint(level.current);
        if (className !== 'collection-preview') repaint.current = paint;
        const layout = () => {
          const scale = (style.objectFit === 'contain' ? Math.min : Math.max)(
            root.clientWidth / width, root.clientHeight / height);
          const [x, y] = String(style.objectPosition || '50% 50%').split(' ').map(parseFloat);
          const w = Math.round(width * scale), h = Math.round(height * scale);
          Object.assign(surface.style, {
            width: w + 'px', height: h + 'px',
            left: Math.round((root.clientWidth - w) * x / 100) + 'px',
            top: Math.round((root.clientHeight - h) * y / 100) + 'px',
          });
        };
        observer = new ResizeObserver(layout);
        observer.observe(root);
        layout();
      } finally { bitmap.close(); }
    })().catch(() => { if (!abort.signal.aborted) setError(true); });
    return () => { repaint.current = null; abort.abort(); observer?.disconnect(); surface.remove(); };
  }, [src, className, style.objectFit, style.objectPosition]);

  return <div role="img" aria-label={alt} className={className + ' tiled-drawing'} style={style}
    onContextMenu={e => e.preventDefault()} onDragStart={e => e.preventDefault()}>
    <div ref={target} />
    {error && <span className="muted">Preview unavailable. Reopen the book to retry.</span>}
  </div>;
}
