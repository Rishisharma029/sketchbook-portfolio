import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  X,
  ArrowUpRight,
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Printer,
  Mail,
  Download,
  Lock,
  LockOpen,
  Link2,
} from 'lucide-react';
import type {
  Artwork,
  Collection,
  CommissionInquiry,
  CVSection,
  SiteProfile,
  Sketchbook,
} from '../types';
import { BookCover } from './BookCover';

/* ── SKETCHBOOKS GALLERY ─────────────────────────────────────────── */

interface SketchbooksViewProps {
  sketchbooks: Sketchbook[];
  unlockedBookIds: string[];
  visitorMode: boolean;
  onOpenBook: (id: string) => void;
  onShareBook: (book: Sketchbook) => void;
  onSaveBook: (book: Sketchbook) => void;
  onToggleLockBook: (book: Sketchbook) => void;
  onQuickCreateBook: () => void;
}

export const SketchbooksView: React.FC<SketchbooksViewProps> = ({
  sketchbooks,
  unlockedBookIds,
  visitorMode,
  onOpenBook,
  onShareBook,
  onSaveBook,
  onToggleLockBook,
  onQuickCreateBook,
}) => {
  const [yearFilter, setYearFilter] = useState<string>('All');

  const years = useMemo(() => {
    const found = new Set<string>();
    sketchbooks.forEach((b) => {
      const y = b.year || b.subtitle.match(/\b(19|20)\d{2}\b/)?.[0];
      if (y) found.add(y);
    });
    return ['All', ...Array.from(found).sort((a, b) => b.localeCompare(a))];
  }, [sketchbooks]);

  const visibleBooks = useMemo(() => {
    if (yearFilter === 'All') return sketchbooks;
    return sketchbooks.filter(
      (b) => b.year === yearFilter || b.subtitle.includes(yearFilter)
    );
  }, [sketchbooks, yearFilter]);

  return (
    <section className="page-section">
      <div className="section-header">
        <div className="header-title-row">
          <h1 className="page-title">Sketchbooks</h1>
          {years.length > 2 && (
            <div className="filter-pills" role="tablist" aria-label="Filter sketchbooks by year">
              {years.map((yr) => (
                <button
                  key={yr}
                  type="button"
                  role="tab"
                  aria-selected={yearFilter === yr}
                  className={`filter-pill ${yearFilter === yr ? 'filter-pill--active' : ''}`}
                  onClick={() => setYearFilter(yr)}
                >
                  {yr}
                </button>
              ))}
            </div>
          )}
        </div>

        {!visitorMode && (
          <button type="button" className="quiet-action" onClick={onQuickCreateBook}>
            <Plus size={14} strokeWidth={1.6} />
            <span>New sketchbook</span>
          </button>
        )}
      </div>

      <div className="sketchbooks-grid">
        {visibleBooks.map((book) => {
          const spreadCount = book.pages.reduce(
            (sum, p) => sum + (p.mode === 'spread' ? 2 : 1),
            0
          );
          const isLocked = Boolean(book.locked);
          const isUnlockedSession = isLocked && unlockedBookIds.includes(book.id);
          return (
            <div key={book.id} className="sketchbook-card-wrap">
              <div className="sketchbook-card-actions">
                <button
                  type="button"
                  className="card-action-btn"
                  title={`Copy direct link to "${book.title}"`}
                  aria-label={`Copy link to ${book.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onShareBook(book);
                  }}
                >
                  <Link2 size={12} strokeWidth={1.6} />
                </button>
                <button
                  type="button"
                  className="card-action-btn"
                  title={`Save "${book.title}" sketchbook`}
                  aria-label={`Save ${book.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSaveBook(book);
                  }}
                >
                  <Download size={13} strokeWidth={1.6} />
                </button>
                {(!visitorMode || isLocked) && (
                  <button
                    type="button"
                    className={`card-action-btn ${
                      isLocked && !isUnlockedSession ? 'card-action-btn--locked' : ''
                    } ${isUnlockedSession ? 'card-action-btn--unlocked' : ''}`}
                    title={
                      !isLocked
                        ? `Lock "${book.title}"`
                        : isUnlockedSession
                          ? `Re-lock "${book.title}"`
                          : `Unlock "${book.title}"`
                    }
                    aria-label={
                      !isLocked
                        ? `Lock ${book.title}`
                        : isUnlockedSession
                          ? `Re-lock ${book.title}`
                          : `Unlock ${book.title}`
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleLockBook(book);
                    }}
                  >
                    {isLocked && !isUnlockedSession ? (
                      <Lock size={12} strokeWidth={1.7} />
                    ) : isUnlockedSession ? (
                      <LockOpen size={12} strokeWidth={1.7} />
                    ) : (
                      <Lock size={12} strokeWidth={1.5} />
                    )}
                  </button>
                )}
              </div>

              <button
                type="button"
                className="sketchbook-card"
                onClick={() => onOpenBook(book.id)}
              >
                <div className={`sketchbook-card__cover ${isLocked && !isUnlockedSession ? 'sketchbook-card__cover--locked' : ''}`}>
                  <div className="book-edge-depth" aria-hidden="true" />
                  <BookCover sketchbook={book} className="cover-photo" />
                  {isLocked && !isUnlockedSession && (
                    <div className="locked-overlay" aria-hidden="true">
                      <Lock size={16} strokeWidth={1.6} />
                    </div>
                  )}
                </div>
                <div className="sketchbook-card__meta">
                  <div className="sketchbook-card__title">
                    {book.title}
                  </div>
                  <div className="sketchbook-card__sub">
                    {book.subtitle}
                    {isLocked && !isUnlockedSession
                      ? ` · Locked${book.pageCount ? ` (${book.pageCount})` : ''}`
                      : spreadCount > 0
                        ? ` · ${spreadCount} pp.`
                        : book.pageCount
                          ? ` · ${book.pageCount} spreads`
                          : ' · Empty'}
                  </div>
                </div>
              </button>
            </div>
          );
        })}

        {!visitorMode && (
          <button
            type="button"
            className="sketchbook-card sketchbook-card--new"
            onClick={onQuickCreateBook}
          >
            <div className="sketchbook-card__cover sketchbook-card__cover--dashed">
              <Plus size={20} strokeWidth={1.3} />
              <span>Add sketchbook</span>
            </div>
            <div className="sketchbook-card__meta">
              <div className="sketchbook-card__title muted">New volume</div>
              <div className="sketchbook-card__sub">Upload cover &amp; pages</div>
            </div>
          </button>
        )}
      </div>
    </section>
  );
};

