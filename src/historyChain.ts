import { keccak256, stringToHex, toHex } from 'viem';
import type { Address } from 'viem';
import { poolAbi, v3Abi } from './contracts.ts';
import { feeGrowthInside } from './math.ts';
import { aborted, call, delay, Reader, RpcError, value } from './rpc.ts';
import { dayKey, dayStarts, earnedGrowth, spreadObserved, timeZone } from './historyMath.ts';
import { attachHistory, emptyHistory, fingerprint, historyPositionKey, pruneHistory } from './historyStore.ts';
import type { HistoryCache, HistoryEntry, HistoryStore, Scan } from './historyStore.ts';
import type { Growth, Position, Progress } from './types.ts';

export const historyTopics = {
  collect: keccak256(stringToHex('Collect(uint256,address,uint256,uint256)')),
  increase: keccak256(stringToHex('IncreaseLiquidity(uint256,uint128,uint256,uint256)')),
  decrease: keccak256(stringToHex('DecreaseLiquidity(uint256,uint128,uint256,uint256)')),
};
type Header = { number: string; hash: string; timestamp: string };
type FeeEvent = { id: string; kind: keyof typeof historyTopics; block: bigint; index: bigint; amount0: bigint; amount1: bigint };
const hexUint = (v: unknown): v is string => typeof v === 'string' && /^0x[0-9a-f]+$/i.test(v);
export async function blockHeader(reader: Reader, block: bigint): Promise<Header> {
  const h = await reader.rpc.request<Header>('eth_getBlockByNumber', [toHex(block), false]);
  if (!h || !hexUint(h.number) || BigInt(h.number) !== block || !/^0x[0-9a-f]{64}$/i.test(h.hash) || !hexUint(h.timestamp) || BigInt(h.timestamp) > BigInt(Math.floor(Date.now() / 1000) + 60)) throw new RpcError('Block history is unavailable or invalid.', 'invalid');
  return h;
}
export function parseFeeEvents(logs: unknown, reader: Reader, id: string | readonly string[], from: bigint, to: bigint): FeeEvent[] {
  if (!Array.isArray(logs) || logs.length > 10_000) throw new RpcError('Fee history exceeded the event limit. Progress was not advanced.', 'range');
  const allowed = new Set((typeof id === 'string' ? [id] : id).map(id => toHex(BigInt(id), { size: 32 }).toLowerCase()));
  const seen = new Set<string>();
  return logs.map(log => {
    const kind = (Object.keys(historyTopics) as (keyof typeof historyTopics)[]).find(kind => historyTopics[kind] === log?.topics?.[0]?.toLowerCase());
    if (!kind || log.address?.toLowerCase() !== reader.chain.v3?.toLowerCase() || log.removed || !Array.isArray(log.topics) || log.topics.length !== 2 ||
      !allowed.has(log.topics[1]?.toLowerCase()) || !hexUint(log.blockNumber) || BigInt(log.blockNumber) < from || BigInt(log.blockNumber) > to ||
      !hexUint(log.logIndex) || !/^0x[0-9a-f]{192}$/i.test(log.data) || !/^0x[0-9a-f]{64}$/i.test(log.blockHash)) throw new RpcError('Fee history returned an unexpected event. Progress was not advanced.', 'invalid');
    const key = `${log.blockNumber}:${log.logIndex}`;
    if (seen.has(key)) throw new RpcError('Fee history returned duplicate events. Progress was not advanced.', 'invalid');
    seen.add(key);
    return { id: BigInt(log.topics[1]).toString(), kind, block: BigInt(log.blockNumber), index: BigInt(log.logIndex), amount0: BigInt(`0x${log.data.slice(66, 130)}`), amount1: BigInt(`0x${log.data.slice(130, 194)}`) };
  }).sort((a, b) => a.block === b.block ? a.index < b.index ? -1 : a.index > b.index ? 1 : 0 : a.block < b.block ? -1 : 1);
}
async function feeEvents(reader: Reader, id: string | readonly string[], from: bigint, to: bigint) {
  const logs = await reader.rpc.request('eth_getLogs', [{ address: reader.chain.v3, fromBlock: toHex(from), toBlock: toHex(to), topics: [Object.values(historyTopics), typeof id === 'string' ? toHex(BigInt(id), { size: 32 }) : id.map(id => toHex(BigInt(id), { size: 32 }))] }]);
  return parseFeeEvents(logs, reader, id, from, to);
}
export function applyFeeEvents(scan: Scan, events: FeeEvent[]) {
  for (const event of events) {
    if (event.kind === 'increase') {
      if (scan.earliest === null || event.block < BigInt(scan.earliest)) scan.earliest = event.block.toString();
    }
    if (event.kind === 'collect' || event.kind === 'decrease') {
      const field = event.kind === 'collect' ? 'collected' : 'withdrawn';
      scan[field] = [BigInt(scan[field][0]) + event.amount0, BigInt(scan[field][1]) + event.amount1].map(String) as [string, string];
    }
  }
}

