import { isAddress } from 'viem';
import type { Address } from 'viem';
import { readNetworks, supportedNetworks, supportsV3, supportsV4 } from './networks.ts';
import type { Theme } from './theme.ts';
import { validGrowth } from './historyStore.ts';
import { priced } from './math.ts';
import type { ChainState, Position, Snapshot, StorageLike, Token } from './types.ts';

export type Preferences = { wallet: string; publicRpc: boolean; theme: Theme; sort: 'valueUSD' | 'feesUSD'; attentionOnly: boolean; mode: 'live' | 'demo' };
export const preferencesKey = 'poolser:preferences:v1';
export const apiKeyKey = 'poolser:infura-key';
export const snapshotKey = 'poolser:snapshot:v1';
export const validApiKey = (key: string) => /^[a-zA-Z0-9_-]{16,128}$/.test(key);
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const address = (v: unknown): v is Address => typeof v === 'string' && isAddress(v, { strict: false });
const nonnegative = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const amount = (v: unknown): v is number | null => v === null || nonnegative(v);
const uint = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9]\d{0,77})$/.test(v) && BigInt(v) < 1n << 256n;

export function readPreferences(storage: StorageLike | null): { preferences: Preferences; warning?: string } {
  const defaults: Preferences = { wallet: '', publicRpc: false, theme: 'system', sort: 'valueUSD', attentionOnly: false, mode: 'live' };
  try {
    if (!storage) throw new Error();
    const legacy = storage.getItem('poolser:last-wallet');
    if (address(legacy)) defaults.wallet = legacy;
    const raw = storage.getItem(preferencesKey);
    if (raw === null) return { preferences: defaults };
    const p: unknown = JSON.parse(raw);
    if (!record(p) || p.schema !== 1 || !(p.wallet === '' || address(p.wallet)) || typeof p.publicRpc !== 'boolean' ||
      typeof p.theme !== 'string' || !['system', 'light', 'dark'].includes(p.theme) || typeof p.sort !== 'string' || !['valueUSD', 'feesUSD'].includes(p.sort) ||
      typeof p.attentionOnly !== 'boolean' || typeof p.mode !== 'string' || !['live', 'demo'].includes(p.mode)) throw new Error();
    return { preferences: { wallet: p.wallet, publicRpc: p.publicRpc, theme: p.theme as Theme, sort: p.sort as Preferences['sort'], attentionOnly: p.attentionOnly, mode: p.mode as Preferences['mode'] } };
  } catch { return { preferences: defaults, warning: 'Saved settings could not be read. Review Settings before refreshing.' }; }
}

export function savePreferences(storage: StorageLike | null, preferences: Preferences): string | null {
  try { if (!storage) throw new Error(); storage.setItem(preferencesKey, JSON.stringify({ schema: 1, ...preferences })); return null; }
  catch { return 'Settings could not be saved. Changes last only in this tab.'; }
}
export function readApiKey(storage: StorageLike | null): { key: string; warning?: string } {
  try {
    if (!storage) throw new Error();
    const key = storage.getItem(apiKeyKey) ?? '';
    if (key && !validApiKey(key)) throw new Error();
    return { key };
  } catch { return { key: '', warning: 'The saved API key could not be read. Enter it again or use public RPC.' }; }
}
export function saveApiKey(storage: StorageLike | null, key: string): string | null {
  try {
    if (!storage || key && !validApiKey(key)) throw new Error();
    if (key) storage.setItem(apiKeyKey, key); else storage.removeItem(apiKeyKey);
    return null;
  } catch { return key ? 'The API key could not be saved. It lasts only in this tab.' : 'The saved API key could not be removed. Clear this site’s browser storage to remove it.'; }
}

