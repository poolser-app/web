import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Address } from 'viem';
import { loadNetworks, positionKey } from '../src/monitor.ts';
import { totals } from '../src/portfolio.ts';
import { scanKey } from '../src/discovery.ts';
import { supportedNetworks, supportsV4 } from '../src/networks.ts';
import { apiKeyKey, saveApiKey, savePreferences, saveSnapshot, snapshotKey } from '../src/storage.ts';
import { defaultListOptions, listPositions, positionIdentity, readWalletSnapshot, readWalletState, removeWalletData, saveWalletSnapshot, saveWalletState, visibleSnapshot, walletAddressError, walletColor, walletID, walletName, walletSnapshotKey, walletsKey } from '../src/wallets.ts';
import type { WalletState } from '../src/wallets.ts';
import { fixture, memoryStorage, wallet } from './fixtures.ts';
import { demoSnapshot } from '../src/demo.ts';
const demo = demoSnapshot();

const second = '0x2222222222222222222222222222222222222222' as Address;
const saved = (address: Address, name = '') => ({ address, name, color: walletColor(address) });
const state = (): WalletState => ({ wallets: [saved(wallet, 'First'), saved(second, 'Second')], selected: walletID(wallet), lists: {}, hidden: {} });
const loaded = () => loadNetworks({ wallet, networkIds: [1], publicRPC: true, key: '', signal: new AbortController().signal,
  storage: memoryStorage(), progress: () => {}, update: () => {}, fetcher: fixture({ collectFails: true }).fetcher, creditsPerSecond: Infinity });

test('wallet validation trims and deduplicates case insensitively; names and colours survive reordering', () => {
  const wallets = state().wallets;
  assert.equal(walletAddressError(` ${wallet.toUpperCase().replace('0X', '0x')} `, wallets), 'This wallet is already saved.');
  assert.equal(walletAddressError(wallet, wallets, wallet), null);
  assert.match(walletAddressError('0x1234', wallets)!, /valid public EVM address/);
  assert.match(walletName(saved(wallet)), /^0x.{4}….{4}$/);
  const storage = memoryStorage(), original = state();
  original.wallets.reverse(); original.lists.all = { ...defaultListOptions, sort: 'yield' };
  assert.equal(saveWalletState(storage, original), null);
  assert.deepEqual(readWalletState(storage).state, original);
  assert.equal(walletColor(wallet.toUpperCase()), walletColor(wallet));
});

test('single-wallet preferences and matching legacy snapshot migrate without credentials', async () => {
  const storage = memoryStorage();
  savePreferences(storage, { wallet, publicRpc: true, theme: 'dark', sort: 'feesUSD', attentionOnly: true, mode: 'live' });
  saveApiKey(storage, 'fictional-project-key');
  const snapshot = await loaded(); saveSnapshot(storage, snapshot);
  const migrated = readWalletState(storage).state;
  assert.equal(migrated.wallets[0].address, wallet); assert.equal(migrated.selected, walletID(wallet));
  assert.equal(migrated.lists[walletID(wallet)].sort, 'feesUSD'); assert.equal(migrated.lists[walletID(wallet)].attentionOnly, true);
  assert.equal(readWalletSnapshot(storage, second, [1]).snapshot, null);
  const restored = readWalletSnapshot(storage, wallet, [1]).snapshot!;
  assert.deepEqual(restored.positions, snapshot.positions); assert.equal(restored.chains![0].updatedAt, snapshot.chains![0].updatedAt);
  saveWalletState(storage, migrated); saveWalletSnapshot(storage, snapshot);
  assert.ok(!storage.getItem(walletsKey)!.includes('fictional-project-key'));
  assert.ok(!storage.getItem(walletSnapshotKey(wallet))!.includes('fictional-project-key'));
});

