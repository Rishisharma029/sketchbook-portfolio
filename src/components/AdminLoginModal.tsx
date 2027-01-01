import React, { useState } from 'react';
import { Flower2, X, Eye, EyeOff } from 'lucide-react';
import { loadTurnstile } from '../turnstile';

interface AdminLoginModalProps {
  onClose: () => void;
  onLogin: (passcode: string) => Promise<void>;
}

export const AdminLoginModal: React.FC<AdminLoginModalProps> = ({ onClose, onLogin }) => {
  const [passcode, setPasscode] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  React.useEffect(() => { void loadTurnstile().catch(err => setError(err.message)); }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!passcode.trim()) {
      setError('Enter your Studio password.');
      return;
    }
    setBusy(true);
    try {
      await onLogin(passcode.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect Studio password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Studio sign in"
    >
      <div className="modal-card modal-card--narrow" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="lock-modal__head">
            <Flower2 size={15} strokeWidth={1.6} />
            <h2 className="modal-title">Studio sign in</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="stack-md">
          <p className="body-copy muted" style={{ marginBottom: 0 }}>
            Enter your Studio password. Cloudflare checks your browser before starting a two-hour session.
          </p>

          <label className="field">
            <span className="field__label">Studio password</span>
            <div className="password-input-wrap">
              <input
                type={showPass ? 'text' : 'password'}
                className="input"
                autoFocus
                required
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Enter Studio password"
              />
              <button
                type="button"
                className="password-eye-btn"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Hide password' : 'Show password'}
              >
                {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </label>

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
              {busy ? 'Signing in…' : 'Open Studio'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