// True binary search: a failed historical read never proves a mint or a day boundary.
export async function firstBlockAt(reader: Reader, timestamp: number, floor: bigint, headTime: number): Promise<bigint> {
  if (timestamp > headTime) throw new RpcError('The node has not reached this calendar day.', 'invalid');
  let low = floor - 1n, high = reader.block;
  while (high - low > 1n) {
    const middle = low + (high - low) / 2n, h = await blockHeader(reader, middle);
    if (Number(BigInt(h.timestamp)) * 1000 >= timestamp) high = middle; else low = middle;
  }
  return high;
}

type V3Fields = readonly [bigint, Address, Address, Address, number, number, number, bigint, bigint, bigint, bigint, bigint];
export async function readV3Growth(reader: Reader, p: Position): Promise<Growth> {
  const data = await reader.one<V3Fields>(call(reader.chain.v3!, v3Abi, 'positions', [BigInt(p.id)]));
  if (data[2].toLowerCase() !== p.token0.address.toLowerCase() || data[3].toLowerCase() !== p.token1.address.toLowerCase() || data[5] !== p.lower || data[6] !== p.upper || !p.pool) throw new RpcError('Historical position identity did not match.', 'invalid');
  const reads = await reader.batch([call(p.pool as Address, poolAbi, 'slot0'), call(p.pool as Address, poolAbi, 'feeGrowthGlobal0X128'), call(p.pool as Address, poolAbi, 'feeGrowthGlobal1X128'), call(p.pool as Address, poolAbi, 'ticks', [p.lower]), call(p.pool as Address, poolAbi, 'ticks', [p.upper])]);
  const slot = value<readonly [bigint, number]>(reads[0]), g0 = value<bigint>(reads[1]), g1 = value<bigint>(reads[2]);
  const lo = value<readonly [bigint, bigint, bigint, bigint]>(reads[3]), hi = value<readonly [bigint, bigint, bigint, bigint]>(reads[4]);
  if (!slot || slot[0] <= 0n || g0 === null || g1 === null || !lo || !hi) throw new RpcError('Historical fee growth is unavailable.', 'access');
  return { liquidity: data[7].toString(), last0: data[8].toString(), last1: data[9].toString(),
    inside0: feeGrowthInside(g0, lo[2], hi[2], slot[1], p.lower, p.upper).toString(), inside1: feeGrowthInside(g1, lo[3], hi[3], slot[1], p.lower, p.upper).toString() };
}

