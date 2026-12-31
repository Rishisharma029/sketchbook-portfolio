import React, { useEffect, useState } from 'react';
import type {
  ActiveSection,
  Artwork,
  CommissionInquiry,
  PortfolioData,
  Sketchbook,
} from './types';
import {
  exportSingleSketchbookJson,
  generateId,
  getSketchbookSlug,
  getSketchbookUrl,
  loadPortfolio,
  resetPortfolio,
  savePortfolio,
} from './db';
import { Sidebar } from './components/Sidebar';
import {
  AboutView,
  CollectionsView,
  CommissionsView,
  CVView,
  SketchbooksView,
} from './components/Sections';
import { SketchbookReader } from './components/SketchbookReader';
import { StudioModal, type StudioTab } from './components/StudioModal';
import { NewsletterModal } from './components/NewsletterModal';
import { LockModal, type LockModalMode } from './components/LockModal';

const VALID_SECTIONS: ActiveSection[] = [
  'collections',
  'about',
  'cv',
  'sketchbooks',
  'commissions',
];

function parseHash(): { section: ActiveSection; bookRef: string | null } {
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  if (!raw) return { section: 'sketchbooks', bookRef: null };
  const [sec, bookRef] = raw.split('/');
  if (VALID_SECTIONS.includes(sec as ActiveSection)) {
    return {
      section: sec as ActiveSection,
      bookRef: sec === 'sketchbooks' && bookRef ? decodeURIComponent(bookRef) : null,
    };
  }
  return { section: 'sketchbooks', bookRef: null };
}

