import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWallets, syncWalletHistories } from '../src/monitor.ts';
import { chain } from '../src/contracts.ts';
import { RequestBudget, delay } from '../src/rpc.ts';
import { Q128 } from '../src/math.ts';
import { claimedLabel, dailySeries, dayKey, dayStarts, earnedGrowth, positionReturn, rawUSD, returnSummary, spreadObserved, timeZone } from '../src/historyMath.ts';
import { attachHistory, emptyHistory, fingerprint, HistoryStore, historyKey, historyPositionKey, hydrateHistory, parseHistory, readHistorySettings, saveHistorySettings } from '../src/historyStore.ts';
import { blockHeader, firstBlockAt, observeV4, parseFeeEvents, readV3Growth, refreshHistory, syncHistory } from '../src/historyChain.ts';
import { visibleSnapshot } from '../src/wallets.ts';
import type { FeeDay, Position } from '../src/types.ts';
import { fixture, memoryStorage } from './fixtures.ts';
import { accumulator, epoch, growthAt, historyFixture, historyNetwork, historyPosition, wallet } from './history-fixtures.ts';
const now = epoch + 100 * 3600000;
const run = (f: ReturnType<typeof historyFixture>, store: HistoryStore, positions = [historyPosition()], trackClaimed = true, signal?: AbortSignal, hidden: string[] = []) => refreshHistory({ reader: f.reader(signal), store, positions, wallet, trackClaimed, hidden, progress: () => {} });

function complete(p: Position, openedAt = now - 365.25 * 86400000): Position {
  return { ...p, history: { status: 'complete', claimed: ['400000', '1000000000000000'], openedAt, days: {}, timeZone: timeZone() } };
}

test('native Q128 snapshots retain huge-accumulator precision, wrapping and 6/18 decimal scaling', () => {
  const start = growthAt(20n), end = growthAt(100n);
  assert.deepEqual(earnedGrowth(start, end), [80000n, 0n]);
  const crossing = { ...start, inside0: ((1n << 256n) - Q128).toString() };
  assert.equal(earnedGrowth(crossing, { ...end, inside0: Q128.toString() })![0], 2000n);
  assert.equal(earnedGrowth(end, start), null, 'reinitialized/negative growth is unknown, not zero');
  const changed = { ...end, liquidity: '2000', last0: (accumulator + 60n * Q128).toString() };
  assert.deepEqual(earnedGrowth(start, changed), [120000n, 0n]);
  assert.equal(earnedGrowth(start, changed, false), null);
  assert.equal(rawUSD(['1000000', '1000000000000000000'], historyPosition()), 3201);
});

test('claimed zero needs no price, token amounts survive a price gap and incomplete scans suppress APR', () => {
  const p = complete(historyPosition()); p.token1 = { ...p.token1, price: null };
  assert.equal(claimedLabel(p), '0.4 USDC + 0.001 WETH');
  assert.equal(positionReturn(p, now).apr, null);
  p.history!.claimed = ['0', '0']; p.token0 = { ...p.token0, price: null };
  assert.equal(claimedLabel(p), '$0.00');
  assert.equal(positionReturn(p, now).apr, .002);
  p.history!.status = 'syncing'; assert.equal(claimedLabel(p), 'Syncing…'); assert.equal(positionReturn(p, now).apr, null);
  p.history!.syncState = 'paused'; assert.equal(claimedLabel(p), 'Paused'); assert.equal(returnSummary([p], now).syncLabel, 'History paused');
  p.history!.status = 'untracked'; assert.equal(claimedLabel(p), '—'); assert.equal(positionReturn(p, now).level, null);
});

