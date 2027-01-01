import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { botCheck } from '../turnstile';
import type { Sketchbook } from '../types';
import { getSketchbookSlug } from '../db';

type Kind = 'purchase' | 'download';
type Offer = {
  id: string; name?: string; email?: string; amount: number; kind: Kind;
  pages?: string[]; status: 'pending' | 'accepted' | 'declined' | 'paid'; createdAt: number;
};
const labels = { purchase: 'Buy sketchbook', download: 'Digital download' };
const format = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0 });
const feeNote = 'On a completed sale, the creator receives 80% and the company takes 20%.';

export function Prices({ book, update }: { book: Sketchbook; update: (book: Sketchbook) => void }) {
  return <div className="inline-card stack-sm">
    <strong>Starting prices</strong>
    <div className="two-col">
      {(['purchasePrice', 'savePrice'] as const).map(field => (
        <label className="field" key={field}>
          <span className="field__label">{field === 'purchasePrice' ? 'Sketchbook' : 'Download'} (₹)</span>
          <input type="text" inputMode="numeric" className="input" maxLength={8} placeholder="Open to offers"
            value={book[field] ?? ''} onChange={e => {
              const value = e.target.value;
              if (!value || /^[1-9]\d{0,7}$/.test(value)) update({ ...book, [field]: value ? Number(value) : null });
            }} />
        </label>
      ))}
    </div>
    <small className="muted">Buyers must offer at least the starting price. Leave a field blank to accept any positive offer. {feeNote}</small>
  </div>;
}

function receiptFor(book: Sketchbook) {
  const key = 'offer-receipt-' + book.id;
  let value = localStorage.getItem(key);
  if (!value) {
    value = crypto.randomUUID();
    localStorage.setItem(key, value);
  }
  return value;
}