export const App: React.FC = () => {
  const [data, setData] = useState<PortfolioData | null>(null);
  const [activeSection, setActiveSection] = useState<ActiveSection>(() => parseHash().section);
  const [openBookRef, setOpenBookRef] = useState<string | null>(() => parseHash().bookRef);
  const [unlockedBookIds, setUnlockedBookIds] = useState<string[]>([]);
  const [lockModal, setLockModal] = useState<{
    bookId: string;
    mode: LockModalMode;
    afterUnlock?: 'open' | 'save';
  } | null>(null);
  const [prefillArtwork, setPrefillArtwork] = useState<Artwork | null>(null);
  const [studioState, setStudioState] = useState<{
    open: boolean;
    tab: StudioTab;
    sketchbookId: string | null;
  }>({ open: false, tab: 'sketchbooks', sketchbookId: null });
  const [newsletterOpen, setNewsletterOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('studio_archive_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('studio_archive_theme', theme);
    } catch {
      // ignore storage restrictions
    }
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  useEffect(() => {
    void loadPortfolio().then((loaded) => setData(loaded));
  }, []);

  const findBook = (ref: string | null): Sketchbook | null => {
    if (!ref || !data) return null;
    const lowered = ref.toLowerCase();
    return (
      data.sketchbooks.find(
        (s) => s.id === ref || getSketchbookSlug(s).toLowerCase() === lowered
      ) || null
    );
  };

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHash();
      setActiveSection(parsed.section);
      setOpenBookRef(parsed.bookRef);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!data) return;
    const resolved = findBook(openBookRef);
    const nextHash = resolved
      ? `#/sketchbooks/${getSketchbookSlug(resolved)}`
      : `#/${activeSection}`;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [activeSection, openBookRef, data]);

  // If user lands directly on a locked sketchbook via share URL, gate it immediately
  useEffect(() => {
    if (!data || !openBookRef) return;
    const target = findBook(openBookRef);
    if (target?.locked && !unlockedBookIds.includes(target.id)) {
      setOpenBookRef(null);
      setLockModal({ bookId: target.id, mode: 'unlock', afterUnlock: 'open' });
    }
  }, [data, openBookRef, unlockedBookIds]);

  useEffect(() => {
    if (!data) return;
    document.title = `${data.profile.artistName} — Sketchbooks & Art Portfolio`;
    const timer = window.setTimeout(() => {
      void savePortfolio(data);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [data]);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((current) => (current === msg ? null : current));
    }, 3200);
  };

  if (!data) {
    return (
      <div className="loading-screen">
        <span>Loading archive…</span>
      </div>
    );
  }

  const openBook = findBook(openBookRef);
  const lockModalBook = lockModal
    ? data.sketchbooks.find((s) => s.id === lockModal.bookId) || null
    : null;

  const isLockedForSession = (book: Sketchbook) =>
    Boolean(book.locked) && !unlockedBookIds.includes(book.id);

  const handleOpenBook = (id: string) => {
    const target = findBook(id);
    if (!target) return;
    if (isLockedForSession(target)) {
      setLockModal({ bookId: target.id, mode: 'unlock', afterUnlock: 'open' });
      return;
    }
    setOpenBookRef(getSketchbookSlug(target));
  };

  const handleShareBook = async (book: Sketchbook) => {
    const url = getSketchbookUrl(book);
    try {
      await navigator.clipboard.writeText(url);
      notify(`Copied link: ${url}`);
    } catch {
      notify(url);
    }
  };

  const handleSaveBook = (book: Sketchbook) => {
    if (isLockedForSession(book)) {
      setLockModal({ bookId: book.id, mode: 'unlock', afterUnlock: 'save' });
      return;
    }
    exportSingleSketchbookJson(book);
    notify(`Saved "${book.title}" sketchbook.`);
  };

  const handleToggleLockBook = (book: Sketchbook) => {
    if (!book.locked) {
      setLockModal({ bookId: book.id, mode: 'set' });
      return;
    }
    if (unlockedBookIds.includes(book.id)) {
      // Immediately re-lock this sketchbook for the current session
      setUnlockedBookIds((prev) => prev.filter((id) => id !== book.id));
      if (openBook?.id === book.id) setOpenBookRef(null);
      notify(`Locked "${book.title}".`);
    } else {
      setLockModal({ bookId: book.id, mode: 'unlock', afterUnlock: 'open' });
    }
  };

  const handleUpdateSketchbook = (updated: Sketchbook) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            sketchbooks: prev.sketchbooks.map((s) => (s.id === updated.id ? updated : s)),
          }
        : prev
    );
  };

  const handleSubmitInquiry = (inquiry: Omit<CommissionInquiry, 'id' | 'createdAt'>) => {
    const record: CommissionInquiry = {
      ...inquiry,
      id: generateId('inq'),
      createdAt: Date.now(),
    };
    setData((prev) => (prev ? { ...prev, inquiries: [record, ...prev.inquiries] } : prev));
    notify('Inquiry saved to Studio inbox.');
  };

  const handleSubscribe = (email: string) => {
    setData((prev) => {
      if (!prev) return prev;
      if (prev.newsletterSubscribers.includes(email)) return prev;
      return { ...prev, newsletterSubscribers: [email, ...prev.newsletterSubscribers] };
    });
    notify('Subscribed to studio updates.');
  };

  const handleReset = async () => {
    const fresh = await resetPortfolio();
    setUnlockedBookIds([]);
    setData(fresh);
    notify('Starter portfolio restored.');
  };

  return (
    <div className="app-shell">
      <Sidebar
        profile={data.profile}
        activeSection={activeSection}
        onSelectSection={(sec) => {
          setActiveSection(sec);
          setOpenBookRef(null);
        }}
        onOpenStudio={() =>
          setStudioState({ open: true, tab: 'sketchbooks', sketchbookId: null })
        }
        onOpenNewsletter={() => setNewsletterOpen(true)}
        mobileOpen={mobileOpen}
        onToggleMobile={setMobileOpen}
        visitorMode={data.visitorMode}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      <main className="main-canvas">
        {activeSection === 'sketchbooks' && (
          <SketchbooksView
            sketchbooks={data.sketchbooks}
            unlockedBookIds={unlockedBookIds}
            visitorMode={data.visitorMode}
            onOpenBook={handleOpenBook}
            onShareBook={(book) => void handleShareBook(book)}
            onSaveBook={handleSaveBook}
            onToggleLockBook={handleToggleLockBook}
            onQuickCreateBook={() =>
              setStudioState({ open: true, tab: 'sketchbooks', sketchbookId: '__new__' })
            }
          />
        )}

        {activeSection === 'collections' && (
          <CollectionsView
            collections={data.collections}
            visitorMode={data.visitorMode}
            onAddArtwork={() =>
              setStudioState({ open: true, tab: 'collections', sketchbookId: null })
            }
            onInquireArtwork={(work) => {
              setPrefillArtwork(work);
              setActiveSection('commissions');
            }}
          />
        )}

        {activeSection === 'about' && (
          <AboutView
            profile={data.profile}
            visitorMode={data.visitorMode}
            onGoToCV={() => setActiveSection('cv')}
            onEditProfile={() =>
              setStudioState({ open: true, tab: 'profile', sketchbookId: null })
            }
            onNotify={notify}
          />
        )}

        {activeSection === 'cv' && (
          <CVView
            profile={data.profile}
            sections={data.cv}
            visitorMode={data.visitorMode}
            onEditCV={() =>
              setStudioState({ open: true, tab: 'profile', sketchbookId: null })
            }
          />
        )}

        {activeSection === 'commissions' && (
          <CommissionsView
            profile={data.profile}
            prefillArtwork={prefillArtwork}
            onClearPrefill={() => setPrefillArtwork(null)}
            onSubmitInquiry={handleSubmitInquiry}
            onNotify={notify}
          />
        )}
      </main>

      {openBook && !isLockedForSession(openBook) && (
        <SketchbookReader
          sketchbook={openBook}
          visitorMode={data.visitorMode}
          theme={theme}
          onToggleTheme={toggleTheme}
          onClose={() => setOpenBookRef(null)}
          onSaveSketchbook={() => handleSaveBook(openBook)}
          onLockAction={() => handleToggleLockBook(openBook)}
          onUpdateSketchbook={handleUpdateSketchbook}
          onNotify={notify}
        />
      )}

      {studioState.open && (
        <StudioModal
          data={data}
          initialTab={studioState.tab}
          initialSketchbookId={studioState.sketchbookId}
          onClose={() => setStudioState((s) => ({ ...s, open: false }))}
          onChange={(next) => setData(next)}
          onOpenSketchbook={handleOpenBook}
          onLockSketchbook={(book, mode) =>
            setLockModal({ bookId: book.id, mode })
          }
          onReset={() => void handleReset()}
          onNotify={notify}
        />
      )}

      {lockModal && lockModalBook && (
        <LockModal
          sketchbook={lockModalBook}
          mode={lockModal.mode}
          actionLabel={lockModal.afterUnlock || 'open'}
          onClose={() => setLockModal(null)}
          onSetLock={(passwordHash, hint) => {
            handleUpdateSketchbook({
              ...lockModalBook,
              locked: true,
              passwordHash,
              passwordHint: hint || undefined,
            });
            setUnlockedBookIds((prev) => prev.filter((id) => id !== lockModalBook.id));
            if (openBook?.id === lockModalBook.id) setOpenBookRef(null);
            setLockModal(null);
            notify(`"${lockModalBook.title}" is now locked.`);
          }}
          onUnlockSuccess={() => {
            const action = lockModal.afterUnlock || 'open';
            setUnlockedBookIds((prev) =>
              prev.includes(lockModalBook.id) ? prev : [...prev, lockModalBook.id]
            );
            setLockModal(null);
            if (action === 'save') {
              exportSingleSketchbookJson(lockModalBook);
              notify(`Unlocked & saved "${lockModalBook.title}".`);
            } else {
              setOpenBookRef(getSketchbookSlug(lockModalBook));
              notify(`Unlocked "${lockModalBook.title}".`);
            }
          }}
          onRemoveLock={() => {
            handleUpdateSketchbook({
              ...lockModalBook,
              locked: false,
              passwordHash: undefined,
              passwordHint: undefined,
            });
            setUnlockedBookIds((prev) => prev.filter((id) => id !== lockModalBook.id));
            setLockModal(null);
            notify(`Lock removed from "${lockModalBook.title}".`);
          }}
        />
      )}

      {newsletterOpen && (
        <NewsletterModal
          description={data.profile.newsletterText}
          onClose={() => setNewsletterOpen(false)}
          onSubscribe={handleSubscribe}
        />
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
};

export default App;
