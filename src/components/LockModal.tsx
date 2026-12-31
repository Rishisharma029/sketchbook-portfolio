import React, { useState } from 'react';
import { Lock, LockOpen, X, Eye, EyeOff } from 'lucide-react';
import type { Sketchbook } from '../types';

export type LockModalMode = 'set' | 'unlock' | 'remove';

interface LockModalProps {
  sketchbook: Sketchbook;
  mode: LockModalMode;
  actionLabel?: string; // 'open' | 'save'
  onClose: () => void;
  onSetLock: (passcode: string, hint: string) => Promise<void>;
  onUnlock: (passcode: string) => Promise<void>;
  onRemoveLock: (passcode: string) => Promise<void>;
}

export const LockModal: React.FC<LockModalProps> = ({
  sketchbook,
  mode,
  actionLabel = 'open',
  onClose,
  onSetLock,
  onUnlock,
  onRemoveLock,
}) => {
  const [passcode, setPasscode] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [hint, setHint] = useState(sketchbook.passwordHint || '');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleaned = passcode.trim();
    if (mode !== 'remove' && !cleaned) {
      setError('Please enter a passcode.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'set') {
        if (cleaned.length < 3) {
          setError('Use at least 3 characters.');
          return;
        }
        if (cleaned !== confirmPass.trim()) {
          setError('Passcodes do not match.');
          return;
        }
        await onSetLock(cleaned, hint.trim());
        return;
      }

      if (mode === 'remove') {
        await onRemoveLock(cleaned);
      } else {
        await onUnlock(cleaned);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect passcode. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const heading =
    mode === 'set'
      ? 'Lock sketchbook'
      : mode === 'remove'
        ? 'Remove sketchbook lock'
        : 'Sketchbook locked';

  const description =
    mode === 'set'
      ? `Protect "${sketchbook.title}" on the server. Anyone visiting its URL will need this passcode to view, save, or edit its pages.`
      : mode === 'remove'
        ? `Enter the current passcode to permanently unlock "${sketchbook.title}" on the server.`
        : `Enter the passcode to ${actionLabel} "${sketchbook.title}".`;

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={heading}
    >
      <div className="modal-card modal-card--narrow" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="lock-modal__head">
            {mode === 'remove' ? (
              <LockOpen size={15} strokeWidth={1.6} />
            ) : (
              <Lock size={15} strokeWidth={1.6} />
            )}
            <h2 className="modal-title">{heading}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="stack-md">
          <p className="body-copy muted" style={{ marginBottom: 0 }}>
            {description}
          </p>

          <label className="field">
            <span className="field__label">
              {mode === 'set' ? 'New passcode' : 'Passcode'}
            </span>
            <div className="password-input-wrap">
              <input
                type={showPass ? 'text' : 'password'}
                className="input"
                autoFocus
                required={mode !== 'remove'}
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                  if (error) setError('');
                }}
                placeholder={mode === 'remove' ? 'Optional (admin authorized)' : 'Enter passcode'}
              />
              <button
                type="button"
                className="password-eye-btn"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Hide passcode' : 'Show passcode'}
              >
                {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </label>

          {mode === 'set' && (
            <>
              <label className="field">
                <span className="field__label">Confirm passcode</span>
                <input
                  type={showPass ? 'text' : 'password'}
                  className="input"
                  required
                  value={confirmPass}
                  onChange={(e) => {
                    setConfirmPass(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Re-enter passcode"
                />
              </label>

              <label className="field">
                <span className="field__label">Hint (optional)</span>
                <input
                  type="text"
                  className="input"
                  value={hint}
                  onChange={(e) => setHint(e.target.value)}
                  placeholder="Shown if someone forgets the passcode"
                />
              </label>
            </>
          )}

          {mode !== 'set' && sketchbook.passwordHint && (
            <div className="lock-hint">Hint: {sketchbook.passwordHint}</div>
          )}

          {error && (
            <div className="lock-error" role="alert">
              {error}
            </div>
          )}

          <div className="modal-actions row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy
                ? 'Verifying…'
                : mode === 'set'
                  ? 'Lock sketchbook'
                  : mode === 'remove'
                    ? 'Remove lock'
                    : actionLabel === 'save'
                      ? 'Unlock & Save'
                      : 'Unlock & Open'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
