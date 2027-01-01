import React, { useState } from 'react';
import { Lock, LockOpen, X } from 'lucide-react';
import type { Sketchbook } from '../types';

export type LockModalMode = 'set' | 'remove';

interface LockModalProps {
  sketchbook: Sketchbook;
  mode: LockModalMode;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export const LockModal: React.FC<LockModalProps> = ({ sketchbook, mode, onClose, onConfirm }) => {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    setBusy(true);
    try {
      await onConfirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change visibility.');
    } finally {
      setBusy(false);
    }
  };

  const heading = mode === 'set' ? 'Enable Complete lock?' : 'Switch to Partial lock?';
  const description = mode === 'set'
    ? `Only authorized Studio accounts will be able to view and edit “${sketchbook.title}” in Studio. Shared links will stop working for visitors.`
    : `Anyone can view the drawings in “${sketchbook.title}”. Only authorized Studio accounts can edit or upload drawings.`;

  return (
    <div
      className="modal-backdrop"
      onClick={busy ? undefined : onClose}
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
          <button type="button" className="icon-btn" onClick={busy ? undefined : onClose} aria-label="Close">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="stack-md">
          <p className="body-copy muted" style={{ marginBottom: 0 }}>
            {description}
          </p>

          {error && (
            <div className="lock-error" role="alert">
              {error}
            </div>
          )}

          <div className="modal-actions row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn-secondary" onClick={busy ? undefined : onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? 'Saving…' : mode === 'set' ? 'Enable Complete lock' : 'Enable Partial lock'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
