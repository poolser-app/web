import type { Address } from 'viem';
import { loadPortfolio } from './portfolio.ts';
import { networkById, rpcEndpoint, validSelection } from './networks.ts';
import { syncHistory } from './historyChain.ts';
import { pauseHistory } from './historyStore.ts';
import { RequestBudget, RpcError, Rpc, Reader } from './rpc.ts';
import type { ChainState, Progress, Snapshot, StorageLike } from './types.ts';
import type { HistoryStore } from './historyStore.ts';

export const positionKey = (wallet: string, chainId: number, version: 3 | 4, id: string) => `${wallet.toLowerCase()}:${chainId}:v${version}:${id}`;

async function settleWorkers(work: Promise<unknown>[]) {
  const results = await Promise.allSettled(work);
  const failed = results.find(r => r.status === 'rejected');
  if (failed?.status === 'rejected') throw failed.reason;
}

type NetworkLoadOptions = Parameters<typeof loadNetworks>[0];

export async function loadWallets(options: Omit<NetworkLoadOptions, 'wallet' | 'previous' | 'update' | 'progress'> & {
  wallets: { wallet: Address; previous?: Snapshot | null; hidden?: readonly string[] }[];
  update: (wallet: Address, snapshot: Snapshot) => void;
  progress: (wallet: Address, progress: Progress) => void;
}): Promise<Snapshot[]> {
  const budget = options.budget ?? new RequestBudget(options.settings?.credits ?? options.creditsPerSecond, options.settings?.concurrency);
  return Promise.all(options.wallets.map(({ wallet, previous, hidden }) => loadNetworks({ ...options, wallet, previous, hidden, budget,
    update: snapshot => options.update(wallet, snapshot),
    progress: progress => options.progress(wallet, progress),
  })));
}

export async function loadNetworks(options: {
  wallet: Address; networkIds: number[]; publicRPC: boolean; key: string;
  signal: AbortSignal; storage: StorageLike | null; previous?: Snapshot | null;
  update: (snapshot: Snapshot) => void; progress: (progress: Progress) => void;
  fetcher?: typeof fetch; budget?: RequestBudget; creditsPerSecond?: number;
  historyStore?: HistoryStore; trackClaimed?: boolean; hidden?: readonly string[]; rpcError?: (kind: RpcError['kind']) => void; settings?: import('./operations.ts').Operations;
}): Promise<Snapshot> {
  if (!validSelection(options.networkIds)) throw new RpcError('Select at least one supported network.', 'invalid');
  const budget = options.budget ?? new RequestBudget(options.settings?.credits ?? options.creditsPerSecond, options.settings?.concurrency);
  const previous = options.previous && !options.previous.demo && options.previous.wallet.toLowerCase() === options.wallet.toLowerCase() ? options.previous : null;
  const states: ChainState[] = options.networkIds.map(chainId => {
    const old = previous?.chains?.find(s => s.chainId === chainId);
    return { chainId, block: old?.block ?? null, updatedAt: old?.updatedAt ?? null, positions: old?.positions ?? [], warnings: [], status: 'loading', complete: false };
  });
  const snapshot = (): Snapshot => ({ wallet: options.wallet, block: '', updatedAt: Math.max(0, ...states.map(s => s.updatedAt ?? 0)), positions: states.flatMap(s => s.positions),
    complete: states.every(s => s.status === 'ready' && s.complete), warnings: states.flatMap(s => s.warnings.map(w => `${networkById(s.chainId).name}: ${w}`)), chains: states.map(s => ({ ...s })) });
  const publish = () => options.update(snapshot());
  publish();
  await Promise.all(states.map(async (initial, index) => {
    const network = networkById(initial.chainId);
    const old = previous?.chains?.find(s => s.chainId === initial.chainId);
    const retain = (warnings: string[]) => ({ ...initial, status: initial.updatedAt === null ? 'unavailable' as const : 'stale' as const, warnings, complete: false });
    try {
      const endpoint = rpcEndpoint(network, options.publicRPC, options.key);
      if (!endpoint) throw new RpcError('No public RPC is configured for this network.', 'access');
      const result = await loadPortfolio({ ...options, endpoint, chain: network, budget,
        progress: progress => options.progress({ ...progress, phase: `${network.name} · ${progress.phase}`, chainId: network.id, deployment: network.v4Deployment ?? undefined }),
        update: partial => {
          // Keep the previous fixed-block snapshot until the replacement has finished.
          if (!old?.updatedAt) states[index] = { chainId: network.id, block: partial.block, updatedAt: partial.updatedAt, positions: partial.positions, complete: false, status: 'loading', warnings: partial.warnings };
          publish();
        },
      });
      states[index] = !result.complete && old?.updatedAt
        ? retain(['Refresh incomplete. Showing the previous snapshot; values may have changed.', ...new Set([...result.warnings, ...result.positions.flatMap(p => p.errors)])])
        : { chainId: network.id, block: result.block, updatedAt: result.updatedAt, positions: result.positions, complete: result.complete, status: result.complete ? 'ready' : 'partial', warnings: result.warnings };
    } catch (error) {
      const warning = options.signal.aborted ? 'Refresh paused. Refresh to continue discovery.' : error instanceof RpcError ? error.message : 'Network reads failed. Refresh to retry.';
      const current = states[index];
      states[index] = current.updatedAt === null || old?.updatedAt ? retain([warning]) : { ...current, status: 'stale', complete: false, warnings: [...current.warnings, warning] };
    }
    publish();
  }));
  return snapshot();
}

