import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zeroAddress } from 'viem';
import { loadNetworks } from '../src/monitor.ts';
import { totals } from '../src/portfolio.ts';
import { networkSelectionKey } from '../src/networks.ts';
import { apiKeyKey, preferencesKey, snapshotKey, readApiKey, readBrowserState, readPreferences, readSnapshot, saveApiKey, savePreferences, saveSnapshot } from '../src/storage.ts';
import { fixture, memoryStorage, wallet } from './fixtures.ts';
import type { Preferences } from '../src/storage.ts';

const preferences: Preferences = { wallet, publicRpc: false, theme: 'dark', sort: 'feesUSD', attentionOnly: true, mode: 'live' };
const fictionalKey = 'fictional-project-key';
const loaded = async (options = {}) => loadNetworks({ wallet, networkIds: [1], publicRPC: true, key: '', signal: new AbortController().signal,
  storage: memoryStorage(), progress: () => {}, update: () => {}, fetcher: fixture(options).fetcher, creditsPerSecond: Infinity });

test('settings, provider, appearance, filters and key survive a reload without putting the key into preferences or snapshots', async () => {
  const storage = memoryStorage();
  storage.setItem(networkSelectionKey, '[1]');
  assert.equal(savePreferences(storage, preferences), null);
  assert.equal(saveApiKey(storage, fictionalKey), null);
  assert.equal(saveSnapshot(storage, await loaded()), null);
  const restored = readBrowserState(storage);
  assert.deepEqual(restored.preferences, preferences);
  assert.equal(restored.key, fictionalKey);
  assert.equal(restored.canRefresh, true);
  assert.ok(!storage.getItem(preferencesKey)!.includes(fictionalKey));
  assert.ok(!storage.getItem(snapshotKey)!.includes(fictionalKey));
  assert.ok(!storage.getItem(snapshotKey)!.includes('https://'));
});

test('Forget API key removes only the saved key and disables automatic Infura reads after reload', () => {
  const storage = memoryStorage();
  savePreferences(storage, preferences); saveApiKey(storage, fictionalKey);
  assert.equal(saveApiKey(storage, ''), null);
  assert.equal(storage.getItem(apiKeyKey), null);
  const restored = readBrowserState(storage);
  assert.equal(restored.key, ''); assert.equal(restored.canRefresh, false);
  assert.deepEqual(restored.preferences, preferences);
  savePreferences(storage, { ...preferences, publicRpc: true });
  assert.equal(readBrowserState(storage).canRefresh, true);
});

test('invalid keys and corrupt settings produce redacted notices and never trigger automatic credentialed reads', () => {
  const storage = memoryStorage();
  storage.setItem('poolser:last-wallet', wallet);
  assert.equal(readPreferences(storage).preferences.wallet, wallet);
  storage.setItem(preferencesKey, JSON.stringify({ schema: 99, wallet, publicRpc: false }));
  storage.setItem(apiKeyKey, 'https://rpc.invalid/fictional-secret');
  const restored = readBrowserState(storage);
  assert.equal(restored.canRefresh, false); assert.equal(restored.key, '');
  assert.ok(restored.warning); assert.ok(!restored.warning.includes('fictional-secret'));
  assert.ok(saveApiKey(storage, 'https://rpc.invalid/fictional-secret'));
  storage.setItem(preferencesKey, '{bad JSON');
  assert.ok(readPreferences(storage).warning);
});

