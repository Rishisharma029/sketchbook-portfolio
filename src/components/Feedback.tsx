import { useEffect, useRef, useState } from 'react';
import { Heart, MessageCircle, X } from 'lucide-react';
import { botCheck } from '../turnstile';

type Comment = { id: string; name: string; text: string; createdAt: number; canRemove: boolean };
type Thread = { likes: number; liked: boolean; count: number; comments: Comment[] };
type Props = {
  slug: string;
  token?: string;
  drawings: { id: string; label: string }[];
};

let visitorId = '';
function getVisitorId() {
  if (!visitorId) {
    visitorId = crypto.randomUUID();
    try {
      visitorId = localStorage.getItem('studio_visitor') || visitorId;
      localStorage.setItem('studio_visitor', visitorId);
    } catch { /* Keep the session ID in memory when storage is disabled. */ }
  }
  return visitorId;
}

export function Feedback({ slug, token, drawings }: Props) {
  const [page, setPage] = useState(drawings[0]?.id || '');
  return (
    <div className="feedback">
      {drawings.length ? (
        <select aria-label="Like or comment on" value={page} onChange={e => setPage(e.target.value)}>
          <option value="">Sketchbook</option>
          {drawings.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
        </select>
      ) : <span>Sketchbook</span>}
      <Discussion key={page} token={token}
        label={drawings.find(d => d.id === page)?.label || 'Sketchbook'}
        url={`/api/sketchbooks/${encodeURIComponent(slug)}/feedback?${page ? 'page=' + encodeURIComponent(page) : ''}`} />
    </div>
  );
}

function Discussion({ url, token, label }: { url: string; token?: string; label: string }) {
  const [thread, setThread] = useState<Thread>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const active = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);

  async function load(action?: Record<string, unknown>, limit = thread?.comments.length || 20) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(url + '&limit=' + limit, {
        method: action ? 'POST' : 'GET',
        signal: controller.signal,
        headers: {
          'X-Visitor-Id': getVisitorId(),
          ...(token ? { 'X-Admin-Token': token } : {}),
          ...(action ? { 'Content-Type': 'application/json', 'X-Turnstile-Token': await botCheck('feedback') } : {}),
        },
        body: action ? JSON.stringify(action) : undefined,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load feedback.');
      if (controller.signal.aborted) return;
      setThread(data);
      if (action?.action === 'comment') {
        setText('');
        list.current?.scrollTo(0, 0);
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    void load();
    return () => active.current?.abort();
  }, [url, token]);

  return <>
    <button className="reaction" aria-label={thread?.liked ? 'Unlike ' + label : 'Like ' + label}
      aria-pressed={!!thread?.liked} disabled={!thread || busy}
      onClick={() => void load({ action: 'like', liked: !thread?.liked })}>
      <Heart size={16} fill={thread?.liked ? 'currentColor' : 'none'} /> {thread?.likes ?? '–'}
    </button>
    <button className="reaction" aria-expanded={open} onClick={() => {
      if (!open && !busy) void load();
      setOpen(!open);
    }}>
      <MessageCircle size={16} /> Comments {thread?.count ?? ''}
    </button>
    {error && !open && <span role="alert">{error}</span>}
    {open && <div className="discussion-shade" onClick={() => setOpen(false)}>
      <section className="discussion" role="dialog" aria-label={'Comments on ' + label}
        onClick={e => e.stopPropagation()} onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'Escape') setOpen(false);
        }}>
        <div className="row-between">
          <h2>Comments · {label}</h2>
          <button autoFocus className="icon-btn" aria-label="Close comments" onClick={() => setOpen(false)}><X size={18} /></button>
        </div>
        <div className="discussion-list" ref={list} aria-live="polite">
          {!thread && busy && <p>Loading comments…</p>}
          {thread?.count === 0 && <p>Be the first to leave a comment.</p>}
          {thread?.comments.map(c => <article key={c.id}>
            <div className="row-between">
              <strong>{c.name}</strong>
              <time>{new Date(c.createdAt).toLocaleDateString()}</time>
            </div>
            <p>{c.text}</p>
            {c.canRemove && <button className="quiet-action" disabled={busy} onClick={() => {
              if (window.confirm('Remove this comment?')) void load({ action: 'remove', id: c.id });
            }}>Remove</button>}
          </article>)}
          {thread && thread.count > thread.comments.length && <button className="btn-secondary"
            disabled={busy} onClick={() => void load(undefined, thread.comments.length + 20)}>Older comments</button>}
        </div>
        <form onSubmit={e => {
          e.preventDefault();
          if (!busy && text.trim()) void load({ action: 'comment', text, name });
        }}>
          <input className="input" aria-label="Display name" placeholder="Name (optional)" maxLength={40}
            value={name} onChange={e => setName(e.target.value)} />
          <textarea className="input" aria-label="Comment" placeholder="Write a comment…" rows={3}
            value={text} required maxLength={500} disabled={busy && !!text} onChange={e => setText(e.target.value)} />
          {error && <span role="alert">{error}</span>}
          <div className="row-between">
            <span>Public comment · {text.length}/500</span>
            <button className="btn-primary" disabled={!thread || busy || !text.trim()}>Post comment</button>
          </div>
        </form>
      </section>
    </div>}
  </>;
}