async function findCreation(reader: Reader, p: Position, scan: Scan, checkpoint: () => void, work: { mintReads: number }) {
  if (scan.creation !== null || scan.ceiling === null || work.mintReads <= 0) return;
  const deployment = BigInt(reader.chain.v3Deployment!);
  // Optimism's regular nodes do not serve pre-Bedrock historical state.
  const floor = reader.chain.id === 10 ? 105_235_063n : deployment;
  if (reader.block < floor) return;
  if (!scan.search) {
    if (floor > deployment) {
      work.mintReads--;
      try { await new Reader(reader.rpc, floor, reader.chain).one(call(reader.chain.v3!, v3Abi, 'positions', [BigInt(p.id)])); return; }
      catch (error) { aborted(reader.rpc.signal); if (!(error instanceof RpcError) || error.kind !== 'revert') throw error; }
    }
    scan.search = { low: (floor - 1n).toString(), high: reader.block.toString() };
  }
  while (BigInt(scan.search.high) - BigInt(scan.search.low) > 1n && work.mintReads > 0) {
    const middle = BigInt(scan.search.low) + (BigInt(scan.search.high) - BigInt(scan.search.low)) / 2n;
    work.mintReads--;
    try { await new Reader(reader.rpc, middle, reader.chain).one(call(reader.chain.v3!, v3Abi, 'positions', [BigInt(p.id)])); scan.search.high = middle.toString(); }
    catch (error) { aborted(reader.rpc.signal); if (!(error instanceof RpcError) || error.kind !== 'revert') throw error; scan.search.low = middle.toString(); }
    checkpoint();
  }
  if (BigInt(scan.search.high) - BigInt(scan.search.low) === 1n) { scan.creation = scan.search.high; delete scan.search; checkpoint(); }
}
type Continuation = { blockedClaims: Set<string>; visitedClaims: Set<string>; visitedDaily: Set<string>; pendingClaims: Set<string>; pendingDaily: Set<string> };
const newContinuation = (): Continuation => ({ blockedClaims: new Set(), visitedClaims: new Set(), visitedDaily: new Set(), pendingClaims: new Set(), pendingDaily: new Set() });
async function scanClaims(reader: Reader, positions: Position[], cache: HistoryCache, checkpoint: () => void, work: { windows: number; mintReads: number }, continuation: Continuation) {
  const head = reader.block, deployment = BigInt(reader.chain.v3Deployment!);
  const entries = positions.filter(p => !continuation.blockedClaims.has(p.id)).map(p => {
    const entry = cache.positions[historyPositionKey(p)];
    const scan = entry.scan ??= { ceiling: head.toString(), through: head.toString(), creation: null, earliest: null, openedAt: null, collected: ['0', '0'], withdrawn: ['0', '0'], chunk: 10_000 };
    delete entry.claimsError; continuation.visitedClaims.add(p.id);
    return { p, entry, scan };
  });
  for (const { p, scan } of entries) {
    try { await findCreation(reader, p, scan, checkpoint, work); } catch { aborted(reader.rpc.signal); }
  }
  const lower = (scan: Scan) => scan.creation === null ? deployment : BigInt(scan.creation);
  while (work.windows > 0) {
    for (const { scan } of entries) if (scan.ceiling !== null && BigInt(scan.ceiling) < lower(scan)) scan.ceiling = null;
    const forward = entries.filter(e => BigInt(e.scan.through) < head);
    const pending = forward.length ? forward : entries.filter(e => e.scan.ceiling !== null);
    if (!pending.length) break;
    const chunk = Math.min(reader.logChunkSize, ...pending.map(e => e.scan.chunk));
    const edge = pending.map(e => BigInt(forward.length ? e.scan.through : e.scan.ceiling!)).reduce((a, b) => forward.length ? a < b ? a : b : a > b ? a : b);
    const from = forward.length ? edge + 1n : edge - BigInt(chunk) + 1n > deployment ? edge - BigInt(chunk) + 1n : deployment;
    const to = forward.length ? from + BigInt(chunk) - 1n < head ? from + BigInt(chunk) - 1n : head : edge;
    const batch = pending.filter(e => forward.length ? BigInt(e.scan.through) < to : BigInt(e.scan.ceiling!) >= from && lower(e.scan) <= to);
    work.windows--;
    let events: FeeEvent[];
    try { events = await feeEvents(reader, batch.map(e => e.p.id), from, to); }
    catch (error) {
      aborted(reader.rpc.signal);
      if (error instanceof RpcError && error.kind === 'range' && chunk > 1) { batch.forEach(e => { e.scan.chunk = Math.max(1, Math.floor(chunk / 2)); }); checkpoint(); continue; }
      for (const { p, entry, scan } of entries) { if (scan.ceiling === null && scan.through === head.toString()) continue; entry.claimsError = error instanceof RpcError ? error.message : 'Claimed history could not finish. Refresh to retry.'; continuation.blockedClaims.add(p.id); continuation.pendingClaims.delete(p.id); }
      checkpoint(); return continuation.pendingClaims.size > 0;
    }
    aborted(reader.rpc.signal);
    // Each NFT keeps its own contiguous cursors; overlap from an older cache is never counted twice.
    for (const { p, scan } of batch) {
      applyFeeEvents(scan, events.filter(e => e.id === p.id && (forward.length ? e.block > BigInt(scan.through) : e.block <= BigInt(scan.ceiling!) && e.block >= lower(scan))));
      if (forward.length) scan.through = to.toString(); else scan.ceiling = from <= lower(scan) ? null : (from - 1n).toString();
    }
    checkpoint();
  }
  for (const { p, entry, scan } of entries) {
    if (scan.ceiling === null && scan.through === head.toString() && scan.openedAt === null) {
      const creation = scan.creation ?? scan.earliest;
      if (creation !== null) {
        try { scan.openedAt = Number(BigInt((await blockHeader(reader, BigInt(creation))).timestamp)) * 1000; }
        catch (error) { aborted(reader.rpc.signal); entry.claimsError = error instanceof RpcError ? error.message : 'Opening date could not be read. Refresh to retry.'; continuation.blockedClaims.add(p.id); }
        checkpoint();
      }
    }
  }
  for (const { p, scan } of entries) { if (!continuation.blockedClaims.has(p.id) && (scan.ceiling !== null || BigInt(scan.through) < head)) continuation.pendingClaims.add(p.id); else continuation.pendingClaims.delete(p.id); }
  return continuation.pendingClaims.size > 0;
}

