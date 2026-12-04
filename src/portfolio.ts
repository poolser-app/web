import { zeroAddress, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { chain as defaultChain, nftAbi, v3Abi, factoryAbi, poolAbi, tokenAbi, v4Abi, stateAbi } from './contracts.ts';
import { amounts, decodeTicks, feeGrowthInside, poolId, priced, unclaimedFee } from './math.ts';
import { aborted, call, Reader, RequestBudget, Rpc, RpcError, value } from './rpc.ts';
import { discoverV4 } from './discovery.ts';
import { Prices, priceAddress } from './prices.ts';
import { supportsV3, supportsV4 } from './networks.ts';
import type { Network } from './networks.ts';
import type { Growth, Position, Progress, Snapshot, StorageLike, Token } from './types.ts';
import { refreshHistory } from './historyChain.ts';
import type { HistoryStore } from './historyStore.ts';
import { attachHistory, emptyHistory } from './historyStore.ts';

type Fields = { id: string; version: 3 | 4; token0: Address; token1: Address; fee: number; lower: number; upper: number; liquidity: bigint; pool: Address | Hex | null; fees?: [bigint, bigint]; last?: [bigint, bigint] };
type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };
type V3Fields = readonly [bigint, Address, Address, Address, number, number, number, bigint, bigint, bigint, bigint, bigint];

function failedPosition(id: string, version: 3 | 4, chainId: number): Position {
  const token: Token = { address: zeroAddress, symbol: 'Unknown', decimals: null, price: null };
  return { id, version, chainId, token0: token, token1: token, fee: null, pool: null, lower: 0, upper: 0, tick: null, liquidity: '0', amount0: null, amount1: null, fees0: null, fees1: null, valueUSD: null, feesUSD: null, errors: ['Position data could not be read. Refresh to retry.'] };
}

async function metadata(reader: Reader, fields: Fields[], prices: Prices): Promise<Map<string, Token>> {
  const addresses = [...new Set(fields.flatMap(f => [f.token0, f.token1]).map(a => a.toLowerCase() as Address))];
  const contracts = addresses.filter(a => a !== zeroAddress);
  const result = await reader.batch(contracts.flatMap(a => [call(a, tokenAbi, 'symbol'), call(a, tokenAbi, 'decimals')]));
  const usd = await prices.get(addresses);
  const tokens = new Map<string, Token>();
  tokens.set(zeroAddress, { address: zeroAddress, symbol: reader.chain.nativeSymbol, decimals: 18, price: usd.get(priceAddress(zeroAddress, reader.chain)) ?? null });
  contracts.forEach((address, i) => {
    const symbol = value<string>(result[2 * i]);
    const decimals = value<number>(result[2 * i + 1]);
    tokens.set(address, { address, symbol: typeof symbol === 'string' && symbol.length ? symbol.slice(0, 40) : `${address.slice(0, 6)}…${address.slice(-4)}`,
      decimals: typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0 && decimals <= 255 ? decimals : null,
      price: usd.get(priceAddress(address, reader.chain)) ?? null });
  });
  return tokens;
}