/* ── COLLECTIONS GALLERY ─────────────────────────────────────────── */

interface CollectionsViewProps {
  collections: Collection[];
  visitorMode: boolean;
  onAddArtwork: (collectionId: string) => void;
  onInquireArtwork: (artwork: Artwork) => void;
}

export const CollectionsView: React.FC<CollectionsViewProps> = ({
  collections,
  visitorMode,
  onAddArtwork,
  onInquireArtwork,
}) => {
  const [selectedFilter, setSelectedFilter] = useState<string>('all');
  const [selectedArtworkId, setSelectedArtworkId] = useState<string | null>(null);

  const allWorks = useMemo(
    () => collections.flatMap((c) => c.artworks),
    [collections]
  );

  const visibleCollections = useMemo(
    () =>
      selectedFilter === 'all'
        ? collections
        : collections.filter((c) => c.id === selectedFilter),
    [collections, selectedFilter]
  );

  const selectedIdx = allWorks.findIndex((w) => w.id === selectedArtworkId);
  const selectedArtwork = selectedIdx >= 0 ? allWorks[selectedIdx] : null;

  useEffect(() => {
    if (!selectedArtwork) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedArtworkId(null);
      else if (e.key === 'ArrowRight' && selectedIdx < allWorks.length - 1) {
        setSelectedArtworkId(allWorks[selectedIdx + 1].id);
      } else if (e.key === 'ArrowLeft' && selectedIdx > 0) {
        setSelectedArtworkId(allWorks[selectedIdx - 1].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedArtwork, selectedIdx, allWorks]);

  return (
    <section className="page-section">
      <div className="section-header">
        <div className="header-title-row">
          <h1 className="page-title">Collections</h1>
          {collections.length > 1 && (
            <div className="filter-pills" role="tablist" aria-label="Filter collections">
              <button
                type="button"
                role="tab"
                aria-selected={selectedFilter === 'all'}
                className={`filter-pill ${selectedFilter === 'all' ? 'filter-pill--active' : ''}`}
                onClick={() => setSelectedFilter('all')}
              >
                All
              </button>
              {collections.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={selectedFilter === c.id}
                  className={`filter-pill ${selectedFilter === c.id ? 'filter-pill--active' : ''}`}
                  onClick={() => setSelectedFilter(c.id)}
                >
                  {c.title}
                </button>
              ))}
            </div>
          )}
        </div>

        {!visitorMode && collections[0] && (
          <button
            type="button"
            className="quiet-action"
            onClick={() => onAddArtwork(collections[0].id)}
          >
            <Plus size={14} strokeWidth={1.6} />
            <span>Add work</span>
          </button>
        )}
      </div>

      {visibleCollections.map((col) => (
        <div key={col.id} className="collection-block">
          <div className="collection-head">
            <div>
              <h2 className="collection-title">{col.title}</h2>
              {col.description && <p className="body-copy muted">{col.description}</p>}
            </div>
            <span className="collection-year">{col.year}</span>
          </div>

          <div className="works-grid">
            {col.artworks.map((work) => (
              <button
                key={work.id}
                type="button"
                className="work-card"
                onClick={() => setSelectedArtworkId(work.id)}
              >
                <div className="work-card__frame">
                  <img src={work.imageUrl} alt={work.title} />
                  {work.status && work.status !== 'Available' && (
                    <span className="work-badge">{work.status}</span>
                  )}
                </div>
                <div className="work-card__meta">
                  <div className="row-between">
                    <span className="work-card__title">{work.title}</span>
                    <span className="work-card__year">{work.year}</span>
                  </div>
                  <div className="work-card__sub">
                    {work.medium}
                    {work.dimensions ? ` · ${work.dimensions}` : ''}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}

      {selectedArtwork && (
        <div
          className="lightbox"
          onClick={() => setSelectedArtworkId(null)}
          role="dialog"
          aria-modal="true"
          aria-label={selectedArtwork.title}
        >
          <div className="lightbox__top">
            <span className="small-copy muted">
              {selectedIdx + 1} / {allWorks.length}
            </span>
            <button
              type="button"
              className="reader-text-btn"
              onClick={() => setSelectedArtworkId(null)}
            >
              Close <X size={14} strokeWidth={1.5} />
            </button>
          </div>

          {selectedIdx > 0 && (
            <button
              type="button"
              className="lightbox__nav lightbox__nav--prev"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedArtworkId(allWorks[selectedIdx - 1].id);
              }}
              aria-label="Previous artwork"
            >
              <ArrowLeft size={16} strokeWidth={1.5} />
            </button>
          )}

          {selectedIdx < allWorks.length - 1 && (
            <button
              type="button"
              className="lightbox__nav lightbox__nav--next"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedArtworkId(allWorks[selectedIdx + 1].id);
              }}
              aria-label="Next artwork"
            >
              <ArrowRight size={16} strokeWidth={1.5} />
            </button>
          )}

          <div className="lightbox__content" onClick={(e) => e.stopPropagation()}>
            <img src={selectedArtwork.imageUrl} alt={selectedArtwork.title} />
            <div className="lightbox__caption">
              <div className="lightbox__title">{selectedArtwork.title}</div>
              <div className="muted small-copy">
                {[selectedArtwork.medium, selectedArtwork.dimensions, selectedArtwork.year]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              {selectedArtwork.notes && (
                <p className="small-copy muted lightbox__notes">{selectedArtwork.notes}</p>
              )}
              <div className="lightbox__footer-row">
                {selectedArtwork.status && (
                  <span className="lightbox__status">{selectedArtwork.status}</span>
                )}
                {selectedArtwork.status !== 'Sold' && (
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() => {
                      const art = selectedArtwork;
                      setSelectedArtworkId(null);
                      onInquireArtwork(art);
                    }}
                  >
                    <Mail size={12} strokeWidth={1.6} />
                    Inquire about this piece
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

/* ── ABOUT ───────────────────────────────────────────────────────── */

interface AboutViewProps {
  profile: SiteProfile;
  visitorMode: boolean;
  onEditProfile: () => void;
  onGoToCV: () => void;
  onNotify: (msg: string) => void;
}

export const AboutView: React.FC<AboutViewProps> = ({
  profile,
  visitorMode,
  onEditProfile,
  onGoToCV,
  onNotify,
}) => {
  const [copied, setCopied] = useState(false);

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(profile.email);
      setCopied(true);
      onNotify('Email copied to clipboard.');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify(profile.email);
    }
  };

  return (
    <section className="page-section">
      <div className="section-header">
        <h1 className="page-title">About</h1>
        <div className="row-actions">
          <button type="button" className="quiet-action" onClick={onGoToCV}>
            <span>View CV</span>
          </button>
          {!visitorMode && (
            <button type="button" className="quiet-action" onClick={onEditProfile}>
              <span>Edit bio</span>
            </button>
          )}
        </div>
      </div>

      <div className="about-layout">
        <div className="about-text">
          <p className="about-headline">{profile.aboutHeadline}</p>
          {profile.aboutParagraphs.map((para, i) => (
            <p key={i} className="body-copy">
              {para}
            </p>
          ))}

          <div className="about-details">
            <div>
              <span className="meta-label">Based in</span>
              <span>{profile.location}</span>
            </div>
            <div>
              <span className="meta-label">Email</span>
              <button type="button" className="copy-inline-btn" onClick={() => void copyEmail()}>
                <span>{profile.email}</span>
                {copied ? <Check size={12} strokeWidth={1.7} /> : <Copy size={11} strokeWidth={1.6} />}
              </button>
            </div>
            <div>
              <span className="meta-label">Instagram</span>
              <a
                href={profile.instagramUrl || '#'}
                target="_blank"
                rel="noreferrer"
                className="inline-link"
              >
                {profile.instagramHandle} <ArrowUpRight size={12} strokeWidth={1.6} />
              </a>
            </div>
          </div>
        </div>

        {profile.aboutPhotoUrl && (
          <figure className="about-photo">
            <img src={profile.aboutPhotoUrl} alt={`${profile.artistName} studio`} />
            <figcaption className="small-copy muted">
              {profile.artistName} — studio table &amp; notebooks
            </figcaption>
          </figure>
        )}
      </div>
    </section>
  );
};

/* ── CV ──────────────────────────────────────────────────────────── */

interface CVViewProps {
  profile: SiteProfile;
  sections: CVSection[];
  visitorMode: boolean;
  onEditCV: () => void;
}

export const CVView: React.FC<CVViewProps> = ({
  profile,
  sections,
  visitorMode,
  onEditCV,
}) => {
  return (
    <section className="page-section cv-printable">
      <div className="section-header">
        <div>
          <h1 className="page-title">CV</h1>
          <p className="print-only-meta">
            {profile.artistName} · {profile.location} · {profile.email}
          </p>
        </div>
        <div className="row-actions no-print">
          <button
            type="button"
            className="quiet-action"
            onClick={() => window.print()}
            title="Print or save CV as PDF"
          >
            <Printer size={13} strokeWidth={1.5} />
            <span>Save PDF / Print</span>
          </button>
          {!visitorMode && (
            <button type="button" className="quiet-action" onClick={onEditCV}>
              <span>Edit CV</span>
            </button>
          )}
        </div>
      </div>

      <div className="cv-layout">
        {sections.map((section) => (
          <div key={section.id} className="cv-section">
            <h2 className="cv-heading">{section.heading}</h2>
            <div className="cv-entries">
              {section.entries.map((entry) => (
                <div key={entry.id} className="cv-row">
                  <span className="cv-year">{entry.year}</span>
                  <span className="cv-text">{entry.text}</span>
                  {entry.location && <span className="cv-location">{entry.location}</span>}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};

/* ── COMMISSIONS ─────────────────────────────────────────────────── */

const FORMAT_PRESETS = [
  'A4 Ink Study',
  'A3 Portrait on Cotton Rag',
  'Large Format Drawing',
  'Editorial / Book Illustration',
];

interface CommissionsViewProps {
  profile: SiteProfile;
  prefillArtwork?: Artwork | null;
  onClearPrefill?: () => void;
  onSubmitInquiry: (inquiry: Omit<CommissionInquiry, 'id' | 'createdAt'>) => void;
  onNotify: (msg: string) => void;
}

export const CommissionsView: React.FC<CommissionsViewProps> = ({
  profile,
  prefillArtwork,
  onClearPrefill,
  onSubmitInquiry,
  onNotify,
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [sizeOrType, setSizeOrType] = useState('');
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (!prefillArtwork) return;
    setSizeOrType(`${prefillArtwork.title} (${prefillArtwork.dimensions || prefillArtwork.medium})`);
    setMessage(
      `Hello ${profile.artistName},\n\nI would love to inquire about availability and shipping for "${prefillArtwork.title}" (${prefillArtwork.year}).`
    );
    setSent(false);
  }, [prefillArtwork, profile.artistName]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !message.trim()) return;
    onSubmitInquiry({
      name: name.trim(),
      email: email.trim(),
      sizeOrType: sizeOrType.trim(),
      message: message.trim(),
    });
    setName('');
    setEmail('');
    setSizeOrType('');
    setMessage('');
    onClearPrefill?.();
    setSent(true);
  };

  const mailtoHref = `mailto:${encodeURIComponent(profile.email)}?subject=${encodeURIComponent(
    sizeOrType ? `Inquiry: ${sizeOrType}` : 'Studio Commission Inquiry'
  )}&body=${encodeURIComponent(message || '')}`;

  return (
    <section className="page-section">
      <div className="section-header">
        <h1 className="page-title">Commissions</h1>
      </div>

      <div className="commissions-layout">
        <div className="commissions-copy">
          <div className="status-line">
            <span className="status-dot" aria-hidden="true" />
            {profile.commissionsStatus}
          </div>
          <p className="body-copy">{profile.commissionsIntro}</p>
          <ul className="notes-list">
            {profile.commissionsNotes.map((note, idx) => (
              <li key={idx}>{note}</li>
            ))}
          </ul>

          <div className="row-actions" style={{ marginTop: 18 }}>
            <button
              type="button"
              className="quiet-action"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(profile.email);
                  onNotify('Email copied.');
                } catch {
                  onNotify(profile.email);
                }
              }}
            >
              <Copy size={12} strokeWidth={1.6} />
              <span>Copy {profile.email}</span>
            </button>
          </div>
        </div>

        <div className="commissions-form-wrap">
          {sent ? (
            <div className="inquiry-confirmation">
              <Check size={18} strokeWidth={1.6} />
              <p>Inquiry saved to the Studio inbox. Thank you for reaching out.</p>
              <button type="button" className="btn-secondary" onClick={() => setSent(false)}>
                Send another inquiry
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="stack-md">
              <div className="field">
                <span className="field__label">Quick format selection</span>
                <div className="format-chips">
                  {FORMAT_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`format-chip ${sizeOrType === preset ? 'active' : ''}`}
                      onClick={() => setSizeOrType(preset)}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <label className="field">
                <span className="field__label">Name</span>
                <input
                  className="input"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                />
              </label>
              <label className="field">
                <span className="field__label">Email</span>
                <input
                  className="input"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </label>
              <label className="field">
                <span className="field__label">Piece / format / dimensions</span>
                <input
                  className="input"
                  value={sizeOrType}
                  onChange={(e) => setSizeOrType(e.target.value)}
                  placeholder="e.g. A3 ink portrait on cotton paper"
                />
              </label>
              <label className="field">
                <span className="field__label">Project note</span>
                <textarea
                  className="textarea"
                  rows={4}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Describe the piece, subject, or timeline…"
                />
              </label>
              <div className="row-actions">
                <button type="submit" className="btn-primary">
                  Send inquiry
                </button>
                <a href={mailtoHref} className="btn-secondary">
                  Open in mail app
                </a>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
};