export function observeV4(entry: HistoryEntry, p: Position, at: number, block: bigint) {
  const previous = entry.observation;
  if (!p.growth || p.errors.length || p.fees0 === null || p.fees1 === null) { delete entry.observation; entry.notice = 'An unreadable refresh interrupted observation history.'; return; }
  if (previous && block > BigInt(previous.block) && at > previous.at) {
    const interval = at - previous.at;
    const touched = previous.growth.last0 !== p.growth.last0 || previous.growth.last1 !== p.growth.last1;
    // A collect/touch can conceal liquidity changes between samples. Retain only growth since that touch.
    const earned = interval <= 3 * 86_400_000 && previous.growth.liquidity === p.growth.liquidity ? earnedGrowth(touched ? null : previous.growth, p.growth, false) : null;
    if (earned) { spreadObserved(entry.days, earned, previous.at, at); entry.notice = 'Daily fees use refresh observations split by elapsed local-day time. Unobserved intervals and liquidity changes remain gaps; claimed v4 fees and opening dates are untracked.'; }
    else entry.notice = 'Observation gap: liquidity/accumulator changed or more than three days passed. No earnings were inferred for that interval.';
  } else if (previous) return; // Reloads/repeated fixed blocks never create a sample interval.
  entry.observation = { at, block: block.toString(), growth: p.growth };
}

