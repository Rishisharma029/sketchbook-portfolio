import React, { useState } from 'react';
import { X, Check } from 'lucide-react';

interface NewsletterModalProps {
  description: string;
  onClose: () => void;
  onSubscribe: (email: string) => Promise<void>;
}

export const NewsletterModal: React.FC<NewsletterModalProps> = ({
  description,
  onClose,
  onSubscribe,
}) => {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const [error, setError] = useState('');
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = email.trim();
    if (!cleaned || !cleaned.includes('@')) return;
    try { await onSubscribe(cleaned); }
    catch (err) { setError(err instanceof Error ? err.message : 'Please try again.'); return; }
    setSubmitted(true);
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Newsletter">
      <div className="modal-card modal-card--narrow" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Newsletter</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        {submitted ? (
          <div className="newsletter-done">
            <Check size={18} strokeWidth={1.6} />
            <p>Thank you. You are subscribed to studio updates.</p>
            <button type="button" className="btn-secondary" onClick={onClose}>
              Back to archive
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="stack-md">
            <p className="body-copy muted">{description}</p>
            {error && <p role="alert">{error}</p>}
            <label className="field">
              <span className="field__label">Email address</span>
              <input
                type="email"
                required
                autoFocus
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input"
              />
            </label>
            <div className="modal-actions">
              <button type="submit" className="btn-primary">
                Subscribe
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
