import { toHex } from 'viem';
import type { Hex } from 'viem';
import { fixture, wallet } from './fixtures.ts';
import { loadPortfolio } from '../src/portfolio.ts';
import { RequestBudget } from '../src/rpc.ts';
import type { WalletProvider } from '../src/collect.ts';

export async function collectFixture() {
  const head = 22000000n;
  const rpc = fixture({ head, historyMint: head - 100n });
  const controller = new AbortController();
  const snapshot = await loadPortfolio({ endpoint: 'https://fictional.invalid', wallet, signal: controller.signal, storage: null, progress() {}, update() {}, fetcher: rpc.fetcher, budget: new RequestBudget(1e12, 8) });
  let account = wallet, chain = '0x1', sends = 0;
  const calls: { method: string; params?: unknown[] }[] = [];
  const events = new Map<string, Set<(...args: unknown[]) => void>>();
  const options = { batch: false, rejectVersion: 0, failSimulation: false, failEstimate: false, receipt: 'pending', unsupportedSend: false, ambiguous: false, rejectSwitch: false };
  const provider: WalletProvider = {
    on(event, listener) { if (!events.has(event)) events.set(event, new Set()); events.get(event)!.add(listener); },
    removeListener(event, listener) { events.get(event)?.delete(listener); },
    async request({ method, params = [] }) {
      calls.push({ method, params });
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return account ? [account] : [];
      if (method === 'eth_chainId') return chain;
      if (method === 'wallet_switchEthereumChain') { if (options.rejectSwitch) throw { code: 4001 }; chain = (params[0] as { chainId: string }).chainId; for (const listener of events.get('chainChanged') ?? []) listener(chain); return null; }
      if (method === 'eth_estimateGas') { if (options.failEstimate) throw new Error('secret provider URL'); return '0x186a0'; }
      if (method === 'eth_gasPrice') return '0x3b9aca00';
      if (method === 'wallet_getCapabilities') { if (!options.batch) throw { code: -32601 }; return { '0x1': { atomic: { status: 'supported' } } }; }
      if (method === 'wallet_sendCalls') { if (options.unsupportedSend) throw { code: 4200 }; sends++; return { id: '0x1234' }; }
      if (method === 'eth_sendTransaction') {
        sends++; if (options.ambiguous) throw new Error('network dropped');
        if (sends === options.rejectVersion) throw { code: 4001 };
        return toHex(BigInt(sends), { size: 32 });
      }
      if (method === 'eth_getTransactionReceipt') return options.receipt === 'pending' ? null : { transactionHash: params[0], status: options.receipt === 'success' ? '0x1' : '0x0' };
      if (method === 'wallet_getCallsStatus') return { chainId: chain, status: options.receipt === 'pending' ? 100 : options.receipt === 'success' ? 200 : 600, receipts: options.receipt === 'pending' ? [] : [{ transactionHash: toHex(1, { size: 32 }), status: options.receipt === 'success' ? '0x1' : '0x0' }] };
      if (method === 'eth_call') {
        if (options.failSimulation) throw new Error('secret provider URL');
        const tx = params[0] as { data: Hex };
        if (tx.data.startsWith('0xac9650d8') || tx.data.startsWith('0xdd46508f')) return '0x';
        // Fixture decoder checks all other reads including owner, liquidity and fees.

        params = [params[0], params[1] === 'latest' ? toHex(head) : params[1]];
      }
      const response = await rpc.fetcher('https://fictional.invalid', { body: JSON.stringify({ id: 1, method, params }) });
      const data = await response.json();
      if (data.error) throw { code: data.error.code };
      return data.result;
    }
  };
  return { snapshot, provider, calls, options, account(value: string) { account = value as typeof wallet; for (const listener of events.get('accountsChanged') ?? []) listener([value]); }, chain(value: string) { chain = value; for (const listener of events.get('chainChanged') ?? []) listener(value); }, sends: () => sends };
}
