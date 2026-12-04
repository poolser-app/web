import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zeroAddress } from 'viem';
import { PoolStatsCache, parsePoolStats, poolStatsTTL, poolStatsURL, poolYield } from '../src/poolStats.ts';
import { compactUSD, feeTier, poolId, positionURL } from '../src/math.ts';
import { supportedNetworks } from '../src/networks.ts';
import { loadPortfolio } from '../src/portfolio.ts';
import { RequestBudget } from '../src/rpc.ts';
import { readSnapshot, saveSnapshot, snapshotKey } from '../src/storage.ts';
import { loadNetworks } from '../src/monitor.ts';
import { fixture, memoryStorage, usdc, wallet } from './fixtures.ts';
import type { Position } from '../src/types.ts';

const pool = '0x0000000000000000000000000000000000000033';
const p: Pick<Position, 'chainId' | 'pool' | 'version'> = { chainId: 1, version: 3, pool };
const response = (volume: unknown = '100000', tvl: unknown = '2000000') => ({ data: { attributes: { volume_usd: { h24: volume }, reserve_in_usd: tvl } } });
const options = { wallet, signal: new AbortController().signal, storage: null, progress: () => {}, update: () => {}, creditsPerSecond: Infinity };
const cache = (fetcher: typeof fetch, now = Date.now, timeout = 15000) => new PoolStatsCache({ fetcher, now, timeout, budget: new RequestBudget(Infinity) });

test('loaded v3 addresses and full v4 PoolKey hashes survive snapshot validation; old snapshots stay usable without invented references', async () => {
  const f = fixture();
  const loaded = await loadPortfolio({ ...options, endpoint: 'https://rpc.invalid', fetcher: f.fetcher });
  assert.equal(loaded.positions[0].pool, pool);
  assert.equal(loaded.positions[1].pool, poolId({ currency0: zeroAddress, currency1: usdc, fee: 500, tickSpacing: 10, hooks: zeroAddress }));
  assert.match(loaded.positions[1].pool!, /^0x[0-9a-f]{64}$/);
  const storage = memoryStorage();
  const snapshot = await loadNetworks({ ...options, networkIds: [1], publicRPC: true, key: '', fetcher: fixture().fetcher });
  saveSnapshot(storage, snapshot);
  assert.deepEqual(readSnapshot(storage, wallet, [1]).snapshot!.positions.map(p => p.pool), snapshot.positions.map(p => p.pool));
  const original = storage.getItem(snapshotKey)!;
  const legacy = JSON.parse(original);
  legacy.chains[0].positions.forEach((p: any) => { delete p.pool; });
  storage.setItem(snapshotKey, JSON.stringify(legacy));
  assert.ok(readSnapshot(storage, wallet, [1]).snapshot!.positions.every(p => p.pool === null));
  for (const invalid of ['https://private.invalid/key', '0x1234', `0x${'0'.repeat(40)}`, `0x${'1'.repeat(64)}`]) {
    const bad = JSON.parse(original); bad.chains[0].positions[0].pool = invalid;
    storage.setItem(snapshotKey, JSON.stringify(bad));
    assert.equal(readSnapshot(storage, wallet, [1]).snapshot, null);
  }
});

test('native market mapping uses chain-specific paths and full v4 hashes, excluding unsupported APIs and monitoring chains', () => {
  assert.deepEqual(supportedNetworks.map(n => [n.slug, n.marketNetwork]), [
    ['ethereum', 'eth'], ['base', 'base'], ['arbitrum', 'arbitrum'], ['optimism', 'optimism'], ['polygon', 'polygon_pos'],
    ['avalanche', 'avax'], ['celo', 'celo'], ['zksync', 'zksync'], ['bsc', 'bsc'], ['megaeth', null], ['monad', null], ['unichain', 'unichain'],
  ]);
  for (const n of supportedNetworks) {
    const url = poolStatsURL({ ...p, chainId: n.id });
    assert.equal(url, n.marketNetwork ? `https://api.geckoterminal.com/api/v2/networks/${n.marketNetwork}/pools/${pool}` : null);
  }
  const hash = `0x${'AB'.repeat(32)}` as const;
  assert.ok(poolStatsURL({ ...p, version: 4, pool: hash })!.endsWith(hash.toLowerCase()));
  for (const chainId of [81457, 11297108109, 59144, 5000, 999]) assert.equal(poolStatsURL({ ...p, chainId }), null);
  assert.equal(poolStatsURL({ ...p, version: 4 }), null);
  assert.equal(poolStatsURL({ ...p, version: 4, pool: hash, chainId: 43114 }), null);
  assert.equal(poolStatsURL({ ...p, pool: null }), null);
});

