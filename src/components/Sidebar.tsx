import React from 'react';
import { Mail, Instagram, Flower2, Menu, X, Sun, Moon } from 'lucide-react';
import type { ActiveSection, SiteProfile } from '../types';

interface SidebarProps {
  profile: SiteProfile;
  activeSection: ActiveSection;
  onSelectSection: (section: ActiveSection) => void;
  onOpenStudio: () => void;
  onOpenNewsletter: () => void;
  mobileOpen: boolean;
  onToggleMobile: (open: boolean) => void;
  visitorMode: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

const NAV_ITEMS: { id: ActiveSection; label: string }[] = [
  { id: 'collections', label: 'Collections' },
  { id: 'about', label: 'About' },
  { id: 'cv', label: 'CV' },
  { id: 'sketchbooks', label: 'Sketchbooks' },
  { id: 'commissions', label: 'Commissions & contact' },
  { id: 'terms', label: 'Terms & Conditions' },
  { id: 'privacy', label: 'Privacy Policy' },
  { id: 'rights', label: 'Artwork rights' },
];

export const Sidebar: React.FC<SidebarProps> = ({
  profile,
  activeSection,
  onSelectSection,
  onOpenStudio,
  onOpenNewsletter,
  mobileOpen,
  onToggleMobile,
  visitorMode,
  theme,
  onToggleTheme,
}) => {
  const handleNav = (section: ActiveSection) => {
    onSelectSection(section);
    onToggleMobile(false);
  };

  return (
    <>
      <header className="mobile-header">
        <button
          className="mobile-brand"
          onClick={() => handleNav('sketchbooks')}
          type="button"
        >
          {profile.artistName}
        </button>
        <div className="mobile-header__actions">
          <button
            className="icon-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
            type="button"
          >
            {theme === 'dark' ? <Sun size={16} strokeWidth={1.6} /> : <Moon size={16} strokeWidth={1.6} />}
          </button>
          <button
            className="icon-btn"
            onClick={() => onToggleMobile(!mobileOpen)}
            aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'}
            type="button"
          >
            {mobileOpen ? <X size={18} strokeWidth={1.6} /> : <Menu size={18} strokeWidth={1.6} />}
          </button>
        </div>
      </header>

      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => onToggleMobile(false)}
          aria-hidden="true"
        />
      )}

      <aside className={`sidebar ${mobileOpen ? 'sidebar--open' : ''}`}>
        <div className="sidebar-top">
          <button
            className="artist-name"
            onClick={() => handleNav('sketchbooks')}
            type="button"
          >
            {profile.artistName}
          </button>

          <nav className="sidebar-nav" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  className={`nav-link nav-${item.id} ${isActive ? 'nav-link--active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  {item.label}
                </button>
              );
            })}

            <a className="nav-link nav-registry" href="/verify">Verify artwork ↗</a>
            <button
              type="button"
              onClick={() => {
                onToggleMobile(false);
                onOpenStudio();
              }}
              className="studio-trigger"
              title={visitorMode ? 'Open Studio & Settings' : 'Studio — Upload & Manage'}
              aria-label="Open Studio & Settings"
            >
              <Flower2 size={15} strokeWidth={1.45} />
              <span className="studio-trigger__hint">Studio</span>
            </button>
          </nav>
        </div>

        <div className="sidebar-bottom">
          <button
            type="button"
            className="sidebar-utility"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? (
              <Sun size={13} strokeWidth={1.5} />
            ) : (
              <Moon size={13} strokeWidth={1.5} />
            )}
            <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
          </button>

          <button
            type="button"
            className="sidebar-utility"
            onClick={() => {
              onToggleMobile(false);
              onOpenNewsletter();
            }}
          >
            <Mail size={13} strokeWidth={1.5} />
            <span>Newsletter</span>
          </button>

          {profile.instagramUrl && profile.instagramUrl !== 'https://instagram.com/' && <a
            href={profile.instagramUrl || '#'}
            target="_blank"
            rel="noreferrer"
            className="sidebar-utility"
          >
            <Instagram size={13} strokeWidth={1.5} />
            <span>Instagram</span>
          </a>}
        </div>
      </aside>
    </>
  );
};
