import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Rpc, RpcError, RequestBudget, delay } from '../src/rpc.ts';
import { Prices } from '../src/prices.ts';

test('default RPC and price fetch retain the browser global receiver', async () => {
  const original = globalThis.fetch;
  const token = '0x0000000000000000000000000000000000000011';
  let requests = 0;
  globalThis.fetch = async function (this: unknown, _input, init) {
    assert.equal(this, globalThis);
    requests++;
    return init?.method === 'POST'
      ? Response.json({ jsonrpc: '2.0', id: JSON.parse(String(init.body)).id, result: '0x1' })
      : Response.json({ [token]: { usd: 1 } });
  };
  try {
    const signal = new AbortController().signal;
    assert.equal(await new Rpc('https://rpc.invalid', signal).request('eth_chainId'), '0x1');
    assert.equal((await new Prices(signal).get([token])).get(token), 1);
    assert.equal(requests, 2);
  } finally { globalThis.fetch = original; }
});

test('RPC errors redact provider messages and credential-bearing URLs', async () => {
  const secret = 'not-a-real-key-for-the-test';
  const rpc = new Rpc(`https://rpc.invalid/${secret}`, new AbortController().signal, { fetcher: async (_input, init) => Response.json({ id: JSON.parse(String(init?.body)).id, error: { code: -32000, message: `project access denied at https://rpc.invalid/${secret}` } }) });
  await assert.rejects(rpc.request('eth_blockNumber'), error => error instanceof RpcError && error.kind === 'access' && !String(error).includes(secret));
});

test('429 responses retry and RPC requests share one serial pacing queue', async () => {
  let attempts = 0, inFlight = 0, peak = 0;
  const rpc = new Rpc('https://rpc.invalid', new AbortController().signal, { creditsPerSecond: Infinity, fetcher: async (_input, init) => {
    inFlight++; peak = Math.max(peak, inFlight);
    await delay(2); inFlight--;
    if (++attempts === 1) return new Response('', { status: 429 });
    return Response.json({ jsonrpc: '2.0', id: JSON.parse(String(init?.body)).id, result: '0x1' });
  } });
  assert.deepEqual(await Promise.all([rpc.request('eth_chainId'), rpc.request('eth_blockNumber')]), ['0x1', '0x1']);
  assert.equal(attempts, 3); assert.equal(peak, 1);
});

test('cancellation aborts retry waiting immediately without another request', async () => {
  const controller = new AbortController(); let requests = 0;
  const rpc = new Rpc('https://rpc.invalid', controller.signal, { fetcher: async () => { requests++; setTimeout(() => controller.abort(), 10); return new Response('', { status: 429 }); } });
  await assert.rejects(rpc.request('eth_blockNumber'), { name: 'AbortError' });
  assert.equal(requests, 1);
});

test('malformed RPC responses do not become a usable result', async () => {
  const rpc = new Rpc('https://rpc.invalid', new AbortController().signal, { fetcher: async () => Response.json({ jsonrpc: '2.0', id: 999, result: null }) });
  await assert.rejects(rpc.request('eth_blockNumber'), error => error instanceof RpcError && error.kind === 'invalid');
});

test('archive restrictions and HTTP 400 range errors are classified separately from credentials', async () => {
  const make = (message: string, status: number) => new Rpc('https://rpc.invalid', new AbortController().signal, { fetcher: async () => Response.json({ error: { code: 35, message } }, { status }) });
  await assert.rejects(make('ranges over 10000 blocks are not supported on free plan', 400).request('eth_getLogs'), error => error instanceof RpcError && error.kind === 'range');
  await assert.rejects(make('Archive requests require a personal token', 403).request('eth_getLogs'), error => error instanceof RpcError && error.kind === 'access' && error.message.includes('archive'));
});

