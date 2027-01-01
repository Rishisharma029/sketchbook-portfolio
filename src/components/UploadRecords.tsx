import { useState } from 'react';

type Row = {
  imageId: string; accountId: string; title?: string; kind?: string; bookTitle?: string;
  signedBy?: string; uploaderId?: string; uploadedAt?: string; sha256?: string; sourceSha256?: string;
};
type Results = { platformId: string; accountId: string; records: Row[]; current: Row[]; cursor?: string };

export function UploadRecords({token}: {token: string}) {
  const [data, setData] = useState<Results>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load(id: string, cursor = '') {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/admin/registry?' + new URLSearchParams({id, cursor}),
        {headers:{'X-Admin-Token':token},cache:'no-store'});
      if (!response.ok) throw new Error();
      const next: Results = await response.json();
      if (cursor && data) next.records = [...data.records,...next.records];
      setData(next);
    } catch { setError('Could not load upload records. Check your Studio session.'); }
    finally { setBusy(false); }
  }
  return <details className="registry-panel" onToggle={e => {
    if (e.currentTarget.open && !data && !busy) void load(query);
  }}>
    <summary>My Studio ID &amp; upload records</summary>
    <div className="stack-sm registry-info">
      {data && <div>Signed-in account<code>{data.accountId}</code>Platform<code>{data.platformId}</code></div>}
      <form className="row-between" onSubmit={e => {e.preventDefault(); void load(query);}}>
        <input className="input" placeholder="Image ID, signature code or account ID" aria-label="Search uploads"
          value={query} disabled={busy} onChange={e => {setQuery(e.target.value);setData(undefined);}} />
        <button className="btn-secondary" disabled={busy}>{busy ? 'Loading…' : 'Search'}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {data && <>
        <strong>Private upload history</strong>
        <small>Fingerprints identify exact file versions. Earlier uploads may only appear under current images.</small>
        {data.records.map(r => <details key={r.imageId}>
          <summary>{r.bookTitle || r.kind} · {r.imageId.slice(5,17)} · {r.uploadedAt}</summary>
          Image ID<code>{r.imageId}</code>Uploaded by<code>{r.uploaderId}</code>
          Assigned account<code>{r.accountId}</code>
          {r.signedBy && <p>Signed as {r.signedBy}</p>}
          {r.sourceSha256 && <>Submitted file SHA-256<code>{r.sourceSha256}</code></>}
          Stored file SHA-256<code>{r.sha256}</code>
        </details>)}
        {data.cursor && <button className="btn-secondary" type="button" disabled={busy} onClick={() => void load(query,data.cursor)}>More records</button>}
        {!data.records.length && !data.cursor && <p>No matching upload history.</p>}
        <details><summary>Current images ({data.current.length})</summary>
          {data.current.map(r => <p key={r.imageId}>{r.title}<code>{r.imageId}</code></p>)}
        </details>
      </>}
    </div>
  </details>;
}
