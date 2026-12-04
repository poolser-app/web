import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { demoSnapshot } from '../src/demo.ts';
import { applyTheme } from '../src/theme.ts';
import type { Position } from '../src/types.ts';
import type { Theme } from '../src/theme.ts';
import '../src/style.css';

type Scenario = 'ready' | 'zero' | 'partial' | 'cors' | 'missing' | 'unsupported' | 'unpriced' | 'unread';
let scenario: Scenario = 'ready', timeOffset = 0, forceFailure = false, requests = 0;
const actualNow = Date.now;
Date.now = () => actualNow() + timeOffset;
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  if (!String(input).startsWith('https://api.geckoterminal.com/')) return originalFetch(input, init);
  requests++;
  document.getElementById('market-requests')!.textContent = String(requests);
  await new Promise(resolve => setTimeout(resolve, 100));
  if (forceFailure || scenario === 'cors') throw new TypeError('Fictional browser access failure');
  if (scenario === 'missing') return Response.json({}, { status: 404 });
  return Response.json({ data: { attributes: { volume_usd: { h24: scenario === 'zero' ? '0' : '48200000' }, reserve_in_usd: scenario === 'partial' ? null : '120000000' } } });
};
// Import after installing fictional market responses; no RPC/key/wallet traffic is made.
const { PositionCard } = await import('../src/App.tsx');
const sample = demoSnapshot().positions[0];
applyTheme('light');
function Fixtures() {
  const [selected, setSelected] = useState<Scenario>('ready');
  const [theme, setTheme] = useState<Theme>('light');
  const [large, setLarge] = useState(false);
  const [stale, setStale] = useState(false);
  const [revision, setRevision] = useState(1);
  const pool = `0x${revision.toString(16).padStart(40, '0')}` as const;
  const p: Position = { ...sample, id: '1234567', pool, chainId: selected === 'unsupported' ? 4326 : 1,
    ...(selected === 'unpriced' ? { feesUSD: null, valueUSD: null, token0: { ...sample.token0, price: null }, token1: { ...sample.token1, price: null } } : {}),
    ...(selected === 'unread' ? { id: 'unread-0', fee: null, pool: null, tick: null, amount0: null, amount1: null, fees0: null, fees1: null, feesUSD: null, valueUSD: null, errors: ['Fictional pool-state failure. Holdings and range are unavailable.', 'Fictional fee failure. This is not a zero balance.'] } : {}),
  };
  return <main className="app-shell"><style>{large ? 'html {font-size:200%}' : ''}</style>
    <h1>Fictional pool details fixtures</h1><p className="field-note">Development only · no wallet, key, signing or RPC requests</p>
    <label className="appearance-row">Appearance<select value={theme} onChange={e => { setTheme(e.target.value as Theme); applyTheme(e.target.value as Theme); }}><option value="light">Light</option><option value="dark">Dark</option></select></label>
    <label>Scenario <select value={selected} onChange={e => { scenario = e.target.value as Scenario; forceFailure = false; setSelected(scenario); setRevision(r => r + 1); }}>
      {['ready', 'zero', 'partial', 'cors', 'missing', 'unsupported', 'unpriced', 'unread'].map(s => <option key={s}>{s}</option>)}
    </select></label>
    <p><label><input type="checkbox" checked={large} onChange={e => setLarge(e.target.checked)}/>200% details text</label></p>
    <p><label><input type="checkbox" checked={stale} onChange={e => setStale(e.target.checked)}/>Stale position</label></p>
    <button className="secondary-button" onClick={() => { timeOffset += 301000; forceFailure = true; }}>Expire pool cache and fail next read</button>
    <p className="field-note">Fictional market requests: <output id="market-requests">{requests}</output>. Reopening fresh Details deduplicates/caches; expired failure retains stale figures.</p>
    <h2>Inverted pair · v3</h2><PositionCard key={`v3-${revision}`} position={p} stale={stale}/>
    <h2>Dynamic fee · v4 PoolKey hash</h2><PositionCard key={`v4-${revision}`} position={{ ...p, chainId: 1, id: '7654321', version: 4, fee: 0x800000, pool: `0x${revision.toString(16).padStart(64, '0')}` }}/>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixtures/>);
