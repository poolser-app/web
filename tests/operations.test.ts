import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationDefaults, operationDraft, operationFields, operationKeys, operationsKey, parseOperations, readOperations, saveOperations } from '../src/operations.ts';
import { memoryStorage } from './fixtures.ts';
import { appendDiagnostic, diagnosticLimit, diagnosticText } from '../src/diagnostics.ts';
import type { Diagnostic, DiagnosticCode } from '../src/diagnostics.ts';

test('operational fields enforce every inclusive bound and reject blanks, fractions and nonfinite values', () => {
  for (const key of operationKeys) {
    const { min, max } = operationFields[key];
    for (const valid of [min, max]) {
      const draft = { ...operationDraft(operationDefaults), [key]: String(valid) };
      assert.equal(parseOperations(draft, true).settings[key], valid);
      assert.equal(parseOperations(draft, true).error, undefined);
    }
    for (const invalid of ['', ' ', 'Infinity', 'NaN', String(min - 1), String(max + 1), String(min + .5)])
      assert.match(parseOperations({ ...operationDraft(operationDefaults), [key]: invalid }, false).error!, new RegExp(operationFields[key].label.replace('/', '\\/')));
  }
});

test('settings restore without modifying unrelated credentials/history; unavailable, corrupt and quota writes are explicit', () => {
  const storage = memoryStorage();
  storage.setItem('poolser:infura-key', 'fictional-secret-key');
  const settings = { ...operationDefaults, refreshMinutes: 2, credits: 50, notifyRange: true };
  assert.equal(saveOperations(storage, settings), null);
  assert.deepEqual(readOperations(storage).settings, settings);
  assert.equal(storage.getItem('poolser:infura-key'), 'fictional-secret-key');
  assert.ok(!storage.getItem(operationsKey)!.includes('fictional-secret-key'));
  assert.ok(readOperations(null).warning);
  for (const raw of ['{', JSON.stringify({ schema: 9 }), JSON.stringify({ schema: 1, ...settings, credits: 49 }), JSON.stringify({ schema: 1, ...settings, concurrency: '3' })]) {
    storage.setItem(operationsKey, raw); assert.ok(readOperations(storage).warning);
    assert.deepEqual(readOperations(storage).settings, operationDefaults);
    assert.equal(storage.getItem(operationsKey), raw, 'bad storage is never silently overwritten');
  }
  assert.match(saveOperations({ ...storage, setItem() { throw new DOMException('quota', 'QuotaExceededError'); } }, settings)!, /only in this tab/);
});

test('diagnostics use bounded allowlisted codes and copy cannot include injected credentials or portfolio data', () => {
  let entries: Diagnostic[] = [];
  for (let i = 0; i < diagnosticLimit + 10; i++) entries = appendDiagnostic(entries, 'started', i);
  assert.equal(entries.length, diagnosticLimit); assert.equal(entries[0].time, 10);
  const privateText = 'https://rpc.invalid/fictional-secret?wallet=0x1234';
  assert.equal(appendDiagnostic(entries, privateText as DiagnosticCode), entries);
  const copied = diagnosticText([...entries, { time: 0, code: privateText as DiagnosticCode }]);
  assert.ok(!copied.includes(privateText)); assert.ok(!copied.includes('0x1234')); assert.match(copied, /Refresh started/);
});

