import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type {
  ActiveSection,
  Artwork,
  CommissionInquiry,
  PortfolioData,
  Sketchbook,
} from './types';
import {
  getSketchbookSlug,
  getSketchbookUrl,
  loadPortfolio,
  resetPortfolio,
  savePortfolio,
} from './db';
import {
  adminLoginRemote,
  exportSketchbookRemote,
  fetchPortfolioRemote,
  fetchPrivateInboxRemote,
  fetchSketchbookRemote,
  setLockModeRemote,
  submitInquiryRemote,
  subscribeNewsletterRemote,
  syncPortfolioMetaRemote,
  updateSketchbookRemote,
  verifyAdminRemote,
} from './api';
import { Sidebar } from './components/Sidebar';
import { PolicyPage } from './components/Policies';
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
import { PremiumSave } from './components/Premium';
import { AdminLoginModal } from './components/AdminLoginModal';

const ADMIN_STORAGE_KEY = 'lily_admin_token';

const VALID_SECTIONS: ActiveSection[] = [
  'terms', 'privacy', 'rights',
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

  // Editing scope comes from the verified Studio session.
  const [adminToken, setAdminToken] = useState<string>(() => {
    try {
      localStorage.removeItem(ADMIN_STORAGE_KEY);
      return sessionStorage.getItem(ADMIN_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [role, setRole] = useState<'admin' | 'lily' | null>(null);
  const adminVerified = role !== null;
  const assigned = role === 'lily';
  const [fromStudio, setFromStudio] = useState(false);
  const [saveTarget, setSaveTarget] = useState<Sketchbook | null>(null);
  const premiumPass = useRef('');
  const [showAdminLogin, setShowAdminLogin] = useState(false);

  const [lockModal, setLockModal] = useState<{
    bookId: string;
    mode: LockModalMode;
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

  const hydratedFromCloud = useRef(false);
  const metaSyncTimer = useRef<number | null>(null);
  const bookWrites = useRef<Record<string, Promise<Sketchbook> | undefined>>({});
  const bookSyncTimers = useRef<Record<string, number>>({});

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('studio_archive_theme', theme);
    } catch {
      // ignore storage restrictions
    }
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((current) => (current === msg ? null : current));
    }, 3400);
  };

  // Load live cloud index from the unified Worker + R2 bucket
  useEffect(() => {
    let cancelled = false;
    hydratedFromCloud.current = false;
    void (async () => {
      try {
        const remote = await fetchPortfolioRemote(adminToken);
        if (!cancelled && remote) {
          hydratedFromCloud.current = true;
          setData((prev) => ({
            ...remote, visitorMode: !adminToken,
            inquiries: prev?.inquiries ?? remote.inquiries,
            newsletterSubscribers: prev?.newsletterSubscribers ?? remote.newsletterSubscribers,
          }));
          return;
        }
      } catch {
        // Fallback offline
      }
      const local = await loadPortfolio();
      if (!cancelled) {
        if (adminToken) {
          setRole(null);
          setAdminToken('');
          setStudioState((state) => ({ ...state, open: false }));
          notify('Studio could not load your sketchbooks. Please sign in again.');
        } else setData({ ...local, visitorMode: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adminToken]);

  // Verify any saved admin session token on load
  useEffect(() => {
    if (!adminToken) {
      setRole(null);
      return;
    }
    let cancelled = false;
    const verify = () => void verifyAdminRemote(adminToken).then((ok) => {
      if (cancelled) return;
      if (ok) {
        setRole(ok);
      } else {
        clearSession('Session ended. Sign in to Studio again.');
      }
    }).catch(() => { if (!cancelled) notify('Studio verification unavailable. Check your connection.'); });
    verify();
    const timer = window.setInterval(verify,60000);
    window.addEventListener('focus',verify);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('focus',verify);
    };
  }, [adminToken]);

  const ownerReady = role === 'admin' && !!data;
  useEffect(() => {
    if (!ownerReady) return;
    let cancelled = false;
    void fetchPrivateInboxRemote(adminToken)
      .then(({ inquiries, subscribers }) => {
        if (!cancelled) setData((prev) => prev && ({ ...prev, inquiries, newsletterSubscribers: subscribers }));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ownerReady, adminToken]);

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
    window.scrollTo(0,0);
    const titles = {cv:'RISHI SHARMA · CV',about:'About',terms:'Terms & Conditions',privacy:'Privacy Policy',rights:'Artwork rights',collections:'Collections',sketchbooks:'Sketchbooks',commissions:'Commissions & contact'};
    document.title = titles[activeSection] + ' — Studio Archive';
  },[activeSection]);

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
    if (!data || (adminToken && !adminVerified)) return;
    const resolved = findBook(openBookRef);
    const nextHash = resolved
      ? `#/sketchbooks/${getSketchbookSlug(resolved)}`
      : `#/${activeSection}`;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [activeSection, openBookRef, data, adminToken, adminVerified]);

  // Shared links and card clicks use the same server-authorized read.
  useEffect(() => {
    if (!data || !openBookRef || (adminToken && !adminVerified)) return;
    const target = findBook(openBookRef);
    if (!target || (target.locked && (!adminVerified || data.visitorMode))) {
      setOpenBookRef(null);
      return;
    }
    if (!hydratedFromCloud.current || target.pages.length || !target.pageCount) return;
    let cancelled = false;
    void fetchSketchbookRemote(getSketchbookSlug(target), { adminToken })
      .then((fresh) => {
        if (cancelled) return;
        setData((prev) => prev && ({
          ...prev,
          sketchbooks: prev.sketchbooks.map((book) => book.id === fresh.id ? fresh : book),
        }));
      })
      .catch(() => {
        if (cancelled) return;
        setOpenBookRef(null);
        notify('This sketchbook is unavailable.');
      });
    return () => { cancelled = true; };
  }, [data, openBookRef, adminVerified, adminToken]);

  useEffect(() => {
    if (!data) return;
    document.title = `${data.profile.artistName} — Sketchbooks & Art Portfolio`;
    if (adminToken) return;
    const timer = window.setTimeout(() => {
      void savePortfolio({
        ...data, inquiries: [], newsletterSubscribers: [],
        sketchbooks: data.sketchbooks.filter((book) => !book.locked),
      });
    }, 240);
    return () => window.clearTimeout(timer);
  }, [data, adminToken]);

  const scheduleMetaSync = (next: PortfolioData) => {
    if (!hydratedFromCloud.current || role !== 'admin' || !adminToken) return;
    if (metaSyncTimer.current) window.clearTimeout(metaSyncTimer.current);
    metaSyncTimer.current = window.setTimeout(() => {
      void syncPortfolioMetaRemote(
        {
          profile: next.profile,
          collections: next.collections,
          cv: next.cv,
        },
        adminToken
      ).catch((err) => {
        notify(err instanceof Error ? err.message : 'Cloud sync failed.');
      });
    }, 450);
  };

  const handleDataChange = (next: PortfolioData) => {
    setData(next);
    scheduleMetaSync(next);
  };

  const openStudioOrLogin = (tab: StudioTab = 'sketchbooks', sketchbookId: string | null = null) => {
    if (!adminVerified) {
      setShowAdminLogin(true);
      return;
    }
    setStudioState({ open: true, tab, sketchbookId });
  };

  const handleAdminLogin = async (passcode: string) => {
    const token = await adminLoginRemote(passcode);
    try {
      sessionStorage.setItem(ADMIN_STORAGE_KEY, token);
    } catch {
      // ignore
    }
    setData(null);
    setAdminToken(token);
    setOpenBookRef(null);
    setActiveSection('sketchbooks');
    setShowAdminLogin(false);
    setStudioState({ open: true, tab: 'sketchbooks', sketchbookId: null });
    notify('Signed in to Studio.');
  };

  const handleAdminSignOut = async (all = false) => {
    try {
      const response = await fetch('/api/admin/' + (all ? 'revoke-all' : 'logout'),{
        method:'POST',headers:{'X-Admin-Token':adminToken},
      });
      if (!response.ok && response.status !== 401) throw new Error();
      clearSession(response.status === 401 ? 'Session expired.' : all ? 'All Studio sessions revoked.' : 'Signed out.');
    } catch { notify('Sign-out could not be confirmed. Please retry.'); }
  };
  function clearSession(message: string) {
    try {
      sessionStorage.removeItem(ADMIN_STORAGE_KEY);
    } catch {
      // ignore
    }
    setAdminToken('');
    setFromStudio(false);
    premiumPass.current = '';
    setSaveTarget(null);
    setRole(null);
    setStudioState((s) => ({ ...s, open: false }));
    setOpenBookRef(null);
    setLockModal(null);
    setData(null);
    notify(message);
  }

  if (!data || (adminToken && !adminVerified)) {
    return (
      <div className="loading-screen">
        <span>Loading archive…</span>
      </div>
    );
  }

  const effectiveVisitorMode = !adminVerified || data.visitorMode;
  const canEditBook = (book: Sketchbook) => role === 'admin' || (assigned && book.canEdit === true);
  const openBook = findBook(openBookRef);
  const editingBook = openBook && !effectiveVisitorMode && canEditBook(openBook);
  const lockModalBook = lockModal
    ? data.sketchbooks.find((s) => s.id === lockModal.bookId) || null
    : null;

  const isLockedForSession = (book: Sketchbook) => Boolean(book.locked && effectiveVisitorMode);

  const handleOpenBook = (id: string) => {
    const target = findBook(id);
    if (target && !isLockedForSession(target)) setOpenBookRef(getSketchbookSlug(target));
  };

  const openFromStudio = (id: string, source?: HTMLElement) => {
    const open = () => {
      setStudioState((state) => ({ ...state, open: false }));
      setFromStudio(true);
      setActiveSection('sketchbooks');
      setOpenBookRef(id);
      setData((prev) => prev && ({ ...prev, visitorMode: false }));
    };
    if (source && document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      source.style.viewTransitionName = 'studio-cover';
      document.startViewTransition(() => flushSync(open));
    } else open();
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

  const saveWithPass = async (book: Sketchbook, code: string) => {
    await exportSketchbookRemote(getSketchbookSlug(book), book.title, {
      premiumPass: code, adminToken: adminVerified ? adminToken : undefined,
    });
    premiumPass.current = code;
    setSaveTarget(null);
    notify(`Saved "${book.title}" sketchbook.`);
  };

  const handleSaveBook = async (book: Sketchbook) => {
    if (isLockedForSession(book)) return;
    if (!premiumPass.current) return setSaveTarget(book);
    try {
      await saveWithPass(book, premiumPass.current);
    } catch {
      premiumPass.current = '';
      setSaveTarget(book);
    }
  };

  const handleToggleLockBook = (book: Sketchbook) => {
    if (canEditBook(book)) setLockModal({ bookId: book.id, mode: book.locked ? 'remove' : 'set' });
  };

  const syncBook = (book: Sketchbook) => {
    const previous = bookWrites.current[book.id];
    const write = previous
      ? previous.catch(() => undefined).then(() => updateSketchbookRemote(book, adminToken))
      : updateSketchbookRemote(book, adminToken);
    bookWrites.current[book.id] = write;
    return write;
  };

  const handleUpdateSketchbook = (updated: Sketchbook) => {
    if (!canEditBook(updated) || !adminToken) return;
    setData((prev) =>
      prev
        ? {
            ...prev,
            sketchbooks: prev.sketchbooks.map((s) =>
              s.id === updated.id ? { ...updated, pageCount: updated.pages.length } : s
            ),
          }
        : prev
    );

    if (!hydratedFromCloud.current || !adminVerified || !adminToken) return;
    if (bookSyncTimers.current[updated.id]) {
      window.clearTimeout(bookSyncTimers.current[updated.id]);
    }
    bookSyncTimers.current[updated.id] = window.setTimeout(() => {
      delete bookSyncTimers.current[updated.id];
      void syncBook(updated).catch((err) => {
        notify(err instanceof Error ? err.message : 'Could not sync sketchbook to R2.');
      });
    }, 350);
  };

  const handleSubmitInquiry = async (inquiry: Omit<CommissionInquiry, 'id' | 'createdAt'>) => {
    const record = await submitInquiryRemote(inquiry);
    if (adminVerified) {
      setData((prev) => (prev ? { ...prev, inquiries: [record, ...prev.inquiries] } : prev));
    }
    notify('Inquiry sent to the studio.');
  };

  const handleSubscribe = async (email: string) => {
    await subscribeNewsletterRemote(email);
    if (adminVerified) {
      setData((prev) => {
        if (!prev) return prev;
        if (prev.newsletterSubscribers.includes(email)) return prev;
        return { ...prev, newsletterSubscribers: [email, ...prev.newsletterSubscribers] };
      });
    }
    notify('Subscribed to studio updates.');
  };

  const handleReset = async () => {
    const fresh = await resetPortfolio();
    setData({ ...fresh, visitorMode: !adminVerified });
    notify('Local cache refreshed.');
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
        onOpenStudio={() => openStudioOrLogin('sketchbooks', null)}
        onOpenNewsletter={() => setNewsletterOpen(true)}
        mobileOpen={mobileOpen}
        onToggleMobile={setMobileOpen}
        visitorMode={effectiveVisitorMode}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      <main className="main-canvas">
        {(activeSection === 'privacy' || activeSection === 'rights' || activeSection === 'terms') &&
          <PolicyPage section={activeSection} />}
        {activeSection === 'sketchbooks' && (
          <SketchbooksView
            sketchbooks={data.sketchbooks.filter((book) => !isLockedForSession(book))}
            visitorMode={effectiveVisitorMode || assigned}
            onOpenBook={(id) => void handleOpenBook(id)}
            onShareBook={(book) => void handleShareBook(book)}
            onSaveBook={(book) => void handleSaveBook(book)}
            onToggleLockBook={handleToggleLockBook}
            onQuickCreateBook={() => openStudioOrLogin('sketchbooks', '__new__')}
          />
        )}

        {activeSection === 'collections' && (
          <CollectionsView
            collections={data.collections}
            visitorMode={effectiveVisitorMode || assigned}
            onAddArtwork={() => openStudioOrLogin('collections', null)}
            onInquireArtwork={(work) => {
              setPrefillArtwork(work);
              setActiveSection('commissions');
            }}
          />
        )}

        {activeSection === 'about' && (
          <AboutView
            profile={data.profile}
            visitorMode={effectiveVisitorMode || assigned}
            onGoToCV={() => setActiveSection('cv')}
            onEditProfile={() => openStudioOrLogin('profile', null)}
            onNotify={notify}
          />
        )}

        {activeSection === 'cv' && (
          <CVView
            profile={data.profile}
            sections={data.cv}
            visitorMode={effectiveVisitorMode || assigned}
            onEditCV={() => openStudioOrLogin('profile', null)}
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
          key={openBook.id}
          sketchbook={openBook}
          fromStudio={fromStudio}
          paused={studioState.open || !!lockModal || !!saveTarget}
          onSettings={() => editingBook && openStudioOrLogin('sketchbooks', openBook.id)}
          adminToken={editingBook ? adminToken : undefined}
          visitorMode={!editingBook}
          theme={theme}
          onToggleTheme={toggleTheme}
          onClose={() => {
            setOpenBookRef(null);
            if (fromStudio) openStudioOrLogin();
            setFromStudio(false);
          }}
          onSaveSketchbook={() => void handleSaveBook(openBook)}
          onLockAction={() => handleToggleLockBook(openBook)}
          onUpdateSketchbook={handleUpdateSketchbook}
          onNotify={notify}
        />
      )}

      {showAdminLogin && (
        <AdminLoginModal
          onClose={() => setShowAdminLogin(false)}
          onLogin={handleAdminLogin}
        />
      )}

      {studioState.open && adminVerified && (
        <StudioModal
          assigned={assigned}
          data={data}
          adminToken={adminToken}
          initialTab={studioState.tab}
          initialSketchbookId={studioState.sketchbookId}
          onClose={() => setStudioState((s) => ({ ...s, open: false }))}
          onSignOut={handleAdminSignOut}
          onChange={handleDataChange}
          onSketchbooksChanged={(nextBooks) =>
            setData((prev) => (prev ? { ...prev, sketchbooks: nextBooks } : prev))
          }
          onUpdateSketchbook={handleUpdateSketchbook}
          onSaveSketchbook={(book) => void handleSaveBook(book)}
          onOpenSketchbook={openFromStudio}
          onLockSketchbook={(book, mode) => setLockModal({ bookId: book.id, mode })}
          onReset={() => void handleReset()}
          onNotify={notify}
        />
      )}

      {lockModal && lockModalBook && (
        <LockModal
          sketchbook={lockModalBook}
          mode={lockModal.mode}
          onClose={() => setLockModal(null)}
          onConfirm={async () => {
            const complete = lockModal.mode === 'set';
            const slug = getSketchbookSlug(lockModalBook);
            const id = lockModalBook.id;
            if (bookSyncTimers.current[id]) {
              window.clearTimeout(bookSyncTimers.current[id]);
              delete bookSyncTimers.current[id];
              await syncBook(lockModalBook);
            } else {
              await bookWrites.current[id];
            }
            const updated = await setLockModeRemote(slug, complete, adminToken);
            setData((prev) => prev && ({
              ...prev,
              sketchbooks: prev.sketchbooks.map((book) => book.id === updated.id ? updated : book),
            }));
            setLockModal(null);
            notify(complete ? 'This sketchbook is now private to Studio.' : 'Visitors can now view the drawings.');
          }}
        />
      )}

      {saveTarget && <PremiumSave title={saveTarget.title}
        onClose={() => setSaveTarget(null)} onSave={code => saveWithPass(saveTarget, code)} />}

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