test('unavailable and full storage stays usable and failed key removal never reports success', async () => {
  assert.ok(readBrowserState(null).warning);
  assert.equal(readBrowserState(null).canRefresh, false);
  assert.ok(savePreferences(null, preferences));
  assert.ok(saveApiKey(null, fictionalKey));
  const snapshot = await loaded();
  assert.ok(saveSnapshot(null, snapshot));
  const blocked = { getItem: () => { throw new Error('private provider data'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('blocked'); } };
  assert.ok(readBrowserState(blocked).warning);
  assert.match(saveApiKey(blocked, '')!, /could not be removed/);
  assert.match(saveSnapshot(blocked, snapshot)!, /could not be saved/);
});

test('saved financial data restores as stale with original blocks, timestamps and nulls; a failed refresh keeps that baseline', async () => {
  const storage = memoryStorage(), first = await loaded({ collectFails: true });
  saveSnapshot(storage, first);
  const restored = readSnapshot(storage, wallet, [1]).snapshot!;
  assert.equal(restored.complete, false); assert.equal(restored.chains![0].status, 'stale');
  assert.equal(restored.chains![0].block, first.chains![0].block);
  assert.equal(restored.chains![0].updatedAt, first.chains![0].updatedAt);
  assert.deepEqual(restored.positions, first.positions);
  assert.equal(restored.positions[0].feesUSD, null);
  assert.equal(totals(restored, 'feesUSD').partial, true);
  const failed = await loadNetworks({ wallet, networkIds: [1], publicRPC: true, key: '', previous: restored,
    signal: new AbortController().signal, storage, progress: () => {}, update: () => {}, creditsPerSecond: Infinity,
    fetcher: async () => Response.json({ error: { code: 1, message: 'access denied' } }) });
  assert.deepEqual(failed.positions, first.positions);
  assert.equal(failed.chains![0].updatedAt, first.chains![0].updatedAt);
});

test('snapshot restore isolates wallet and selected networks and leaves newly selected chains unknown', async () => {
  const storage = memoryStorage(); saveSnapshot(storage, await loaded());
  assert.equal(readSnapshot(storage, zeroAddress, [1]).snapshot, null);
  assert.equal(readSnapshot(storage, wallet, [8453]).snapshot, null);
  const expanded = readSnapshot(storage, wallet, [1, 8453]).snapshot!;
  assert.deepEqual(expanded.chains!.map(s => s.status), ['stale', 'unavailable']);
  assert.equal(expanded.chains![1].block, null);
  assert.ok(expanded.positions.every(p => p.chainId === 1));
  assert.equal(totals(expanded, 'valueUSD').partial, true);
});

test('malformed financial caches, cross-chain positions, duplicate IDs and future timestamps are rejected without echoing cached data', async () => {
  const storage = memoryStorage(); saveSnapshot(storage, await loaded());
  const raw = storage.getItem(snapshotKey)!;
  const mutate = (change: (s: any) => void) => { const parsed = JSON.parse(raw); change(parsed); storage.setItem(snapshotKey, JSON.stringify(parsed)); };
  for (const change of [
    (s: any) => { s.chains[0].positions[0].token0.decimals = 256; },
    (s: any) => { s.chains[0].positions[0].chainId = 8453; },
    (s: any) => { s.chains[0].positions[0].amount0 = -1; },
    (s: any) => { s.chains[0].positions[0].feesUSD = '0'; },
    (s: any) => { s.chains[0].positions[0].token0.decimals = null; },
    (s: any) => { s.chains[0].positions[0].valueUSD = 0; },
    (s: any) => { s.chains[0].positions.push(s.chains[0].positions[0]); },
    (s: any) => { s.chains[0].positions.push({ ...s.chains[0].positions[0], id: `0${s.chains[0].positions[0].id}` }); },
    (s: any) => { s.chains.push(s.chains[0]); },
    (s: any) => { s.chains[0].updatedAt = Date.now() + 1000000; },
  ]) {
    mutate(change);
    const restored = readSnapshot(storage, wallet, [1]);
    assert.equal(restored.snapshot, null); assert.ok(restored.warning);
  }
  storage.setItem(snapshotKey, 'private invalid cache');
  assert.ok(!readSnapshot(storage, wallet, [1]).warning!.includes('private'));
});

test('known-zero snapshots remain stale after reload and demo mode remains offline', async () => {
  const storage = memoryStorage();
  saveSnapshot(storage, await loaded({ empty: true }));
  const saved = readSnapshot(storage, wallet, [1]).snapshot!;
  assert.equal(saved.chains![0].status, 'stale');
  assert.equal(saved.positions.length, 0); assert.equal(saved.complete, false);
  savePreferences(storage, { ...preferences, mode: 'demo' }); saveApiKey(storage, fictionalKey);
  assert.equal(readBrowserState(storage).snapshot, null);
  assert.equal(readBrowserState(storage).canRefresh, false);
});

test('all-unavailable reads restore their original network errors without timestamps, zero totals or credentials', async () => {
  const storage = memoryStorage();
  saveApiKey(storage, fictionalKey);
  const unavailable = await loadNetworks({ wallet, networkIds: [1, 8453], publicRPC: false, key: fictionalKey,
    signal: new AbortController().signal, storage, progress: () => {}, update: () => {}, creditsPerSecond: Infinity,
    fetcher: async () => Response.json({ error: { code: 1, message: `project access denied: ${fictionalKey}` } }),
  });
  assert.equal(saveSnapshot(storage, unavailable), null);
  const raw = storage.getItem(snapshotKey)!;
  assert.ok(raw); assert.ok(!raw.includes(fictionalKey)); assert.ok(!raw.includes('https://'));
  assert.equal(storage.getItem(apiKeyKey), fictionalKey);
  const restored = readSnapshot(storage, wallet, [1, 8453]).snapshot!;
  assert.ok(restored); assert.equal(restored.updatedAt, 0); assert.equal(restored.complete, false);
  assert.deepEqual(restored.positions, []);
  assert.deepEqual(restored.chains, unavailable.chains);
  assert.ok(restored.warnings.some(w => w.startsWith('Ethereum: RPC access denied.')));
  assert.ok(restored.warnings.some(w => w.startsWith('Base: RPC access denied.')));
  for (const metric of ['valueUSD', 'feesUSD'] as const) {
    assert.equal(totals(restored, metric).value, null);
    assert.equal(totals(restored, metric).partial, true);
  }
  assert.equal(readSnapshot(storage, wallet, [56]).snapshot, null);
  const empty = memoryStorage();
  assert.equal(saveSnapshot(empty, { ...unavailable, chains: [] }), null);
  assert.equal(empty.getItem(snapshotKey), null);
});
