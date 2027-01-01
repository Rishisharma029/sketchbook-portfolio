import { useEffect, useRef, useState } from 'react';

const corners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
export type Signing = { artist: string; corners: string[] };

export function PageSigning({ files, artist, cancel, submit }: {
  files: File[]; artist: string; cancel: () => void; submit: (signature: Signing) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [positions, setPositions] = useState(() => files.map(() => 'bottom-right'));
  const [url, setUrl] = useState('');
  const [size, setSize] = useState({ w: 1, h: 1 });
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    const src = URL.createObjectURL(files[index]);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [files, index]);
  const side = Math.min(size.w, size.h);
  const label = artist + '-XXXXXXXXXXXX';
  const units = 28 + label.length * 16;
  const fraction = Math.min(.68, units * Math.max(.55 / side, 1 / 1050));
  const [vertical, horizontal] = positions[index].split('-');
  return <dialog ref={dialog} className="sign-page" aria-label="Sign drawings"
    onCancel={cancel} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
    onDrop={e => { e.preventDefault(); e.stopPropagation(); }}>
    <div className="stack-sm">
      <div className="row-between"><strong>Sign drawings</strong><span>{index + 1} / {files.length}</span></div>
      <p className="small-copy">Every page will permanently show <b>{artist}</b> and a unique 12-character code, including paid downloads.
        To use a different pen name, cancel and change your artist username in Settings.</p>
      <div className="sign-stage">
        <div style={{ position: 'relative', width: 'min(100%, ' + (36 * size.w / size.h) + 'dvh)' }}>
          <img src={url || undefined} alt={files[index].name} draggable={false}
            onLoad={e => setSize({w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight})} />
          <svg viewBox={'0 0 ' + units + ' 50'} style={{position:'absolute', width: (100 * fraction * side / size.w) + '%',
            [vertical]: 2.5 * side / size.h + '%', [horizontal]: 2.5 * side / size.w + '%', background:'#18181880'}}>
            <text x="14" y="34" fontSize="26" fontFamily="monospace" fill="white">{label}</text>
          </svg>
        </div>
      </div>
      <label className="field">Signature position · approximate preview
        <select className="input" value={positions[index]} onChange={e => {
          const choice = e.target.value;
          setPositions(p => p.map((old,i) => i === index ? choice : old));
        }}>
          {corners.map(c => <option key={c} value={c}>{c.replace('-', ' ')}</option>)}
        </select>
      </label>
      {files.length > 1 && <div className="row-between">
        <button type="button" className="btn-secondary" disabled={!index} onClick={() => setIndex(index-1)}>Previous</button>
        <button type="button" className="btn-secondary" onClick={() => setPositions(files.map(() => positions[index]))}>Apply to all</button>
        <button type="button" className="btn-secondary" disabled={index === files.length-1} onClick={() => setIndex(index+1)}>Next</button>
      </div>}
      <div className="row-between">
        <button className="btn-secondary" type="button" onClick={cancel}>Cancel</button>
        <button className="btn-primary" type="button" onClick={() => submit({artist, corners: positions})}>
          Sign &amp; upload {files.length} {files.length === 1 ? 'page' : 'pages'}
        </button>
      </div>
    </div>
  </dialog>;
}
