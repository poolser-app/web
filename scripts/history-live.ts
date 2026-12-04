import assert from 'node:assert/strict';
import { toHex, zeroAddress } from 'viem';
import type { Address } from 'viem';
import { chain, factoryAbi, publicProvider, tokenAbi, v3Abi } from '../src/contracts.ts';
import { blockHeader, historyTopics, readV3Growth, refreshHistory } from '../src/historyChain.ts';
import { HistoryStore } from '../src/historyStore.ts';
import { call, Reader, Rpc, RpcError, value } from '../src/rpc.ts';
import type { Position } from '../src/types.ts';

// Discover a public on-chain sample at run time. Never save or print an owner, NFT ID or balances.
const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 60_000);
try {
  const rpc = new Rpc(process.env.POOLSER_RPC_URL ?? publicProvider.url, controller.signal);
  const head = BigInt(await rpc.request<string>('eth_blockNumber')), reader = new Reader(rpc, head);
  const header = await blockHeader(reader, head);
  let span = 256n, logs: { topics: string[] }[];
  for (;;) {
    try { logs = await rpc.request('eth_getLogs', [{ address: chain.v3, fromBlock: toHex(head - span), toBlock: toHex(head), topics: [historyTopics.collect] }]); break; }
    catch (error) { if (error instanceof RpcError && error.kind === 'range' && span > 1n) { span /= 2n; continue; } throw error; }
  }
  const ids = [...new Set(logs.filter(log => /^0x[0-9a-f]{64}$/i.test(log.topics?.[1])).map(log => BigInt(log.topics[1])))].slice(-8).reverse();
  let position: Position | undefined;
  for (const id of ids) {
    try {
      const data = await reader.one<readonly [bigint, Address, Address, Address, number, number, number, bigint, bigint, bigint, bigint, bigint]>(call(chain.v3, v3Abi, 'positions', [id]));
      if (data[7] === 0n) continue;
      const pool = await reader.one<Address>(call(chain.factory, factoryAbi, 'getPool', [data[2], data[3], data[4]]));
      if (pool === zeroAddress) continue;
      const metadata = await reader.batch([call(data[2], tokenAbi, 'decimals'), call(data[3], tokenAbi, 'decimals')]);
      position = { id: id.toString(), version: 3, chainId: 1, pool, token0: { address: data[2], symbol: 'Token0', decimals: value<number>(metadata[0]), price: null }, token1: { address: data[3], symbol: 'Token1', decimals: value<number>(metadata[1]), price: null }, fee: data[4], lower: data[5], upper: data[6], tick: null, liquidity: data[7].toString(), amount0: null, amount1: null, fees0: null, fees1: null, feesUSD: null, valueUSD: null, errors: [] };
      position.growth = await readV3Growth(reader, position); break;
    } catch { controller.signal.throwIfAborted(); }
  }
  assert.ok(position, 'No funded recent public v3 sample was available.');
  const store = new HistoryStore(null);
  const result = await refreshHistory({ reader, wallet: zeroAddress, positions: [position], store, trackClaimed: true, hidden: [], ownershipComplete: true, progress: () => {} });
  const cache = store.load(zeroAddress, 1).cache, scan = cache.positions[`v3:${position.id}`]?.scan;
  assert.ok(scan, 'No resumable checkpoint was recorded.');
  const history = result.positions[0].history!;
  console.log(JSON.stringify({ status: history.status === 'complete' ? 'passed' : 'partial', currentReadsPassed: true, block: head.toString(), blockTimestampRead: !!header.timestamp, exactGrowthRead: !!position.growth, creationLocated: scan.creation !== null, claimedStatus: history.status, dailyRecords: Object.keys(history.days).length, resumableCheckpoint: true, warnings: result.warnings.length, historicalNotice: history.notice ?? null }));
} catch (error) {
  console.error(error instanceof RpcError ? error.message : controller.signal.aborted ? 'Public history validation reached its 60-second limit; no complete-history claim is made.' : 'Public history validation failed. Provider/sample availability must be reviewed.');
  process.exitCode = 1;
} finally { clearTimeout(timer); }
