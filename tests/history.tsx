import { createRoot } from 'react-dom/client';
import { Portfolio } from '../src/App.tsx';
import { demoSnapshot } from '../src/demo.ts';
import { applyTheme } from '../src/theme.ts';
import '../src/style.css';
const params = new URLSearchParams(location.search), state = params.get('state');
applyTheme(params.get('theme') === 'dark' ? 'dark' : 'light');
if (params.has('large')) document.documentElement.style.fontSize = '200%';
const snapshot = demoSnapshot();
snapshot.positions = snapshot.positions.map((p, index) => {
  if (state === 'syncing' && index === 0) return { ...p, history: { ...p.history!, status: 'syncing', claimed: null, openedAt: null, notice: 'Claimed history is syncing. Refresh resumes the saved checkpoint.' } };
  if (state === 'unknown') return { ...p, history: { ...p.history!, status: 'unknown', claimed: null, openedAt: null, days: {} } };
  if (state === 'unpriced') return { ...p, token0: { ...p.token0, price: null }, token1: { ...p.token1, price: null }, feesUSD: null, valueUSD: null };
  if (state === 'zero' && index === 0) return { ...p, fees0: 0, fees1: 0, feesUSD: 0, history: { ...p.history!, claimed: ['0', '0'], days: Object.fromEntries(Object.entries(p.history!.days).map(([key, day]) => [key, { ...day, raw0: '0', raw1: '0' }])) } };
  if (state === 'young' && index === 0) return { ...p, history: { ...p.history!, openedAt: Date.now() - 3600000 } };
  if (state === 'gaps') { const days = { ...p.history!.days }; Object.keys(days).forEach((key, i) => { if (i % 3 === 0) delete days[key]; }); return { ...p, history: { ...p.history!, days } }; }
  return p;
});
createRoot(document.getElementById('root')!).render(<div className="app-shell"><p className="field-note">Fictional fee history · {state ?? 'complete'} · not connected</p><Portfolio snapshot={snapshot}/></div>);
