import { decodeFunctionData, encodeFunctionResult, pad, toHex, zeroAddress } from 'viem';
import type { Abi, Address, Hex } from 'viem';
import { chain, nftAbi, v3Abi, factoryAbi, poolAbi, tokenAbi, v4Abi, stateAbi, multicallAbi, transferTopic } from '../src/contracts.ts';
import { historyTopics } from '../src/historyChain.ts';
import { Q128 } from '../src/math.ts';
import type { Network } from '../src/networks.ts';
import type { StorageLike } from '../src/types.ts';

export const wallet: Address = '0x0000000000000000000000000000000000001234';
export const usdc: Address = '0x0000000000000000000000000000000000000011';
export const weth: Address = '0x0000000000000000000000000000000000000022';
const pool: Address = '0x0000000000000000000000000000000000000033';
export const abis: Abi = [...nftAbi, ...v3Abi, ...factoryAbi, ...poolAbi, ...tokenAbi, ...v4Abi, ...stateAbi, ...multicallAbi];
export const sqrtAt = (tick: number) => BigInt(Math.floor(Math.exp(tick * Math.log(1.0001) / 2) * 2 ** 96));
export const packed = (lower: number, upper: number) => (BigInt.asUintN(24, BigInt(upper)) << 32n) | (BigInt.asUintN(24, BigInt(lower)) << 8n);

export function memoryStorage(): StorageLike & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return { entries, getItem: key => entries.get(key) ?? null, setItem: (key, value) => { entries.set(key, value); }, removeItem: key => { entries.delete(key); } };
}

