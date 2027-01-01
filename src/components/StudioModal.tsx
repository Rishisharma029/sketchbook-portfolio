import React, { useRef, useState } from 'react';
import {
  X,
  Plus,
  Trash2,
  RotateCw,
  BookOpen,
  Download,
  Upload,
  Eye,
  EyeOff,
  ChevronUp,
  ChevronDown,
  FileImage,
  RefreshCcw,
  GripVertical,
  Copy,
  Lock,
  LogOut,
} from 'lucide-react';
import type {
  Artwork,
  Collection,
  CVEntry,
  PageMode,
  PortfolioData,
  Sketchbook,
} from '../types';
import {
  exportPortfolioJson,
  generateId,
  getSketchbookSlug,
  getSketchbookUrl,
  parseImportedPortfolio,
  parseImportedSketchbook,
  slugify,
} from '../db';
import {
  createSketchbookRemote,
  deleteInquiryRemote,
  deleteSketchbookRemote,
  deleteSubscriberRemote,
  uploadFilesToSketchbookPages,
  uploadImageToR2,
} from '../api';
import { CLOTH_COVERS } from '../sound';
import { BookCover } from './BookCover';
import { Prices, Offers } from './Offers';
import { PremiumMembers } from './Premium';
import { UploadRecords } from './UploadRecords';
import { SecurityCenter } from './SecurityCenter';
import { UploadDropzone } from './UploadDropzone';
import { PageSigning, type Signing } from './PageSigning';

export type StudioTab = 'sketchbooks' | 'collections' | 'profile' | 'inbox' | 'backup' | 'premium';

interface StudioModalProps {
  data: PortfolioData;
  assigned: boolean;
  adminToken: string;
  initialTab?: StudioTab;
  initialSketchbookId?: string | null;
  onClose: () => void;
  onSignOut: (all?: boolean) => void;
  onChange: (next: PortfolioData) => void;
  onSketchbooksChanged: (nextBooks: PortfolioData['sketchbooks']) => void;
  onUpdateSketchbook: (updated: Sketchbook) => void;
  onSaveSketchbook: (book: Sketchbook) => void;
  onOpenSketchbook: (id: string, source?: HTMLElement) => void;
  onLockSketchbook: (book: Sketchbook, mode: 'set' | 'remove') => void;
  onReset: () => void;
  onNotify: (msg: string) => void;
}