test('saved log chunk and bootstrap bounds reach the actual wallet/network loader and checkpoint', async () => {
  const { loadWallets } = await import('../src/monitor.ts');
  const { RequestBudget } = await import('../src/rpc.ts');
  const { fixture, wallet } = await import('./fixtures.ts');
  const { chain } = await import('../src/contracts.ts');
  const { readScan } = await import('../src/discovery.ts');
  const mock = fixture({ head: chain.v4Deployment + 1000n }), storage = memoryStorage();
  await loadWallets({ wallets: [{ wallet }], networkIds: [1], publicRPC: true, key: '', signal: new AbortController().signal, storage,
    settings: { ...operationDefaults, logChunkSize: 7, bootstrapChunks: 5 }, budget: new RequestBudget(Infinity, 3), fetcher: mock.fetcher, update() {}, progress() {} });
  const logs = mock.calls.filter(c => c.method === 'eth_getLogs');
  assert.equal(logs.length, 5);
  for (const log of logs) { const f = log.params[0] as { toBlock: string; fromBlock: string }; assert.equal(BigInt(f.toBlock) - BigInt(f.fromBlock) + 1n, 7n); }
  // Matching ownership can prove completion early, but the saved chunk still honours the limit.
  assert.equal(readScan(storage, wallet).cache.chunkSize, 7);
});

test('history cancellation waits for every network worker to settle before the cycle can be replaced', async () => {
  const { syncWalletHistories } = await import('../src/monitor.ts');
  const { RequestBudget } = await import('../src/rpc.ts');
  const { HistoryStore } = await import('../src/historyStore.ts');
  const { demoSnapshot } = await import('../src/demo.ts');
  const source = demoSnapshot(), controller = new AbortController(), releases: (() => void)[] = [];
  let started!: () => void, settled = false;
  const bothStarted = new Promise<void>(resolve => { started = resolve; });
  const positions = [1, 8453].map(chainId => ({ ...source.positions[0], chainId, version: 3 as const, id: '1', pool: '0x0000000000000000000000000000000000000033' as const }));
  const snapshot = { ...source, demo: false, positions, chains: positions.map(p => ({ chainId: p.chainId, block: '100', updatedAt: 1000, complete: true, status: 'ready' as const, warnings: [], positions: [p] })) };
  const task = syncWalletHistories({ wallets: [{ snapshot, hidden: [] }], publicRPC: true, key: '', signal: controller.signal, store: new HistoryStore(memoryStorage()), trackClaimed: true, budget: new RequestBudget(Infinity, 2), update() {}, progress() {},
    fetcher: async (_input, init) => { await new Promise<void>(resolve => { releases.push(resolve); if (releases.length === 2) started(); }); return Response.json({ jsonrpc: '2.0', id: JSON.parse(String(init?.body)).id, result: {} }); },
  });
  const rejected = assert.rejects(task, { name: 'AbortError' }).finally(() => { settled = true; });
  await bothStarted; controller.abort(); releases[0]();
  for (let i = 0; i < 30; i++) await Promise.resolve();
  assert.equal(settled, false, 'the slow cancelled provider still belongs to the current cycle');
  releases[1](); await rejected; assert.equal(settled, true);
});

test('configured log cap also reaches claimed and daily history requests, not only discovery', async () => {
  const { loadWallets } = await import('../src/monitor.ts');
  const { RequestBudget } = await import('../src/rpc.ts');
  const { HistoryStore } = await import('../src/historyStore.ts');
  const { fixture, wallet } = await import('./fixtures.ts');
  const { chain } = await import('../src/contracts.ts');
  const head = chain.v4Deployment + 100n, mock = fixture({ head, historyMint: head - 50n }), storage = memoryStorage();
  await loadWallets({ wallets: [{ wallet }], networkIds: [1], publicRPC: true, key: '', signal: new AbortController().signal, storage,
    settings: { ...operationDefaults, logChunkSize: 17, bootstrapChunks: 5 }, historyStore: new HistoryStore(storage), trackClaimed: true, budget: new RequestBudget(Infinity, 3), fetcher: mock.fetcher, update() {}, progress() {} });
  const histories = mock.calls.filter(c => c.method === 'eth_getLogs' && (c.params[0] as { address: string }).address === chain.v3);
  assert.ok(histories.length > 0);
  for (const log of histories) { const f = log.params[0] as { toBlock: string; fromBlock: string }; assert.ok(BigInt(f.toBlock) - BigInt(f.fromBlock) + 1n <= 17n); }
});
