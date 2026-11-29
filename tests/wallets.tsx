import { createRoot } from 'react-dom/client';
import { StrictMode, useState } from 'react';
import { decodeFunctionData } from 'viem';
import type { Address, Hex } from 'viem';
import App from '../src/App.tsx';
import { abis, fixture, wallet } from './fixtures.ts';
import { loadNetworks } from '../src/monitor.ts';
import { networkById, networkSelectionKey, supportedNetworks } from '../src/networks.ts';
import { saveApiKey, savePreferences } from '../src/storage.ts';
import { saveWalletSnapshot, saveWalletState, walletColor, walletsKey } from '../src/wallets.ts';
import { delay } from '../src/rpc.ts';
import '../src/style.css';

const tide = '0x0000000000000000000000000000000000005678' as Address;
const ids = [1, 8453];
const owners = { '1': wallet, '2': tide };
const fixtures = new Map(ids.map(id => [id, fixture({ chain: networkById(id), owners })]));
let slow = sessionStorage.getItem('poolser:wallet-fixture-slow') !== 'false';
let failTide = sessionStorage.getItem('poolser:wallet-fixture-fail') === 'true';
let quota = sessionStorage.getItem('poolser:wallet-fixture-quota') === 'true';
let unavailable = sessionStorage.getItem('poolser:wallet-fixture-unavailable') === 'true';
const originalSet = Storage.prototype.setItem, originalGet = Storage.prototype.getItem;
Storage.prototype.setItem = function(key, value) { if (this === localStorage && quota) throw new DOMException('Fixture quota', 'QuotaExceededError'); return originalSet.call(this, key, value); };
Storage.prototype.getItem = function(key) { if (this === localStorage && unavailable) throw new DOMException('Fixture unavailable', 'SecurityError'); return originalGet.call(this, key); };
function tideBalance(data: Hex): boolean {
  const decoded = decodeFunctionData({ abi: abis, data });
  if (decoded.functionName === 'aggregate3') return (decoded.args![0] as { callData: Hex }[]).some(call => tideBalance(call.callData));
  return decoded.functionName === 'balanceOf' && String(decoded.args![0]).toLowerCase() === tide;
}
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = String(input), network = supportedNetworks.find(n => url === n.publicRPC || n.infuraHost && url.startsWith(`https://${n.infuraHost}.infura.io/v3/`));
  if (network) {
    await delay(slow ? 350 : 0, init?.signal ?? undefined);
    const request = JSON.parse(String(init?.body));
    if (!fixtures.has(network.id) || failTide && network.id === 8453 && request.method === 'eth_call' && tideBalance(request.params[0].data)) return Response.json({ jsonrpc: '2.0', id: request.id, error: { code: 1, message: 'Fixture network unavailable' } });
    return fixtures.get(network.id)!.fetcher(input, init);
  }
  if (url.startsWith('https://api.coingecko.com') || url.startsWith('https://coins.llama.fi')) return fixtures.get(url.includes('/base?') || url.includes('/base:') ? 8453 : 1)!.fetcher(input, init);
  if (url.startsWith('https://api.geckoterminal.com')) return Response.json({ data: { attributes: { volume_usd: { h24: '240000' }, reserve_in_usd: '1200000' } } });
  if (url.startsWith('https://token-icons.llamao.fi') || url.startsWith('https://coin-images.coingecko.com')) return new Response(null, { status: 404 });
  return originalFetch(input, init);
};
async function seed() {
  quota = false; unavailable = false;
  sessionStorage.removeItem('poolser:wallet-fixture-quota'); sessionStorage.removeItem('poolser:wallet-fixture-unavailable');
  for (const key of Object.keys(localStorage)) if (key.startsWith('poolser:')) localStorage.removeItem(key);
  savePreferences(localStorage, { wallet, publicRpc: true, theme: 'light', sort: 'valueUSD', attentionOnly: false, mode: 'live' });
  saveApiKey(localStorage, 'fictional-project-key');
  localStorage.setItem(networkSelectionKey, JSON.stringify(ids));
  saveWalletState(localStorage, { wallets: [{ address: wallet, name: 'Anchor', color: walletColor(wallet) }, { address: tide, name: 'Tide', color: walletColor(tide) }], selected: 'all', lists: {}, hidden: {} });
  for (const address of [wallet, tide]) {
    const snapshot = await loadNetworks({ wallet: address, networkIds: ids, publicRPC: true, key: '', signal: new AbortController().signal, storage: localStorage,
      fetcher: async (input, init) => { const network = ids.map(networkById).find(n => String(input) === n.publicRPC || String(input).includes(`/token_price/${n.pricePlatform}?`)); return fixtures.get(network?.id ?? 1)!.fetcher(input, init); },
      creditsPerSecond: Infinity, update: () => {}, progress: () => {} });
    saveWalletSnapshot(localStorage, snapshot);
  }
  window.location.reload();
}
function toggle(key: string, value: boolean) { sessionStorage.setItem(`poolser:wallet-fixture-${key}`, String(value)); }
function Checks() {
  const [delayed, setDelayed] = useState(slow), [failure, setFailure] = useState(failTide), [full, setFull] = useState(quota), [blocked, setBlocked] = useState(unavailable);
  return <><aside className="app-shell"><h1>Fictional saved wallet checks</h1><p className="field-note">Development only. Encoded two-wallet RPC fixtures; no real credentials, portfolios or external provider reads. Reset clears Poolser data on this QA origin.</p><div className="wallet-edit-actions"><button className="secondary-button" onClick={() => void seed()}>Reset two fictional wallets</button><button className="secondary-button" onClick={() => window.location.reload()}>Reload saved state</button><button className="secondary-button" onClick={() => { quota = false; unavailable = false; toggle('quota', false); toggle('unavailable', false); localStorage.setItem(walletsKey, '{invalid fictional data'); window.location.reload(); }}>Corrupt saved wallet schema</button></div><label><input type="checkbox" checked={delayed} onChange={e => { slow = e.target.checked; setDelayed(slow); toggle('slow', slow); }}/> Delay RPC reads</label><label><input type="checkbox" checked={failure} onChange={e => { failTide = e.target.checked; setFailure(failTide); toggle('fail', failTide); }}/> Fail Tide on Base</label><label><input type="checkbox" checked={full} onChange={e => { quota = e.target.checked; setFull(quota); toggle('quota', quota); }}/> Block local storage writes (quota)</label><label><input type="checkbox" checked={blocked} onChange={e => { unavailable = e.target.checked; setBlocked(unavailable); toggle('unavailable', unavailable); }}/> Block local storage reads (reload to test)</label></aside><App/></>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Checks/></StrictMode>);