export const StudioModal: React.FC<StudioModalProps> = ({
  data,
  assigned,
  adminToken,
  initialTab = 'sketchbooks',
  initialSketchbookId = null,
  onClose,
  onSignOut,
  onChange,
  onSketchbooksChanged,
  onUpdateSketchbook,
  onSaveSketchbook,
  onOpenSketchbook,
  onLockSketchbook,
  onReset,
  onNotify,
}) => {
  const studioBooks = assigned ? data.sketchbooks.filter((book) => book.canEdit) : data.sketchbooks;
  const settings = Boolean(initialSketchbookId && initialSketchbookId !== '__new__');
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [selectedSbId, setSelectedSbId] = useState<string>(
    initialSketchbookId && initialSketchbookId !== '__new__'
      ? initialSketchbookId
      : studioBooks[0]?.id || ''
  );
  const [uploadMode, setUploadMode] = useState<'auto' | PageMode>('auto');
  const [newSbTitle, setNewSbTitle] = useState('');
  const [newSbSubtitle, setNewSbSubtitle] = useState(`Sketchbook ${new Date().getFullYear()}`);
  const [newSbColor, setNewSbColor] = useState(CLOTH_COVERS[0]);
  const [newSbLockMode, setNewSbLockMode] = useState<'partial' | 'complete'>('partial');
  const [creatingSb, setCreatingSb] = useState(initialSketchbookId === '__new__');
  const [confirmDeleteSb, setConfirmDeleteSb] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  // Drag reorder inside Studio
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);

  // Collection & Artwork form state
  const [targetColId, setTargetColId] = useState(data.collections[0]?.id || '');
  const [newColTitle, setNewColTitle] = useState('');
  const [newColYear, setNewColYear] = useState(String(new Date().getFullYear()));
  const [artTitle, setArtTitle] = useState('');
  const [artMedium, setArtMedium] = useState('Ink on cotton paper');
  const [artDimensions, setArtDimensions] = useState('42 × 29.7 cm');
  const [artYear, setArtYear] = useState(String(new Date().getFullYear()));
  const [artStatus, setArtStatus] = useState<'Available' | 'Sold' | 'Private collection'>('Available');
  const [artImageUrl, setArtImageUrl] = useState('');

  // CV entry state
  const [cvSectionId, setCvSectionId] = useState(data.cv[0]?.id || '');
  const [cvYear, setCvYear] = useState(String(new Date().getFullYear()));
  const [cvText, setCvText] = useState('');
  const [cvLoc, setCvLoc] = useState('');

  const coverInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const importSbInputRef = useRef<HTMLInputElement>(null);
  const aboutPhotoRef = useRef<HTMLInputElement>(null);

  const activeBook = studioBooks.find((s) => s.id === selectedSbId) || (settings ? undefined : studioBooks[0]);
  const previewRef = useRef<HTMLDivElement>(null);

  const updateSketchbook = (updated: Sketchbook) => {
    onUpdateSketchbook(updated);
  };

  const handleCreateSketchbook = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newSbTitle.trim() || 'Untitled Sketchbook';
    const yr =
      newSbSubtitle.match(/\b(19|20)\d{2}\b/)?.[0] || String(new Date().getFullYear());
    const draft: Partial<Sketchbook> & { title: string } = {
      id: generateId('sb'),
      slug: slugify(title),
      title,
      subtitle: newSbSubtitle.trim() || `Sketchbook ${yr}`,
      year: yr,
      coverUrl: '',
      coverColor: newSbColor.color,
      coverInk: newSbColor.ink,
      lockMode: newSbLockMode,
      pages: [],
      createdAt: Date.now(),
    };
    try {
      const created = await createSketchbookRemote(draft, adminToken);
      onSketchbooksChanged([created, ...data.sketchbooks]);
      setSelectedSbId(created.id);
      setNewSbTitle('');
      setNewSbLockMode('partial');
      setCreatingSb(false);
      setConfirmDeleteSb(false);
      onNotify(
        newSbLockMode === 'complete'
          ? `Created "${created.title}" with Complete lock.`
          : `Created "${created.title}" with Partial lock (read-only for visitors).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create sketchbook.');
    }
  };

  const handleDeleteSketchbook = async (id: string) => {
    const target = data.sketchbooks.find((s) => s.id === id);
    if (!target) return;
    const slug = getSketchbookSlug(target);
    try {
      await deleteSketchbookRemote(slug, adminToken);
      if (settings) onClose();
      const remaining = data.sketchbooks.filter((s) => s.id !== id);
      onSketchbooksChanged(remaining);
      setSelectedSbId(remaining[0]?.id || '');
      setConfirmDeleteSb(false);
      onNotify('Sketchbook deleted from cloud.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete sketchbook.');
    }
  };

  const handleCoverUpload = async (file: File) => {
    if (!activeBook) return;
    try {
      onNotify('Uploading cover to lily R2…');
      const slug = getSketchbookSlug(activeBook);
      const uploaded = await uploadImageToR2(file, {
        kind: 'cover',
        slug,
        adminToken,
        maxDimension: 1400,
      });
      updateSketchbook({ ...activeBook, coverKey: uploaded.key, coverImageId: uploaded.imageId, coverUrl: uploaded.previewUrl, coverRotation: 0 });
      onNotify('Cover uploaded.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to upload cover.');
    }
  };

  const [pending, setPending] = useState<File[]>([]);
  const handleAddPages = async (signing: Signing) => {
    const files = pending;
    setPending([]);
    if (!activeBook) return;
    try {
      onNotify('Uploading drawings to lily R2…');
      const slug = getSketchbookSlug(activeBook);
      const added = await uploadFilesToSketchbookPages(files, uploadMode, slug, adminToken, signing);
      if (added.length === 0) {
        onNotify('Select image files (PNG, JPG, or WebP).');
        return;
      }
      updateSketchbook({ ...activeBook, pages: [...activeBook.pages, ...added] });
      onNotify(`Uploaded ${added.length} drawing${added.length === 1 ? '' : 's'} to lily R2.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not upload pages.');
    }
  };

  const movePage = (fromIndex: number, toIndex: number) => {
    if (!activeBook || toIndex < 0 || toIndex >= activeBook.pages.length || fromIndex === toIndex) {
      return;
    }
    const copy = [...activeBook.pages];
    const [item] = copy.splice(fromIndex, 1);
    copy.splice(toIndex, 0, item);
    updateSketchbook({ ...activeBook, pages: copy });
  };

  const handleCreateCollection = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newColTitle.trim();
    if (!title) return;
    const col: Collection = {
      id: generateId('col'),
      title,
      year: newColYear.trim() || String(new Date().getFullYear()),
      description: '',
      artworks: [],
    };
    onChange({ ...data, collections: [...data.collections, col] });
    setTargetColId(col.id);
    setNewColTitle('');
    onNotify(`Created collection "${title}".`);
  };

  const handleAddArtwork = (e: React.FormEvent) => {
    e.preventDefault();
    const targetCol =
      data.collections.find((c) => c.id === targetColId) || data.collections[0];
    if (!targetCol || !artImageUrl) {
      onNotify('Upload an image for the artwork first.');
      return;
    }
    const newWork: Artwork = {
      createdAt: Date.now(),
      id: generateId('art'),
      title: artTitle.trim() || 'Untitled Work',
      year: artYear.trim() || String(new Date().getFullYear()),
      medium: artMedium.trim() || 'Ink on paper',
      dimensions: artDimensions.trim(),
      imageUrl: artImageUrl,
      collectionId: targetCol.id,
      status: artStatus,
    };
    onChange({
      ...data,
      collections: data.collections.map((c) =>
        c.id === targetCol.id ? { ...c, artworks: [newWork, ...c.artworks] } : c
      ),
    });
    setArtTitle('');
    setArtImageUrl('');
    onNotify(`Added "${newWork.title}" to ${targetCol.title}.`);
  };

  const handleAddCvEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cvText.trim() || !cvSectionId) return;
    const entry: CVEntry = {
      id: generateId('cve'),
      year: cvYear.trim(),
      text: cvText.trim(),
      location: cvLoc.trim() || undefined,
    };
    onChange({
      ...data,
      cv: data.cv.map((sec) =>
        sec.id === cvSectionId ? { ...sec, entries: [entry, ...sec.entries] } : sec
      ),
    });
    setCvText('');
    setCvLoc('');
    onNotify('CV entry added.');
  };

  const handleImport = async (file: File) => {
    try {
      const imported = await parseImportedPortfolio(file);
      onChange(imported);
      setSelectedSbId(imported.sketchbooks[0]?.id || '');
      onNotify('Portfolio backup imported.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid backup file.');
    }
  };

  const exportSubscribersCsv = () => {
    const csv = ['email', ...data.newsletterSubscribers].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'newsletter-subscribers.csv';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Subscribers CSV exported.');
  };

  const totalSpreads = data.sketchbooks.reduce(
    (sum, s) => sum + s.pages.reduce((pSum, p) => pSum + (p.mode === 'spread' ? 2 : 1), 0),
    0
  );
  const totalArtworks = data.collections.reduce((sum, c) => sum + c.artworks.length, 0);

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={settings ? 'Sketchbook settings' : 'Studio'}>
      <div className="modal-card modal-card--wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">{settings ? 'Sketchbook settings' : 'Studio'}</h2>
            <p className="small-copy muted">{settings ? activeBook?.title : assigned ? 'Only your assigned sketchbook is editable here.' : 'Choose a sketchbook or manage your portfolio'}</p>
          </div>
          <div className="header-right-group">
            {!settings && <>
            {assigned && (
              <button type="button" className="quiet-pill" onClick={onClose}>
                <BookOpen size={13} /> All sketchbooks
              </button>
            )}
            <button
              type="button"
              className="quiet-pill"
              onClick={() => onChange({ ...data, visitorMode: !data.visitorMode })}
              title="Toggle clean visitor view without upload buttons"
            >
              {data.visitorMode ? (
                <>
                  <Eye size={13} strokeWidth={1.6} />
                  Visitor view
                </>
              ) : (
                <>
                  <EyeOff size={13} strokeWidth={1.6} />
                  Edit mode
                </>
              )}
            </button>
            <button
              type="button"
              className="quiet-pill"
              onClick={() => onSignOut()}
              title="Sign out of Studio"
            >
              <LogOut size={12} strokeWidth={1.6} />
              Sign out
            </button>
            </>}
            {settings && <button type="button" className="btn-primary" onClick={onClose}>Done</button>}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close Studio">
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {!settings && !assigned && <div className="studio-tabs" role="tablist">
          {(
            [
              ['sketchbooks', `Sketchbooks (${data.sketchbooks.length})`],
              ['collections', `Collections (${totalArtworks})`],
              ['profile', 'Profile & CV'],
              ['inbox', `Inbox (${data.inquiries.length})`],
              ['premium', 'Premium'],
              ['backup', 'Backup'],
            ] as [StudioTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`studio-tab ${tab === id ? 'studio-tab--active' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>}

        <div className="studio-body">
          {!assigned && !settings && <SecurityCenter token={adminToken} revoke={() => onSignOut(true)} />}
          <UploadRecords token={adminToken} />
          {!assigned && tab === 'premium' && <PremiumMembers token={adminToken} />}
          {/* ── SKETCHBOOKS TAB ── */}
          {tab === 'sketchbooks' && (
            <div className={settings ? 'book-settings' : 'studio-split'}>
              {!settings && <div className="studio-list">
                {!assigned && <>
                <button
                  type="button"
                  className="btn-primary btn-block"
                  onClick={() => setCreatingSb(true)}
                >
                  <Plus size={14} strokeWidth={1.6} />
                  New sketchbook
                </button>

                <input
                  ref={importSbInputRef}
                  type="file"
                  accept="application/json"
                  hidden
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      const imported = await parseImportedSketchbook(file);
                      if (imported.pages?.length && !window.confirm('Import book settings only? To sign each page, upload the drawings separately afterwards.')) return;
                      imported.pages = [];
                      const created = await createSketchbookRemote(imported, adminToken);
                      onSketchbooksChanged([created, ...data.sketchbooks]);
                      setSelectedSbId(created.id);
                      onNotify(`Imported "${created.title}" to lily R2.`);
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Invalid sketchbook file.');
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn-secondary btn-block"
                  onClick={() => importSbInputRef.current?.click()}
                >
                  <Upload size={13} strokeWidth={1.6} />
                  Import sketchbook file
                </button>

                {creatingSb && (
                  <form className="inline-card" onSubmit={(e) => void handleCreateSketchbook(e)}>
                    <label className="field">
                      <span className="field__label">Title</span>
                      <input
                        className="input"
                        autoFocus
                        placeholder="e.g. Kyoto, Tokyo"
                        value={newSbTitle}
                        onChange={(e) => setNewSbTitle(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field__label">Subtitle / year</span>
                      <input
                        className="input"
                        placeholder="Sketchbook 2026"
                        value={newSbSubtitle}
                        onChange={(e) => setNewSbSubtitle(e.target.value)}
                      />
                    </label>
                    <div className="field">
                      <span className="field__label">Starter cloth cover</span>
                      <div className="swatch-row">
                        {CLOTH_COVERS.map((swatch) => (
                          <button
                            key={swatch.id}
                            type="button"
                            className={`cloth-swatch ${
                              newSbColor.id === swatch.id ? 'cloth-swatch--active' : ''
                            }`}
                            style={{ backgroundColor: swatch.color }}
                            title={swatch.label}
                            aria-label={swatch.label}
                            onClick={() => setNewSbColor(swatch)}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="field">
                      <span className="field__label">Lock mode</span>
                      <div className="segmented">
                        <button
                          type="button"
                          aria-pressed={newSbLockMode === 'partial'}
                          className={newSbLockMode === 'partial' ? 'active' : ''}
                          onClick={() => setNewSbLockMode('partial')}
                        >
                          Partial lock
                        </button>
                        <button
                          type="button"
                          aria-pressed={newSbLockMode === 'complete'}
                          className={newSbLockMode === 'complete' ? 'active' : ''}
                          onClick={() => setNewSbLockMode('complete')}
                        >
                          Complete lock
                        </button>
                      </div>
                      <span className="small-copy muted">
                        {newSbLockMode === 'partial'
                          ? 'Everyone can view drawings (read-only). Only authorized Studio accounts can edit.'
                          : 'Only authorized Studio accounts can see and edit this sketchbook.'}
                      </span>
                    </div>
                    <div className="row-actions">
                      <button type="submit" className="btn-primary">Create</button>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setCreatingSb(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                </>}
                <div className="sb-list-items">
                  {studioBooks.map((sb) => (
                    <button
                      key={sb.id}
                      type="button"
                      className={`sb-list-item ${activeBook?.id === sb.id ? 'active' : ''}`}
                      aria-label={`Open ${sb.title}`}
                      onClick={(event) => onOpenSketchbook(sb.id, event.currentTarget.querySelector<HTMLElement>('.sb-list-item__thumb') ?? undefined)}
                      onMouseEnter={() => setSelectedSbId(sb.id)}
                      onFocus={() => setSelectedSbId(sb.id)}
                    >
                      <div className="sb-list-item__thumb">
                        <BookCover sketchbook={sb} compact />
                      </div>
                      <div className="min-w-0">
                        <div className="sb-list-item__title truncate row-inline">
                          {sb.locked && <Lock size={11} strokeWidth={1.7} />}
                          <span className="truncate">{sb.title}</span>
                        </div>
                        <div className="small-copy muted">
                          {sb.subtitle} · {sb.pageCount ?? sb.pages.length} uploads
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>}

              <div className="studio-editor">
                {!activeBook ? (
                  <p className="muted body-copy">{assigned ? 'No sketchbook has been assigned to this login.' : 'Create a sketchbook to start uploading drawings.'}</p>
                ) : !settings ? (
                  <div className="studio-preview">
                    <button type="button" className="studio-preview__open"
                      aria-label={`Open ${activeBook.title} flipbook`}
                      onClick={() => onOpenSketchbook(activeBook.id, previewRef.current ?? undefined)}>
                      <div className="studio-preview__cover" ref={previewRef}>
                        <BookCover sketchbook={activeBook} />
                      </div>
                      <strong>{activeBook.title}</strong>
                      <span className="small-copy muted">
                        {activeBook.locked ? 'Private' : 'Public · Read-only'} · {activeBook.pages.length} drawings
                      </span>
                      <span className="btn-primary"><BookOpen size={15} /> Open sketchbook</span>
                    </button>
                  </div>
                ) : (
                  <div className="stack-lg">
                    <div className="editor-top-grid">
                      <div className="cover-editor">
                        <div className="cover-editor__preview">
                          <BookCover sketchbook={activeBook} className="cover-photo" compact
                            style={{ transform: `rotate(${activeBook.coverRotation || 0}deg)` }} />
                        </div>
                        <input
                          ref={coverInputRef}
                          type="file"
                          accept="image/*"
                          hidden
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void handleCoverUpload(file);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          className="btn-secondary btn-block"
                          onClick={() => coverInputRef.current?.click()}
                        >
                          Upload cover
                        </button>
                        {activeBook.coverUrl && (
                          <button type="button" className="btn-secondary" onClick={() =>
                            updateSketchbook({ ...activeBook, coverKey: undefined, coverUrl: '', coverRotation: 0 })}>
                            Remove image
                          </button>
                        )}
                        <button type="button" className="btn-secondary" onClick={() =>
                          updateSketchbook({ ...activeBook, coverRotation: ((activeBook.coverRotation ?? 0) + 90) % 360 })}>
                          <RotateCw size={13} /> Rotate cover
                        </button>
                        <span className="field__label">Cloth colour</span>
                        <div className="swatch-row swatch-row--center">
                          {CLOTH_COVERS.map((swatch) => (
                            <button
                              key={swatch.id}
                              type="button"
                              className={`cloth-swatch cloth-swatch--sm ${
                                !activeBook.coverUrl && activeBook.coverColor === swatch.color
                                  ? 'cloth-swatch--active'
                                  : ''
                              }`}
                              style={{ backgroundColor: swatch.color }}
                              title={`Use ${swatch.label} cloth cover`}
                              aria-label={`Use ${swatch.label} cloth cover`}
                              onClick={() =>
                                updateSketchbook({
                                  ...activeBook,
                                  coverUrl: '',
                                  coverKey: undefined,
                                  coverRotation: 0,
                                  coverColor: swatch.color,
                                  coverInk: swatch.ink,
                                })
                              }
                            />
                          ))}
                        </div>
                        <label className="cover-picker">Custom
                          <input type="color" value={activeBook.coverColor || '#1f1f1e'}
                            onChange={(e) => updateSketchbook({ ...activeBook, coverUrl: '', coverKey: undefined, coverColor: e.target.value })} />
                        </label>
                        {!activeBook.coverUrl && <label className="cover-picker">Lettering
                          <input type="color" value={activeBook.coverInk || '#f1f0ea'}
                            onChange={(e) => updateSketchbook({ ...activeBook, coverInk: e.target.value })} />
                        </label>}
                      </div>

                      <div className="stack-md flex-1">
                        <label className="field">
                          <span className="field__label">Sketchbook title</span>
                          <input
                            className="input"
                            value={activeBook.title}
                            onChange={(e) =>
                              updateSketchbook({ ...activeBook, title: e.target.value })
                            }
                          />
                        </label>
                        <div className="two-col">
                          <label className="field">
                            <span className="field__label">Subtitle</span>
                            <input
                              className="input"
                              value={activeBook.subtitle}
                              onChange={(e) =>
                                updateSketchbook({ ...activeBook, subtitle: e.target.value })
                              }
                            />
                          </label>
                          <label className="field">
                            <span className="field__label">Year (for filter)</span>
                            <input
                              className="input"
                              value={activeBook.year || ''}
                              placeholder="2025"
                              onChange={(e) =>
                                updateSketchbook({ ...activeBook, year: e.target.value })
                              }
                            />
                          </label>
                        </div>
                        <label className="field">
                          <span className="field__label">Artist username or pen name</span>
                          <input className="input" maxLength={25} value={activeBook.artistUsername ?? ''}
                            onChange={e => {
                              const handle = e.target.value.replace(/^@/, '').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 24);
                              updateSketchbook({ ...activeBook, artistUsername: handle ? '@' + handle : undefined });
                            }} />
                          <small className="muted">Permanently signed on new pages. Changes also update the central preview watermark, leaving previous signatures intact.</small>
                        </label>
                        <Prices book={activeBook} update={updateSketchbook} />
                        <label className="field">
                          <span className="field__label">Paper &amp; medium note (shown in Details)</span>
                          <input
                            className="input"
                            value={activeBook.paperNote || ''}
                            placeholder="e.g. 120 gsm cotton paper · Fine-liner & graphite"
                            onChange={(e) =>
                              updateSketchbook({ ...activeBook, paperNote: e.target.value })
                            }
                          />
                        </label>
                        <label className="field">
                          <span className="field__label">Direct shareable link</span>
                          <div className="row-actions" style={{ flexWrap: 'nowrap' }}>
                            <input
                              className="input flex-1"
                              readOnly
                              value={getSketchbookUrl(activeBook)}
                              onFocus={(e) => e.currentTarget.select()}
                            />
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={async () => {
                                const url = getSketchbookUrl(activeBook);
                                try {
                                  await navigator.clipboard.writeText(url);
                                  onNotify('Direct link copied.');
                                } catch {
                                  onNotify(url);
                                }
                              }}
                            >
                              <Copy size={12} />
                              Copy
                            </button>
                          </div>
                        </label>
                        <div className="field">
                          <span className="field__label">Lock mode (who can see &amp; edit)</span>
                          <div className="segmented">
                            <button
                              type="button"
                              aria-pressed={!activeBook.locked}
                              className={!activeBook.locked ? 'active' : ''}
                              onClick={() => {
                                if (activeBook.locked) onLockSketchbook(activeBook, 'remove');
                              }}
                            >
                              Partial lock
                            </button>
                            <button
                              type="button"
                              aria-pressed={activeBook.locked}
                              className={activeBook.locked ? 'active' : ''}
                              onClick={() => {
                                if (!activeBook.locked) onLockSketchbook(activeBook, 'set');
                              }}
                            >
                              Complete lock
                            </button>
                          </div>
                          <span className="small-copy muted">
                            {activeBook.locked
                              ? 'Only authorized Studio accounts can see and edit this sketchbook.'
                              : 'Visitors can view all drawings, read-only. Only authorized Studio accounts can edit or upload.'}
                          </span>
                        </div>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => onSaveSketchbook(activeBook)}
                          >
                            <Download size={13} strokeWidth={1.6} />
                            Save with Premium
                          </button>
                          {assigned ? null : !confirmDeleteSb ? (
                            <button
                              type="button"
                              className="btn-ghost-danger"
                              onClick={() => setConfirmDeleteSb(true)}
                            >
                              <Trash2 size={13} strokeWidth={1.6} />
                              Delete
                            </button>
                          ) : (
                            <div className="row-actions">
                              <button
                                type="button"
                                className="btn-danger-solid"
                                onClick={() => void handleDeleteSketchbook(activeBook.id)}
                              >
                                Confirm delete
                              </button>
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => setConfirmDeleteSb(false)}
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <Offers book={activeBook} token={adminToken} />
                    <div className="stack-sm">
                      <div className="row-between">
                        <span className="field__label">Upload drawings to pages</span>
                        <div className="segmented segmented--sm">
                          <button
                            type="button"
                            className={uploadMode === 'auto' ? 'active' : ''}
                            onClick={() => setUploadMode('auto')}
                          >
                            Auto detect
                          </button>
                          <button
                            type="button"
                            className={uploadMode === 'spread' ? 'active' : ''}
                            onClick={() => setUploadMode('spread')}
                          >
                            Double spread
                          </button>
                          <button
                            type="button"
                            className={uploadMode === 'single' ? 'active' : ''}
                            onClick={() => setUploadMode('single')}
                          >
                            Single page
                          </button>
                        </div>
                      </div>

                      {pending.length > 0 && <PageSigning files={pending} artist={activeBook.artistUsername || '@studio.archive'}
                        cancel={() => setPending([])} submit={handleAddPages} />}
                      <UploadDropzone
                        onFiles={files => setPending(Array.from(files).filter(f => f.type.startsWith('image/')))}
                        label="Click or drop drawings into this sketchbook"
                        hint="Choose the position of your permanent artist signature before uploading."
                      />
                    </div>

                    {activeBook.pages.length > 0 && (
                      <div className="stack-sm">
                        <span className="field__label">
                          Pages ({activeBook.pages.length} uploaded · drag to reorder)
                        </span>
                        <div className="studio-pages-grid">
                          {activeBook.pages.map((p, idx) => (
                            <div
                              key={p.id}
                              className={`studio-page-tile ${
                                dragIdx === idx ? 'page-row--dragging' : ''
                              } ${dropIdx === idx ? 'page-row--drop-target' : ''}`}
                              draggable
                              onDragStart={() => setDragIdx(idx)}
                              onDragOver={(e) => {
                                e.preventDefault();
                                setDropIdx(idx);
                              }}
                              onDragLeave={() => setDropIdx(null)}
                              onDrop={() => {
                                if (dragIdx !== null) movePage(dragIdx, idx);
                                setDragIdx(null);
                                setDropIdx(null);
                              }}
                              onDragEnd={() => {
                                setDragIdx(null);
                                setDropIdx(null);
                              }}
                            >
                              <div className="studio-page-tile__img">
                                <img
                                  src={p.imageUrl}
                                  alt={p.caption || `Page ${idx + 1}`}
                                  style={{ transform: `rotate(${p.rotation}deg)` }}
                                />
                                <span className="tile-grip" aria-hidden="true">
                                  <GripVertical size={12} />
                                </span>
                              </div>
                              <input
                                className="tile-caption-input"
                                value={p.caption || ''}
                                placeholder="Caption…"
                                onChange={(e) =>
                                  updateSketchbook({
                                    ...activeBook,
                                    pages: activeBook.pages.map((item) =>
                                      item.id === p.id
                                        ? { ...item, caption: e.target.value }
                                        : item
                                    ),
                                  })
                                }
                              />
                              <div className="studio-page-tile__bar">
                                <button
                                  type="button"
                                  className="chip-btn"
                                  onClick={() =>
                                    updateSketchbook({
                                      ...activeBook,
                                      pages: activeBook.pages.map((item) =>
                                        item.id === p.id
                                          ? {
                                              ...item,
                                              mode: item.mode === 'spread' ? 'single' : 'spread',
                                            }
                                          : item
                                      ),
                                    })
                                  }
                                >
                                  {p.mode === 'spread' ? (
                                    <>
                                      <BookOpen size={10} /> Spread
                                    </>
                                  ) : (
                                    <>
                                      <FileImage size={10} /> Single
                                    </>
                                  )}
                                </button>
                                <div className="tile-btns">
                                  <button
                                    type="button"
                                    className="icon-btn icon-btn--xs"
                                    onClick={() =>
                                      updateSketchbook({
                                        ...activeBook,
                                        pages: activeBook.pages.map((item) =>
                                          item.id === p.id
                                            ? { ...item, rotation: (item.rotation + 90) % 360 }
                                            : item
                                        ),
                                      })
                                    }
                                    title="Rotate 90°"
                                  >
                                    <RotateCw size={11} />
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-btn icon-btn--xs"
                                    onClick={() => movePage(idx, idx - 1)}
                                    disabled={idx === 0}
                                    title="Move up"
                                  >
                                    <ChevronUp size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-btn icon-btn--xs"
                                    onClick={() => movePage(idx, idx + 1)}
                                    disabled={idx === activeBook.pages.length - 1}
                                    title="Move down"
                                  >
                                    <ChevronDown size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-btn icon-btn--xs danger"
                                    onClick={() =>
                                      updateSketchbook({
                                        ...activeBook,
                                        pages: activeBook.pages.filter((item) => item.id !== p.id),
                                      })
                                    }
                                    title="Remove"
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── COLLECTIONS TAB ── */}
          {tab === 'collections' && (
            <div className="stack-lg">
              <form className="inline-card stack-sm" onSubmit={handleCreateCollection}>
                <h3 className="subhead">New collection</h3>
                <div className="row-actions">
                  <input
                    className="input flex-1"
                    placeholder="Collection title (e.g. Portraits 2026)"
                    value={newColTitle}
                    onChange={(e) => setNewColTitle(e.target.value)}
                  />
                  <input
                    className="input"
                    style={{ width: 110 }}
                    placeholder="Year"
                    value={newColYear}
                    onChange={(e) => setNewColYear(e.target.value)}
                  />
                  <button type="submit" className="btn-secondary">
                    <Plus size={13} />
                    Create
                  </button>
                </div>
              </form>

              <form className="inline-card stack-md" onSubmit={handleAddArtwork}>
                <h3 className="subhead">Add artwork</h3>
                <div className="two-col">
                  <div className="stack-sm">
                    {artImageUrl ? (
                      <div className="preview-thumb">
                        <img src={artImageUrl} alt="Preview" />
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setArtImageUrl('')}
                        >
                          Remove image
                        </button>
                      </div>
                    ) : (
                      <UploadDropzone
                        multiple={false}
                        label="Upload artwork photo"
                        hint="High-resolution scan or photo"
                        onFiles={async (files) => {
                          const file = files[0];
                          if (!file) return;
                          try {
                            onNotify('Uploading artwork to lily R2…');
                            const uploaded = await uploadImageToR2(file, {
                              kind: 'artwork',
                              adminToken,
                              maxDimension: 1600,
                            });
                            setArtImageUrl(uploaded.url);
                            onNotify('Artwork uploaded.');
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : 'Upload failed.');
                          }
                        }}
                      />
                    )}
                  </div>
                  <div className="stack-sm">
                    <label className="field">
                      <span className="field__label">Collection</span>
                      <select
                        className="input"
                        value={targetColId}
                        onChange={(e) => setTargetColId(e.target.value)}
                      >
                        {data.collections.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field__label">Title</span>
                      <input
                        className="input"
                        value={artTitle}
                        onChange={(e) => setArtTitle(e.target.value)}
                        placeholder="Untitled Study"
                      />
                    </label>
                    <label className="field">
                      <span className="field__label">Medium</span>
                      <input
                        className="input"
                        value={artMedium}
                        onChange={(e) => setArtMedium(e.target.value)}
                      />
                    </label>
                    <div className="two-col">
                      <label className="field">
                        <span className="field__label">Dimensions</span>
                        <input
                          className="input"
                          value={artDimensions}
                          onChange={(e) => setArtDimensions(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span className="field__label">Year</span>
                        <input
                          className="input"
                          value={artYear}
                          onChange={(e) => setArtYear(e.target.value)}
                        />
                      </label>
                    </div>
                    <label className="field">
                      <span className="field__label">Status</span>
                      <select
                        className="input"
                        value={artStatus}
                        onChange={(e) =>
                          setArtStatus(e.target.value as 'Available' | 'Sold' | 'Private collection')
                        }
                      >
                        <option value="Available">Available</option>
                        <option value="Sold">Sold</option>
                        <option value="Private collection">Private collection</option>
                      </select>
                    </label>
                    <button type="submit" className="btn-primary">
                      Add to collection
                    </button>
                  </div>
                </div>
              </form>

              {data.collections.map((col) => (
                <div key={col.id} className="stack-sm">
                  <div className="row-between">
                    <span className="field__label">
                      {col.title} ({col.artworks.length} works)
                    </span>
                    {data.collections.length > 1 && (
                      <button
                        type="button"
                        className="btn-ghost-danger"
                        onClick={() => {
                          onChange({
                            ...data,
                            collections: data.collections.filter((c) => c.id !== col.id),
                          });
                          onNotify(`Removed "${col.title}".`);
                        }}
                      >
                        Remove collection
                      </button>
                    )}
                  </div>
                  <div className="studio-pages-grid">
                    {col.artworks.map((work) => (
                      <div key={work.id} className="studio-page-tile">
                        <div className="studio-page-tile__img">
                          <img src={work.imageUrl} alt={work.title} />
                        </div>
                        <div className="studio-page-tile__bar">
                          <span className="small-copy truncate">{work.title}</span>
                          <button
                            type="button"
                            className="icon-btn icon-btn--xs danger"
                            onClick={() =>
                              onChange({
                                ...data,
                                collections: data.collections.map((c) =>
                                  c.id === col.id
                                    ? {
                                        ...c,
                                        artworks: c.artworks.filter((a) => a.id !== work.id),
                                      }
                                    : c
                                ),
                              })
                            }
                            title="Delete artwork"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ── PROFILE & CV TAB ── */}
          {tab === 'profile' && (
            <div className="stack-lg">
              <div className="two-col">
                <label className="field">
                  <span className="field__label">Artist / portfolio name</span>
                  <input
                    className="input"
                    value={data.profile.artistName}
                    onChange={(e) =>
                      onChange({
                        ...data,
                        profile: { ...data.profile, artistName: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span className="field__label">Location</span>
                  <input
                    className="input"
                    value={data.profile.location}
                    onChange={(e) =>
                      onChange({
                        ...data,
                        profile: { ...data.profile, location: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span className="field__label">Email</span>
                  <input
                    className="input"
                    value={data.profile.email}
                    onChange={(e) =>
                      onChange({
                        ...data,
                        profile: { ...data.profile, email: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span className="field__label">Instagram URL</span>
                  <input
                    className="input"
                    value={data.profile.instagramUrl}
                    onChange={(e) =>
                      onChange({
                        ...data,
                        profile: { ...data.profile, instagramUrl: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span className="field__label">Instagram handle</span>
                  <input
                    className="input"
                    value={data.profile.instagramHandle}
                    onChange={(e) =>
                      onChange({
                        ...data,
                        profile: { ...data.profile, instagramHandle: e.target.value },
                      })
                    }
                  />
                </label>
                <div className="field">
                  <span className="field__label">About studio photo</span>
                  <input
                    ref={aboutPhotoRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        onNotify('Uploading studio photo to lily R2…');
                        const uploaded = await uploadImageToR2(file, {
                          kind: 'public',
                          adminToken,
                          maxDimension: 1200,
                        });
                        onChange({
                          ...data,
                          profile: { ...data.profile, aboutPhotoUrl: uploaded.url },
                        });
                        onNotify('Studio photo updated.');
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Upload failed.');
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => aboutPhotoRef.current?.click()}
                  >
                    Replace photo
                  </button>
                </div>
              </div>

              <label className="field">
                <span className="field__label">About headline</span>
                <input
                  className="input"
                  value={data.profile.aboutHeadline}
                  onChange={(e) =>
                    onChange({
                      ...data,
                      profile: { ...data.profile, aboutHeadline: e.target.value },
                    })
                  }
                />
              </label>

              <label className="field">
                <span className="field__label">About paragraphs (separate with blank line)</span>
                <textarea
                  className="textarea"
                  rows={4}
                  value={data.profile.aboutParagraphs.join('\n\n')}
                  onChange={(e) =>
                    onChange({
                      ...data,
                      profile: {
                        ...data.profile,
                        aboutParagraphs: e.target.value.split(/\n\s*\n/).filter(Boolean),
                      },
                    })
                  }
                />
              </label>

              <div className="two-col">
                <label className="field">
                  <span className="field__label">Commissions status</span>
                  <input
                    className="input"
                    value={data.profile.commissionsStatus}
                    onChange={(e) =>
                      onChange({
                        ...data,
                        profile: { ...data.profile, commissionsStatus: e.target.value },
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span className="field__label">Newsletter prompt</span>
                  <input
                    className="input"
                    value={data.profile.newsletterText}
                    onChange={(e) =>
                      onChange({
                        ...data,
                        profile: { ...data.profile, newsletterText: e.target.value },
                      })
                    }
                  />
                </label>
              </div>

              <label className="field">
                <span className="field__label">Commissions intro</span>
                <textarea
                  className="textarea"
                  rows={2}
                  value={data.profile.commissionsIntro}
                  onChange={(e) =>
                    onChange({
                      ...data,
                      profile: { ...data.profile, commissionsIntro: e.target.value },
                    })
                  }
                />
              </label>

              <div className="divider" />

              <form className="stack-sm" onSubmit={handleAddCvEntry}>
                <h3 className="subhead">Add CV entry</h3>
                <div className="cv-add-row">
                  <select
                    className="input"
                    value={cvSectionId}
                    onChange={(e) => setCvSectionId(e.target.value)}
                  >
                    {data.cv.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.heading}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    placeholder="Year"
                    value={cvYear}
                    onChange={(e) => setCvYear(e.target.value)}
                  />
                  <input
                    className="input"
                    placeholder="City"
                    value={cvLoc}
                    onChange={(e) => setCvLoc(e.target.value)}
                  />
                </div>
                <div className="row-actions">
                  <input
                    className="input flex-1"
                    placeholder="Exhibition, residency, publication, or degree…"
                    value={cvText}
                    onChange={(e) => setCvText(e.target.value)}
                  />
                  <button type="submit" className="btn-primary">
                    Add
                  </button>
                </div>
              </form>

              <div className="stack-sm">
                {data.cv.map((sec) => (
                  <div key={sec.id} className="stack-xs">
                    <span className="field__label">{sec.heading}</span>
                    {sec.entries.map((entry) => (
                      <div key={entry.id} className="cv-edit-row">
                        <span className="cv-year">{entry.year}</span>
                        <span className="flex-1 small-copy">
                          {entry.text}
                          {entry.location ? ` · ${entry.location}` : ''}
                        </span>
                        <button
                          type="button"
                          className="icon-btn icon-btn--xs danger"
                          onClick={() =>
                            onChange({
                              ...data,
                              cv: data.cv.map((s) =>
                                s.id === sec.id
                                  ? { ...s, entries: s.entries.filter((e) => e.id !== entry.id) }
                                  : s
                              ),
                            })
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── INBOX TAB ── */}
          {tab === 'inbox' && (
            <div className="stack-lg">
              <div className="stack-sm">
                <h3 className="subhead">Commission inquiries ({data.inquiries.length})</h3>
                {data.inquiries.length === 0 ? (
                  <p className="body-copy muted">No commission inquiries yet.</p>
                ) : (
                  data.inquiries.map((inq) => (
                    <div key={inq.id} className="inline-card">
                      <div className="row-between">
                        <strong>{inq.name}</strong>
                        <div className="row-actions">
                          <span className="small-copy muted">
                            {new Date(inq.createdAt).toLocaleDateString()}
                          </span>
                          <button
                            type="button"
                            className="icon-btn icon-btn--xs"
                            title="Copy email"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(inq.email);
                                onNotify('Inquiry email copied.');
                              } catch {
                                onNotify(inq.email);
                              }
                            }}
                          >
                            <Copy size={11} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn icon-btn--xs danger"
                            title="Delete inquiry"
                            onClick={() => {
                              void deleteInquiryRemote(inq.id, adminToken).catch(() => {});
                              onChange({
                                ...data,
                                inquiries: data.inquiries.filter((i) => i.id !== inq.id),
                              });
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                      <div className="small-copy muted">
                        {inq.email}
                        {inq.sizeOrType ? ` · ${inq.sizeOrType}` : ''}
                      </div>
                      <p className="body-copy" style={{ marginBottom: 0 }}>
                        {inq.message}
                      </p>
                    </div>
                  ))
                )}
              </div>

              <div className="stack-sm">
                <div className="row-between">
                  <h3 className="subhead">
                    Newsletter subscribers ({data.newsletterSubscribers.length})
                  </h3>
                  {data.newsletterSubscribers.length > 0 && (
                    <button type="button" className="btn-secondary" onClick={exportSubscribersCsv}>
                      <Download size={12} />
                      Export CSV
                    </button>
                  )}
                </div>
                {data.newsletterSubscribers.length === 0 ? (
                  <p className="body-copy muted">No subscribers yet.</p>
                ) : (
                  <div className="inline-card">
                    {data.newsletterSubscribers.map((email) => (
                      <div key={email} className="row-between">
                        <span className="small-copy">{email}</span>
                        <button
                          type="button"
                          className="icon-btn icon-btn--xs danger"
                          title="Remove subscriber"
                          onClick={() => {
                            void deleteSubscriberRemote(email, adminToken).catch(() => {});
                            onChange({
                              ...data,
                              newsletterSubscribers: data.newsletterSubscribers.filter(
                                (e) => e !== email
                              ),
                            });
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── BACKUP TAB ── */}
          {tab === 'backup' && (
            <div className="stack-lg">
              <div className="stats-strip">
                <div>
                  <div className="stats-strip__num">{data.sketchbooks.length}</div>
                  <div className="small-copy muted">Sketchbooks</div>
                </div>
                <div>
                  <div className="stats-strip__num">{totalSpreads}</div>
                  <div className="small-copy muted">Pages</div>
                </div>
                <div>
                  <div className="stats-strip__num">{totalArtworks}</div>
                  <div className="small-copy muted">Collection works</div>
                </div>
                <div>
                  <div className="stats-strip__num">{data.inquiries.length}</div>
                  <div className="small-copy muted">Inquiries</div>
                </div>
              </div>

              <div className="inline-card stack-sm">
                <h3 className="subhead">Local browser storage</h3>
                <p className="body-copy muted">
                  All sketchbooks, drawings, covers, profile edits, and inquiries are stored in
                  your private <strong>lily</strong> Cloudflare R2 bucket via Cloudflare Workers—so
                  every shareable sketchbook URL works live on any device, and locked sketchbooks
                  are enforced on the server.
                </p>
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      exportPortfolioJson(data);
                      onNotify('Backup downloaded.');
                    }}
                  >
                    <Download size={14} strokeWidth={1.6} />
                    Export backup (.json)
                  </button>
                  <input
                    ref={importInputRef}
                    type="file"
                    accept="application/json"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleImport(file);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => importInputRef.current?.click()}
                  >
                    <Upload size={14} strokeWidth={1.6} />
                    Import backup
                  </button>
                </div>
              </div>

              <div className="inline-card stack-sm">
                <h3 className="subhead">Clean Visitor Mode</h3>
                <p className="body-copy muted">
                  Hide all &ldquo;New sketchbook&rdquo;, &ldquo;Add pages&rdquo;, and edit links so
                  you can present your website cleanly to collectors and visitors. Click the flower
                  icon in the sidebar anytime to return to Studio.
                </p>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => onChange({ ...data, visitorMode: !data.visitorMode })}
                >
                  {data.visitorMode ? 'Switch back to Edit mode' : 'Preview Visitor mode'}
                </button>
              </div>

              <div className="inline-card stack-sm">
                <h3 className="subhead">Reset demo archive</h3>
                <p className="body-copy muted">
                  Restores the initial sample sketchbooks and studio content.
                </p>
                {!confirmReset ? (
                  <button
                    type="button"
                    className="btn-ghost-danger"
                    onClick={() => setConfirmReset(true)}
                  >
                    <RefreshCcw size={13} strokeWidth={1.6} />
                    Reset to starter portfolio
                  </button>
                ) : (
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn-danger-solid"
                      onClick={() => {
                        onReset();
                        setConfirmReset(false);
                        onClose();
                      }}
                    >
                      Yes, reset everything
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setConfirmReset(false)}
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
