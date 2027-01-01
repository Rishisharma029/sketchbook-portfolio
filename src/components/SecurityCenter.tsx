import { useEffect, useState } from 'react';
import { botCheck } from '../turnstile';

type Status = {
  alerts: {event:string; at:string}[];
  snapshots: {day:string; count:string; completed:string}[];
};

export function SecurityCenter({token,revoke}:{token:string;revoke:()=>void}) {
  const [status,setStatus] = useState<Status>();
  const [day,setDay] = useState('');
  const [keys,setKeys] = useState<string[]>([]);
  const [key,setKey] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const auth = {'X-Admin-Token':token};
  useEffect(() => {
    const abort = new AbortController();
    const refresh = async () => {
      try {
        const result = await fetch('/api/admin/security',{headers:auth,signal:abort.signal,cache:'no-store'});
        if (!result.ok) throw new Error();
        setStatus(await result.json());
      } catch { if (!abort.signal.aborted) setStatus(undefined); }
    };
    void refresh();
    const timer = window.setInterval(refresh,60000);
    return () => {abort.abort(); clearInterval(timer);};
  },[token]);
  useEffect(() => {
    if (!day) return;
    const abort = new AbortController();
    fetch('/api/admin/backup?day='+day,{headers:auth,signal:abort.signal})
      .then(async res => {
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!abort.signal.aborted) setKeys(data.keys);
      }).catch(()=>{if (!abort.signal.aborted) setError('Could not load this backup.');});
    return () => abort.abort();
  },[day,token]);

  async function restore(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!key || busy || !window.confirm('Replace '+key+' with the '+day+' UTC backup? This may change published content or access. Studio will reload.')) return;
    const form = e.currentTarget;
    const passcode = new FormData(form).get('passcode');
    form.reset();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/restore?day='+day,{
        method:'POST',body:JSON.stringify({key,passcode}),
        headers:{...auth,'Content-Type':'application/json','X-Turnstile-Token':await botCheck('restore')},
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Restore failed.');
      window.location.reload();
    } catch (err) { setError(err instanceof Error ? err.message : 'Recovery could not be confirmed.'); }
    finally { setBusy(false); }
  }
  const latest = status?.snapshots[0];
  return <details className="registry-panel">
    <summary>Security &amp; recovery · {status ? status.alerts.length+' recent alerts' : 'Checking status…'}</summary>
    <div className="stack-sm small-copy">
      <div className="row-between">
        <strong>Studio sessions end after two hours</strong>
        <button type="button" className="btn-secondary" onClick={() => {
          if (window.confirm('Sign out every Studio session, including the main administrator and LILY?')) revoke();
        }}>Sign out all devices</button>
      </div>
      <strong>Recent security alerts</strong>
      {!status && <p role="status">Waiting for server status. Studio retries every minute.</p>}
      {status?.alerts.length === 0 && <p>No recent alerts.</p>}
      {status?.alerts.map(a => <div key={a.at+a.event}>{a.event} · {new Date(a.at).toLocaleString()}</div>)}
      <strong>Daily backups · 31 days</strong>
      <p>{latest ? 'Latest backup completed '+new Date(latest.completed).toLocaleString() : 'Waiting for the first complete backup.'}</p>
      <label className="field">Backup date (UTC)
        <select className="input" disabled={busy} value={day} onChange={e => {setKeys([]);setKey('');setDay(e.target.value);setError('');}}>
          <option value="">Choose backup</option>
          {status?.snapshots.map(s => <option key={s.day} value={s.day}>{s.day} · {s.count} files</option>)}
        </select>
      </label>
      {keys.length > 0 && <label className="field">File to restore
        <select className="input" disabled={busy} value={key} onChange={e=>setKey(e.target.value)}>
          <option value="">Choose file</option>
          {keys.map(k => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>}
      {key && <form className="stack-sm" onSubmit={restore}>
        <p>Restores one file. The previous version is saved privately for 31 days. Check related files and lock settings after recovery.</p>
        <input name="passcode" type="password" autoComplete="current-password" className="input" required placeholder="Main Studio password" />
        <button className="btn-secondary" disabled={busy}>Restore selected file</button>
      </form>}
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}