test('wallet-scoped snapshots keep original chain blocks, timestamps, unknowns and partial errors independently', async () => {
  const storage = memoryStorage(), snapshot = await loaded();
  snapshot.chains![0].warnings = ['A token read is unavailable.'];
  saveWalletSnapshot(storage, snapshot);
  saveWalletSnapshot(storage, { ...snapshot, wallet: second });
  const restored = readWalletSnapshot(storage, wallet.toUpperCase(), [1, 8453]).snapshot!;
  assert.equal(restored.positions[0].feesUSD, null);
  assert.equal(restored.chains![0].status, 'stale');
  assert.deepEqual(restored.chains![0].warnings, ['A token read is unavailable.']);
  assert.ok(restored.warnings.some(w => w.includes('Ethereum: A token read is unavailable.')));
  assert.equal(restored.chains![0].block, snapshot.chains![0].block);
  assert.equal(restored.chains![0].updatedAt, snapshot.chains![0].updatedAt);
  assert.equal(restored.chains![1].status, 'unavailable'); assert.equal(restored.chains![1].block, null);
  assert.equal(totals(restored, 'feesUSD').partial, true);
  assert.equal(readWalletSnapshot(storage, second, [1]).snapshot!.wallet, second);
});

test('removing wallet data removes only its snapshots/checkpoints and keeps other wallets and global key', async () => {
  const storage = memoryStorage(), snapshot = await loaded();
  saveWalletSnapshot(storage, snapshot); saveWalletSnapshot(storage, { ...snapshot, wallet: second }); saveSnapshot(storage, snapshot);
  saveApiKey(storage, 'fictional-project-key');
  for (const network of supportedNetworks.filter(supportsV4)) {
    storage.setItem(scanKey(wallet, network), 'wallet checkpoint'); storage.setItem(scanKey(second, network), 'other checkpoint');
  }
  assert.equal(removeWalletData(storage, wallet), null);
  assert.equal(storage.getItem(walletSnapshotKey(wallet)), null); assert.equal(storage.getItem(snapshotKey), null);
  assert.ok(storage.getItem(walletSnapshotKey(second)));
  for (const network of supportedNetworks.filter(supportsV4)) {
    assert.equal(storage.getItem(scanKey(wallet, network)), null); assert.equal(storage.getItem(scanKey(second, network)), 'other checkpoint');
  }
  assert.equal(storage.getItem(apiKeyKey), 'fictional-project-key');
});