async function finish(reader: Reader, fields: Fields[], prices: Prices): Promise<Position[]> {
  const chain = reader.chain;
  const tokens = await metadata(reader, fields, prices);
  const stateCalls = fields.flatMap(f => f.pool === null ? [] : f.version === 3
    ? [call(f.pool as Address, poolAbi, 'slot0'), call(f.pool as Address, poolAbi, 'feeGrowthGlobal0X128'), call(f.pool as Address, poolAbi, 'feeGrowthGlobal1X128'), call(f.pool as Address, poolAbi, 'ticks', [f.lower]), call(f.pool as Address, poolAbi, 'ticks', [f.upper])]
    : [call(chain.stateView!, stateAbi, 'getSlot0', [f.pool]),
      call(chain.stateView!, stateAbi, 'getPositionInfo', [f.pool, chain.v4, f.lower, f.upper, toHex(BigInt(f.id), { size: 32 })]),
      call(chain.stateView!, stateAbi, 'getTickInfo', [f.pool, f.lower]),
      call(chain.stateView!, stateAbi, 'getTickInfo', [f.pool, f.upper]),
      call(chain.stateView!, stateAbi, 'getFeeGrowthGlobals', [f.pool])]);
  const results = await reader.batch(stateCalls);
  let index = 0;
  return fields.map(f => {
    const count = f.pool === null ? 0 : 5;
    const reads = results.slice(index, index + count); index += count;
    const token0 = tokens.get(f.token0.toLowerCase())!, token1 = tokens.get(f.token1.toLowerCase())!;
    const state = value<readonly [bigint, number]>(reads[0]);
    const errors: string[] = [];
    let rawFees = f.fees;
    let growth: Growth | undefined;
    if (f.version === 4 && state) {
      const position = value<readonly [bigint, bigint, bigint]>(reads[1]);
      const lo = value<readonly [bigint, bigint, bigint, bigint]>(reads[2]);
      const hi = value<readonly [bigint, bigint, bigint, bigint]>(reads[3]);
      const global = value<readonly [bigint, bigint]>(reads[4]);
      if (position && lo && hi && global && position[0] === f.liquidity) {
        rawFees = [0, 1].map(i => unclaimedFee(global[i], lo[i + 2], hi[i + 2], position[i + 1], f.liquidity, state[1], f.lower, f.upper)) as [bigint, bigint];
        growth = { liquidity: f.liquidity.toString(), inside0: feeGrowthInside(global[0], lo[2], hi[2], state[1], f.lower, f.upper).toString(), inside1: feeGrowthInside(global[1], lo[3], hi[3], state[1], f.lower, f.upper).toString(), last0: position[1].toString(), last1: position[2].toString() };
      }
    }
    if (f.version === 3 && state && f.last) {
      const global0 = value<bigint>(reads[1]), global1 = value<bigint>(reads[2]);
      const lo = value<readonly [bigint, bigint, bigint, bigint]>(reads[3]), hi = value<readonly [bigint, bigint, bigint, bigint]>(reads[4]);
      if (global0 !== null && global1 !== null && lo && hi) growth = { liquidity: f.liquidity.toString(), inside0: feeGrowthInside(global0, lo[2], hi[2], state[1], f.lower, f.upper).toString(), inside1: feeGrowthInside(global1, lo[3], hi[3], state[1], f.lower, f.upper).toString(), last0: f.last[0].toString(), last1: f.last[1].toString() };
    }
    if (!state || state[0] <= 0n) errors.push('Pool state is unavailable. Holdings and range status will retry on refresh.');
    if (!rawFees) errors.push('Unclaimed fees could not be read. This is not a zero balance.');
    if (token0.decimals === null || token1.decimals === null) errors.push('Token decimals are unavailable. Amounts will not be guessed.');
    const pairAmounts = state && state[0] > 0n && token0.decimals !== null && token1.decimals !== null
      ? amounts(f.liquidity, state[0], f.lower, f.upper, token0.decimals, token1.decimals) : [null, null];
    const fees0 = rawFees && token0.decimals !== null ? Number(rawFees[0]) / 10 ** token0.decimals : null;
    const fees1 = rawFees && token1.decimals !== null ? Number(rawFees[1]) / 10 ** token1.decimals : null;
    return { id: f.id, chainId: chain.id, version: f.version, token0, token1, fee: f.fee, pool: f.pool, lower: f.lower, upper: f.upper,
      tick: state && state[0] > 0n ? state[1] : null, liquidity: f.liquidity.toString(), amount0: pairAmounts[0], amount1: pairAmounts[1], fees0, fees1,
      valueUSD: priced(pairAmounts[0], token0.price, pairAmounts[1], token1.price), feesUSD: priced(fees0, token0.price, fees1, token1.price), errors, ...(growth ? { growth } : {}) };
  });
}

