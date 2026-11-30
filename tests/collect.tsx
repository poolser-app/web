import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Portfolio } from '../src/App.tsx';
import { collectFixture } from './collect-fixtures.ts';
import { wallet } from './fixtures.ts';
import { collectKey } from '../src/collect.ts';
import { applyTheme } from '../src/theme.ts';
import '../src/style.css';
const params = new URLSearchParams(location.search);
if (params.has('fresh')) {
  for (const key of Object.keys(sessionStorage)) if (key.startsWith('poolser:collect:')) sessionStorage.removeItem(key);
  const clean = new URL(location.href); clean.searchParams.delete('fresh'); history.replaceState({}, '', clean);
}
const fixture = await collectFixture();
Object.assign(window, { collectQA: fixture });
window.ethereum = params.has('missing') ? undefined : fixture.provider;
applyTheme(params.has('dark') ? 'dark' : 'light');
if (params.has('large')) document.documentElement.style.fontSize = '200%';
// No traffic, signing or notification leaves the fictional fixture.
window.fetch = async () => new Response('', { status: 404 });
function Checks() {
  const [snapshot, setSnapshot] = useState(params.has('multi') ? { ...fixture.snapshot, positions: [...fixture.snapshot.positions, { ...fixture.snapshot.positions[0], chainId: 8453 }] } : fixture.snapshot), [refreshes, setRefreshes] = useState(0), [, render] = useState(0);
  return <main id="portfolio" tabIndex={-1} className="app-shell"><aside className="qa-fixture"><h1>Fictional collection checks</h1><div className="settings-actions"><button onClick={() => fixture.account('0x0000000000000000000000000000000000009999')}>Change account</button><button onClick={() => fixture.account('')}>Disconnect</button><button onClick={() => fixture.account(wallet)}>Restore account</button><button onClick={() => fixture.chain('0x2105')}>Change wallet network</button><button onClick={() => fixture.chain('0x1')}>Restore wallet network</button>{(['batch', 'failSimulation', 'failEstimate', 'unsupportedSend', 'ambiguous', 'rejectSwitch'] as const).map(key => <label key={key}><input type="checkbox" checked={fixture.options[key]} onChange={e => { fixture.options[key] = e.target.checked; render(n => n + 1); }}/>{key}</label>)}<button onClick={() => { fixture.options.rejectVersion = fixture.sends() + 2; }}>Reject next second version</button><button onClick={() => { fixture.options.receipt = 'success'; }}>Successful receipt</button><button onClick={() => { fixture.options.receipt = 'failed'; }}>Failed receipt</button><button onClick={() => setSnapshot(s => ({ ...s, updatedAt: s.updatedAt + 1 }))}>Change snapshot</button></div><output>Refresh reconciliations: {refreshes}</output></aside><Portfolio snapshot={snapshot} onHide={p => setSnapshot(s => ({ ...s, positions: s.positions.filter(item => collectKey(item) !== collectKey(p)) }))} onRefresh={() => { setRefreshes(n => n + 1); setSnapshot(s => ({ ...s, updatedAt: Date.now() })); }}/></main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Checks/></StrictMode>);