test('native eligibility and one-day floor; wallet/All Wallets weight capital × age, never percentages', () => {
  const a = complete(historyPosition()), b = complete({ ...historyPosition(), id: '2', valueUSD: 9000, feesUSD: 100 }, now - 2 * 365.25 * 86400000);
  const fa = positionReturn(a, now).fees!, fb = positionReturn(b, now).fees!;
  const total = returnSummary([a, b], now);
  assert.equal(total.apr, (fa + fb) / (1000 + 9000 * 2));
  assert.equal(total.level, (fa + fb) / 10000);
  assert.notEqual(total.apr, (positionReturn(a, now).apr! + positionReturn(b, now).apr!) / 2);
  assert.equal(positionReturn(complete(historyPosition(), now - 86400000 + 1), now).apr, null);
  assert.notEqual(positionReturn(complete(historyPosition(), now - 86400000), now).apr, null);
  const syncing = { ...b, history: { ...b.history!, status: 'syncing' as const } };
  assert.equal(returnSummary([a, syncing], now).apr, null);
  assert.equal(positionReturn({ ...a, valueUSD: 0 }, now).level, null);
  assert.equal(positionReturn({ ...a, errors: ['read failed'] }, now).apr, null);
});

test('missing days/prices are gaps, known zeros remain records and filters/hidden identities preserve weighting', () => {
  const a = complete(historyPosition()), b = complete({ ...historyPosition(), id: '2' });
  const dates = dayStarts(now, 7);
  a.history!.days[dayKey(dates[0])] = { raw0: '0', raw1: '0', partial: false, source: 'chain' };
  a.history!.days[dayKey(dates[2])] = { raw0: '1000000', raw1: '0', partial: false, source: 'chain' };
  const series = dailySeries([a, b], now, 7);
  assert.equal(series.at(-1)!.value, 0); assert.equal(series.at(-1)!.partial, true);
  assert.equal(series.at(-2)!.value, null); assert.equal(series.at(-3)!.value, 1);
  a.token0 = { ...a.token0, price: null };
  assert.equal(dailySeries([a], now, 7).at(-3)!.value, null);
  assert.equal(dailySeries([a], now, 7).at(-1)!.value, 0);
  a.token0 = { ...a.token0, price: 1 };
  const snapshot = { wallet, block: '100', updatedAt: now, complete: true, warnings: [], positions: [a, b] };
  assert.equal(returnSummary(visibleSnapshot(snapshot, [`${wallet}:1:v3:2`]).positions, now).eligible, 1);
});

test('v4 observations survive reload, collections retain only a lower bound, and changes/errors/long gaps do not infer earnings', () => {
  const p = historyPosition(4), entry = { fingerprint: fingerprint(p), days: {}, boundaries: {} };
  observeV4(entry, { ...p, growth: growthAt(20n) }, now - 3600000, 20n);
  assert.deepEqual(entry.days, {}, 'first sample never creates zero');
  const reloaded = structuredClone(entry);
  observeV4(reloaded, { ...p, growth: growthAt(21n) }, now, 21n);
  const day = Object.values(reloaded.days)[0] as FeeDay;
  assert.equal(day.raw0, '1000'); assert.equal(day.partial, true);
  const duplicate = JSON.stringify(reloaded);
  observeV4(reloaded, { ...p, growth: growthAt(21n) }, now, 21n); assert.equal(JSON.stringify(reloaded), duplicate);
  const touched = { ...growthAt(22n), last0: (accumulator + 21n * Q128).toString() };
  observeV4(reloaded, { ...p, growth: touched, fees0: .001 }, now + 3600000, 22n);
  assert.equal((Object.values(reloaded.days)[0] as FeeDay).raw0, '2000');
  const daysBefore = JSON.stringify(reloaded.days);
  observeV4(reloaded, { ...p, growth: growthAt(23n, 2000n) }, now + 7200000, 23n); assert.equal(JSON.stringify(reloaded.days), daysBefore);
  observeV4(reloaded, { ...p, growth: growthAt(200n, 2000n) }, now + 4 * 86400000, 200n); assert.equal(JSON.stringify(reloaded.days), daysBefore);
  observeV4(reloaded, { ...p, errors: ['unreadable'] }, now + 5 * 86400000, 201n); assert.equal('observation' in reloaded, false);
});

