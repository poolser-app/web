import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Portfolio } from '../src/App.tsx';
import { demoSnapshot } from '../src/demo.ts';
import { applyTheme } from '../src/theme.ts';
import '../src/style.css';
const params = new URLSearchParams(location.search);
applyTheme(params.get('theme') === 'dark' ? 'dark' : 'light');
if (params.has('large')) document.documentElement.style.fontSize = '200%';
function Fixture() {
  const [level, setLevel] = useState(params.get('level') ?? '.5'), [state, setState] = useState(params.get('state') ?? 'complete');
  const [mounted, setMounted] = useState(true), [revision, setRevision] = useState(0);
  const snapshot = demoSnapshot(), p = snapshot.positions[0];
  p.history = { ...p.history!, status: 'complete', claimed: ['0', '0'], openedAt: Date.now() - 365.25 * 86400000 };
  p.feesUSD = Number(level) * p.valueUSD!; p.fees0 = p.feesUSD; p.fees1 = 0;
  if (state === 'unknown') p.history = { ...p.history, status: 'unknown', claimed: null, openedAt: null };
  if (['syncing', 'paused', 'blocked'].includes(state)) p.history = { ...p.history, status: 'syncing', syncState: state === 'paused' ? 'paused' : state === 'blocked' ? 'blocked' : 'pending', claimed: null };
  if (state === 'unpriced') { p.token0 = { ...p.token0, price: null }; p.feesUSD = null; p.valueUSD = null; }
  if (state === 'young') p.history.openedAt = Date.now() - 3600000;
  snapshot.positions = [p]; snapshot.updatedAt += revision;
  return <div className="app-shell"><p className="field-note">Fictional motion/return fixtures · no network requests</p>
    <nav className="position-controls" aria-label="Fixture controls"><label>Level <select value={level} onChange={e => setLevel(e.target.value)}>{[0, .25, .5, 1, 1.5].map(n => <option key={n} value={n}>{n * 100}%</option>)}</select></label>
      <label>History <select value={state} onChange={e => setState(e.target.value)}>{['complete', 'unknown', 'syncing', 'paused', 'blocked', 'unpriced', 'young'].map(s => <option key={s}>{s}</option>)}</select></label>
      <button onClick={() => setRevision(n => n + 1)}>Ordinary refresh</button><button onClick={() => setMounted(n => !n)}>{mounted ? 'Unmount' : 'Mount'}</button>
    </nav>{mounted && <Portfolio snapshot={snapshot}/>}<div style={{ height: '110vh' }} aria-hidden="true"/>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
