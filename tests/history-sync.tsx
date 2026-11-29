import { createRoot } from 'react-dom/client';
import App from '../src/App.tsx';
import { fixture, wallet } from './fixtures.ts';
import { chain } from '../src/contracts.ts';
import { RequestBudget, delay } from '../src/rpc.ts';
import { HistoryStore, saveHistorySettings } from '../src/historyStore.ts';
import { savePreferences } from '../src/storage.ts';
import { saveWalletState, removeWalletData } from '../src/wallets.ts';
import { saveNetworks } from '../src/networks.ts';
import '../src/style.css';

// Dedicated QA origin only: fictional portfolios, mocked transport and accelerated pacing.
const params = new URLSearchParams(location.search), blocked = params.has('blocked');
if (params.has('fresh')) { new HistoryStore(localStorage).reset(wallet); removeWalletData(localStorage, wallet); }
const head = chain.v4Deployment + 300100n;
const mock = fixture({ head, historyMint: head - 300000n, historyLogsFailure: blocked, owners: { '1': wallet, '2': wallet } });
const budgetRun = RequestBudget.prototype.run;
RequestBudget.prototype.run = function<T>(_credits: number, signal: AbortSignal, work: () => Promise<T>): Promise<T> { return budgetRun.call(this, 0, signal, work) as Promise<T>; };
window.fetch = async (input, init) => { await delay(params.has('slow') ? 20 : 2, init?.signal ?? undefined); return mock.fetcher(input, init); };
savePreferences(localStorage, { wallet, publicRpc: true, mode: 'live', sort: 'valueUSD', attentionOnly: false, theme: 'light' });
saveWalletState(localStorage, { wallets: [{ address: wallet, name: 'Fictional history', color: 0 }], selected: wallet, lists: {}, hidden: {} });
saveNetworks(localStorage, [1]); saveHistorySettings(localStorage, true);
createRoot(document.getElementById('root')!).render(<><p style={{ textAlign: 'center' }}>Fictional history continuation · {blocked ? 'archive blocked' : 'working'} · no external RPC</p><App/></>);
