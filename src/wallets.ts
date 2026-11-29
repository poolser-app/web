import { isAddress } from 'viem';
import { historyKey } from './historyStore.ts';
import type { Address } from 'viem';
import { range } from './math.ts';
import { positionKey } from './monitor.ts';
import { supportedNetworks, supportsV4 } from './networks.ts';
import { scanKey } from './discovery.ts';
import { preferencesKey, readPreferences, readSnapshot, saveSnapshot, snapshotKey } from './storage.ts';
import type { Position, Snapshot, StorageLike } from './types.ts';

export type SavedWallet = { address: Address; name: string; color: number };
export type ListOptions = { sort: 'valueUSD' | 'feesUSD' | 'yield' | 'pair'; attentionOnly: boolean; inRangeOnly: boolean; version: 'all' | '3' | '4'; chainId: number | null };
export type WalletState = { wallets: SavedWallet[]; selected: string; lists: Record<string, ListOptions>; hidden: Record<string, string[]> };
export const walletsKey = 'poolser:wallets:v1';
export const defaultListOptions: ListOptions = { sort: 'valueUSD', attentionOnly: false, inRangeOnly: false, version: 'all', chainId: null };
export const walletID = (address: string) => address.trim().toLowerCase();
export const walletName = (wallet: SavedWallet) => wallet.name || `${wallet.address.slice(0, 6)}…${wallet.address.slice(-4)}`;
export const walletSnapshotKey = (address: string) => `poolser:wallet-snapshot:v1:${walletID(address)}`;
export const positionIdentity = (wallet: string, position: Position) => positionKey(wallet, position.chainId, position.version, position.id);
export function walletColor(address: string): number {
  let hash = 0;
  for (const character of walletID(address)) hash = (Math.imul(hash, 31) + character.charCodeAt(0)) | 0;
  return (hash >>> 0) % 8;
}
export function walletAddressError(address: string, wallets: SavedWallet[], current?: string): string | null {
  const trimmed = address.trim();
  if (!isAddress(trimmed, { strict: false })) return 'Enter a valid public EVM address (0x followed by 40 hexadecimal characters).';
  return wallets.some(w => walletID(w.address) === walletID(trimmed) && walletID(w.address) !== walletID(current ?? '')) ? 'This wallet is already saved.' : null;
}
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const validAddress = (value: unknown): value is Address => typeof value === 'string' && isAddress(value, { strict: false });
function parseList(value: unknown): ListOptions {
  if (!record(value) || typeof value.sort !== 'string' || !['valueUSD', 'feesUSD', 'yield', 'pair'].includes(value.sort) ||
    typeof value.attentionOnly !== 'boolean' || typeof value.inRangeOnly !== 'boolean' || typeof value.version !== 'string' || !['all', '3', '4'].includes(value.version) ||
    !(value.chainId === null || supportedNetworks.some(n => n.id === value.chainId))) throw new Error();
  return { sort: value.sort as ListOptions['sort'], attentionOnly: value.attentionOnly, inRangeOnly: value.inRangeOnly, version: value.version as ListOptions['version'], chainId: value.chainId as number | null };
}
function parseState(value: unknown): WalletState {
  if (!record(value) || value.schema !== 1 || !Array.isArray(value.wallets) || value.wallets.length > 100 || !record(value.lists) || !record(value.hidden)) throw new Error();
  const seen = new Set<string>();
  const wallets = value.wallets.map((w: unknown): SavedWallet => {
    if (!record(w) || !validAddress(w.address) || typeof w.name !== 'string' || w.name.length > 80 || !Number.isInteger(w.color) || Number(w.color) < 0 || Number(w.color) > 7 || seen.has(walletID(w.address))) throw new Error();
    seen.add(walletID(w.address));
    return { address: w.address, name: w.name.trim(), color: Number(w.color) };
  });
  if (typeof value.selected !== 'string' || !(value.selected === 'all' || seen.has(value.selected) || value.selected === '' && wallets.length === 0)) throw new Error();
  const lists: Record<string, ListOptions> = {}, hidden: Record<string, string[]> = {};
  for (const [id, list] of Object.entries(value.lists)) {
    if (id !== 'all' && !seen.has(id)) throw new Error();
    lists[id] = parseList(list);
  }
  for (const [id, identities] of Object.entries(value.hidden)) {
    if (!seen.has(id) || !Array.isArray(identities) || identities.length > 20000 || !identities.every(identity => {
      if (typeof identity !== 'string') return false;
      const parts = identity.split(':');
      return parts.length === 4 && parts[0] === id && supportedNetworks.some(n => String(n.id) === parts[1]) && /^v[34]$/.test(parts[2]) && /^(\d{1,78}|unread-\d+)$/.test(parts[3]);
    })) throw new Error();
    hidden[id] = [...new Set(identities)] as string[];
  }
  return { wallets, selected: value.selected, lists, hidden };
}
export function readWalletState(storage: StorageLike | null): { state: WalletState; warning?: string } {
  const empty: WalletState = { wallets: [], selected: '', lists: {}, hidden: {} };
  try {
    if (!storage) throw new Error();
    const raw = storage.getItem(walletsKey);
    if (raw !== null) return { state: parseState(JSON.parse(raw)) };
    const legacy = readPreferences(storage);
    if (legacy.warning) return { state: empty, warning: legacy.warning };
    const address = legacy.preferences.wallet;
    if (!validAddress(address)) return { state: empty };
    const id = walletID(address);
    return { state: { wallets: [{ address, name: '', color: walletColor(address) }], selected: id,
      lists: { [id]: { ...defaultListOptions, sort: legacy.preferences.sort, attentionOnly: legacy.preferences.attentionOnly } }, hidden: {} } };
  } catch { return { state: empty, warning: 'Saved wallets could not be read. Review Settings; existing browser data has not been cleared.' }; }
}
export function saveWalletState(storage: StorageLike | null, state: WalletState): string | null {
  try {
    if (!storage) throw new Error();
    const validated = parseState({ schema: 1, ...state });
    storage.setItem(walletsKey, JSON.stringify({ schema: 1, ...validated }));
    return null;
  } catch { return 'Wallets and list preferences could not be saved. Changes last only in this tab.'; }
}
export function readWalletSnapshot(storage: StorageLike | null, address: string, networkIds: number[]) {
  try {
    if (!storage) return { snapshot: null, warning: 'Browser storage is unavailable. Saved portfolios cannot be restored.' };
    if (storage.getItem(walletSnapshotKey(address)) !== null) return readSnapshot(storage, address, networkIds, walletSnapshotKey(address));
    return readSnapshot(storage, address, networkIds);
  } catch { return { snapshot: null, warning: 'The saved portfolio could not be read. Refresh to load it again.' }; }
}
export function saveWalletSnapshot(storage: StorageLike | null, snapshot: Snapshot): string | null {
  return saveSnapshot(storage, snapshot, walletSnapshotKey(snapshot.wallet));
}
export function removeWalletData(storage: StorageLike | null, address: string): string | null {
  try {
    if (!storage) throw new Error();
    storage.removeItem(walletSnapshotKey(address));
    for (const network of supportedNetworks.filter(supportsV4)) storage.removeItem(scanKey(address as Address, network));
    for (const network of supportedNetworks) storage.removeItem(historyKey(address, network.id));
    const legacySnapshot = storage.getItem(snapshotKey);
    if (legacySnapshot) {
      let parsed: unknown;
      try { parsed = JSON.parse(legacySnapshot); } catch { /* Unrelated corrupt legacy data cannot be attributed to this wallet. */ }
      if (record(parsed) && typeof parsed.wallet === 'string' && walletID(parsed.wallet) === walletID(address)) storage.removeItem(snapshotKey);
    }
    if (walletID(storage.getItem('poolser:last-wallet') ?? '') === walletID(address)) storage.removeItem('poolser:last-wallet');
    const legacy = readPreferences(storage);
    if (!legacy.warning && walletID(legacy.preferences.wallet) === walletID(address)) storage.setItem(preferencesKey, JSON.stringify({ schema: 1, ...legacy.preferences, wallet: '' }));
    return null;
  } catch { return 'Some saved wallet data could not be removed. Clear this site’s browser storage to remove all local data.'; }
}