test('cancelling a queued wallet request is immediate and does not release the shared active request', async () => {
  const budget = new RequestBudget(Infinity);
  let release!: () => void, activeStarted!: () => void;
  const started = new Promise<void>(resolve => { activeStarted = resolve; });
  const active = budget.run(80, new AbortController().signal, () => {
    activeStarted();
    return new Promise<void>(resolve => { release = resolve; });
  });
  await started;
  const controller = new AbortController();
  const queued = budget.run(80, controller.signal, async () => { assert.fail('cancelled wallet issued a request'); });
  const rejected = assert.rejects(queued, { name: 'AbortError' });
  controller.abort();
  await rejected;
  let laterStarted = false;
  const later = budget.run(80, new AbortController().signal, async () => { laterStarted = true; });
  await delay(5);
  assert.equal(laterStarted, false);
  release();
  await Promise.all([active, later]);
  assert.equal(laterStarted, true);
});

test('a successful RPC response after cancellation cannot escape the shared budget', async () => {
  const controller = new AbortController();
  const rpc = new Rpc('https://rpc.invalid', controller.signal, { creditsPerSecond: Infinity, fetcher: async (_input, init) => {
    controller.abort();
    return Response.json({ jsonrpc: '2.0', id: JSON.parse(String(init?.body)).id, result: '0x1' });
  } });
  await assert.rejects(rpc.request('eth_blockNumber'), { name: 'AbortError' });
});

test('a successful price response after cancellation never becomes a price or starts fallback reads', async () => {
  const controller = new AbortController(), token = '0x0000000000000000000000000000000000000011';
  let requests = 0;
  const prices = new Prices(controller.signal, async () => {
    requests++; controller.abort();
    return Response.json({ [token]: { usd: 1 } });
  });
  await assert.rejects(prices.get([token]), { name: 'AbortError' });
  await assert.rejects(prices.get([token]), { name: 'AbortError' });
  assert.equal(requests, 1);
});

test('oversized streamed RPC/log bodies are cancelled before buffering the response and remain a range failure', async () => {
  let cancelled = false;
  const rpc = new Rpc('https://rpc.invalid', new AbortController().signal, { fetcher: async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(8_000_001)); },
    cancel() { cancelled = true; },
  })) });
  await assert.rejects(rpc.request('eth_getLogs'), error => error instanceof RpcError && error.kind === 'range');
  assert.equal(cancelled, true);
});

test('parallel workers reserve one credit clock and concurrency cap; cancellation and reconfiguration never reset allowance', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const budget = new RequestBudget(400, 3), starts: number[] = [], releases: (() => void)[] = [];
  const work = () => budget.run(80, new AbortController().signal, async () => { starts.push(Date.now()); await new Promise<void>(r => releases.push(r)); });
  const settle = async (ms = 0) => { t.mock.timers.tick(ms); for (let i = 0; i < 20; i++) { await Promise.resolve(); t.mock.timers.tick(0); } };
  const jobs = [work(), work(), work(), work()];
  await settle(); assert.deepEqual(starts, [0]);
  await settle(200); assert.deepEqual(starts, [0, 200]);
  await settle(200); assert.deepEqual(starts, [0, 200, 400]);
  await settle(1000); assert.equal(starts.length, 3, 'cap applies even when credits are available');
  releases[0](); await settle(); assert.equal(starts.length, 4);
  releases.slice(1).forEach(r => r()); await settle(); await Promise.all(jobs);
  budget.configure(400, 8);
  const fifth = work(); await settle(); assert.equal(starts.length, 4);
  await settle(200); assert.equal(starts.length, 5); releases[4](); await fifth;
});

test('RPC diagnostics expose fixed categories only, without provider text, key or request data', async () => {
  const categories: string[] = [];
  const rpc = new Rpc('https://fictional.invalid/private-credential', new AbortController().signal, {
    onError: kind => categories.push(kind),
    fetcher: async () => Response.json({ error: { code: -32000, message: 'access denied private-credential wallet=0x1234' } }),
  });
  await assert.rejects(rpc.request('eth_blockNumber'));
  assert.deepEqual(categories, ['access']);
});