async function dailyV3(reader: Reader, p: Position, entry: HistoryEntry, cache: HistoryCache, headTime: number, checkpoint: () => void, work: { boundaries: number; dailyWindows: number }) {
  let pending = false;
  const starts = dayStarts(headTime, 30), deployment = BigInt(reader.chain.v3Deployment!);
  for (const [index, date] of starts.entries()) {
    const key = dayKey(date);
    const own = entry.days[key], older = starts[index + 1] && entry.days[dayKey(starts[index + 1])];
    // Finished neighbouring days retain raw totals; their dense endpoint snapshots can be discarded.
    if (index > 0 && own && !own.partial && (index === starts.length - 1 || older && !older.partial)) { delete entry.boundaries[key]; continue; }
    if (entry.boundaries[key]) { if (entry.boundaries[key].growth === null) break; continue; }
    if (work.boundaries <= 0) { pending = true; break; }
    work.boundaries--;
    const block = cache.dayBlocks[key] ? BigInt(cache.dayBlocks[key]) : await firstBlockAt(reader, date.getTime(), deployment, headTime);
    cache.dayBlocks[key] = block.toString();
    let growth: Growth | null;
    if (entry.scan?.creation && block < BigInt(entry.scan.creation)) growth = null;
    else {
      try { growth = await readV3Growth(new Reader(reader.rpc, block, reader.chain), p); }
      catch (error) {
        aborted(reader.rpc.signal);
        // A revert at this historical block is an actual not-yet-minted result; all other failures are gaps.
        if (!(error instanceof RpcError) || error.kind !== 'revert') throw error;
        growth = null;
      }
    }
    entry.boundaries[key] = { block: block.toString(), growth }; checkpoint();
    if (growth === null) break;
  }
  for (let index = 0; index < starts.length; index++) {
    const key = dayKey(starts[index]), start = entry.boundaries[key];
    if (!start || index > 0 && entry.days[key] && !entry.days[key].partial) continue;
    const end = index === 0 ? { block: reader.block.toString(), growth: p.growth } : entry.boundaries[dayKey(starts[index - 1])];
    if (!end?.growth || BigInt(end.block) < BigInt(start.block)) continue;
    if (start.growth === null && entry.scan?.creation && BigInt(end.block) < BigInt(entry.scan.creation)) continue;
    const from = BigInt(start.block) + 1n, to = BigInt(end.block);
    if (from > to) continue;
    const checks = entry.checks ??= {};
    let check = checks[key];
    if (!check || check.from !== from.toString() || BigInt(check.to) > to) check = checks[key] = { from: from.toString(), to: to.toString(), next: from.toString(), chunk: 10_000, changes: 0, lastChange: null, lastCollect: null };
    check.to = to.toString();
    // Verify every liquidity touch in resumable windows before using native's one-change formula.
    while (BigInt(check.next) <= to && work.dailyWindows > 0) {
      const bottom = BigInt(check.next), top = bottom + BigInt(Math.min(check.chunk, reader.logChunkSize)) - 1n < to ? bottom + BigInt(Math.min(check.chunk, reader.logChunkSize)) - 1n : to;
      work.dailyWindows--;
      let events: FeeEvent[];
      try { events = await feeEvents(reader, p.id, bottom, top); }
      catch (error) { if (error instanceof RpcError && error.kind === 'range' && check.chunk > 1) { check.chunk = Math.max(1, Math.floor(check.chunk / 2)); checkpoint(); continue; } throw error; }
      for (const event of events) {
        if (event.kind === 'collect') check.lastCollect = event.block.toString();
        else { check.changes = Math.min(2, check.changes + 1); check.lastChange = event.block.toString(); }
      }
      check.next = (top + 1n).toString(); checkpoint();
    }
    if (BigInt(check.next) <= to) { pending = true; continue; }
    const ambiguous = check.changes > 1 || (start.growth === null || start.growth.liquidity !== end.growth.liquidity) && check.changes !== 1 || check.lastChange !== null && check.lastCollect !== null && BigInt(check.lastCollect) >= BigInt(check.lastChange);
    const earned = ambiguous ? null : earnedGrowth(start.growth, end.growth);
    if (!earned) { entry.notice = 'Some on-chain days contain ambiguous liquidity changes or reinitialised ticks and remain unavailable.'; continue; }
    entry.days[key] = { raw0: earned[0].toString(), raw1: earned[1].toString(), partial: index === 0, source: 'chain' }; checkpoint();
  }
  return pending;
}