test('market parser preserves known zero, missing/invalid/partial data and rejects negatives, nonfinite values and empty strings', () => {
  assert.deepEqual(parsePoolStats(response(0, '0'), 1), { volumeUSD24h: 0, tvlUSD: 0, fetchedAt: 1 });
  for (const invalid of [null, '', ' ', 'NaN', 'Infinity', -1, '-1', [], {}, true, Number.MAX_VALUE * 2]) {
    assert.deepEqual(parsePoolStats(response(invalid, '10'), 1), { volumeUSD24h: null, tvlUSD: 10, fetchedAt: 1 });
    assert.equal(parsePoolStats(response(invalid, invalid), 1), null);
  }
  assert.equal(parsePoolStats({ data: { attributes: {} } }, 1), null);
  assert.equal(parsePoolStats(null, 1), null);
});

test('annualized pool estimate uses native fee units, never invents dynamic/unknown fees or a zero-TVL return', () => {
  const stats = parsePoolStats(response(), 1)!;
  assert.ok(Math.abs(poolYield(stats, 500)! - .9125) < 1e-12);
  assert.equal(poolYield(stats, 0), 0);
  for (const fee of [null, 0x800000, -1, 1.1, 1_000_001, Infinity, NaN]) assert.equal(poolYield(stats, fee), null);
  assert.equal(poolYield({ ...stats, volumeUSD24h: 0 }, 500), 0);
  assert.equal(poolYield({ ...stats, tvlUSD: 0 }, 500), null);
  assert.equal(poolYield({ ...stats, tvlUSD: null }, 500), null);
  assert.equal(poolYield({ ...stats, volumeUSD24h: null }, 500), null);
  assert.equal(poolYield(null, 500), null);
  assert.equal(poolYield({ ...stats, volumeUSD24h: Number.MAX_VALUE, tvlUSD: Number.MIN_VALUE }, 500), null);
  assert.equal(feeTier(null), 'Fee unavailable');
});

test('pool cache deduplicates pending reads and caches raw stats independently of the caller’s fee for five minutes', async () => {
  let calls = 0, now = 1000, release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const c = cache(async (_url, init) => {
    calls++; assert.equal(init?.credentials, 'omit'); assert.equal(init?.referrerPolicy, 'no-referrer'); assert.equal(init?.mode, 'cors');
    await gate; return Response.json(response());
  }, () => now);
  const a = c.load(p), b = c.load(p); assert.equal(a, b);
  release(); const first = await a;
  assert.equal(calls, 1); assert.equal(first.status, 'ready');
  assert.ok(Math.abs(poolYield(first.stats, 500)! - .9125) < 1e-12); assert.equal(poolYield(first.stats, 0x800000), null);
  now += poolStatsTTL - 1; assert.deepEqual(await c.load(p), first); assert.equal(calls, 1);
  now++; assert.equal(c.peek(p)!.status, 'stale'); await c.load(p); assert.equal(calls, 2);
  await c.load({ ...p, chainId: 8453 }); assert.equal(calls, 3);
});

test('failed updates retain explicitly stale stats and the original fetch time, with a one-minute retry cooldown', async () => {
  let now = 1000, fail = false, calls = 0;
  const c = cache(async () => { calls++; if (fail) throw new TypeError('private provider detail'); return Response.json(response()); }, () => now);
  const first = await c.load(p); fail = true; now += poolStatsTTL;
  const stale = await c.load(p);
  assert.equal(stale.status, 'stale'); assert.equal(stale.stats!.fetchedAt, first.stats!.fetchedAt);
  assert.ok(!stale.message!.includes('private')); assert.match(stale.message!, /CORS/);
  await c.load(p); assert.equal(calls, 2); now += 60000; await c.load(p); assert.equal(calls, 3);
});