function token(v: unknown): Token {
  if (!record(v) || !address(v.address) || typeof v.symbol !== 'string' || v.symbol.length > 40 ||
    !(v.decimals === null || Number.isInteger(v.decimals) && Number(v.decimals) >= 0 && Number(v.decimals) <= 255) || !amount(v.price)) throw new Error();
  return { address: v.address, symbol: v.symbol, decimals: v.decimals as number | null, price: v.price };
}
function position(v: unknown, chainId: number): Position {
  const network = supportedNetworks.find(n => n.id === chainId)!;
  const tick = (v: unknown) => Number.isInteger(v) && Number(v) >= -887272 && Number(v) <= 887272;
  if (!record(v) || v.chainId !== chainId || !(v.version === 3 && supportsV3(network) || v.version === 4 && supportsV4(network)) ||
    !(uint(v.id) || typeof v.id === 'string' && /^unread-\d+$/.test(v.id)) || !(v.fee === null || Number.isInteger(v.fee) && Number(v.fee) >= 0 && Number(v.fee) <= 0xffffff) ||
    !(v.pool === undefined || v.pool === null || typeof v.pool === 'string' && new RegExp(`^0x[0-9a-fA-F]{${v.version === 3 ? 40 : 64}}$`).test(v.pool) && !/^0x0+$/.test(v.pool)) ||
    !tick(v.lower) || !tick(v.upper) || !(v.tick === null || tick(v.tick)) || !uint(v.liquidity) ||
    !['amount0', 'amount1', 'fees0', 'fees1', 'valueUSD', 'feesUSD'].every(k => amount(v[k])) ||
    !(v.growth === undefined || validGrowth(v.growth)) ||
    !Array.isArray(v.errors) || !v.errors.every(e => typeof e === 'string' && e.length < 1000)) throw new Error();
  const token0 = token(v.token0), token1 = token(v.token1);
  if (token0.decimals === null && (v.amount0 !== null || v.fees0 !== null) || token1.decimals === null && (v.amount1 !== null || v.fees1 !== null) ||
    v.valueUSD !== priced(v.amount0 as number | null, token0.price, v.amount1 as number | null, token1.price) ||
    v.feesUSD !== priced(v.fees0 as number | null, token0.price, v.fees1 as number | null, token1.price)) throw new Error();
  return { id: v.id, chainId, version: v.version as 3 | 4, token0, token1, fee: v.fee as number | null, pool: v.pool as Position['pool'] ?? null,
    lower: Number(v.lower), upper: Number(v.upper), tick: v.tick as number | null, liquidity: v.liquidity,
    amount0: v.amount0 as number | null, amount1: v.amount1 as number | null, fees0: v.fees0 as number | null, fees1: v.fees1 as number | null,
    valueUSD: v.valueUSD as number | null, feesUSD: v.feesUSD as number | null, errors: v.errors as string[], ...(validGrowth(v.growth) ? { growth: { liquidity: v.growth.liquidity, inside0: v.growth.inside0, inside1: v.growth.inside1, last0: v.growth.last0, last1: v.growth.last1 } } : {}) };
}