export async function refreshHistory(options: { reader: Reader; wallet: Address; positions: Position[]; store: HistoryStore; trackClaimed: boolean; hidden: readonly string[]; ownershipComplete?: boolean; continuation?: Continuation; progress: (p: Progress) => void }) {
  const { reader, wallet, positions, store, trackClaimed } = options;
  const continuation = options.continuation ?? newContinuation();
  let pending = false;
  const loaded = store.load(wallet, reader.chain.id), warnings = new Set<string>(loaded.warning ? [loaded.warning] : []);
  let cache = loaded.cache;
  if (cache.anchor && BigInt(cache.anchor.block) > reader.block) return { pending: false, positions: positions.map(p => { const result = attachHistory(p, emptyHistory(), reader.block.toString(), trackClaimed); if (result.history?.status === 'syncing') result.history.syncState = 'paused'; return result; }), warnings: [...warnings, 'The node is behind saved fee history. History was not rewound.'] };
  const excluded = new Set(options.hidden);
  const eligible = positions.filter(p => /^\d+$/.test(p.id) && p.pool && !excluded.has(`${wallet.toLowerCase()}:${p.chainId}:v${p.version}:${p.id}`));
  const current = new Set(eligible.map(historyPositionKey));
  // Missing data is not proof of a sale/burn. Keep irreplaceable observations on partial reads,
  // but break their sampling baseline so recovery never spans the unreadable interval.
  for (const [id, entry] of Object.entries(cache.positions)) {
    if (current.has(id)) continue;
    delete entry.observation;
    const identity = `${wallet.toLowerCase()}:${reader.chain.id}:${id}`;
    if (options.ownershipComplete || excluded.has(identity) || entry.lastSeenAt !== undefined && entry.lastSeenAt < Date.now() - 35 * 86_400_000) delete cache.positions[id];
    else { entry.lastSeenAt ??= Date.now(); entry.notice = 'An incomplete refresh interrupted observation history. Missing intervals remain unavailable.'; }
  }
  if (!eligible.length) {
    const warning = store.save(wallet, reader.chain.id, cache, reader.rpc.signal); if (warning) warnings.add(warning);
    return { pending: false, positions: positions.map(p => attachHistory(p, cache, reader.block.toString(), trackClaimed)), warnings: [...warnings] };
  }
  let head: Header;
  try {
    head = await blockHeader(reader, reader.block);
    if (cache.anchor) {
      if (BigInt(cache.anchor.block) > reader.block) throw new RpcError('The node is behind saved fee history. History was not rewound.', 'access');
      const anchor = await blockHeader(reader, BigInt(cache.anchor.block));
      if (anchor.hash.toLowerCase() !== cache.anchor.hash.toLowerCase()) { cache = emptyHistory(); warnings.add('A chain reorganisation invalidated local fee history. History is rebuilding; no return is inferred.'); }
    }
  } catch (error) {
    aborted(reader.rpc.signal);
    warnings.add(error instanceof RpcError ? error.message : 'Fee history is unavailable. Refresh to retry.');
    return { pending: false, positions: positions.map(p => ({ ...p, history: { syncState: 'blocked' as const, notice: error instanceof RpcError ? error.message : 'Fee history is unavailable. Refresh to retry.', status: p.version === 4 ? 'untracked' as const : trackClaimed ? 'syncing' as const : 'disabled' as const, claimed: null, openedAt: null, days: {}, timeZone: timeZone() } })), warnings: [...warnings] };
  }
  const headTime = Number(BigInt(head.timestamp)) * 1000;
  if (cache.timeZone !== timeZone()) { cache.timeZone = timeZone(); cache.dayBlocks = {}; for (const entry of Object.values(cache.positions)) { entry.days = {}; entry.boundaries = {}; delete entry.checks; delete entry.observation; } warnings.add('Time zone changed. Daily history is rebuilding for local midnights.'); }
  cache.anchor = { block: reader.block.toString(), hash: head.hash };
  pruneHistory(cache, headTime);
  const checkpoint = () => {
    const warning = store.save(wallet, reader.chain.id, cache, reader.rpc.signal); if (warning) warnings.add(warning);
    const histories = eligible.filter(p => p.version === 3).map(p => attachHistory(p, cache, reader.block.toString(), trackClaimed).history!);
    const complete = histories.filter(h => h.status === 'complete').length;
    options.progress({ phase: trackClaimed && complete < histories.length ? `Fee history · ${complete}/${histories.length} claimed histories complete` : 'Syncing daily fee history' });
  };
  const work = { windows: 12, mintReads: 32, boundaries: 4, dailyWindows: 8 };
  const offset = cache.cursor % eligible.length;
  const ordered = [...eligible.slice(offset), ...eligible.slice(0, offset)];
  cache.cursor = (offset + Math.min(12, Math.max(1, eligible.length - 1))) % eligible.length;
  for (const p of eligible.filter(p => p.version === 4)) {
    const id = historyPositionKey(p);
    const entry = cache.positions[id]?.fingerprint === fingerprint(p) ? cache.positions[id] : { fingerprint: fingerprint(p), days: {}, boundaries: {} };
    if (Object.keys(cache.positions).length < 500 || cache.positions[id]) { cache.positions[id] = entry; entry.lastSeenAt = Date.now(); observeV4(entry, p, headTime, reader.block); }
    else warnings.add('History is limited to 500 active positions per wallet/network. Additional positions remain unavailable.');
  }
  const v3 = ordered.filter(p => p.version === 3 && !p.errors.length && p.growth);
  for (const p of v3) {
    const id = historyPositionKey(p);
    if (Object.keys(cache.positions).length >= 500 && !cache.positions[id]) { warnings.add('History is limited to 500 active positions per wallet/network. Additional positions remain unavailable.'); continue; }
    cache.positions[id] = cache.positions[id]?.fingerprint === fingerprint(p) ? cache.positions[id] : { fingerprint: fingerprint(p), days: {}, boundaries: {} };
    cache.positions[id].lastSeenAt = Date.now();
  }
  const tracked = v3.filter(p => cache.positions[historyPositionKey(p)]);
  if (trackClaimed) pending ||= await scanClaims(reader, tracked.slice(0, 50), cache, checkpoint, work, continuation);
  if (trackClaimed && tracked.slice(50).some(p => !continuation.visitedClaims.has(p.id))) pending = true;
  for (const p of tracked.slice(0, 12)) {
    aborted(reader.rpc.signal); continuation.visitedDaily.add(p.id);
    const entry = cache.positions[historyPositionKey(p)];
    if ((entry.retryAfter ?? 0) <= Date.now()) {
      delete entry.notice;
      try { if (await dailyV3(reader, p, entry, cache, headTime, checkpoint, work)) continuation.pendingDaily.add(p.id); else continuation.pendingDaily.delete(p.id); delete entry.retryAfter; }
      catch (error) { aborted(reader.rpc.signal); continuation.pendingDaily.delete(p.id); entry.retryAfter = Date.now() + 3_600_000; entry.notice = error instanceof RpcError ? error.message : 'Daily on-chain history is unavailable.'; }
    }
  }
  pending ||= continuation.pendingClaims.size > 0 || continuation.pendingDaily.size > 0;
  if (tracked.slice(12).some(p => !continuation.visitedDaily.has(p.id))) pending = true;
  const syncing = tracked.filter(p => { const scan = cache.positions[historyPositionKey(p)].scan; return trackClaimed && (scan?.ceiling !== null || scan?.through !== reader.block.toString()); }).length;
  options.progress({ phase: `Fee history · ${trackClaimed && syncing > 0 ? `${tracked.length - syncing}/${tracked.length} claimed histories complete` : 'daily backfill'}` });
  // A mid-refresh reorg invalidates every historical read anchored to the original head.
  if ((await blockHeader(reader, reader.block)).hash.toLowerCase() !== head.hash.toLowerCase()) { cache = emptyHistory(); pending = false; warnings.add('The chain changed during history reads. History was discarded and will rebuild on Refresh.'); }
  pruneHistory(cache, headTime); checkpoint();
  return { pending, positions: positions.map(p => attachHistory(p, cache, reader.block.toString(), trackClaimed)), warnings: [...warnings] };
}