test('calendar spreading preserves exact totals across local midnight, DST and a non-hour zone', () => {
  const before = process.env.TZ;
  try {
    for (const zone of ['UTC', 'America/New_York', 'Asia/Kathmandu']) {
      process.env.TZ = zone;
      const from = new Date(2026, 2, 7, 23, 30).getTime(), to = new Date(2026, 2, 9, 0, 30).getTime();
      const days: Record<string, FeeDay> = {};
      spreadObserved(days, [25001n, 1000000000000000000n], from, to);
      assert.equal(Object.values(days).reduce((s, d) => s + BigInt(d.raw0), 0n), 25001n);
      assert.equal(Object.values(days).reduce((s, d) => s + BigInt(d.raw1), 0n), 1000000000000000000n);
      assert.equal(Object.keys(days).length, 3);
      assert.equal(dayStarts(to, 3).length, 3);
    }
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});

test('v3 reconstructs mint/opening and Collect minus withdrawn principal; resumes without double counting', async () => {
  const f = historyFixture(), storage = memoryStorage(), store = new HistoryStore(storage);
  const first = await run(f, store), h = first.positions[0].history!;
  assert.equal(h.status, 'complete'); assert.deepEqual(h.claimed, ['400000', '1000000000000000']);
  assert.equal(h.openedAt, epoch + 20 * 3600000);
  const second = await run(f, new HistoryStore(storage));
  assert.deepEqual(second.positions[0].history!.claimed, h.claimed);
  assert.equal(positionReturn(second.positions[0], now).level, .0056);
  f.setHead(110n);
  const next = await run(f, new HistoryStore(storage), [{ ...historyPosition(), growth: growthAt(110n) }]);
  assert.deepEqual(next.positions[0].history!.claimed, h.claimed);
  assert.equal(next.positions[0].history!.status, 'complete');
  assert.ok(f.seen.some(c => c.method === 'eth_getLogs' && BigInt((c.params[0] as { fromBlock: string }).fromBlock) === 101n));
});

test('completed v3 scan with no Collect events is known zero; opening remains exact', async () => {
  const f = historyFixture({ events: [{ kind: 'increase', block: 20n }] });
  const result = await run(f, new HistoryStore(memoryStorage()));
  assert.deepEqual(result.positions[0].history!.claimed, ['0', '0']);
  assert.equal(claimedLabel(result.positions[0]), '$0.00');
  assert.equal(result.positions[0].history!.openedAt, epoch + 20 * 3600000);
});

test('historical state failures do not invent mint dates; full deployment logs can recover opening', async () => {
  const f = historyFixture({ archiveFailure: true });
  const result = await run(f, new HistoryStore(memoryStorage()));
  assert.equal(result.positions[0].history!.status, 'complete');
  assert.equal(result.positions[0].history!.openedAt, epoch + 20 * 3600000);
  assert.deepEqual(result.positions[0].history!.days, {});
  assert.ok(result.positions[0].history!.notice);
});

test('small provider windows are bounded and resumable; partial history suppresses returns', async () => {
  const f = historyFixture({ maximumRange: 5n }), storage = memoryStorage();
  let result = await run(f, new HistoryStore(storage));
  assert.equal(result.positions[0].history!.status, 'syncing');
  assert.equal(result.positions[0].history!.openedAt, null);
  assert.equal(positionReturn(result.positions[0], now).apr, null);
  assert.ok(f.seen.filter(c => c.method === 'eth_getLogs').length <= 20);
  for (let i = 0; i < 10 && result.positions[0].history!.status !== 'complete'; i++) result = await run(f, new HistoryStore(storage));
  assert.equal(result.positions[0].history!.status, 'complete');
  assert.deepEqual(result.positions[0].history!.claimed, ['400000', '1000000000000000']);
});

test('daily block search uses exact boundary timestamps; historical growth stays separate from collections', async () => {
  const f = historyFixture({ events: [{ kind: 'increase', block: 20n }] }), reader = f.reader();
  assert.equal(await firstBlockAt(reader, epoch + 48 * 3600000, 10n, now), 48n);
  assert.equal(await firstBlockAt(reader, epoch + 48 * 3600000 + 1, 10n, now), 49n);
  const growth = await readV3Growth(reader, historyPosition()); assert.deepEqual(growth, growthAt(100n));
  const result = await run(f, new HistoryStore(memoryStorage()));
  const recorded = Object.values(result.positions[0].history!.days);
  assert.ok(recorded.some(d => !d.partial && BigInt(d.raw0) === 24000n));
  assert.ok(recorded.some(d => d.partial));
});

test('reorgs discard old history, lagging nodes never rewind it, and mid-run forks cannot publish mixed returns', async () => {
  const f = historyFixture(), store = new HistoryStore(memoryStorage());
  await run(f, store); const initial = store.load(wallet, 1).cache;
  f.setHead(90n); const lag = await run(f, store);
  assert.match(lag.warnings.join(' '), /behind/); assert.equal(lag.positions[0].history!.status, 'syncing'); assert.equal(claimedLabel(lag.positions[0]), 'Paused');
  assert.deepEqual(store.load(wallet, 1).cache, initial);
  f.setHead(100n); f.reorg(); const rebuilt = await run(f, store);
  assert.match(rebuilt.warnings.join(' '), /reorganisation/); assert.notEqual(store.load(wallet, 1).cache.anchor!.hash, initial.anchor!.hash);
  let forked = false;
  f.onRequest(method => { if (method === 'eth_getLogs' && !forked) { f.reorg(); forked = true; } });
  f.setHead(101n); const changed = await run(f, store);
  assert.match(changed.warnings.join(' '), /changed during/); assert.equal(changed.positions[0].history!.claimed, null);
});

test('cancellation checkpoints only successful ranges; reset prevents late responses from recreating caches', async () => {
  const f = historyFixture({ maximumRange: 5n }), storage = memoryStorage(), store = new HistoryStore(storage), controller = new AbortController();
  let logCalls = 0;
  f.onRequest(method => { if (method === 'eth_getLogs' && ++logCalls === 13) controller.abort(); });
  await assert.rejects(run(f, store, [historyPosition()], true, controller.signal), { name: 'AbortError' });
  const cache = store.load(wallet, 1).cache; assert.ok(cache.positions['v3:1'].scan);
  assert.ok(BigInt(cache.positions['v3:1'].scan!.ceiling!) >= 20n);
  assert.equal(store.reset(wallet), null); assert.equal(storage.getItem(historyKey(wallet, 1)), null);
  assert.throws(() => store.save(wallet, 1, cache, controller.signal), { name: 'AbortError' });
  assert.equal(storage.getItem(historyKey(wallet, 1)), null);
  f.onRequest(undefined); const result = await run(f, store, [historyPosition()], true, undefined, [`${wallet}:1:v3:1`]);
  assert.equal(result.positions[0].history!.claimed, null); assert.deepEqual(store.load(wallet, 1).cache.positions, {});
});

test('history persistence validates schema, size, values, timezone, quota/unavailable storage and scoped reset', async () => {
  const storage = memoryStorage(), store = new HistoryStore(storage), f = historyFixture(); await run(f, store);
  const other = '0x0000000000000000000000000000000000004321'; storage.setItem(historyKey(other, 1), storage.getItem(historyKey(wallet, 1))!);
  assert.equal(store.reset(wallet), null); assert.ok(storage.getItem(historyKey(other, 1)));
  for (const raw of ['{', JSON.stringify({ ...emptyHistory(), schema: 99 }), ' '.repeat(2_000_001)]) assert.throws(() => parseHistory(raw));
  const bad = emptyHistory(); bad.positions['v3:1'] = { fingerprint: '', boundaries: {}, days: { '2026-01-19': { raw0: '-1', raw1: '0', partial: false, source: 'chain' } } };
  assert.throws(() => parseHistory(JSON.stringify(bad)));
  const blocked = { getItem: () => { throw new Error('private provider payload'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('blocked'); } };
  const tab = new HistoryStore(blocked); assert.ok(tab.load(wallet, 1).warning);
  assert.match(tab.save(wallet, 1, emptyHistory())!, /only in this tab/);
  assert.equal(tab.load(wallet, 1).warning, undefined); assert.ok(tab.reset(wallet));
  assert.ok(new HistoryStore(null).load(wallet, 1).warning);
  assert.equal(readHistorySettings(storage).track, false); assert.equal(saveHistorySettings(storage, true), null); assert.equal(readHistorySettings(storage).track, true);
  assert.ok(readHistorySettings(blocked).warning); assert.ok(saveHistorySettings(null, false));
});

test('reload hydration is not an observation and a timezone change discards day boundaries, preserving claims', async () => {
  const f = historyFixture(), storage = memoryStorage(), store = new HistoryStore(storage); const result = await run(f, store);
  const cache = store.load(wallet, 1).cache; cache.timeZone = 'Pacific/Honolulu'; store.save(wallet, 1, cache);
  const restored = hydrateHistory({ wallet, block: '', updatedAt: now, complete: false, warnings: [], positions: result.positions, chains: [{ chainId: 1, block: '100', updatedAt: now, complete: true, status: 'stale', positions: [historyPosition()], warnings: [] }] }, new HistoryStore(storage), true);
  assert.deepEqual(restored.positions[0].history!.days, {}); assert.equal(restored.positions[0].history!.status, 'complete');
  assert.equal(attachHistory(historyPosition(), cache, '101', true).history!.claimed, null);
  const refreshed = await run(f, new HistoryStore(storage)); assert.match(refreshed.warnings.join(' '), /Time zone changed/);
  assert.deepEqual(refreshed.positions[0].history!.claimed, result.positions[0].history!.claimed);
});

test('malformed/wrong-contract logs and invalid block responses never advance financial checkpoints', async () => {
  const f = historyFixture(), r = f.reader();
  assert.throws(() => parseFeeEvents([{ address: historyNetwork.v3, topics: [], data: '0x' }], r, '1', 0n, 100n));
  assert.equal((await blockHeader(r, 100n)).number, '0x64');
  const p = historyPosition(), cache = emptyHistory(); cache.positions[historyPositionKey(p)] = { fingerprint: 'wrong', days: {}, boundaries: {} };
  assert.equal(attachHistory(p, cache, '100', true).history!.claimed, null);
});

test('partial discovery or failed position reads preserve two v4 histories across reload and recovery, with a gap', async () => {
  for (const failedRead of [false, true]) {
    const f = historyFixture(), storage = memoryStorage();
    const first = historyPosition(4), second = { ...historyPosition(4), id: '2' };
    const bothAt = (block: bigint) => [first, second].map(p => ({ ...p, growth: growthAt(block) }));
    await run(f, new HistoryStore(storage), bothAt(100n), false);
    f.setHead(101n); await run(f, new HistoryStore(storage), bothAt(101n), false);
    const recorded = structuredClone(new HistoryStore(storage).load(wallet, 1).cache.positions['v4:2'].days);
    assert.ok(Object.keys(recorded).length);
    f.setHead(102n);
    const partial = failedRead ? [bothAt(102n)[0], { ...second, pool: null, growth: undefined, errors: ['Position read failed'] }] : bothAt(102n).slice(0, 1);
    await run(f, new HistoryStore(storage), partial, false);
    const afterFailure = new HistoryStore(storage).load(wallet, 1).cache.positions['v4:2'];
    assert.deepEqual(afterFailure.days, recorded); assert.equal(afterFailure.observation, undefined);
    f.setHead(103n); await run(f, new HistoryStore(storage), bothAt(103n), false);
    assert.deepEqual(new HistoryStore(storage).load(wallet, 1).cache.positions['v4:2'].days, recorded, 'recovery creates a new baseline, not earnings over the failed interval');
    f.setHead(104n); await run(f, new HistoryStore(storage), bothAt(104n), false);
    const grown = new HistoryStore(storage).load(wallet, 1).cache.positions['v4:2'].days;
    assert.equal(Object.values(grown).reduce((sum, d) => sum + BigInt(d.raw0), 0n), 2000n);
    await run(f, new HistoryStore(storage), [], false);
    assert.deepEqual(new HistoryStore(storage).load(wallet, 1).cache.positions['v4:2'].days, grown, 'empty incomplete ownership is not an empty portfolio');
  }
});

test('only proven complete ownership, explicit Hide or Remove/Reset clears entries; disabled networks break observations', async () => {
  const f = historyFixture(), storage = memoryStorage(), p = historyPosition(4), store = new HistoryStore(storage);
  await run(f, store, [p], false); f.setHead(101n); await run(f, store, [{ ...p, growth: growthAt(101n) }], false);
  const days = structuredClone(store.load(wallet, 1).cache.positions['v4:1'].days);
  assert.equal(store.suspend(wallet, 1), null);
  assert.deepEqual(store.load(wallet, 1).cache.positions['v4:1'].days, days);
  assert.equal(store.load(wallet, 1).cache.positions['v4:1'].observation, undefined);
  await run(f, store, [], false, undefined, [`${wallet}:1:v4:1`]);
  assert.equal(store.load(wallet, 1).cache.positions['v4:1'], undefined);
  await run(f, store, [p], false);
  await refreshHistory({ reader: f.reader(), wallet, positions: [], store, trackClaimed: false, hidden: [], ownershipComplete: true, progress: () => {} });
  assert.deepEqual(store.load(wallet, 1).cache.positions, {});
});

test('history serializers whitelist maintained data and strip accidental provider/key properties', () => {
  const cache = emptyHistory(), p = historyPosition();
  const entry = { fingerprint: fingerprint(p), boundaries: {}, days: {}, key: 'fictional-provider-secret' };
  cache.positions['v3:1'] = entry;
  const extra = cache as typeof cache & { rpcURL: string }; extra.rpcURL = 'https://fixture.invalid/fictional-provider-secret';
  const storage = memoryStorage(), store = new HistoryStore(storage);
  assert.equal(store.save(wallet, 1, extra), null);
  assert.ok(!storage.getItem(historyKey(wallet, 1))!.includes('fictional-provider-secret'));
  assert.ok(!JSON.stringify(store.load(wallet, 1).cache).includes('fictional-provider-secret'));
});


test('ambiguous v3 liquidity/Collect days stay missing instead of manufacturing fee-growth earnings', async () => {
  for (const events of [
    [{ kind: 'increase' as const, block: 20n }, { kind: 'decrease' as const, block: 60n }, { kind: 'collect' as const, block: 61n }],
    [{ kind: 'increase' as const, block: 20n }, { kind: 'decrease' as const, block: 60n }, { kind: 'increase' as const, block: 61n }],
  ]) {
    const f = historyFixture({ events }), result = await run(f, new HistoryStore(memoryStorage()));
    assert.equal(result.positions[0].history!.days['2026-01-17'], undefined);
    assert.ok(Object.values(result.positions[0].history!.days).some(d => !d.partial));
    assert.match(result.positions[0].history!.notice!, /ambiguous/);
  }
});

test('historical calls across two wallets share the same serial RPC budget, including block search and logs', async () => {
  let active = 0, peak = 0, calls = 0;
  class MeasuredBudget extends RequestBudget {
    async run<T>(credits: number, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
      return super.run(credits, signal, async () => {
        active++; peak = Math.max(peak, active); calls++;
        try { await delay(1, signal); return await work(); } finally { active--; }
      });
    }
  }
  const budget = new MeasuredBudget(1e12), f = historyFixture(), store = new HistoryStore(memoryStorage());
  await Promise.all([wallet, '0x0000000000000000000000000000000000004321' as const].map(address => refreshHistory({ reader: f.reader(new AbortController().signal, budget), wallet: address, positions: [historyPosition()], store, trackClaimed: true, hidden: [], progress: () => {} })));
  assert.equal(peak, 1); assert.ok(calls > 30); assert.ok(store.load(wallet, 1).cache.positions['v3:1'].scan);
});

test('corrupt restored history is visible in portfolio notices even before a new RPC refresh', () => {
  const storage = memoryStorage(); storage.setItem(historyKey(wallet, 1), '{invalid');
  const p = historyPosition();
  const restored = hydrateHistory({ wallet, block: '', updatedAt: now, complete: false, warnings: [], positions: [p], chains: [{ chainId: 1, block: '100', updatedAt: now, complete: true, status: 'stale', positions: [p], warnings: [] }] }, new HistoryStore(storage), true);
  assert.match(restored.warnings.join(' '), /Saved fee history could not be read/);
  assert.equal(restored.positions[0].history!.claimed, null);
});

test('automatic continuation finishes an old two-position history with one batched log scan per window', async () => {
  const f = historyFixture({ blockSeconds: 1, events: [
    { kind: 'increase', block: 20n }, { kind: 'decrease', block: 60n, amount0: 1000000n }, { kind: 'collect', block: 61n, amount0: 1400000n },
    { kind: 'increase', block: 20n, id: '2' }, { kind: 'decrease', block: 30n, id: '2', amount0: 1000000n }, { kind: 'collect', block: 40n, id: '2', amount0: 2000000n },
  ] }); f.setHead(300000n);
  const store = new HistoryStore(memoryStorage()), positions = [historyPosition(), { ...historyPosition(), id: '2' }].map(p => ({ ...p, growth: growthAt(300000n) }));
  const updates: Awaited<ReturnType<typeof refreshHistory>>[] = [];
  await syncHistory({ reader: f.reader(), wallet, positions, store, trackClaimed: true, hidden: [], progress: () => {}, update: r => updates.push(r) });
  assert.ok(updates.length > 1); assert.ok(updates[0].positions.some(p => p.history!.status === 'syncing'));
  assert.ok(updates.at(-1)!.positions.every(p => p.history!.status === 'complete'));
  assert.deepEqual(updates.at(-1)!.positions.map(p => p.history!.claimed), [['400000', '0'], ['1000000', '0']]);
  const grouped = f.seen.filter(c => c.method === 'eth_getLogs' && Array.isArray((c.params[0] as { topics: unknown[] }).topics[1]));
  assert.equal(grouped.length, 30, 'two NFTs share 30 windows instead of issuing 60 scans');
  assert.ok(grouped.some(c => ((c.params[0] as { topics: string[][] }).topics[1]).length === 2));
  assert.equal(updates.at(-1)!.positions[0].history!.scanProgress, undefined);
});

test('batched continuation aligns different saved ceilings without counting an already-covered Collect twice', async () => {
  const f = historyFixture({ blockSeconds: 1, events: [{ kind: 'increase', block: 20n }, { kind: 'collect', block: 250000n, amount0: 500000n }, { kind: 'collect', block: 150000n, amount0: 300000n }, { kind: 'increase', block: 20n, id: '2' }, { kind: 'collect', block: 250000n, id: '2', amount0: 700000n }] }); f.setHead(300000n);
  const store = new HistoryStore(memoryStorage()), cache = emptyHistory(), reader = f.reader();
  cache.anchor = { block: '300000', hash: (await blockHeader(reader, 300000n)).hash };
  const positions = [historyPosition(), { ...historyPosition(), id: '2' }].map(p => ({ ...p, growth: growthAt(300000n) }));
  for (const p of positions) cache.positions[`v3:${p.id}`] = { fingerprint: fingerprint(p), days: {}, boundaries: {}, scan: { ceiling: p.id === '1' ? '200000' : '300000', through: '300000', creation: '20', earliest: null, openedAt: null, collected: p.id === '1' ? ['500000', '0'] : ['0', '0'], withdrawn: ['0', '0'], chunk: 10000 } };
  store.save(wallet, 1, cache);
  let result: Awaited<ReturnType<typeof refreshHistory>> | undefined;
  await syncHistory({ reader, wallet, positions, store, trackClaimed: true, hidden: [], progress: () => {}, update: r => { result = r; } });
  assert.deepEqual(result!.positions.map(p => p.history!.claimed), [['800000', '0'], ['700000', '0']]);
});

test('automatic history sync can be paused between passes and cannot recreate a reset cache', async () => {
  const f = historyFixture({ blockSeconds: 1 }); f.setHead(300000n);
  const store = new HistoryStore(memoryStorage()), controller = new AbortController(); let updates = 0;
  await assert.rejects(syncHistory({ reader: f.reader(controller.signal), wallet, positions: [{ ...historyPosition(), growth: growthAt(300000n) }], store, trackClaimed: true, hidden: [], progress: () => {}, update: r => { updates++; assert.equal(r.pending, true); controller.abort(); store.reset(wallet); } }), { name: 'AbortError' });
  assert.equal(updates, 1); assert.deepEqual(store.load(wallet, 1).cache.positions, {});
});

test('archive failure stops automatic claimed retries with an unavailable label rather than idle Syncing', async () => {
  const f = historyFixture({ archiveFailure: true, logsFailure: true }), store = new HistoryStore(memoryStorage());
  const updates: Awaited<ReturnType<typeof refreshHistory>>[] = [];
  await syncHistory({ reader: f.reader(), wallet, positions: [historyPosition()], store, trackClaimed: true, hidden: [], progress: () => {}, update: r => updates.push(r) });
  assert.equal(updates.length, 1); assert.equal(f.seen.filter(c => c.method === 'eth_getLogs').length, 1);
  assert.equal(claimedLabel(updates[0].positions[0]), 'Unavailable');
  assert.equal(returnSummary(updates[0].positions, now).syncLabel, 'History unavailable');
  assert.equal(positionReturn(updates[0].positions[0], now).apr, null);
});

test('a history pass that cannot checkpoint stops instead of automatically repeating the same financial work', async () => {
  class Unwritable extends HistoryStore { save() { return 'Fee history exceeded its cache bounds or contained invalid data.'; } }
  const f = historyFixture({ blockSeconds: 1 }); f.setHead(300000n); let updates = 0;
  await syncHistory({ reader: f.reader(), wallet, positions: [{ ...historyPosition(), growth: growthAt(300000n) }], store: new Unwritable(memoryStorage()), trackClaimed: true, hidden: [], progress: () => {}, update: r => { updates++; assert.equal(claimedLabel(r.positions[0]), 'Paused'); assert.match(r.warnings.join(' '), /no checkpoint progress/); } });
  assert.equal(updates, 1);
});

test('automatic daily continuation visits more than twelve positions and terminates on known pre-mint gaps', async () => {
  const f = historyFixture(), positions = Array.from({ length: 13 }, (_, i) => ({ ...historyPosition(), id: String(i + 1) }));
  let updates = 0;
  await syncHistory({ reader: f.reader(), wallet, positions, store: new HistoryStore(memoryStorage()), trackClaimed: false, hidden: [], progress: () => {}, update: r => { updates++; assert.ok(updates < 30); if (!r.pending) assert.ok(r.positions.every(p => Object.keys(p.history!.days).length >= 4)); } });
  assert.ok(updates > 1);
});

test('wallet history continuation publishes each pass without refreshing or relabelling fixed-block balances', async () => {
  const head = chain.v4Deployment + 300100n, mock = fixture({ head, historyMint: head - 300000n, owners: { '1': wallet, '2': wallet } });
  const storage = memoryStorage(), store = new HistoryStore(storage), signal = new AbortController().signal, budget = new RequestBudget(1e12);
  const [initial] = await loadWallets({ wallets: [{ wallet }], networkIds: [1], publicRPC: true, key: '', signal, storage, historyStore: store, trackClaimed: true, budget, fetcher: mock.fetcher, update: () => {}, progress: () => {} });
  assert.ok(initial.positions.some(p => p.history?.status === 'syncing'));
  const headCalls = mock.calls.filter(c => c.method === 'eth_blockNumber').length;
  let latest = initial, updates = 0;
  await syncWalletHistories({ wallets: [{ snapshot: initial, hidden: [] }], publicRPC: true, key: '', signal, store, trackClaimed: true, budget, fetcher: mock.fetcher, progress: () => {}, update: snapshot => { updates++; latest = snapshot; assert.equal(snapshot.updatedAt, initial.updatedAt); assert.equal(snapshot.chains![0].block, head.toString()); assert.deepEqual(snapshot.positions.map(p => [p.id, p.version, p.valueUSD, p.feesUSD]), initial.positions.map(p => [p.id, p.version, p.valueUSD, p.feesUSD])); } });
  assert.ok(updates > 1); assert.ok(latest.positions.filter(p => p.version === 3).every(p => p.history!.status === 'complete'));
  assert.equal(mock.calls.filter(c => c.method === 'eth_blockNumber').length, headCalls, 'continuation never restarts a portfolio refresh');
  assert.equal(latest.positions.filter(p => p.version === 4).every(p => Object.keys(p.history!.days).length === 0), true, 'the same fixed block never fabricates v4 observation intervals');
});