// Hidden exclusions belong before aggregation; display filters never change this snapshot.
export function visibleSnapshot(snapshot: Snapshot, hidden: readonly string[] = []): Snapshot {
  const exclusions = new Set(hidden);
  const visible = (position: Position) => !exclusions.has(positionIdentity(snapshot.wallet, position));
  return { ...snapshot, positions: snapshot.positions.filter(visible), chains: snapshot.chains?.map(chain => ({ ...chain, positions: chain.positions.filter(visible) })) };
}
export function listPositions(positions: Position[], options: ListOptions, yieldFor: (position: Position) => number | null = () => null): Position[] {
  const knownInRange = (position: Position) => ['fullRange', 'inRange', 'nearEdge'].includes(range(position).status);
  const attention = (position: Position) => ['outOfRange', 'nearEdge', 'unknown'].includes(range(position).status) || position.errors.length > 0;
  const numeric = (position: Position): number | null => options.sort === 'yield' ? yieldFor(position) : options.sort === 'feesUSD' ? position.feesUSD : position.valueUSD;
  return positions.map((position, index) => ({ position, index })).filter(({ position }) =>
    (!options.inRangeOnly || knownInRange(position)) && (!options.attentionOnly || attention(position)) &&
    (options.version === 'all' || String(position.version) === options.version) && (options.chainId === null || position.chainId === options.chainId)
  ).sort((a, b) => {
    if (options.sort === 'pair') return `${a.position.token0.symbol}/${a.position.token1.symbol}`.localeCompare(`${b.position.token0.symbol}/${b.position.token1.symbol}`, undefined, { numeric: true, sensitivity: 'base' }) || a.index - b.index;
    const left = numeric(a.position), right = numeric(b.position);
    const knownLeft = left !== null && Number.isFinite(left), knownRight = right !== null && Number.isFinite(right);
    return knownLeft && knownRight ? right! - left! || a.index - b.index : knownLeft ? -1 : knownRight ? 1 : a.index - b.index;
  }).map(({ position }) => position);
}