test('corrupt/versioned/invalid wallet preferences stay explicit and storage failures are redacted', () => {
  const storage = memoryStorage(), original = { schema: 1, ...state() };
  for (const mutate of [
    (v: any) => { v.schema = 2; },
    (v: any) => { v.wallets.push(v.wallets[0]); },
    (v: any) => { v.wallets[0].address = 'invalid'; },
    (v: any) => { v.selected = second.toUpperCase(); },
    (v: any) => { v.lists.all = { ...defaultListOptions, sort: 'invalid' }; },
    (v: any) => { v.lists.all = { ...defaultListOptions, version: 3 }; },
    (v: any) => { v.hidden[walletID(wallet)] = [positionKey(second, 1, 3, '1')]; },
  ]) {
    const value = structuredClone(original); mutate(value); storage.setItem(walletsKey, JSON.stringify(value));
    assert.ok(readWalletState(storage).warning); assert.equal(readWalletState(storage).state.wallets.length, 0);
  }
  storage.setItem(walletsKey, '{private malformed data');
  assert.ok(!readWalletState(storage).warning!.includes('private'));
  assert.ok(readWalletState(null).warning); assert.ok(saveWalletState(null, state()));
  const unavailable = { getItem: () => { throw new Error('private data'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('private data'); } };
  assert.ok(saveWalletState(unavailable, state())); assert.ok(removeWalletData(unavailable, wallet));
  assert.ok(readWalletSnapshot(unavailable, wallet, [1]).warning);
});

test('hidden identity spans wallet/chain/version/NFT and changes financial totals independently of display controls', () => {
  const position = demo.positions[0];
  const snapshot = { ...demo, wallet, complete: true, positions: [{ ...position, id: '1', chainId: 1, version: 3 as const, valueUSD: 100, feesUSD: 10 }, { ...position, id: '1', chainId: 8453, version: 3 as const, valueUSD: 200, feesUSD: 20 }, { ...position, id: '1', chainId: 1, version: 4 as const, valueUSD: 300, feesUSD: 30 }] };
  const hidden = [positionIdentity(wallet, snapshot.positions[0])];
  const visible = visibleSnapshot(snapshot, hidden);
  assert.deepEqual(visible.positions.map(p => [p.chainId, p.version]), [[8453, 3], [1, 4]]);
  assert.equal(totals(visible, 'valueUSD').value, 500);
  assert.equal(visibleSnapshot({ ...snapshot, wallet: second }, hidden).positions.length, 3);
  assert.equal(listPositions(visible.positions, { ...defaultListOptions, version: '4' }).length, 1);
  assert.equal(totals(visible, 'valueUSD').value, 500);
});

test('in-range/version/chain/attention filters exclude unknown ranges and numeric sorts preserve zeros, unknown-last and stable ties', () => {
  const base = demo.positions[0];
  const positions = [
    { ...base, id: 'unknown', tick: null, valueUSD: null, feesUSD: null },
    { ...base, id: 'zero', tick: 0, lower: -100, upper: 100, valueUSD: 0, feesUSD: 0 },
    { ...base, id: 'first', tick: 10, lower: 0, upper: 100, valueUSD: 20, feesUSD: 5 },
    { ...base, id: 'tie', tick: 100, lower: 0, upper: 100, valueUSD: 20, feesUSD: 5, version: 4 as const },
  ].map(p => ({ ...p, errors: [] }));
  assert.deepEqual(listPositions(positions, defaultListOptions).map(p => p.id), ['first', 'tie', 'zero', 'unknown']);
  assert.deepEqual(listPositions(positions, { ...defaultListOptions, inRangeOnly: true }).map(p => p.id), ['first', 'zero']);
  assert.deepEqual(listPositions(positions, { ...defaultListOptions, version: '4' }).map(p => p.id), ['tie']);
  assert.deepEqual(listPositions(positions, { ...defaultListOptions, chainId: 9999 }), []);
  assert.deepEqual(listPositions(positions, { ...defaultListOptions, attentionOnly: true }).map(p => p.id), ['tie', 'unknown']);
  assert.deepEqual(listPositions(positions, { ...defaultListOptions, sort: 'yield' }, p => p.id === 'zero' ? 0 : p.id === 'first' ? 4 : null).map(p => p.id), ['first', 'zero', 'unknown', 'tie']);
  const unreadFees = { ...positions[1], errors: ['Unclaimed fees could not be read.'] };
  assert.equal(listPositions([unreadFees], { ...defaultListOptions, inRangeOnly: true }).length, 1);
  const unreadRange = { ...positions[1], tick: null, errors: ['Pool state could not be read.'] };
  assert.equal(listPositions([unreadRange], { ...defaultListOptions, inRangeOnly: true }).length, 0);
});


test('failed removal of a matching legacy snapshot reports failure instead of claiming cleanup', () => {
  const storage = memoryStorage();
  storage.setItem(snapshotKey, JSON.stringify({ schema: 1, wallet, chains: [] }));
  const guarded = { ...storage, removeItem: (key: string) => { if (key === snapshotKey) throw new Error('blocked'); storage.removeItem(key); } };
  assert.match(removeWalletData(guarded, wallet)!, /could not be removed/);
  assert.ok(storage.getItem(snapshotKey));
});

test('wallet and snapshot serializers whitelist data fields instead of retaining accidental credential fields', async () => {
  const storage = memoryStorage(), secret = 'fictional-project-key';
  const original = state() as WalletState & { key: string };
  original.key = secret;
  (original.wallets[0] as unknown as Record<string, unknown>).apiKey = secret;
  (original.lists.all = { ...defaultListOptions } as typeof defaultListOptions & { key: string }).key = secret;
  assert.equal(saveWalletState(storage, original), null);
  assert.ok(!storage.getItem(walletsKey)!.includes(secret));
  const snapshot = await loaded();
  (snapshot as unknown as Record<string, unknown>).key = secret;
  (snapshot.positions[0] as unknown as Record<string, unknown>).rpcURL = `https://rpc.invalid/${secret}`;
  (snapshot.positions[0].token0 as unknown as Record<string, unknown>).apiKey = secret;
  assert.equal(saveWalletSnapshot(storage, snapshot), null);
  assert.ok(!storage.getItem(walletSnapshotKey(wallet))!.includes(secret));
  assert.deepEqual(readWalletSnapshot(storage, wallet, [1]).snapshot!.positions, snapshot.positions.map(p => {
    const { rpcURL: _, ...position } = p as typeof p & { rpcURL?: string };
    const { apiKey: __, ...token0 } = p.token0 as typeof p.token0 & { apiKey?: string };
    return { ...position, token0 };
  }));
});