export function Offers({ book, token, onClose }: { book: Sketchbook; token?: string; onClose?: () => void }) {
  const [kind, setKind] = useState<Kind>('purchase');
  const [pass, setPass] = useState('');
  const [offers, setOffers] = useState<Offer[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [minimums, setMinimums] = useState<Partial<Record<Kind, number>>>({});
  const price = minimums[kind] ?? (kind === 'purchase' ? book.purchasePrice : book.savePrice);
  const slug = getSketchbookSlug(book);
  const pending = offers.some(o => o.kind === kind && o.status === 'pending');

  async function downloadOriginal(offer: string, page: string) {
    setBusy(true);
    setError('');
    try {
      const query = new URLSearchParams({ offer, page });
      const response = await fetch('/api/sketchbooks/' + encodeURIComponent(slug) + '/original?' + query, {
        headers: { 'X-Offer-Receipt': receiptFor(book), 'X-Premium-Pass': pass.trim() },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Download unavailable.');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || 'drawing';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download unavailable.');
    } finally { setBusy(false); }
  }

  async function request(method: 'GET' | 'POST' | 'PATCH', body?: object) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (method === 'POST') headers['X-Turnstile-Token'] = await botCheck('offers');
      if (token) headers['X-Admin-Token'] = token;
      else headers['X-Offer-Receipt'] = receiptFor(book);
      const response = await fetch('/api/sketchbooks/' + encodeURIComponent(slug) + '/offers', {
        method, headers, body: body && JSON.stringify(body), cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok && result.minimum) setMinimums(prev => ({ ...prev, [kind]: result.minimum }));
      if (!response.ok) throw new Error(result.error || 'Could not load offers.');
      setOffers(result.offers);
      if (method === 'POST') setNotice('Offer sent. Return here in this browser to check the decision.');
      if (method === 'PATCH') setNotice('Decision saved. The buyer can check it in their browser.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update offers.');
    } finally { setBusy(false); }
  }
  useEffect(() => { void request('GET'); }, [slug, token]);

  const content = <div className="stack-md offers">
    <div className="row-between">
      <h2 className="modal-title">{token ? 'Buyer offers' : 'Make an offer'}</h2>
      {onClose && <button className="icon-btn" aria-label="Close offer" onClick={onClose}><X size={16} /></button>}
    </div>
    {!token && <>
      <strong>{book.title}</strong>
      <div className="segmented">
        {(['purchase', 'download'] as const).map(option => <button type="button" key={option}
          className={kind === option ? 'active' : ''} aria-pressed={kind === option}
          onClick={() => { setKind(option); setError(''); }}>{labels[option]}</button>)}
      </div>
      <div>{price ? 'Starting price ' + format.format(price) : 'Open to offers'}</div>
      {pending ? <p>You have a pending offer for this option.</p> :
        <form className="stack-sm" onSubmit={e => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          if (!busy) void request('POST', { kind, name: fields.get('name'), email: fields.get('email'), amount: Number(fields.get('amount')) });
        }}>
          <label className="field"><span className="field__label">Your offer (₹)</span>
            <input key={kind} className="input" type="number" inputMode="numeric" min={price ?? 1} defaultValue={price ?? ''} max="99999999" step="1" name="amount" required />
          </label>
          <label className="field"><span className="field__label">Name</span>
            <input className="input" name="name" autoComplete="name" required maxLength={80} />
          </label>
          <label className="field"><span className="field__label">Email</span>
            <input className="input" name="email" type="email" autoComplete="email" required maxLength={254} />
          </label>
          <small className="muted">Only the creator and Studio admin see your contact details. No payment is taken. {kind === 'download' && 'Full-size files retain artist signatures and require confirmed payment and a Premium pass. Keep this browser’s site data to claim them.'}</small>
          <button type="submit" disabled={busy} className="btn-primary">Send offer</button>
        </form>}
    </>}
    {error && <div className="lock-error" role="alert">{error}</div>}
    {notice && <div role="status">{notice}</div>}
    <div className="row-between">
      <strong>{token ? 'Received' : 'Your offers on this browser'} ({offers.length})</strong>
      <button className="quiet-action" disabled={busy} onClick={() => void request('GET')}>Refresh</button>
    </div>
    {offers.map(o => <article className="inline-card stack-sm" key={o.id}>
      <div className="row-between"><strong>{labels[o.kind]} · {format.format(o.amount)}</strong>
        <span>{o.status}</span></div>
      <small>{new Date(o.createdAt).toLocaleDateString()}</small>
      {token && <>
        <span>{o.name} · {o.email}</span>
        <small>Creator {format.format(o.amount * .8)} · Company {format.format(o.amount * .2)}</small>
        {o.kind === 'download' && o.status === 'accepted' && (
          <button className="btn-primary" disabled={busy} onClick={() => {
            if (window.confirm(`Have you received ${format.format(o.amount)} from ${o.email}? Confirming releases all current full-size drawings with artist signatures to this buyer with a valid Premium pass.`))
              void request('PATCH', { id: o.id, status: 'paid' });
          }}>Confirm payment received</button>
        )}
        {o.status === 'pending' && <div className="row-actions">
          {(['accepted', 'declined'] as const).map(status => {
            const verb = status === 'accepted' ? 'Accept' : 'Decline';
            return <button key={status} className={status === 'accepted' ? 'btn-primary' : 'btn-secondary'}
              disabled={busy} onClick={() => {
                if (window.confirm(verb + ' this offer of ' + format.format(o.amount) + '? No payment or delivery is automatic.'))
                  void request('PATCH', { id: o.id, status });
              }}>{verb}</button>;
          })}
        </div>}
      </>}
      {!token && o.status === 'paid' && o.pages && <>
        <label className="field">
          <span className="field__label">Payment confirmed · Enter your Premium pass</span>
          <input type="password" autoComplete="off" className="input" value={pass} onChange={e => setPass(e.target.value)} />
        </label>
        {o.pages.map((page, n) => <button key={page} className="btn-secondary" disabled={busy || !pass.trim()}
          onClick={() => void downloadOriginal(o.id, page)}>Download original {n + 1}</button>)}
      </>}
      {o.status === 'accepted' && <small>{token ? 'Contact the buyer to arrange payment and delivery.' : 'The studio can contact you by email to arrange payment and delivery.'}</small>}
    </article>)}
    <small className="muted">{feeNote} Payment is arranged directly with the studio.</small>
  </div>;
  if (token) return content;
  return <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Make an offer"
    onClick={onClose} onKeyDown={e => { if (e.key === 'Escape') onClose?.(); }}>
    <div className="modal-card modal-card--narrow offer-card" onClick={e => e.stopPropagation()}>{content}</div>
  </div>;
}
