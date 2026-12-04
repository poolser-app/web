import { createRoot } from 'react-dom/client';
import { StrictMode, useState } from 'react';
import App from '../src/App.tsx';
import { fixture, wallet } from './fixtures.ts';
import { scanKey } from '../src/discovery.ts';
import { networkById, networkSelectionKey } from '../src/networks.ts';
import { saveApiKey, savePreferences, snapshotKey } from '../src/storage.ts';
import { delay } from '../src/rpc.ts';
import { walletSnapshotKey, walletsKey } from '../src/wallets.ts';
import '../src/style.css';

let slow = true, failBase = false, failAll = sessionStorage.getItem('poolser:fixture-unavailable') === 'true', round = Number(sessionStorage.getItem('poolser:fixture-round') ?? 0);
const fixtures = new Map<number, ReturnType<typeof fixture>>();
function resetFixtures() {
  for (const id of [1, 8453]) {
    const chain = networkById(id);
    fixtures.set(id, fixture({ chain, head: chain.v4Deployment! + 100n + BigInt(round) }));
  }
}
resetFixtures();
const original = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = String(input);
  const network = [1, 8453].map(networkById).find(n => url === n.publicRPC || url.startsWith(`https://${n.infuraHost}.infura.io/v3/`));
  if (network) {
    await delay(slow ? 350 : 0, init?.signal ?? undefined);
    const { id, method } = JSON.parse(String(init?.body));
    if (method === 'eth_chainId' && network.id === 1) { round++; sessionStorage.setItem('poolser:fixture-round', String(round)); resetFixtures(); }
    if (failAll || failBase && network.id === 8453) return Response.json({ jsonrpc: '2.0', id, error: { code: 1, message: 'project access denied' } });
    return fixtures.get(network.id)!.fetcher(input, init);
  }
  if (url.startsWith('https://api.coingecko.com') || url.startsWith('https://coins.llama.fi')) {
    const base = url.includes('/base?');
    const response = await fixtures.get(base ? 8453 : 1)!.fetcher(input, init);
    if (base && round % 2 === 0 && url.startsWith('https://api.coingecko.com')) {
      const prices = await response.json() as Record<string, { usd: number }>;
      for (const price of Object.values(prices)) price.usd *= 1.1;
      return Response.json(prices);
    }
    return response;
  }
  return original(input, init);
};
function seed(unavailable = false) {
  sessionStorage.setItem('poolser:fixture-unavailable', String(unavailable));
  sessionStorage.setItem('poolser:fixture-round', '0');
  for (const id of [1, 8453]) localStorage.removeItem(scanKey(wallet, networkById(id)));
  savePreferences(localStorage, { wallet, publicRpc: false, theme: 'light', sort: 'valueUSD', attentionOnly: false, mode: 'live' });
  saveApiKey(localStorage, 'fictional-project-key');
  localStorage.setItem(networkSelectionKey, '[1,8453]');
  localStorage.removeItem(snapshotKey);
  localStorage.removeItem(walletsKey);
  localStorage.removeItem(walletSnapshotKey(wallet));
  window.location.reload();
}
function Checks() {
  const [delayed, setDelayed] = useState(true), [failure, setFailure] = useState(false);
  return <><aside className="app-shell"><h1>Fictional refresh checks</h1><p className="field-note">Development only · encoded RPC/price fixtures · no signing or real credentials</p><button className="secondary-button" onClick={() => seed()}>Reset fictional setup</button><button className="secondary-button" onClick={() => seed(true)}>Reset with unavailable RPC</button><label><input type="checkbox" checked={delayed} onChange={e => { slow = e.target.checked; setDelayed(slow); }}/> Delay RPC reads</label><label><input type="checkbox" checked={failure} onChange={e => { failBase = e.target.checked; setFailure(failBase); }}/> Fail Base reads</label></aside><App/></>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Checks/></StrictMode>);