test('CORS, HTTP failures, malformed JSON, oversized data and timeouts stay redacted and unavailable without replacing unknowns by zero', async () => {
  for (const fetcher of [
    async () => { throw new TypeError('Pool data private key should not leak'); },
    async () => Response.json({ private: 'details' }, { status: 429 }),
    async () => Response.json({}, { status: 404 }),
    async () => Response.json({}, { status: 503 }),
    async () => new Response('private malformed data'),
    async () => new Response('x'.repeat(1_000_001)),
    async () => Response.json(response(), { headers: { 'content-length': '1000001' } }),
    async () => Response.json(response(null, null)),
    async (_: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(new DOMException('private timeout data', 'AbortError')))),
  ] as typeof fetch[]) {
    const result = await cache(fetcher, Date.now, 5).load(p);
    assert.equal(result.status, 'unavailable'); assert.equal(result.stats, null);
    assert.ok(result.message && !result.message.includes('private'));
  }
});

test('unsupported networks and missing references make no market requests', async () => {
  const c = cache(async () => { assert.fail('must stay offline'); });
  for (const pool of [{ ...p, chainId: 4326 }, { ...p, pool: null }]) assert.equal((await c.load(pool)).status, 'unavailable');
});

test('market requests share serial pacing across different pools and bound the pending queue', async () => {
  let active = 0, maximum = 0, calls = 0;
  const started: number[] = [];
  const c = new PoolStatsCache({ budget: new RequestBudget(100), fetcher: async () => {
    started.push(Date.now()); calls++; active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 2)); active--; return Response.json(response());
  } });
  const jobs = Array.from({ length: 34 }, (_, i) => c.load({ ...p, pool: `0x${(i + 1).toString(16).padStart(40, '0')}` }));
  const results = await Promise.all(jobs);
  assert.equal(maximum, 1); assert.equal(calls, 32); assert.equal(results.filter(r => r.status === 'unavailable').length, 2);
  assert.ok(started.at(-1)! - started[0] >= 250);
});

test('native compact USD and chain/version URLs retain financial meaning and unread IDs have no link', () => {
  for (const [n, expected] of [[0, '$0'], [.01, '<$1'], [400, '$400'], [1200, '$1.20k'], [48200, '$48.2k'], [1200000, '$1.2M'], [null, '—']] as const) assert.equal(compactUSD(n), expected);
  assert.equal(positionURL({ id: '123', version: 3 }, 'bnb'), 'https://app.uniswap.org/pools/123?chain=bnb');
  assert.equal(positionURL({ id: '123', version: 4 }, 'base'), 'https://app.uniswap.org/positions/v4/base/123');
  assert.equal(positionURL({ id: 'unread-1', version: 3 }, 'mainnet'), null);
});

test('pool cache bounds retained entries and re-fetches an evicted reference', async () => {
  let requests = 0;
  const c = cache(async () => { requests++; return Response.json(response()); });
  const references = Array.from({ length: 129 }, (_, i) => ({ ...p, pool: `0x${(i + 1).toString(16).padStart(40, '0')}` as const }));
  for (const reference of references) await c.load(reference);
  await c.load(references.at(-1)!); assert.equal(requests, 129);
  await c.load(references[0]); assert.equal(requests, 130);
});

test('the market timeout includes time waiting in the shared request queue', async () => {
  let requests = 0, now = 1000;
  const c = new PoolStatsCache({ budget: new RequestBudget(5), timeout: 25, now: () => now, fetcher: async () => {
    requests++; return Response.json(response());
  } });
  assert.equal((await c.load(p)).status, 'ready');
  const queued = await c.load({ ...p, pool: `0x${'4'.repeat(40)}` });
  assert.equal(queued.status, 'unavailable');
  assert.match(queued.message!, /timed out/);
  assert.equal(requests, 1, 'an expired queued read must not start an API request');
  now += poolStatsTTL;
  const stale = await c.load(p);
  assert.equal(stale.status, 'stale');
  assert.equal(stale.stats!.fetchedAt, 1000);
  assert.match(stale.message!, /timed out/);
  assert.equal(requests, 1, 'queue timeout must retain prior data without starting a late request');
});

test('oversized chunked market responses are cancelled before the rest of the body is consumed', async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(1_000_001));
      controller.enqueue(new Uint8Array([32]));
      controller.close();
    },
    cancel() { cancelled = true; },
  });
  const result = await cache(async () => new Response(stream)).load(p);
  assert.equal(result.status, 'unavailable');
  assert.match(result.message!, /invalid response/);
  assert.equal(cancelled, true, 'the response-size bound must stop the stream, not buffer it completely');
});