export async function syncWalletHistories(options: {
  wallets: { snapshot: Snapshot; hidden: readonly string[] }[]; publicRPC: boolean; key: string;
  signal: AbortSignal; store: HistoryStore; trackClaimed: boolean; budget: RequestBudget; fetcher?: typeof fetch; rpcError?: (kind: RpcError['kind']) => void; settings?: import('./operations.ts').Operations;
  update: (snapshot: Snapshot) => void; progress: (wallet: Address, progress: Progress) => void;
}) {
  await settleWorkers(options.wallets.map(async ({ snapshot, hidden }) => {
    let current = snapshot;
    await settleWorkers((snapshot.chains ?? []).filter(c => c.block !== null && ['ready', 'partial'].includes(c.status)).map(async chain => {
      const network = networkById(chain.chainId), endpoint = rpcEndpoint(network, options.publicRPC, options.key);
      if (!endpoint || !chain.positions.some(p => p.version === 3)) return;
      const publish = (positions: Snapshot['positions'], warnings: string[]) => {
        options.signal.throwIfAborted();
        const chains = current.chains!.map(c => c.chainId === chain.chainId ? { ...c, positions, warnings: [...new Set([...chain.warnings, ...warnings])] } : c);
        current = { ...current, chains, positions: chains.flatMap(c => c.positions), warnings: chains.flatMap(c => c.warnings.map(w => `${networkById(c.chainId).name}: ${w}`)) };
        options.update(current);
      };
      try {
        const reader = new Reader(new Rpc(endpoint, options.signal, { budget: options.budget, fetcher: options.fetcher, onError: options.rpcError }), BigInt(chain.block!), network, options.settings);
        await syncHistory({ reader, wallet: snapshot.wallet, positions: chain.positions, store: options.store, trackClaimed: options.trackClaimed, hidden, ownershipComplete: chain.complete,
          progress: p => options.progress(snapshot.wallet, { ...p, chainId: chain.chainId, phase: `${network.name} · ${p.phase}` }),
          update: result => publish(result.positions, result.warnings),
        });
      } catch {
        options.signal.throwIfAborted();
        publish(pauseHistory({ ...snapshot, positions: current.chains!.find(c => c.chainId === chain.chainId)!.positions, chains: undefined }).positions, ['Fee history stopped before completion. Refresh to resume; current balances are unchanged.']);
      }
    }));
  }));
}
