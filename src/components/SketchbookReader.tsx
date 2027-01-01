import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Maximize2,
  Minimize2,
  Plus,
  LayoutGrid,
  X,
  Trash2,
  ChevronLeft,
  ChevronRight,
  BookOpen,
  FileImage,
  Info,
  Volume2,
  VolumeX,
  Link2,
  GripVertical,
  Crown,
  Lock,
  Settings,
  SlidersHorizontal,
  RotateCcw,
  Sun,
  Moon,
} from 'lucide-react';
import type { Sketchbook, SketchbookPage, PageMode } from '../types';
import { getSketchbookSlug, getSketchbookUrl } from '../db';
import { uploadFilesToSketchbookPages } from '../api';
import { PageSigning, type Signing } from './PageSigning';
import { playPageFlipSound } from '../sound';
import { DetailControl, TiledDrawing } from './TiledDrawing';
import type { Detail } from '../detail';
import { Offers } from './Offers';
import { Feedback } from './Feedback';
import { BookCover } from './BookCover';

interface SketchbookReaderProps {
  sketchbook: Sketchbook;
  adminToken?: string;
  visitorMode: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onClose: () => void;
  onSaveSketchbook: () => void;
  onLockAction: () => void;
  onSettings: () => void;
  paused: boolean;
  fromStudio: boolean;
  onUpdateSketchbook: (updated: Sketchbook) => void;
  onNotify: (msg: string) => void;
}

type SpreadSlot =
  | { kind: 'cover' }
  | { kind: 'spread'; page: SketchbookPage; startNum: number; endNum: number; index: number }
  | {
      kind: 'pair';
      left: SketchbookPage;
      right?: SketchbookPage;
      startNum: number;
      endNum: number;
      leftIndex: number;
      rightIndex?: number;
    }
  | { kind: 'empty' };

function buildSpreads(pages: SketchbookPage[]): { spreads: SpreadSlot[]; totalPages: number } {
  if (pages.length === 0) {
    return { spreads: [{ kind: 'cover' }, { kind: 'empty' }], totalPages: 0 };
  }

  const spreads: SpreadSlot[] = [{ kind: 'cover' }];
  let pageCursor = 1;
  let i = 0;

  while (i < pages.length) {
    const p = pages[i];
    if (p.mode === 'spread') {
      spreads.push({
        kind: 'spread',
        page: p,
        startNum: pageCursor,
        endNum: pageCursor + 1,
        index: i,
      });
      pageCursor += 2;
      i += 1;
    } else {
      const next = pages[i + 1];
      if (next && next.mode === 'single') {
        spreads.push({
          kind: 'pair',
          left: p,
          right: next,
          startNum: pageCursor,
          endNum: pageCursor + 1,
          leftIndex: i,
          rightIndex: i + 1,
        });
        pageCursor += 2;
        i += 2;
      } else {
        spreads.push({
          kind: 'pair',
          left: p,
          right: undefined,
          startNum: pageCursor,
          endNum: pageCursor + 1,
          leftIndex: i,
        });
        pageCursor += 1;
        i += 1;
      }
    }
  }

  return { spreads, totalPages: pageCursor - 1 };
}