export function fixture(options: { chain?: Network; v3Tick?: number; v4Tick?: number; historyMint?: bigint; historyLogsFailure?: boolean; balanceFailsFor?: 3 | 4; maximumBatch?: number; empty?: boolean; nativeV3?: boolean; collectFails?: boolean; decimalsFail?: boolean; ownerFails?: boolean; maximumLogRange?: bigint; head?: bigint; owners?: Record<string, Address>; logHook?: (from: bigint, to: bigint) => void } = {}) {
  const network = options.chain ?? chain;
  const owners = options.owners ?? { '1': wallet };
  const calls: { method: string; params: unknown[] }[] = [];
  const head = options.head ?? (network.v4Deployment ?? 100n) + 100n;
  const historyEpoch = BigInt(Math.floor(Date.now() / 1000)) - head * 12n;
  const dispatch = (to: Address, data: Hex, from?: Address, block = head): Hex => {
    const decoded = decodeFunctionData({ abi: abis, data });
    const args = (decoded.args ?? []) as readonly unknown[];
    const name = decoded.functionName;
    let result: unknown;
    switch (name) {
      case 'aggregate3': result = (args[0] as { target: Address; callData: Hex }[]).map(item => {
        try { return { success: true, returnData: dispatch(item.target, item.callData, undefined, block) }; }
        catch { return { success: false, returnData: '0x' }; }
      }); break;
      case 'balanceOf': if (to.toLowerCase() === (options.balanceFailsFor === 3 ? network.v3 : options.balanceFailsFor === 4 ? network.v4 : null)?.toLowerCase()) return '0x'; result = options.empty ? 0n : options.owners ? BigInt(Object.values(owners).filter(owner => owner.toLowerCase() === String(args[0]).toLowerCase()).length) : 1n; break;
      case 'ownerOf': if (options.ownerFails) return '0x'; result = owners[String(args[0])] ?? zeroAddress; break;
      case 'tokenOfOwnerByIndex': result = BigInt(Object.entries(owners).filter(([, owner]) => owner.toLowerCase() === String(args[0]).toLowerCase())[Number(args[1])]?.[0] ?? '1'); break;
      case 'positions': if (options.historyMint !== undefined && block < options.historyMint) throw new Error('revert'); result = [0n, zeroAddress, options.nativeV3 ? zeroAddress : usdc, weth, 500, 190000, 210000, 10n ** 16n, 0n, 0n, 0n, 0n]; break;
      case 'collect': if (options.collectFails || from?.toLowerCase() !== owners[String((args[0] as { tokenId: bigint }).tokenId)]?.toLowerCase()) throw new Error('revert'); result = options.historyMint === undefined ? [0n, 0n] : [(block - options.historyMint) * 10000n, 0n]; break;
      case 'getPool': result = pool; break;
      case 'slot0': result = [sqrtAt(options.v3Tick ?? 200000), options.v3Tick ?? 200000, 0, 0, 0, 0, true]; break;
      case 'feeGrowthGlobal0X128': result = options.historyMint === undefined || block < options.historyMint ? 0n : (block - options.historyMint) * Q128 / 10n ** 12n; break;
      case 'feeGrowthGlobal1X128': result = 0n; break;
      case 'ticks': result = [10n ** 16n, 0n, 0n, 0n, 0n, 0n, 0, true]; break;
      case 'symbol': result = to.toLowerCase() === usdc ? 'USDC' : 'WETH'; break;
      case 'decimals': if (options.decimalsFail) return '0x'; result = to.toLowerCase() === usdc ? 6 : 18; break;
      case 'getPoolAndPositionInfo': result = [{ currency0: zeroAddress, currency1: usdc, fee: 500, tickSpacing: 10, hooks: zeroAddress }, packed(-210000, -190000)]; break;
      case 'getPositionLiquidity': result = 10n ** 12n; break;
      case 'getSlot0': result = [sqrtAt(options.v4Tick ?? -200000), options.v4Tick ?? -200000, 0, 500]; break;
      case 'getPositionInfo': result = [10n ** 12n, 1n << 200n, 1n << 200n]; break;
      case 'getTickInfo': result = [10n ** 12n, 0n, 0n, 0n]; break;
      case 'getFeeGrowthGlobals': result = [(1n << 200n) + Q128 / 10n ** 10n, (1n << 200n) + Q128 / 10n ** 8n]; break;
      default: throw new Error(`Unhandled fixture call: ${name}`);
    }
    return encodeFunctionResult({ abi: abis, functionName: name, result });
  };
  const fetcher: typeof fetch = async (input, init) => {
    if (String(input).startsWith('https://api.coingecko.com')) return Response.json({ [usdc]: { usd: 1 }, [weth]: { usd: 3200 }, [network.wrappedNative.toLowerCase()]: { usd: 3200 } });
    if (String(input).startsWith('https://coins.llama.fi')) return Response.json({ coins: {} });
    const { id, method, params } = JSON.parse(String(init?.body));
    calls.push({ method, params });
    let result: unknown;
    if (method === 'eth_chainId') result = toHex(network.id);
    else if (method === 'eth_blockNumber') result = toHex(head);
    else if (method === 'eth_getBlockByNumber') { const block = BigInt(params[0]); result = { number: toHex(block), hash: toHex(block + 1n, { size: 32 }), timestamp: toHex(historyEpoch + block * 12n) }; }
    else if (method === 'eth_getLogs') {
      const [filter] = params;
      const from = BigInt(filter.fromBlock), to = BigInt(filter.toBlock);
      options.logHook?.(from, to);
      if (options.maximumLogRange && to - from + 1n > options.maximumLogRange) return Response.json({ jsonrpc: '2.0', id, error: { code: -32602, message: 'block range exceeds limit' } }, { status: 400 });
      if (filter.address?.toLowerCase() === network.v3?.toLowerCase() && options.historyMint !== undefined) {
        if (options.historyLogsFailure) return Response.json({ jsonrpc: '2.0', id, error: { code: -32000, message: 'Archive access requires upgrade' } });
        const ids = new Set((Array.isArray(filter.topics[1]) ? filter.topics[1] : [filter.topics[1]]).map((id: string) => BigInt(id).toString()));
        result = Object.keys(owners).filter(id => ids.has(id)).flatMap((id, index) => [{ kind: 'increase' as const, block: options.historyMint!, amount: 0n }, { kind: 'collect' as const, block: options.historyMint! + 1000n, amount: 1000000n }].filter(e => e.block >= from && e.block <= to).map((e, n) => ({ address: network.v3, topics: [historyTopics[e.kind], toHex(BigInt(id), { size: 32 })], data: `0x${toHex(0n, { size: 32 }).slice(2)}${toHex(e.amount, { size: 32 }).slice(2)}${toHex(0n, { size: 32 }).slice(2)}`, blockNumber: toHex(e.block), blockHash: toHex(e.block + 1n, { size: 32 }), logIndex: toHex(index * 2 + n) })));
        return Response.json({ jsonrpc: '2.0', id, result });
      }
      result = Object.entries(owners).filter(([, owner]) => !filter.topics?.[2] || pad(owner).toLowerCase() === String(filter.topics[2]).toLowerCase()).map(([id, owner]) => ({ address: network.v4, topics: [transferTopic, pad(zeroAddress), pad(owner), toHex(BigInt(id), { size: 32 })] }));
    } else if (method === 'eth_call') {
      const decoded = decodeFunctionData({ abi: abis, data: params[0].data });
      if (options.maximumBatch && decoded.functionName === 'aggregate3' && (decoded.args![0] as unknown[]).length > options.maximumBatch) return Response.json({ jsonrpc: '2.0', id, error: { code: -32602, message: 'gas limit exceeded' } });
      try { result = dispatch(params[0].to, params[0].data, params[0].from, BigInt(params[1])); }
      catch { return Response.json({ jsonrpc: '2.0', id, error: { code: 3, message: 'execution reverted' } }); }
    } else throw new Error(`Unexpected RPC method ${method}`);
    return Response.json({ jsonrpc: '2.0', id, result });
  };
  return { fetcher, calls, head };
}