export async function loadV3(reader: Reader, wallet: Address, balance: bigint, prices: Prices): Promise<Position[]> {
  const chain = reader.chain;
  if (!supportsV3(chain)) throw new RpcError('v3 is not supported on this network.', 'invalid');
  if (balance > BigInt(Number.MAX_SAFE_INTEGER)) throw new RpcError('The position count exceeds this browser’s safe enumeration range.', 'invalid');
  const positions: Position[] = [];
  for (let start = 0n; start < balance; start += 80n) {
    const count = Number(balance - start > 80n ? 80n : balance - start);
    const ids = await reader.batch(Array.from({ length: count }, (_, i) => call(chain.v3!, nftAbi, 'tokenOfOwnerByIndex', [wallet, start + BigInt(i)])));
    const known = ids.map((result, i) => ({ id: value<bigint>(result), index: start + BigInt(i) }));
    const loaded = await reader.batch(known.filter(i => i.id !== null).map(i => call(chain.v3!, v3Abi, 'positions', [i.id])));
    const fields: Fields[] = [];
    let index = 0;
    for (const item of known) {
      if (item.id === null) { positions.push(failedPosition(`unread-${item.index}`, 3, chain.id)); continue; }
      const data = value<V3Fields>(loaded[index++]);
      if (!data) { positions.push(failedPosition(item.id.toString(), 3, chain.id)); continue; }
      const f: Fields = { id: item.id.toString(), version: 3, token0: data[2], token1: data[3], fee: data[4], lower: data[5], upper: data[6], liquidity: data[7], pool: null, last: [data[8], data[9]] };
      try {
        f.fees = await reader.one<readonly [bigint, bigint]>(call(chain.v3!, v3Abi, 'collect', [{ tokenId: item.id, recipient: wallet, amount0Max: (1n << 128n) - 1n, amount1Max: (1n << 128n) - 1n }]), wallet) as [bigint, bigint];
      } catch { aborted(reader.rpc.signal); }
      if (f.liquidity === 0n && f.fees?.every(n => n === 0n)) continue;
      fields.push(f);
    }
    const pools = await reader.batch(fields.map(f => call(chain.factory!, factoryAbi, 'getPool', [f.token0, f.token1, f.fee])));
    fields.forEach((f, i) => { const pool = value<Address>(pools[i]); f.pool = pool && pool !== zeroAddress ? pool : null; });
    positions.push(...await finish(reader, fields, prices));
  }
  return positions;
}

async function loadV4(reader: Reader, ids: string[], prices: Prices): Promise<Position[]> {
  const chain = reader.chain;
  const results = await reader.batch(ids.flatMap(id => [call(chain.v4!, v4Abi, 'getPoolAndPositionInfo', [BigInt(id)]), call(chain.v4!, v4Abi, 'getPositionLiquidity', [BigInt(id)])]));
  const fields: Fields[] = [], failed: Position[] = [];
  ids.forEach((id, i) => {
    const data = value<readonly [PoolKey, bigint]>(results[2 * i]);
    const liquidity = value<bigint>(results[2 * i + 1]);
    if (!data || liquidity === null) { failed.push(failedPosition(id, 4, chain.id)); return; }
    if (liquidity === 0n) return;
    const ticks = decodeTicks(data[1]);
    fields.push({ id, version: 4, token0: data[0].currency0, token1: data[0].currency1, fee: data[0].fee, ...ticks, liquidity, pool: poolId(data[0]) });
  });
  return [...await finish(reader, fields, prices), ...failed];
}