export const SketchbookReader: React.FC<SketchbookReaderProps> = ({
  sketchbook,
  adminToken,
  visitorMode,
  theme,
  onToggleTheme,
  onClose,
  onSaveSketchbook,
  onLockAction,
  onSettings,
  paused,
  fromStudio,
  onUpdateSketchbook,
  onNotify,
}) => {
  const { spreads, totalPages } = useMemo(() => buildSpreads(sketchbook.pages), [sketchbook.pages]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [flipDir, setFlipDir] = useState<'next' | 'prev' | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [detail, setDetail] = useState<Detail>(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const [showOverview, setShowOverview] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [showAdjust, setShowAdjust] = useState(false);
  const [adjustSide, setAdjustSide] = useState<'left' | 'right'>('left');
  const [soundOn, setSoundOn] = useState(() => {
    try {
      return localStorage.getItem('sketchbook_sound') !== 'off';
    } catch {
      return true;
    }
  });
  const [localRotations, setLocalRotations] = useState<Record<string, number>>({});
  const [dragHover, setDragHover] = useState(false);
  const [uploadMode, setUploadMode] = useState<'auto' | PageMode>('auto');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pointerStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    if (currentIdx >= spreads.length) {
      setCurrentIdx(Math.max(0, spreads.length - 1));
    }
  }, [spreads.length, currentIdx]);

  useEffect(() => {
    setPan({ x: 0, y: 0 });
    setAdjustSide('left');
  }, [currentIdx, zoomed]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const toggleSound = () => {
    setSoundOn((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('sketchbook_sound', next ? 'on' : 'off');
      } catch {
        // ignore storage restrictions
      }
      if (next) playPageFlipSound('next');
      return next;
    });
  };

  const goNext = () => {
    if (currentIdx >= spreads.length - 1 || flipDir) return;
    if (soundOn) playPageFlipSound('next');
    setZoomed(false);
    setFlipDir('next');
    window.setTimeout(() => {
      setCurrentIdx((idx) => Math.min(spreads.length - 1, idx + 1));
    }, 185);
    window.setTimeout(() => setFlipDir(null), 470);
  };

  const goPrev = () => {
    if (currentIdx <= 0 || flipDir) return;
    if (soundOn) playPageFlipSound('prev');
    setZoomed(false);
    setFlipDir('prev');
    window.setTimeout(() => {
      setCurrentIdx((idx) => Math.max(0, idx - 1));
    }, 185);
    window.setTimeout(() => setFlipDir(null), 470);
  };

  const rotateCurrent = () => {
    const slot = spreads[currentIdx];
    if (!slot || slot.kind === 'empty') return;

    // Public visitors can rotate locally without mutating the server
    if (visitorMode || !adminToken) {
      if (slot.kind === 'cover') {
        setLocalRotations((prev) => ({
          ...prev,
          __cover__: ((prev.__cover__ ?? sketchbook.coverRotation ?? 0) + 90) % 360,
        }));
        return;
      }
      setLocalRotations((prev) => {
        const next = { ...prev };
        if (slot.kind === 'spread') {
          next[slot.page.id] = ((prev[slot.page.id] ?? slot.page.rotation ?? 0) + 90) % 360;
        } else if (slot.kind === 'pair') {
          next[slot.left.id] = ((prev[slot.left.id] ?? slot.left.rotation ?? 0) + 90) % 360;
          if (slot.right) {
            next[slot.right.id] = ((prev[slot.right.id] ?? slot.right.rotation ?? 0) + 90) % 360;
          }
        }
        return next;
      });
      return;
    }

    if (slot.kind === 'cover') {
      onUpdateSketchbook({
        ...sketchbook,
        coverRotation: ((sketchbook.coverRotation || 0) + 90) % 360,
      });
      return;
    }

    const updatedPages = sketchbook.pages.map((p) => {
      if (slot.kind === 'spread' && p.id === slot.page.id) {
        return { ...p, rotation: (p.rotation + 90) % 360 };
      }
      if (slot.kind === 'pair' && (p.id === slot.left.id || p.id === slot.right?.id)) {
        return { ...p, rotation: (p.rotation + 90) % 360 };
      }
      return p;
    });
    onUpdateSketchbook({ ...sketchbook, pages: updatedPages });
  };

  const copyShareLink = async () => {
    const url = getSketchbookUrl(sketchbook);
    try {
      await navigator.clipboard.writeText(url);
      onNotify(`Direct link copied: ${url}`);
    } catch {
      onNotify(url);
    }
  };

  useEffect(() => {
    if (offerOpen) {
      const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setOfferOpen(false); };
      window.addEventListener('keydown', escape);
      return () => window.removeEventListener('keydown', escape);
    }
    if (paused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (showAdjust) setShowAdjust(false);
        else if (showInfo) setShowInfo(false);
        else if (showOverview) setShowOverview(false);
        else if (zoomed) setZoomed(false);
        else onClose();
      } else if (e.key === 'ArrowRight') {
        goNext();
      } else if (e.key === 'ArrowLeft') {
        goPrev();
      } else if (e.key.toLowerCase() === 'r') {
        rotateCurrent();
      } else if (e.key.toLowerCase() === 'i') {
        setShowInfo((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const [pending, setPending] = useState<File[]>([]);
  const handleUploadFiles = (files: FileList) => {
    if (!visitorMode) setPending(Array.from(files).filter(f => f.type.startsWith('image/')));
  };
  const signAndUpload = async (signing: Signing) => {
    const files = pending;
    setPending([]);
    if (visitorMode || !adminToken) {
      onNotify('Sign in to Studio to upload drawings.');
      return;
    }
    try {
      onNotify('Uploading drawing(s) to R2…');
      const added = await uploadFilesToSketchbookPages(
        files,
        uploadMode,
        getSketchbookSlug(sketchbook),
        adminToken, signing
      );
      if (added.length === 0) {
        onNotify('Please select image files (PNG, JPG, or WebP).');
        return;
      }
      const nextPages = [...sketchbook.pages, ...added];
      onUpdateSketchbook({ ...sketchbook, pages: nextPages });
      onNotify(`Uploaded ${added.length} drawing${added.length === 1 ? '' : 's'} — live everywhere.`);
      if (currentIdx === 0 || spreads[currentIdx]?.kind === 'empty') {
        const nextBuilt = buildSpreads(nextPages);
        setCurrentIdx(Math.max(1, nextBuilt.spreads.length - 1));
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not upload image.');
    }
  };

  const rotatePageById = (pageId: string) => {
    onUpdateSketchbook({
      ...sketchbook,
      pages: sketchbook.pages.map((p) =>
        p.id === pageId ? { ...p, rotation: (p.rotation + 90) % 360 } : p
      ),
    });
  };

  const updatePageCaption = (pageId: string, caption: string) => {
    onUpdateSketchbook({
      ...sketchbook,
      pages: sketchbook.pages.map((p) => (p.id === pageId ? { ...p, caption } : p)),
    });
  };

  const togglePageMode = (pageId: string) => {
    onUpdateSketchbook({
      ...sketchbook,
      pages: sketchbook.pages.map((p) =>
        p.id === pageId ? { ...p, mode: p.mode === 'spread' ? 'single' : 'spread' } : p
      ),
    });
  };

  const deletePage = (pageId: string) => {
    onUpdateSketchbook({
      ...sketchbook,
      pages: sketchbook.pages.filter((p) => p.id !== pageId),
    });
    onNotify('Page removed.');
  };

  const movePage = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= sketchbook.pages.length || fromIndex === toIndex) return;
    const copy = [...sketchbook.pages];
    const [item] = copy.splice(fromIndex, 1);
    copy.splice(toIndex, 0, item);
    onUpdateSketchbook({ ...sketchbook, pages: copy });
  };

  const slot = spreads[currentIdx] || spreads[0];
  const labelText =
    slot.kind === 'cover'
      ? 'Cover'
      : slot.kind === 'empty'
        ? '0 / 0'
        : slot.kind === 'pair' && !slot.right
          ? `${slot.startNum} / ${totalPages}`
          : `${slot.startNum}–${slot.endNum} / ${totalPages}`;

  // Dynamic physical paper stack thickness left vs right
  const maxStack = 10;
  const progressRatio = spreads.length > 1 ? currentIdx / (spreads.length - 1) : 0;
  const leftStackPx = slot.kind === 'cover' ? 0 : Math.max(2, Math.round(progressRatio * maxStack));
  const rightStackPx =
    slot.kind === 'cover' ? 0 : Math.max(2, Math.round((1 - progressRatio) * maxStack));

  const currentCaption =
    slot.kind === 'spread'
      ? slot.page.caption
      : slot.kind === 'pair'
        ? [slot.left.caption, slot.right?.caption].filter(Boolean).join(' · ')
        : undefined;
  const currentDate =
    slot.kind === 'spread'
      ? slot.page.date
      : slot.kind === 'pair'
        ? slot.left.date || slot.right?.date
        : undefined;

  const updatePageStyle = (
    pageId: string,
    patch: Partial<Pick<SketchbookPage, 'fit' | 'scale' | 'posX' | 'posY'>>
  ) => {
    onUpdateSketchbook({
      ...sketchbook,
      pages: sketchbook.pages.map((p) => (p.id === pageId ? { ...p, ...patch } : p)),
    });
  };

  const applyFitToAllPages = (fit: 'cover' | 'contain') => {
    onUpdateSketchbook({
      ...sketchbook,
      pages: sketchbook.pages.map((p) => ({ ...p, fit })),
    });
    onNotify(
      fit === 'cover'
        ? 'All pages set to uniform full-page fill.'
        : 'All pages set to show full uncropped image.'
    );
  };

  const getPageImageStyle = (page: SketchbookPage): React.CSSProperties => {
    const deg = localRotations[page.id] ?? page.rotation ?? 0;
    const isSideways = deg % 180 !== 0;
    const fit = page.fit || 'cover';
    const userScale = page.scale ?? 1;
    const effectiveScale =
      isSideways && fit === 'cover' ? userScale * 1.42 : isSideways ? userScale * 0.78 : userScale;
    const posX = page.posX ?? 50;
    const posY = page.posY ?? 50;
    return {
      objectFit: fit,
      objectPosition: `${posX}% ${posY}%`,
      transform: `rotate(${deg}deg) scale(${effectiveScale})`,
    };
  };

  const rotationStyle = (deg = 0): React.CSSProperties => {
    if (!deg) return {};
    const isSideways = deg % 180 !== 0;
    return {
      transform: `rotate(${deg}deg) ${isSideways ? 'scale(0.76)' : ''}`,
      objectFit: 'contain',
    };
  };

  const openFilePicker = () => fileInputRef.current?.click();

  return (
    <div
      className={`reader ${dragHover ? 'reader--drop-active' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${sketchbook.title} sketchbook reader`}
      onDragOver={(e) => {
        if (visitorMode) return;
        e.preventDefault();
        setDragHover(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragHover(false);
      }}
      onDrop={(e) => {
        if (visitorMode) return;
        e.preventDefault();
        setDragHover(false);
        if (e.dataTransfer.files.length > 0) {
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUploadFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Top Bar */}
      {!visitorMode && pending.length > 0 && <PageSigning files={pending}
        artist={sketchbook.artistUsername || '@studio.archive'} cancel={() => setPending([])}
        submit={signAndUpload} />}
      <header className="reader-top">
        <div className="reader-meta">
          <span className="reader-meta__title">{sketchbook.title}</span>
          <span className="reader-meta__sub">· {sketchbook.subtitle}</span>
        </div>

        <div className="reader-actions">
          {!visitorMode && (
            <button type="button" className="reader-text-btn reader-settings" onClick={onSettings}
              title="Cover, colours, details, visibility and pages" aria-label="Sketchbook settings">
              <Settings size={15} strokeWidth={1.6} />
              <span>Settings</span>
            </button>
          )}
          <button
            type="button"
            className={`reader-text-btn ${showInfo ? 'reader-text-btn--active' : ''}`}
            onClick={() => setShowInfo((v) => !v)}
            title="Sketchbook details (I)"
          >
            <Info size={14} strokeWidth={1.5} />
            <span className="hide-mobile">Details</span>
          </button>
          <button
            type="button"
            className="reader-text-btn"
            onClick={onSaveSketchbook}
            title="Save with Premium" aria-label="Save with Premium"
          >
            <Crown size={14} strokeWidth={1.5} />
            <span className="hide-mobile">Save</span>
          </button>
          {!visitorMode && (
            <button
              type="button"
              className="reader-text-btn"
              onClick={onLockAction}
              title={sketchbook.locked ? 'Switch to Partial lock' : 'Switch to Complete lock'}
            >
              <Lock size={13} strokeWidth={1.5} />
              <span className="hide-mobile">{sketchbook.locked ? 'Make public' : 'Make private'}</span>
            </button>
          )}
          <button
            type="button"
            className="reader-text-btn"
            onClick={() => void copyShareLink()}
            title="Copy direct link"
          >
            <Link2 size={14} strokeWidth={1.5} />
            <span className="hide-mobile">Share</span>
          </button>
          {!visitorMode && (
            <>
              <button
                type="button"
                className="reader-text-btn"
                onClick={openFilePicker}
                title="Upload drawings into this sketchbook"
              >
                <Plus size={14} strokeWidth={1.6} />
                <span>Add pages</span>
              </button>
              <button
                type="button"
                className={`reader-text-btn ${showOverview ? 'reader-text-btn--active' : ''}`}
                onClick={() => setShowOverview((v) => !v)}
                title="Manage & reorder pages"
              >
                <LayoutGrid size={14} strokeWidth={1.5} />
                <span className="hide-mobile">Pages ({sketchbook.pages.length})</span>
              </button>
            </>
          )}
          <button
            type="button"
            className="reader-text-btn"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun size={14} strokeWidth={1.5} /> : <Moon size={14} strokeWidth={1.5} />}
          </button>
          <button type="button" className="reader-text-btn" onClick={onClose}>
            <span>{fromStudio ? 'Books' : 'Close'}</span>
          </button>
        </div>
      </header>

      {visitorMode && !sketchbook.locked && !zoomed && (
        <div className="offer-strip">
          {sketchbook.purchasePrice && <span>Book from ₹{sketchbook.purchasePrice.toLocaleString('en-IN')}</span>}
          {sketchbook.savePrice && <span>Download from ₹{sketchbook.savePrice.toLocaleString('en-IN')}</span>}
          <button className="quiet-pill" onClick={() => setOfferOpen(true)}>Make an offer</button>
        </div>
      )}
      {offerOpen && visitorMode && !sketchbook.locked && (
        <Offers book={sketchbook} onClose={() => setOfferOpen(false)} />
      )}

      {/* Main Book Stage */}
      <div
        onContextMenu={e => e.preventDefault()}
        onDragStart={e => e.preventDefault()}
        className={`reader-stage ${visitorMode ? 'protected-art' : ''} ${zoomed ? 'reader-stage--zoomed' : ''} ${
          isPanning ? 'reader-stage--panning' : ''
        }`}
        onDoubleClick={() => {
          if (slot.kind !== 'empty') setZoomed((z) => !z);
        }}
        onPointerDown={(e) => {
          if (e.target instanceof HTMLButtonElement && e.target.classList.contains('empty-page-slot')) {
            return;
          }
          pointerStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
          if (zoomed) setIsPanning(true);
        }}
        onPointerMove={(e) => {
          if (!pointerStart.current || !zoomed) return;
          const dx = e.clientX - pointerStart.current.x;
          const dy = e.clientY - pointerStart.current.y;
          setPan({ x: pointerStart.current.panX + dx, y: pointerStart.current.panY + dy });
        }}
        onPointerUp={(e) => {
          if (!pointerStart.current) return;
          const dx = e.clientX - pointerStart.current.x;
          const dy = e.clientY - pointerStart.current.y;
          pointerStart.current = null;
          setIsPanning(false);
          if (!zoomed && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) {
            if (dx < 0) goNext();
            else goPrev();
          }
        }}
        onPointerLeave={() => {
          pointerStart.current = null;
          setIsPanning(false);
        }}
      >
        <div
          className={`book-viewport ${
            slot.kind === 'cover' ? 'book-viewport--cover' : 'book-viewport--spread'
          } ${zoomed ? 'book-viewport--zoomed' : ''}`}
          style={
            zoomed
              ? { transform: `translate(${pan.x}px, ${pan.y}px) scale(1.62)` }
              : undefined
          }
        >
          {visitorMode && slot.kind === 'cover' && (
            <div className="art-mark" aria-hidden="true">
              {[0, 1, 2].map(i => <span key={i}>© {sketchbook.title}</span>)}
            </div>
          )}
          {/* Left & Right dynamic paper-stack edges */}
          {slot.kind !== 'cover' && slot.kind !== 'empty' && (
            <>
              <div
                className="paper-stack paper-stack--left"
                style={{ width: `${leftStackPx}px`, left: `-${leftStackPx}px` }}
                aria-hidden="true"
              />
              <div
                className="paper-stack paper-stack--right"
                style={{ width: `${rightStackPx}px`, right: `-${rightStackPx}px` }}
                aria-hidden="true"
              />
            </>
          )}

          {/* Previous / Next Click Zones (disabled when zoomed so user can drag-pan) */}
          {!zoomed && currentIdx > 0 && (
            <button
              type="button"
              className="book-hotspot book-hotspot--left"
              onClick={goPrev}
              aria-label="Previous page"
            />
          )}
          {!zoomed && currentIdx < spreads.length - 1 && (
            <button
              type="button"
              className="book-hotspot book-hotspot--right"
              onClick={goNext}
              aria-label="Next page"
            />
          )}

          {/* COVER */}
          {slot.kind === 'cover' && (
            <div className="book-cover-sheet" style={fromStudio ? { viewTransitionName: 'studio-cover' } : undefined} onClick={() => !zoomed && goNext()}>
              <div className="cover-thickness" aria-hidden="true" />
              <BookCover
                sketchbook={sketchbook}
                className="book-cover-img"
                style={
                  (localRotations.__cover__ ?? sketchbook.coverRotation)
                    ? rotationStyle(localRotations.__cover__ ?? sketchbook.coverRotation)
                    : undefined
                }
              />
              {currentIdx < spreads.length - 1 && (
                <div className="corner-peel corner-peel--cover" aria-hidden="true" />
              )}
            </div>
          )}

          {/* EMPTY SKETCHBOOK */}
          {slot.kind === 'empty' && (
            <div className="book-open-sheet book-open-sheet--empty">
              <div className="book-gutter" aria-hidden="true" />
              <button
                type="button"
                className="empty-page-slot"
                onClick={openFilePicker}
                disabled={visitorMode}
              >
                {visitorMode ? (
                  <span className="muted">No drawings added yet.</span>
                ) : (
                  <>
                    <Plus size={20} strokeWidth={1.4} />
                    <span>Click or drop drawings onto this page</span>
                    <span className="empty-page-slot__sub">
                      Single pages pair automatically · Wide scans open as full spreads
                    </span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* FULL DOUBLE-PAGE SPREAD */}
          {slot.kind === 'spread' && (
            <div className="book-open-sheet">
              <TiledDrawing
                detail={detail}
                src={slot.page.imageUrl}
                alt={slot.page.caption || `${sketchbook.title} pages ${slot.startNum}–${slot.endNum}`}
                className="book-spread-img"
                style={getPageImageStyle(slot.page)}
                draggable={false}
              />
              <div className="book-paper-grain" aria-hidden="true" />
              <div className="book-gutter" aria-hidden="true" />
              {currentIdx < spreads.length - 1 && (
                <div className="corner-peel corner-peel--right" aria-hidden="true" />
              )}
              {currentIdx > 0 && (
                <div className="corner-peel corner-peel--left" aria-hidden="true" />
              )}
            </div>
          )}

          {/* PAIRED SINGLE PAGES */}
          {slot.kind === 'pair' && (
            <div className="book-open-sheet book-open-sheet--pair">
              <div className="book-half book-half--left">
                <TiledDrawing
                  detail={detail}
                  src={slot.left.imageUrl}
                  alt={slot.left.caption || `Page ${slot.startNum}`}
                  className="book-single-img"
                  style={getPageImageStyle(slot.left)}
                  draggable={false}
                />
              </div>
              <div className="book-half book-half--right">
                {slot.right ? (
                  <TiledDrawing
                    detail={detail}
                    src={slot.right.imageUrl}
                    alt={slot.right.caption || `Page ${slot.endNum}`}
                    className="book-single-img"
                    style={getPageImageStyle(slot.right)}
                    draggable={false}
                  />
                ) : !visitorMode ? (
                  <button
                    type="button"
                    className="empty-page-slot empty-page-slot--half"
                    onClick={openFilePicker}
                  >
                    <Plus size={18} strokeWidth={1.4} />
                    <span>Add right page</span>
                  </button>
                ) : (
                  <div className="book-blank-page" />
                )}
              </div>
              <div className="book-paper-grain" aria-hidden="true" />
              <div className="book-gutter" aria-hidden="true" />
              {currentIdx < spreads.length - 1 && (
                <div className="corner-peel corner-peel--right" aria-hidden="true" />
              )}
              {currentIdx > 0 && (
                <div className="corner-peel corner-peel--left" aria-hidden="true" />
              )}
            </div>
          )}

          {/* Animated Curved Flipping Sheet Overlay */}
          {flipDir && <div className={`page-turn-fx page-turn-fx--${flipDir}`} aria-hidden="true" />}
        </div>

        {/* Quiet Floating Info Popover */}
        {showInfo && (
          <div className="reader-info-card" role="region" aria-label="Sketchbook details">
            <div className="row-between">
              <strong className="reader-info-card__title">{sketchbook.title}</strong>
              <button
                type="button"
                className="icon-btn icon-btn--xs"
                onClick={() => setShowInfo(false)}
                aria-label="Close details"
              >
                <X size={13} />
              </button>
            </div>
            {sketchbook.description && (
              <p className="small-copy muted">{sketchbook.description}</p>
            )}
            {sketchbook.paperNote && (
              <p className="small-copy">{sketchbook.paperNote}</p>
            )}
            {(currentCaption || currentDate) && (
              <div className="reader-info-card__spread">
                <span className="meta-label">Current spread</span>
                {currentCaption && <div className="small-copy">{currentCaption}</div>}
                {currentDate && <div className="small-copy muted">{currentDate}</div>}
              </div>
            )}
            <div className="registry-info">
              {sketchbook.accountId && <>Studio account<code>{sketchbook.accountId}</code></>}
              {(slot.kind === 'spread' ? [slot.page.imageId] : slot.kind === 'pair'
                ? [slot.left.imageId, slot.right?.imageId] : [sketchbook.coverImageId]).map((id,i) => id &&
                <div key={i}>{slot.kind === 'pair' ? (i ? 'Right' : 'Left') : ''} Image ID
                  <code>{sketchbook.locked ? id : <a href={'/verify/' + id} target="_blank" rel="noopener">{id}</a>}</code>
                </div>)}
              {sketchbook.platformId && <>Platform ID<code>{sketchbook.platformId}</code></>}
            </div>
            <div className="reader-info-card__keys">
              ← → Flip &nbsp;·&nbsp; R Rotate &nbsp;·&nbsp; Double-click Zoom &nbsp;·&nbsp; Esc Close
            </div>
          </div>
        )}

        {dragHover && !visitorMode && (
          <div className="reader-drop-banner">Drop drawings to add to this sketchbook</div>
        )}

        {/* Minimal Page Adjust Popover */}
        {!visitorMode && showAdjust && (slot.kind === 'spread' || slot.kind === 'pair') && (() => {
          const targetPage =
            slot.kind === 'spread'
              ? slot.page
              : adjustSide === 'right' && slot.right
                ? slot.right
                : slot.left;
          const activeFit = targetPage.fit || 'cover';
          const activeScale = targetPage.scale ?? 1;
          const activePosX = targetPage.posX ?? 50;
          const activePosY = targetPage.posY ?? 50;

          return (
            <div className="adjust-panel" role="region" aria-label="Adjust page fit and alignment">
              <div className="row-between">
                <strong className="adjust-panel__title">Page adjust</strong>
                <button
                  type="button"
                  className="icon-btn icon-btn--xs"
                  onClick={() => setShowAdjust(false)}
                  aria-label="Close page adjust"
                >
                  <X size={13} />
                </button>
              </div>

              {slot.kind === 'pair' && slot.right && (
                <div className="segmented">
                  <button
                    type="button"
                    className={adjustSide === 'left' ? 'active' : ''}
                    onClick={() => setAdjustSide('left')}
                  >
                    Left page
                  </button>
                  <button
                    type="button"
                    className={adjustSide === 'right' ? 'active' : ''}
                    onClick={() => setAdjustSide('right')}
                  >
                    Right page
                  </button>
                </div>
              )}

              <div className="field">
                <span className="field__label">Framing</span>
                <div className="segmented">
                  <button
                    type="button"
                    className={activeFit === 'cover' ? 'active' : ''}
                    onClick={() => updatePageStyle(targetPage.id, { fit: 'cover' })}
                  >
                    Fill page (equal)
                  </button>
                  <button
                    type="button"
                    className={activeFit === 'contain' ? 'active' : ''}
                    onClick={() => updatePageStyle(targetPage.id, { fit: 'contain' })}
                  >
                    Full image
                  </button>
                </div>
              </div>

              <label className="field">
                <div className="row-between">
                  <span className="field__label">Scale / zoom</span>
                  <span className="small-copy muted">{Math.round(activeScale * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={2.2}
                  step={0.02}
                  value={activeScale}
                  className="range-slider"
                  onChange={(e) =>
                    updatePageStyle(targetPage.id, { scale: Number(e.target.value) })
                  }
                />
              </label>

              <label className="field">
                <div className="row-between">
                  <span className="field__label">Horizontal position</span>
                  <span className="small-copy muted">{activePosX}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={activePosX}
                  className="range-slider"
                  onChange={(e) =>
                    updatePageStyle(targetPage.id, { posX: Number(e.target.value) })
                  }
                />
              </label>

              <label className="field">
                <div className="row-between">
                  <span className="field__label">Vertical position</span>
                  <span className="small-copy muted">{activePosY}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={activePosY}
                  className="range-slider"
                  onChange={(e) =>
                    updatePageStyle(targetPage.id, { posY: Number(e.target.value) })
                  }
                />
              </label>

              <div className="adjust-panel__footer">
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() =>
                    updatePageStyle(targetPage.id, {
                      fit: 'cover',
                      scale: 1,
                      posX: 50,
                      posY: 50,
                    })
                  }
                >
                  <RotateCcw size={10} />
                  Reset
                </button>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => applyFitToAllPages(activeFit)}
                >
                  Apply framing to all
                </button>
              </div>
            </div>
          );
        })()}
      </div>

      {!zoomed && !showOverview && !showAdjust && !showInfo && !paused && (
        <Feedback
          key={JSON.stringify(slot.kind === 'spread' ? [slot.page.id] : slot.kind === 'pair' ? [slot.left.id, slot.right?.id] : [])}
          slug={getSketchbookSlug(sketchbook)}
          token={adminToken}
          drawings={slot.kind === 'spread'
            ? [{ id: slot.page.id, label: 'This sketch' }]
            : slot.kind === 'pair'
              ? [{ id: slot.left.id, label: slot.right ? 'Left sketch' : 'This sketch' },
                ...(slot.right ? [{ id: slot.right.id, label: 'Right sketch' }] : [])]
              : []}
        />
      )}

      {/* Bottom Controls — matching the video rhythm + tactile audio */}
      <footer className="reader-bottom">
        {(slot.kind === 'spread' || slot.kind === 'pair') &&
          <DetailControl level={detail} change={setDetail} />}
        <div className="reader-bottom__group">
          <button
            type="button"
            className="reader-ctrl-btn"
            onClick={goPrev}
            disabled={currentIdx <= 0}
            aria-label="Previous page"
          >
            <ArrowLeft size={14} strokeWidth={1.5} />
          </button>

          <span className="reader-counter">{labelText}</span>

          <button
            type="button"
            className="reader-ctrl-btn"
            onClick={rotateCurrent}
            title="Rotate 90° (R)"
            aria-label="Rotate page 90 degrees"
            disabled={slot.kind === 'empty'}
          >
            <RotateCw size={13} strokeWidth={1.5} />
          </button>

          {!visitorMode && (
            <button
              type="button"
              className={`reader-ctrl-btn ${showAdjust ? 'reader-ctrl-btn--active' : ''}`}
              onClick={() => setShowAdjust((v) => !v)}
              title="Adjust page size, crop, and alignment"
              aria-label="Adjust page framing"
              disabled={slot.kind === 'empty' || slot.kind === 'cover'}
            >
              <SlidersHorizontal size={13} strokeWidth={1.5} />
            </button>
          )}

          <button
            type="button"
            className="reader-ctrl-btn"
            onClick={() => setZoomed((z) => !z)}
            title={zoomed ? 'Fit to view' : 'Zoom in (or double-click)'}
            aria-label={zoomed ? 'Fit to view' : 'Zoom in'}
            disabled={slot.kind === 'empty'}
          >
            {zoomed ? (
              <Minimize2 size={13} strokeWidth={1.5} />
            ) : (
              <Maximize2 size={13} strokeWidth={1.5} />
            )}
          </button>

          <button
            type="button"
            className="reader-ctrl-btn"
            onClick={toggleSound}
            title={soundOn ? 'Mute page-turn sound' : 'Enable page-turn sound'}
            aria-label={soundOn ? 'Mute page-turn sound' : 'Enable page-turn sound'}
          >
            {soundOn ? (
              <Volume2 size={13} strokeWidth={1.5} />
            ) : (
              <VolumeX size={13} strokeWidth={1.5} />
            )}
          </button>

          <button
            type="button"
            className="reader-ctrl-btn"
            onClick={goNext}
            disabled={currentIdx >= spreads.length - 1}
            aria-label="Next page"
          >
            <ArrowRight size={14} strokeWidth={1.5} />
          </button>
        </div>

        {currentCaption && !zoomed && (
          <div className="reader-caption-line">
            <span>{currentCaption}</span>
            {currentDate && <span className="muted"> · {currentDate}</span>}
          </div>
        )}
      </footer>

      {/* Slide-over Page Manager with Drag-and-Drop Reordering & Inline Captions */}
      {showOverview && !visitorMode && (
        <aside className="pages-drawer" aria-label="Manage sketchbook pages">
          <div className="pages-drawer__header">
            <div>
              <h3 className="pages-drawer__title">Pages</h3>
              <p className="pages-drawer__sub">Drag to reorder, edit captions, or upload</p>
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setShowOverview(false)}
              aria-label="Close page manager"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>

          <div className="pages-drawer__upload">
            <div className="segmented">
              <button
                type="button"
                className={uploadMode === 'auto' ? 'active' : ''}
                onClick={() => setUploadMode('auto')}
              >
                Auto
              </button>
              <button
                type="button"
                className={uploadMode === 'spread' ? 'active' : ''}
                onClick={() => setUploadMode('spread')}
              >
                Spread
              </button>
              <button
                type="button"
                className={uploadMode === 'single' ? 'active' : ''}
                onClick={() => setUploadMode('single')}
              >
                Single
              </button>
            </div>
            <button type="button" className="btn-primary btn-block" onClick={openFilePicker}>
              <Plus size={14} strokeWidth={1.6} />
              Upload drawings
            </button>
          </div>

          <div className="pages-drawer__list">
            {sketchbook.pages.length === 0 && (
              <p className="muted small-copy">No drawings yet. Upload your first page above.</p>
            )}
            {sketchbook.pages.map((page, index) => (
              <div
                key={page.id}
                className={`page-row ${dragIdx === index ? 'page-row--dragging' : ''} ${
                  dropTargetIdx === index ? 'page-row--drop-target' : ''
                }`}
                draggable
                onDragStart={() => setDragIdx(index)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropTargetIdx(index);
                }}
                onDragLeave={() => setDropTargetIdx(null)}
                onDrop={() => {
                  if (dragIdx !== null) movePage(dragIdx, index);
                  setDragIdx(null);
                  setDropTargetIdx(null);
                }}
                onDragEnd={() => {
                  setDragIdx(null);
                  setDropTargetIdx(null);
                }}
              >
                <div className="page-row__grip" title="Drag to reorder" aria-hidden="true">
                  <GripVertical size={13} />
                </div>

                <button
                  type="button"
                  className="page-row__thumb"
                  aria-label={`Jump to ${page.caption || `drawing ${index + 1}`}`}
                  onClick={() => {
                    const targetSpread = spreads.findIndex(
                      (s) =>
                        (s.kind === 'spread' && s.page.id === page.id) ||
                        (s.kind === 'pair' && (s.left.id === page.id || s.right?.id === page.id))
                    );
                    if (targetSpread >= 0) setCurrentIdx(targetSpread);
                  }}
                >
                  <img
                    src={page.imageUrl}
                    alt={page.caption || `Item ${index + 1}`}
                    style={{ transform: `rotate(${page.rotation}deg)` }}
                  />
                </button>

                <div className="page-row__info">
                  <input
                    className="page-row__caption-input"
                    value={page.caption || ''}
                    placeholder={`Drawing ${index + 1} caption…`}
                    aria-label={`Caption for drawing ${index + 1}`}
                    onChange={(e) => updatePageCaption(page.id, e.target.value)}
                  />
                  <div className="page-row__controls">
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() => togglePageMode(page.id)}
                      title="Toggle between full spread and single page"
                    >
                      {page.mode === 'spread' ? (
                        <>
                          <BookOpen size={10} strokeWidth={1.6} />
                          Spread
                        </>
                      ) : (
                        <>
                          <FileImage size={10} strokeWidth={1.6} />
                          Single
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn--xs"
                      onClick={() => rotatePageById(page.id)}
                      title="Rotate 90°"
                      aria-label="Rotate 90°"
                    >
                      <RotateCw size={11} strokeWidth={1.6} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn--xs"
                      onClick={() => movePage(index, index - 1)}
                      disabled={index === 0}
                      title="Move earlier"
                      aria-label="Move earlier"
                    >
                      <ChevronLeft size={13} strokeWidth={1.6} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn--xs"
                      onClick={() => movePage(index, index + 1)}
                      disabled={index === sketchbook.pages.length - 1}
                      title="Move later"
                      aria-label="Move later"
                    >
                      <ChevronRight size={13} strokeWidth={1.6} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn--xs danger"
                      onClick={() => deletePage(page.id)}
                      title="Delete page"
                      aria-label="Delete page"
                    >
                      <Trash2 size={11} strokeWidth={1.6} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </aside>
      )}
    </div>
  );
};
