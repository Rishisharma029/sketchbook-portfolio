import { useEffect, useState } from 'react';
import { Crown, X } from 'lucide-react';

export function PremiumSave({ title, onClose, onSave }: {
  title: string;
  onClose: () => void;
  onSave: (code: string) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Premium save"
    onClick={() => !busy && onClose()} onKeyDown={e => { if (e.key === 'Escape' && !busy) onClose(); }}>
    <div className="modal-card modal-card--narrow" onClick={e => e.stopPropagation()}>
      <div className="modal-header">
        <h2 className="modal-title row-inline"><Crown size={17} /> Save with Premium</h2>
        <button className="icon-btn" disabled={busy} onClick={onClose} aria-label="Close"><X size={16} /></button>
      </div>
      <form className="stack-md" onSubmit={async e => {
        e.preventDefault();
        if (busy || !code.trim()) return;
        setBusy(true);
        setError('');
        try { await onSave(code.trim()); }
        catch (err) { setError(err instanceof Error ? err.message : 'Unable to save.'); }
        finally { setBusy(false); }
      }}>
        <p className="body-copy">Enter your Premium pass to download “{title}”. Ask the studio owner for a pass. Reading, likes and comments are free.</p>
        <label className="field">
          <span className="field__label">Premium pass</span>
          <input type="password" autoFocus autoComplete="off" className="input" required
            value={code} onChange={e => setCode(e.target.value)} />
        </label>
        {error && <div role="alert" className="lock-error">{error}</div>}
        <div className="row-actions">
          <button className="btn-secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Save sketchbook'}</button>
        </div>
      </form>
    </div>
  </div>;
}

export function PremiumMembers({ token }: { token: string }) {
  const [passes, setPasses] = useState<{ id: string; label: string }[]>([]);
  const [label, setLabel] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  async function manage(method: 'GET' | 'POST' | 'DELETE', body?: object) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/premium', {
        method, headers: { 'X-Admin-Token': token, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body), cache: 'no-store',
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Cannot manage passes.');
      setPasses(result.passes);
      setCode(result.code || '');
      if (method === 'POST') setLabel('');
    } catch (err) { setError(err instanceof Error ? err.message : 'Cannot manage passes.'); }
    finally { setBusy(false); }
  }
  useEffect(() => { void manage('GET'); }, [token]);

  return <div className="stack-lg">
    <form className="inline-card stack-sm" onSubmit={e => { e.preventDefault(); void manage('POST', { label }); }}>
      <h3 className="subhead">Premium passes</h3>
      <p className="body-copy">Issue one pass per member. Anyone holding a pass can save sketchbooks they can already view. Revoke a pass to stop future downloads.</p>
      <div className="row-actions">
        <input className="input flex-1" maxLength={80} aria-label="Member label" placeholder="Member name or reference"
          value={label} onChange={e => setLabel(e.target.value)} />
        <button className="btn-primary" disabled={busy || !label.trim() || !!code}>Issue pass</button>
      </div>
      {code && <div className="stack-sm" role="status">
        <strong>Copy this pass now. It will only be shown once.</strong>
        <input className="input" aria-label="New Premium pass" readOnly value={code} onFocus={e => e.target.select()} />
        <button type="button" className="btn-secondary" onClick={() => setCode('')}>Done</button>
      </div>}
    </form>
    {error && <div className="lock-error" role="alert">{error}</div>}
    {!busy && !passes.length && !error && <p className="muted">No active passes.</p>}
    {passes.map(pass => <div className="row-between" key={pass.id}>
      <span>{pass.label}</span>
      <button disabled={busy || !!code} className="btn-ghost-danger" onClick={() => {
        if (window.confirm(`Revoke the pass for ${pass.label}?`)) void manage('DELETE', { id: pass.id });
      }}>Revoke</button>
    </div>)}
  </div>;
}
