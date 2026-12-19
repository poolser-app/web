import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App.tsx';
import { fixture, wallet } from './fixtures.ts';
import { chain } from '../src/contracts.ts';
import { networkById, saveNetworks } from '../src/networks.ts';
import { RequestBudget, delay } from '../src/rpc.ts';
import { savePreferences } from '../src/storage.ts';
import { saveWalletState } from '../src/wallets.ts';
import { saveHistorySettings } from '../src/historyStore.ts';
import { operationDefaults, operationsKey, saveOperations } from '../src/operations.ts';
import '../src/style.css';

// Use a dedicated QA origin. All transport and notification delivery stay fictional.
const params = new URLSearchParams(location.search), history = params.has('history');
if (params.has('fresh')) {
  for (const key of Object.keys(localStorage)) if (key.startsWith('poolser:')) localStorage.removeItem(key);
  savePreferences(localStorage, { wallet, publicRpc: true, theme: params.has('dark') ? 'dark' : 'light', sort: 'valueUSD', attentionOnly: false, mode: 'live' });
  saveWalletState(localStorage, { wallets: [{ address: wallet, name: 'Fictional harbour', color: 0 }], selected: wallet, lists: {}, hidden: {} });
  saveNetworks(localStorage, [1]); saveHistorySettings(localStorage, history);
  saveOperations(localStorage, { ...operationDefaults, refreshMinutes: 1, notifyRange: params.get('permission') === 'granted' });
  history && sessionStorage.setItem('operations-history', 'true');
  const clean = new URL(location.href); clean.searchParams.delete('fresh'); window.history.replaceState({}, '', clean);
}
let requests = 0, starts = 0, aborts = 0, notifications = 0, permissionRequests = 0, outside = false, slow = false, fail = false;
let changed = () => {};
const permission = params.get('permission') ?? 'default';
if (permission === 'unsupported') Object.defineProperty(window, 'Notification', { value: undefined, configurable: true });
else {
  class FictionalNotification {
    static permission = permission as NotificationPermission;
    static async requestPermission() { permissionRequests++; this.permission = 'granted'; changed(); return 'granted' as const; }
    constructor() { notifications++; changed(); }
  }
  Object.defineProperty(window, 'Notification', { value: FictionalNotification, configurable: true });
}
const budgetRun = RequestBudget.prototype.run;
RequestBudget.prototype.run = function<T>(_credits: number, signal: AbortSignal, work: () => Promise<T>): Promise<T> { return budgetRun.call(this, 0, signal, work) as Promise<T>; };
const mocks = new Map<number, ReturnType<typeof fixture>>();
window.fetch = async (input, init) => {
  const url = String(input), network = [1, 8453].map(networkById).find(n => url === n.publicRPC || url.startsWith(`https://${n.infuraHost}.infura.io/v3/`));
  if (network) {
    requests++; changed();
    const { id, method } = JSON.parse(String(init?.body));
    if (method === 'eth_chainId') {
      starts++; const head = (network.v4Deployment ?? chain.v4Deployment) + (history ? 300100n : 100n) + BigInt(starts);
      mocks.set(network.id, fixture({ chain: network, head, ...(history ? { historyMint: head - 300000n, owners: { '1': wallet, '2': wallet } } : {}), v3Tick: outside ? 220000 : 200000, v4Tick: outside ? -180000 : -200000 }));
    }
    try { await delay(slow ? 200 : 2, init?.signal ?? undefined); }
    catch (error) { aborts++; changed(); throw error; }
    if (!navigator.onLine || fail) return Response.json({ jsonrpc: '2.0', id, error: { code: -32000, message: 'access denied https://fictional.invalid/never-export-this-credential' } });
    return mocks.get(network.id)!.fetcher(input, init);
  }
  if (url.startsWith('https://api.coingecko.com') || url.startsWith('https://coins.llama.fi')) return [...mocks.values()][0].fetcher(input, init);
  // Artwork is optional in this fixture; no request leaves the QA origin.
  return new Response('', { status: 404 });
};
if (params.get('storage') === 'corrupt') localStorage.setItem(operationsKey, '{broken');
if (params.get('storage') === 'quota') Storage.prototype.setItem = () => { throw new DOMException('quota', 'QuotaExceededError'); };
if (params.get('storage') === 'unavailable') Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('disabled', 'SecurityError'); } });
if (params.has('large')) document.documentElement.style.fontSize = '200%';
function Checks() {
  const [, update] = useState(0); changed = () => update(n => n + 1);
  return <><aside className="app-shell qa-fixture"><style>{`.qa-fixture output {display:block;overflow-wrap:anywhere;max-width:100%;font-size:12px}.qa-fixture button {min-height:44px}`}</style><h1>Fictional operational checks</h1><p className="field-note">Real App · mocked RPC/prices/notifications · zero-credit QA pacing · no external traffic</p><div className="settings-actions"><button onClick={() => { outside = true; changed(); }}>Set outside range</button><button onClick={() => { outside = false; changed(); }}>Set inside range</button><label><input type="checkbox" checked={slow} onChange={e => { slow = e.target.checked; changed(); }}/> Slow reads</label><label><input type="checkbox" checked={fail} onChange={e => { fail = e.target.checked; changed(); }}/> Fail reads</label></div><output data-testid="operations-counts">{JSON.stringify({ requests, starts, aborts, notifications, permissionRequests, outside })}</output></aside><App/></>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Checks/></StrictMode>);