// Continue finite work against the original fixed block; this never polls new balances/prices.
export async function syncHistory(options: Parameters<typeof refreshHistory>[0] & { update: (result: Awaited<ReturnType<typeof refreshHistory>>) => void }) {
  const continuation = newContinuation();
  const cursor = () => {
    const cache = options.store.load(options.wallet, options.reader.chain.id).cache;
    return JSON.stringify({ cursor: cache.cursor, dayBlocks: cache.dayBlocks, positions: Object.fromEntries(Object.entries(cache.positions).map(([id, e]) => [id, { scan: e.scan, boundaries: e.boundaries, days: e.days, checks: e.checks }])) });
  };
  for (;;) {
    aborted(options.reader.rpc.signal);
    const before = cursor(), result = await refreshHistory({ ...options, continuation });
    aborted(options.reader.rpc.signal);
    if (result.pending && cursor() === before) {
      const pause = (p: Position): Position => p.history?.status === 'syncing' && p.history.syncState !== 'blocked' ? { ...p, history: { ...p.history, syncState: 'paused' } } : p;
      options.update({ ...result, pending: false, positions: result.positions.map(pause), warnings: [...result.warnings, 'History made no checkpoint progress. Refresh to retry.'] }); return;
    }
    options.update(result);
    if (!result.pending) return;
    await delay(0, options.reader.rpc.signal);
  }
}