export function readSnapshot(storage: StorageLike | null, wallet: string, networkIds: number[], key = snapshotKey): { snapshot: Snapshot | null; warning?: string } {
  try {
    const raw = storage?.getItem(key);
    if (raw === null || raw === undefined) return { snapshot: null };
    const saved: unknown = JSON.parse(raw);
    if (!record(saved) || saved.schema !== 1 || !address(saved.wallet) || !Array.isArray(saved.chains)) throw new Error();
    if (saved.wallet.toLowerCase() !== wallet.toLowerCase()) return { snapshot: null };
    const ids = new Set<number>();
    const parsed: ChainState[] = saved.chains.filter(s => record(s) && networkIds.includes(Number(s.chainId))).map(s => {
      if (!record(s) || !supportedNetworks.some(n => n.id === s.chainId) || ids.has(Number(s.chainId)) ||
        !(s.block === null || uint(s.block)) || !(s.updatedAt === null || nonnegative(s.updatedAt) && s.updatedAt <= Date.now() + 60000) ||
        !Array.isArray(s.positions) || s.updatedAt === null && s.positions.length > 0 ||
        !(s.warnings === undefined || Array.isArray(s.warnings) && s.warnings.every(w => typeof w === 'string' && w.length < 1000))) throw new Error();
      ids.add(Number(s.chainId));
      const positions = s.positions.map(p => position(p, Number(s.chainId)));
      if (new Set(positions.map(p => `${p.version}:${p.id}`)).size !== positions.length) throw new Error();
      return { chainId: Number(s.chainId), block: s.block, updatedAt: s.updatedAt, positions, complete: false, warnings: (s.warnings ?? []) as string[], status: s.updatedAt === null ? 'unavailable' : 'stale' };
    });
    if (!parsed.length) return { snapshot: null };
    const chains: ChainState[] = networkIds.map(chainId => parsed.find(s => s.chainId === chainId) ?? { chainId, block: null, updatedAt: null, positions: [], complete: false, warnings: [], status: 'unavailable' });
    const notice = chains.some(s => s.updatedAt !== null) ? 'Showing locally saved data. Refresh to update; saved values may have changed.' : 'Saved network reads were unavailable. Refresh to retry.';
    return { snapshot: { wallet: saved.wallet, block: '', updatedAt: Math.max(0, ...chains.map(s => s.updatedAt ?? 0)), chains,
      positions: chains.flatMap(s => s.positions), complete: false, warnings: [notice, ...chains.flatMap(s => s.warnings.map(w => `${supportedNetworks.find(n => n.id === s.chainId)!.name}: ${w}`))] } };
  } catch { return { snapshot: null, warning: 'The saved portfolio could not be read. Refresh to load it again.' }; }
}
export function saveSnapshot(storage: StorageLike | null, snapshot: Snapshot, key = snapshotKey): string | null {
  if (snapshot.demo || !snapshot.chains?.length) return null;
  try {
    if (!storage) throw new Error();
    // Store only financial data; provider URLs and keys never belong in a snapshot.
    storage.setItem(key, JSON.stringify({ schema: 1, wallet: snapshot.wallet, chains: snapshot.chains.map(s => ({
      chainId: s.chainId, block: s.block, updatedAt: s.updatedAt, warnings: s.warnings, positions: s.positions.map(p => ({
        id: p.id, chainId: p.chainId, version: p.version, token0: { address: p.token0.address, symbol: p.token0.symbol, decimals: p.token0.decimals, price: p.token0.price },
        token1: { address: p.token1.address, symbol: p.token1.symbol, decimals: p.token1.decimals, price: p.token1.price }, fee: p.fee, pool: p.pool, lower: p.lower, upper: p.upper, tick: p.tick, liquidity: p.liquidity,
        amount0: p.amount0, amount1: p.amount1, fees0: p.fees0, fees1: p.fees1, valueUSD: p.valueUSD, feesUSD: p.feesUSD, errors: p.errors, ...(p.growth ? { growth: { liquidity: p.growth.liquidity, inside0: p.growth.inside0, inside1: p.growth.inside1, last0: p.growth.last0, last1: p.growth.last1 } } : {}),
      })),
    })) }));
    return null;
  } catch { return 'The portfolio could not be saved. The last available data remains in this tab.'; }
}
export function readBrowserState(storage: StorageLike | null) {
  const settings = readPreferences(storage), networks = readNetworks(storage), key = readApiKey(storage);
  const cached = settings.preferences.mode === 'demo' ? { snapshot: null } : readSnapshot(storage, settings.preferences.wallet, networks.ids);
  return { preferences: settings.preferences, networkIds: networks.ids, key: key.key, snapshot: cached.snapshot,
    warning: [settings.warning, networks.warning, key.warning, cached.warning].filter(Boolean).join(' '),
    canRefresh: settings.preferences.mode !== 'demo' && !settings.warning && !networks.warning && address(settings.preferences.wallet) && (settings.preferences.publicRpc || validApiKey(key.key)) };
}
