import React, { useEffect, useRef, useState } from 'react';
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
  lockSketchbookRemote,
  removeLockRemote,
  submitInquiryRemote,
  subscribeNewsletterRemote,
  syncPortfolioMetaRemote,
  unlockSketchbookRemote,
  updateSketchbookRemote,
  verifyAdminRemote,
} from './api';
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
import { AdminLoginModal } from './components/AdminLoginModal';

const ADMIN_STORAGE_KEY = 'lily_admin_token';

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

  // Two-tier auth state: Admin session token + per-sketchbook unlock tokens
  const [adminToken, setAdminToken] = useState<string>(() => {
    try {
      return localStorage.getItem(ADMIN_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [adminVerified, setAdminVerified] = useState(false);
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [unlockTokens, setUnlockTokens] = useState<Record<string, string>>({});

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

  const hydratedFromCloud = useRef(false);
  const metaSyncTimer = useRef<number | null>(null);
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
    void (async () => {
      try {
        const remote = await fetchPortfolioRemote();
        if (!cancelled && remote) {
          hydratedFromCloud.current = true;
          setData(remote);
          return;
        }
      } catch {
        // Fallback offline
      }
      const local = await loadPortfolio();
      if (!cancelled) setData({ ...local, visitorMode: true });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Verify any saved admin session token on load
  useEffect(() => {
    if (!adminToken) {
      setAdminVerified(false);
      return;
    }
    let cancelled = false;
    void verifyAdminRemote(adminToken).then((ok) => {
      if (cancelled) return;
      if (ok) {
        setAdminVerified(true);
        setData((prev) => (prev ? { ...prev, visitorMode: false } : prev));
        // Hydrate private Inbox for signed-in admin
        void fetchPrivateInboxRemote(adminToken)
          .then(({ inquiries, subscribers }) => {
            if (!cancelled) {
              setData((prev) =>
                prev ? { ...prev, inquiries, newsletterSubscribers: subscribers } : prev
              );
            }
          })
          .catch(() => {});
      } else {
        setAdminVerified(false);
        setAdminToken('');
        try {
          localStorage.removeItem(ADMIN_STORAGE_KEY);
        } catch {
          // ignore
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [adminToken]);

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHash();
      setActiveSection(parsed.section);
      setOpenBookRef(parsed.bookRef);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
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
    if (!data) return;
    const resolved = findBook(openBookRef);
    const nextHash = resolved
      ? `#/sketchbooks/${getSketchbookSlug(resolved)}`
      : `#/${activeSection}`;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [activeSection, openBookRef, data]);

  // Deep-link loader: fetches book.json for unlocked books, or prompts Unlock modal if locked
  useEffect(() => {
    if (!data || !openBookRef) return;
    const target = findBook(openBookRef);
    if (!target) return;
    if (target.locked && !adminVerified && !unlockTokens[target.id]) {
      setOpenBookRef(null);
      setLockModal({ bookId: target.id, mode: 'unlock', afterUnlock: 'open' });
      return;
    }
    if (hydratedFromCloud.current && target.pages.length === 0 && (target.pageCount ?? 0) > 0) {
      void fetchSketchbookRemote(getSketchbookSlug(target), {
        adminToken: adminVerified ? adminToken : undefined,
        unlockToken: unlockTokens[target.id],
      })
        .then((fresh) => {
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  sketchbooks: prev.sketchbooks.map((s) => (s.id === fresh.id ? fresh : s)),
                }
              : prev
          );
        })
        .catch(() => {
          if (target.locked) {
            setOpenBookRef(null);
            setLockModal({ bookId: target.id, mode: 'unlock', afterUnlock: 'open' });
          }
        });
    }
  }, [data, openBookRef, adminVerified, adminToken, unlockTokens]);

  useEffect(() => {
    if (!data) return;
    document.title = `${data.profile.artistName} — Sketchbooks & Art Portfolio`;
    const timer = window.setTimeout(() => {
      void savePortfolio(data);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [data]);

  const scheduleMetaSync = (next: PortfolioData) => {
    if (!hydratedFromCloud.current || !adminVerified || !adminToken) return;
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
      localStorage.setItem(ADMIN_STORAGE_KEY, token);
    } catch {
      // ignore
    }
    setAdminToken(token);
    setAdminVerified(true);
    setShowAdminLogin(false);
    setData((prev) => (prev ? { ...prev, visitorMode: false } : prev));
    setStudioState({ open: true, tab: 'sketchbooks', sketchbookId: null });
    notify('Signed in to Studio.');
  };

  const handleAdminSignOut = () => {
    try {
      localStorage.removeItem(ADMIN_STORAGE_KEY);
    } catch {
      // ignore
    }
    setAdminToken('');
    setAdminVerified(false);
    setStudioState((s) => ({ ...s, open: false }));
    setData((prev) =>
      prev
        ? {
            ...prev,
            visitorMode: true,
            inquiries: [],
            newsletterSubscribers: [],
            sketchbooks: prev.sketchbooks.map((s) =>
              s.locked && !unlockTokens[s.id] ? { ...s, pages: [] } : s
            ),
          }
        : prev
    );
    notify('Signed out — back to clean Visitor view.');
  };

  if (!data) {
    return (
      <div className="loading-screen">
        <span>Loading archive…</span>
      </div>
    );
  }

  const effectiveVisitorMode = !adminVerified || data.visitorMode;
  const unlockedBookIds = adminVerified
    ? data.sketchbooks.filter((s) => s.locked).map((s) => s.id)
    : Object.keys(unlockTokens);
  const openBook = findBook(openBookRef);
  const lockModalBook = lockModal
    ? data.sketchbooks.find((s) => s.id === lockModal.bookId) || null
    : null;

  const isLockedForSession = (book: Sketchbook) =>
    Boolean(book.locked) && !adminVerified && !unlockTokens[book.id];

  const handleOpenBook = async (id: string) => {
    const target = findBook(id);
    if (!target) return;
    if (isLockedForSession(target)) {
      setLockModal({ bookId: target.id, mode: 'unlock', afterUnlock: 'open' });
      return;
    }
    setOpenBookRef(getSketchbookSlug(target));
    if (hydratedFromCloud.current) {
      try {
        const fresh = await fetchSketchbookRemote(getSketchbookSlug(target), {
          adminToken: adminVerified ? adminToken : undefined,
          unlockToken: unlockTokens[target.id],
        });
        setData((prev) =>
          prev
            ? {
                ...prev,
                sketchbooks: prev.sketchbooks.map((s) => (s.id === fresh.id ? fresh : s)),
              }
            : prev
        );
      } catch (err) {
        if (err instanceof Error && err.message === 'LOCKED') {
          setUnlockTokens((prev) => {
            const copy = { ...prev };
            delete copy[target.id];
            return copy;
          });
          setOpenBookRef(null);
          setLockModal({ bookId: target.id, mode: 'unlock', afterUnlock: 'open' });
        }
      }
    }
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

  const handleSaveBook = async (book: Sketchbook) => {
    if (isLockedForSession(book)) {
      setLockModal({ bookId: book.id, mode: 'unlock', afterUnlock: 'save' });
      return;
    }
    try {
      await exportSketchbookRemote(getSketchbookSlug(book), book.title, {
        adminToken: adminVerified ? adminToken : undefined,
        unlockToken: unlockTokens[book.id],
      });
      notify(`Saved "${book.title}" sketchbook.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save sketchbook.');
    }
  };

  const handleToggleLockBook = (book: Sketchbook) => {
    if (!book.locked) {
      if (!adminVerified) {
        setShowAdminLogin(true);
        return;
      }
      setLockModal({ bookId: book.id, mode: 'set' });
      return;
    }
    if (unlockTokens[book.id]) {
      setUnlockTokens((prev) => {
        const copy = { ...prev };
        delete copy[book.id];
        return copy;
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              sketchbooks: prev.sketchbooks.map((s) =>
                s.id === book.id
                  ? { ...s, pageCount: s.pages.length || s.pageCount, pages: [] }
                  : s
              ),
            }
          : prev
      );
      if (openBook?.id === book.id) setOpenBookRef(null);
      notify(`Locked "${book.title}".`);
    } else if (adminVerified) {
      setLockModal({ bookId: book.id, mode: 'remove' });
    } else {
      setLockModal({ bookId: book.id, mode: 'unlock', afterUnlock: 'open' });
    }
  };

  const handleUpdateSketchbook = (updated: Sketchbook) => {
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
      void updateSketchbookRemote(updated, adminToken).catch((err) => {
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
    setUnlockTokens({});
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
        {activeSection === 'sketchbooks' && (
          <SketchbooksView
            sketchbooks={data.sketchbooks}
            unlockedBookIds={unlockedBookIds}
            visitorMode={effectiveVisitorMode}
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
            visitorMode={effectiveVisitorMode}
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
            visitorMode={effectiveVisitorMode}
            onGoToCV={() => setActiveSection('cv')}
            onEditProfile={() => openStudioOrLogin('profile', null)}
            onNotify={notify}
          />
        )}

        {activeSection === 'cv' && (
          <CVView
            profile={data.profile}
            sections={data.cv}
            visitorMode={effectiveVisitorMode}
            onEditCV={() => openStudioOrLogin('profile', null)}
          />
        )}

        {activeSection === 'commissions' && (
          <CommissionsView
            profile={data.profile}
            prefillArtwork={prefillArtwork}
            onClearPrefill={() => setPrefillArtwork(null)}
            onSubmitInquiry={(inq) => void handleSubmitInquiry(inq)}
            onNotify={notify}
          />
        )}
      </main>

      {openBook && !isLockedForSession(openBook) && (
        <SketchbookReader
          sketchbook={openBook}
          adminToken={adminVerified ? adminToken : undefined}
          visitorMode={effectiveVisitorMode}
          theme={theme}
          onToggleTheme={toggleTheme}
          onClose={() => setOpenBookRef(null)}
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
          onOpenSketchbook={(id) => void handleOpenBook(id)}
          onLockSketchbook={(book, mode) => setLockModal({ bookId: book.id, mode })}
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
          onSetLock={async (passcode, hint) => {
            const slug = getSketchbookSlug(lockModalBook);
            await lockSketchbookRemote(slug, passcode, hint, adminToken);
            setUnlockTokens((prev) => {
              const copy = { ...prev };
              delete copy[lockModalBook.id];
              return copy;
            });
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    sketchbooks: prev.sketchbooks.map((s) =>
                      s.id === lockModalBook.id
                        ? { ...s, locked: true, passwordHint: hint || undefined }
                        : s
                    ),
                  }
                : prev
            );
            setLockModal(null);
            notify(`"${lockModalBook.title}" is now locked on the server.`);
          }}
          onUnlock={async (passcode) => {
            const slug = getSketchbookSlug(lockModalBook);
            const action = lockModal.afterUnlock || 'open';
            const res = await unlockSketchbookRemote(slug, passcode);
            if (res.token) {
              setUnlockTokens((prev) => ({ ...prev, [lockModalBook.id]: res.token! }));
            }
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    sketchbooks: prev.sketchbooks.map((s) =>
                      s.id === lockModalBook.id ? res.sketchbook : s
                    ),
                  }
                : prev
            );
            setLockModal(null);
            if (action === 'save') {
              await exportSketchbookRemote(slug, lockModalBook.title, {
                unlockToken: res.token,
              });
              notify(`Unlocked & saved "${lockModalBook.title}".`);
            } else {
              setOpenBookRef(slug);
              notify(`Unlocked "${lockModalBook.title}".`);
            }
          }}
          onRemoveLock={async (_passcode) => {
            const slug = getSketchbookSlug(lockModalBook);
            const unlockedBook = await removeLockRemote(slug, adminToken);
            setUnlockTokens((prev) => {
              const copy = { ...prev };
              delete copy[lockModalBook.id];
              return copy;
            });
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    sketchbooks: prev.sketchbooks.map((s) =>
                      s.id === lockModalBook.id
                        ? unlockedBook || { ...s, locked: false, passwordHint: undefined }
                        : s
                    ),
                  }
                : prev
            );
            setLockModal(null);
            notify(`Lock removed from "${lockModalBook.title}".`);
          }}
        />
      )}

      {newsletterOpen && (
        <NewsletterModal
          description={data.profile.newsletterText}
          onClose={() => setNewsletterOpen(false)}
          onSubscribe={(email) => void handleSubscribe(email)}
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
