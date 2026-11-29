import { decodeFunctionData, encodeFunctionResult, toHex, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { ethereum } from '../src/networks.ts';
import { abis, usdc, weth, wallet } from './fixtures.ts';
import { Q128 } from '../src/math.ts';
import { RequestBudget, Rpc, Reader } from '../src/rpc.ts';
import { historyTopics } from '../src/historyChain.ts';
import type { Growth, Position } from '../src/types.ts';

export { wallet };
export const historyNetwork = { ...ethereum, v3Deployment: 10, v4: null, stateView: null, v4Deployment: null };
export const epoch = Date.parse('2026-01-15T00:00:00Z');
export const accumulator = 1n << 200n;
export const growthAt = (block: bigint, liquidity = 1000n): Growth => ({ liquidity: liquidity.toString(), inside0: (accumulator + block * Q128).toString(), inside1: accumulator.toString(), last0: (accumulator + 20n * Q128).toString(), last1: accumulator.toString() });
export function historyPosition(version: 3 | 4 = 3): Position {
  return { id: '1', version, chainId: 1, pool: '0x0000000000000000000000000000000000000033', token0: { address: usdc, symbol: 'USDC', decimals: 6, price: 1 }, token1: { address: weth, symbol: 'WETH', decimals: 18, price: 3200 }, lower: -100, upper: 100, tick: 0, liquidity: '1000', fee: 500, amount0: 1000, amount1: 0, fees0: 2, fees1: 0, feesUSD: 2, valueUSD: 1000, errors: [], growth: growthAt(100n) };
}
export function historyFixture(options: { maximumRange?: bigint; blockSeconds?: number; logsFailure?: boolean; archiveFailure?: boolean; mintedAt?: bigint; events?: { kind: keyof typeof historyTopics; block: bigint; id?: string; amount0?: bigint; amount1?: bigint }[] } = {}) {
  let head = 100n, fork = 0n, requestCount = 0;
  const seen: { method: string; params: unknown[] }[] = [];
  let onRequest: ((method: string, params: unknown[], count: number) => void) | undefined;
  const mint = options.mintedAt ?? 20n;
  const hashAt = (block: bigint) => toHex(block + 1n + fork * 10000n, { size: 32 });
  function dispatch(to: Address, data: Hex, block: bigint): Hex {
    const d = decodeFunctionData({ abi: abis, data }), args = d.args as readonly unknown[] ?? [];
    let result: unknown;
    switch (d.functionName) {
      case 'positions': {
        if (block < mint) throw new Error('revert');
        const growth = growthAt(block);
        result = [0n, zeroAddress, usdc, weth, 500, -100, 100, 1000n, BigInt(growth.last0), BigInt(growth.last1), 0n, 0n]; break;
      }
      case 'aggregate3': result = (args[0] as { target: Address; callData: Hex }[]).map(c => { try { return { success: true, returnData: dispatch(c.target, c.callData, block) }; } catch { return { success: false, returnData: '0x' }; } }); break;
      case 'slot0': result = [1n << 96n, 0, 0, 0, 0, 0, true]; break;
      case 'feeGrowthGlobal0X128': result = accumulator + block * Q128; break;
      case 'feeGrowthGlobal1X128': result = accumulator; break;
      case 'ticks': result = [1000n, 0n, 0n, 0n, 0n, 0n, 0, true]; break;
      default: throw new Error(`Missing fixture ${d.functionName} ${to}`);
    }
    return encodeFunctionResult({ abi: abis, functionName: d.functionName, result });
  }
  const fetcher: typeof fetch = async (_input, init) => {
    const { id, method, params } = JSON.parse(String(init?.body));
    requestCount++; seen.push({ method, params }); onRequest?.(method, params, requestCount);
    const error = (message: string, code = -32602) => Response.json({ jsonrpc: '2.0', id, error: { message, code } });
    let result: unknown;
    if (method === 'eth_getBlockByNumber') {
      const block = BigInt(params[0]); result = { number: toHex(block), hash: hashAt(block), timestamp: toHex(BigInt(epoch / 1000) + block * BigInt(options.blockSeconds ?? 3600)) };
    } else if (method === 'eth_call') {
      const block = BigInt(params[1]);
      if (options.archiveFailure && block < head) return error('missing trie node', -32000);
      try { result = dispatch(params[0].to, params[0].data, block); } catch { return error('execution reverted', 3); }
    } else if (method === 'eth_getLogs') {
      const f = params[0], from = BigInt(f.fromBlock), to = BigInt(f.toBlock);
      if (options.logsFailure) return error('archive access requires upgrade', -32000);
      if (options.maximumRange && to - from + 1n > options.maximumRange) return error('block range too large');
      const events: NonNullable<typeof options.events> = options.events ?? [{ kind: 'increase' as const, block: mint }, { kind: 'decrease' as const, block: 60n, amount0: 1_000_000n }, { kind: 'collect' as const, block: 61n, amount0: 1_400_000n, amount1: 1000000000000000n }];
      const allowed = new Set((Array.isArray(f.topics[1]) ? f.topics[1] : [f.topics[1]]).map((id: string) => BigInt(id).toString()));
      result = events.map((e, i) => ({ ...e, index: i })).filter(e => e.block >= from && e.block <= to && allowed.has(e.id ?? '1')).map(e => ({ address: historyNetwork.v3, topics: [historyTopics[e.kind], toHex(BigInt(e.id ?? '1'), { size: 32 })], data: `0x${toHex(0n, { size: 32 }).slice(2)}${toHex(e.amount0 ?? 0n, { size: 32 }).slice(2)}${toHex(e.amount1 ?? 0n, { size: 32 }).slice(2)}`, blockNumber: toHex(e.block), logIndex: toHex(e.index), blockHash: hashAt(e.block) }));
    } else throw new Error(`Missing fixture method ${method}`);
    return Response.json({ jsonrpc: '2.0', id, result });
  };
  function reader(signal = new AbortController().signal, budget = new RequestBudget(1e12)) { return new Reader(new Rpc('https://fixture.invalid', signal, { fetcher, budget }), head, historyNetwork); }
  return { reader, seen, setHead: (next: bigint) => { head = next; }, reorg: () => { fork++; }, onRequest: (callback: typeof onRequest) => { onRequest = callback; } };
}