export async function loadPortfolio(options: { endpoint: string; wallet: Address; signal: AbortSignal; storage: StorageLike | null; progress: (p: Progress) => void; update: (s: Snapshot) => void; fetcher?: typeof fetch; creditsPerSecond?: number; chain?: Network; budget?: RequestBudget; historyStore?: HistoryStore; trackClaimed?: boolean; hidden?: readonly string[]; rpcError?: (kind: RpcError['kind']) => void; settings?: import('./operations.ts').Operations }): Promise<Snapshot> {
  const chain = options.chain ?? defaultChain;
  if (!supportsV3(chain) && !supportsV4(chain)) throw new RpcError('No supported Uniswap deployment on this network.', 'invalid');
  const rpc = new Rpc(options.endpoint, options.signal, { fetcher: options.fetcher, onError: options.rpcError, creditsPerSecond: options.creditsPerSecond, budget: options.budget ?? new RequestBudget(options.settings?.credits ?? options.creditsPerSecond, options.settings?.concurrency) });
  const prices = new Prices(options.signal, options.fetcher, chain);
  options.progress({ phase: `Checking ${chain.name} connection` });
  if (BigInt(await rpc.request<string>('eth_chainId')) !== BigInt(chain.id)) throw new RpcError(`RPC returned the wrong network. Expected ${chain.name} (chain ${chain.id}).`, 'invalid');
  const block = BigInt(await rpc.request<string>('eth_blockNumber'));
  const reader = new Reader(rpc, block, chain, options.settings);
  const versions = [supportsV3(chain) ? 3 : null, supportsV4(chain) ? 4 : null].filter(v => v !== null);
  const balances = await reader.batch(versions.map(v => call(v === 3 ? chain.v3! : chain.v4!, nftAbi, 'balanceOf', [options.wallet])));
  const warnings: string[] = [];
  let positions: Position[] = [], complete = true;
  const cachedHistory = options.historyStore?.load(options.wallet, chain.id).cache;
  const snapshot = (): Snapshot => ({ wallet: options.wallet, block: block.toString(), updatedAt: Date.now(), positions: positions.map(p => !p.history && cachedHistory ? attachHistory(p, cachedHistory, block.toString(), options.trackClaimed ?? false) : p), complete: complete && positions.every(p => p.errors.length === 0), warnings: [...new Set([...warnings, ...prices.warnings])] });
  options.progress({ phase: 'Reading v3 positions' });
  const v3Balance = supportsV3(chain) ? value<bigint>(balances[versions.indexOf(3)]) : 0n, v4Balance = supportsV4(chain) ? value<bigint>(balances[versions.indexOf(4)]) : 0n;
  if (v3Balance === null) { warnings.push('v3 ownership could not be read. Portfolio totals are incomplete.'); complete = false; }
  else if (supportsV3(chain)) positions = await loadV3(reader, options.wallet, v3Balance, prices);
  if (v4Balance === null) { warnings.push('v4 ownership could not be read. Portfolio totals are incomplete.'); complete = false; }
  const discoveryPending = v4Balance !== null && v4Balance > 0n;
  options.update({ ...snapshot(), complete: snapshot().complete && !discoveryPending });
  if (supportsV4(chain) && v4Balance !== null) {
    try {
      const discovery = await discoverV4(reader, options.wallet, v4Balance, options.storage, options.progress);
      warnings.push(...discovery.warnings); complete &&= discovery.complete;
      options.progress({ phase: 'Reading v4 positions and unclaimed fees' });
      positions.push(...await loadV4(reader, discovery.ids, prices));
    } catch (error) {
      aborted(options.signal);
      complete = false;
      warnings.push(error instanceof RpcError ? `v4 discovery paused: ${error.message}` : 'v4 discovery could not finish. Refresh to resume from the last saved block.');
    }
  }
  if (options.historyStore) {
    try {
      const history = await refreshHistory({ reader, wallet: options.wallet, positions, store: options.historyStore, trackClaimed: options.trackClaimed ?? false, hidden: options.hidden ?? [], ownershipComplete: complete && positions.every(p => !p.errors.length), progress: options.progress });
      positions = history.positions; warnings.push(...history.warnings);
    } catch { aborted(options.signal); positions = positions.map(p => attachHistory(p, emptyHistory(), block.toString(), options.trackClaimed ?? false)); warnings.push('Fee history could not finish. Refresh to resume; current position reads remain available.'); }
  }
  const result = snapshot();
  options.update(result);
  return result;
}

export function totals(snapshot: Snapshot, metric: 'valueUSD' | 'feesUSD') {
  const known = snapshot.positions.filter(p => p[metric] !== null);
  const partial = !snapshot.complete || known.length !== snapshot.positions.length;
  return { value: known.length || (!partial && !snapshot.positions.length) ? known.reduce((sum, p) => sum + p[metric]!, 0) : null, partial, unknown: snapshot.positions.length - known.length };
}
