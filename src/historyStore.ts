import { networkById, supportedNetworks } from './networks.ts';
import type { FeeDay, Growth, Position, PositionHistory, Snapshot, StorageLike } from './types.ts';
import { dayKey, dayStarts, timeZone } from './historyMath.ts';

export type Scan = {
  ceiling: string | null; through: string; creation: string | null; earliest: string | null; openedAt: number | null;
  search?: { low: string; high: string };
  collected: [string, string]; withdrawn: [string, string]; chunk: number;
};
export type DayCheck = { from: string; to: string; next: string; chunk: number; changes: number; lastChange: string | null; lastCollect: string | null };
export type HistoryEntry = {
  fingerprint: string; days: Record<string, FeeDay>;
  scan?: Scan;
  boundaries: Record<string, { block: string; growth: Growth | null }>;
  checks?: Record<string, DayCheck>;
  observation?: { at: number; block: string; growth: Growth };
  retryAfter?: number;
  lastSeenAt?: number;
  notice?: string;
  claimsError?: string;
};
export type HistoryCache = {
  schema: 1; timeZone: string; anchor: { block: string; hash: string } | null;
  positions: Record<string, HistoryEntry>; dayBlocks: Record<string, string>; cursor: number;
};
export const historyKey = (wallet: string, chainId: number) => `poolser:history:v1:${wallet.toLowerCase()}:${chainId}`;
export const historyPositionKey = (p: Pick<Position, 'version' | 'id'>) => `v${p.version}:${p.id}`;
export const fingerprint = (p: Position) => `${p.pool?.toLowerCase()}:${p.token0.address.toLowerCase()}:${p.token1.address.toLowerCase()}:${p.lower}:${p.upper}`;
export const emptyHistory = (): HistoryCache => ({ schema: 1, timeZone: timeZone(), anchor: null, positions: {}, dayBlocks: {}, cursor: 0 });
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const uint = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9]\d{0,77})$/.test(v) && BigInt(v) < 1n << 256n;
const signedBlock = (v: unknown) => v === '-1' || uint(v);
const instant = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Date.now() + 60_000;
const pair = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every(uint);
const hash = (v: unknown) => typeof v === 'string' && /^0x[0-9a-f]{64}$/i.test(v);
const dateKey = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && dayKey(new Date(`${v}T12:00:00`)) === v;
export function validGrowth(v: unknown): v is Growth {
  return record(v) && ['liquidity', 'inside0', 'inside1', 'last0', 'last1'].every(key => uint(v[key]));
}
function validMap(v: unknown, limit: number, valid: (value: unknown, key: string) => boolean) {
  return record(v) && Object.keys(v).length <= limit && Object.entries(v).every(([key, value]) => valid(value, key));
}
export function parseHistory(raw: string): HistoryCache {
  if (raw.length > 2_000_000) throw new Error();
  const v: unknown = JSON.parse(raw);
  if (!record(v) || v.schema !== 1 || typeof v.timeZone !== 'string' || v.timeZone.length > 100 ||
      !Number.isSafeInteger(v.cursor) || Number(v.cursor) < 0 ||
      !(v.anchor === null || record(v.anchor) && uint(v.anchor.block) && hash(v.anchor.hash)) ||
      !validMap(v.dayBlocks, 36, (value, key) => dateKey(key) && uint(value)) ||
      !validMap(v.positions, 500, (entry, id) => {
        if (!/^v[34]:\d{1,78}$/.test(id) || !record(entry) || typeof entry.fingerprint !== 'string' || entry.fingerprint.length > 300 ||
          !(entry.notice === undefined || typeof entry.notice === 'string' && entry.notice.length <= 500) ||
          !(entry.claimsError === undefined || typeof entry.claimsError === 'string' && entry.claimsError.length <= 500) ||
          !(entry.retryAfter === undefined || typeof entry.retryAfter === 'number' && Number.isFinite(entry.retryAfter) && entry.retryAfter >= 0) ||
          !(entry.lastSeenAt === undefined || instant(entry.lastSeenAt)) ||
          !validMap(entry.days, 36, (day, key) => dateKey(key) && record(day) && uint(day.raw0) && uint(day.raw1) && typeof day.partial === 'boolean' && ['chain', 'observed'].includes(String(day.source))) ||
          !validMap(entry.boundaries, 36, (boundary, key) => dateKey(key) && record(boundary) && uint(boundary.block) && (boundary.growth === null || validGrowth(boundary.growth))) ||
          !(entry.checks === undefined || validMap(entry.checks, 36, (check, key) => dateKey(key) && record(check) && uint(check.from) && uint(check.to) && uint(check.next) && BigInt(check.next) >= BigInt(check.from) && BigInt(check.next) <= BigInt(check.to) + 1n && Number.isInteger(check.chunk) && Number(check.chunk) >= 1 && Number(check.chunk) <= 10_000 && Number.isInteger(check.changes) && Number(check.changes) >= 0 && Number(check.changes) <= 2 && (check.lastChange === null || uint(check.lastChange)) && (check.lastCollect === null || uint(check.lastCollect))))) return false;
        if (entry.observation !== undefined && !(record(entry.observation) && instant(entry.observation.at) && uint(entry.observation.block) && validGrowth(entry.observation.growth))) return false;
        const s = entry.scan;
        return s === undefined || record(s) && (s.ceiling === null || signedBlock(s.ceiling)) && uint(s.through) &&
          (s.creation === null || uint(s.creation)) && (s.earliest === null || uint(s.earliest)) && (s.openedAt === null || instant(s.openedAt)) &&
          pair(s.collected) && pair(s.withdrawn) && Number.isInteger(s.chunk) && Number(s.chunk) >= 1 && Number(s.chunk) <= 10_000 &&
          (s.search === undefined || record(s.search) && signedBlock(s.search.low) && uint(s.search.high) && BigInt(s.search.low as string) < BigInt(s.search.high as string));
      })) throw new Error();
  const parsed = v as HistoryCache;
  const growth = (g: Growth): Growth => ({ liquidity: g.liquidity, inside0: g.inside0, inside1: g.inside1, last0: g.last0, last1: g.last1 });
  return { schema: 1, timeZone: parsed.timeZone, cursor: parsed.cursor, anchor: parsed.anchor && { block: parsed.anchor.block, hash: parsed.anchor.hash }, dayBlocks: { ...parsed.dayBlocks },
    positions: Object.fromEntries(Object.entries(parsed.positions).map(([id, e]) => [id, {
      fingerprint: e.fingerprint,
      days: Object.fromEntries(Object.entries(e.days).map(([key, day]) => [key, { raw0: day.raw0, raw1: day.raw1, partial: day.partial, source: day.source }])),
      boundaries: Object.fromEntries(Object.entries(e.boundaries).map(([key, b]) => [key, { block: b.block, growth: b.growth && growth(b.growth) }])),
      ...(e.checks ? { checks: Object.fromEntries(Object.entries(e.checks).map(([key, c]) => [key, { from: c.from, to: c.to, next: c.next, chunk: c.chunk, changes: c.changes, lastChange: c.lastChange, lastCollect: c.lastCollect }])) } : {}),
      ...(e.scan ? { scan: { ceiling: e.scan.ceiling, through: e.scan.through, creation: e.scan.creation, earliest: e.scan.earliest, openedAt: e.scan.openedAt, collected: [...e.scan.collected] as [string, string], withdrawn: [...e.scan.withdrawn] as [string, string], chunk: e.scan.chunk, ...(e.scan.search ? { search: { low: e.scan.search.low, high: e.scan.search.high } } : {}) } } : {}),
      ...(e.observation ? { observation: { at: e.observation.at, block: e.observation.block, growth: growth(e.observation.growth) } } : {}),
      ...(e.retryAfter === undefined ? {} : { retryAfter: e.retryAfter }), ...(e.notice === undefined ? {} : { notice: e.notice }),
      ...(e.lastSeenAt === undefined ? {} : { lastSeenAt: e.lastSeenAt }),
      ...(e.claimsError === undefined ? {} : { claimsError: e.claimsError }),
    }])) };
}

export class HistoryStore {
  private memory = new Map<string, HistoryCache>();
  storage: StorageLike | null;
  constructor(storage: StorageLike | null) { this.storage = storage; }
  load(wallet: string, chainId: number): { cache: HistoryCache; warning?: string } {
    const key = historyKey(wallet, chainId);
    try {
      const cached = this.memory.get(key);
      if (cached) return { cache: structuredClone(cached) };
      if (!this.storage) return { cache: emptyHistory(), warning: 'History storage is unavailable. Progress lasts only in this tab.' };
      const raw = this.storage.getItem(key);
      return { cache: raw ? parseHistory(raw) : emptyHistory() };
    } catch { return { cache: emptyHistory(), warning: 'Saved fee history could not be read. History will be rebuilt; unknown amounts remain unavailable.' }; }
  }
  save(wallet: string, chainId: number, cache: HistoryCache, signal?: AbortSignal): string | null {
    signal?.throwIfAborted();
    let safe: HistoryCache;
    try { safe = parseHistory(JSON.stringify(cache)); }
    catch { return 'Fee history exceeded its cache bounds or contained invalid data. Unsaved work will be retried on Refresh.'; }
    this.memory.delete(historyKey(wallet, chainId));
    this.memory.set(historyKey(wallet, chainId), safe);
    while (this.memory.size > 128) this.memory.delete(this.memory.keys().next().value!);
    try {
      if (!this.storage) throw new Error();
      this.storage.setItem(historyKey(wallet, chainId), JSON.stringify(safe));
      return null;
    } catch { return 'Fee history could not be saved. Progress lasts only in this tab; allow browser storage before reloading.'; }
  }
  reset(wallet: string, signal?: AbortSignal): string | null {
    signal?.throwIfAborted();
    let failed = !this.storage;
    for (const network of supportedNetworks) {
      const key = historyKey(wallet, network.id); this.memory.delete(key);
      try { this.storage?.removeItem(key); } catch { failed = true; }
    }
    return failed ? 'Some local fee history could not be removed. Retry when browser storage is available.' : null;
  }
  exclude(wallet: string, p: Position): string | null {
    const { cache } = this.load(wallet, p.chainId);
    delete cache.positions[historyPositionKey(p)];
    return this.save(wallet, p.chainId, cache);
  }
  suspend(wallet: string, chainId: number): string | null {
    const { cache } = this.load(wallet, chainId);
    for (const entry of Object.values(cache.positions)) delete entry.observation;
    return this.save(wallet, chainId, cache);
  }
}

export function pruneHistory(cache: HistoryCache, now: number) {
  const cutoff = dayKey(dayStarts(now, 35).at(-1)!);
  const recent = <T>(map: Record<string, T>) => Object.fromEntries(Object.entries(map).filter(([key]) => key >= cutoff));
  cache.dayBlocks = recent(cache.dayBlocks);
  for (const entry of Object.values(cache.positions)) {
    entry.days = recent(entry.days); entry.boundaries = recent(entry.boundaries);
    if (entry.checks) entry.checks = recent(entry.checks);
  }
}
export function attachHistory(p: Position, cache: HistoryCache, block: string, trackClaimed: boolean): Position {
  const entry = cache.positions[historyPositionKey(p)];
  const valid = entry?.fingerprint === fingerprint(p), scan = valid ? entry.scan : undefined;
  const complete = scan?.ceiling === null && scan.through === block;
  const h: PositionHistory = { status: p.version === 4 ? 'untracked' : !trackClaimed ? 'disabled' : complete ? 'complete' : 'syncing', claimed: null, openedAt: null,
    days: valid && cache.timeZone === timeZone() ? { ...entry.days } : {}, timeZone: cache.timeZone, notice: valid ? [...new Set([entry.claimsError, entry.notice].filter(Boolean))].join(' ') || undefined : undefined };
  if (h.status === 'syncing') {
    h.syncState = entry?.claimsError || p.errors.length || !p.growth ? 'blocked' : 'pending';
    if (!p.growth || p.errors.length) h.notice ??= 'Position reads are unavailable. Refresh to retry history.';
    if (!entry && Object.keys(cache.positions).length >= 500) { h.syncState = 'blocked'; h.notice = 'History cache limit reached. Additional positions remain unavailable.'; }
    if (scan) {
      const floor = BigInt(scan.creation ?? networkById(p.chainId).v3Deployment ?? 0);
      const head = BigInt(block), total = head >= floor ? head - floor + 1n : 0n;
      const backward = scan.ceiling !== null && BigInt(scan.ceiling) >= floor ? BigInt(scan.ceiling) - floor + 1n : 0n;
      const forward = head > BigInt(scan.through) ? head - BigInt(scan.through) : 0n;
      const remaining = backward + forward;
      h.scanProgress = { percent: total > 0n ? Number((total - (remaining < total ? remaining : total)) * 100n / total) : 0, remaining: remaining.toString() };
    }
  }
  if (trackClaimed && p.version === 3 && complete) {
    h.claimed = scan!.collected.map((amount, i) => { const fees = BigInt(amount) - BigInt(scan!.withdrawn[i]); return (fees > 0n ? fees : 0n).toString(); }) as [string, string];
    h.openedAt = scan!.openedAt;
  }
  return { ...p, history: h };
}
export function pauseHistory(snapshot: Snapshot): Snapshot {
  const pause = (p: Position): Position => p.history?.status === 'syncing' && p.history.syncState !== 'blocked' ? { ...p, history: { ...p.history, syncState: 'paused' } } : p;
  return { ...snapshot, positions: snapshot.positions.map(pause), chains: snapshot.chains?.map(c => ({ ...c, positions: c.positions.map(pause) })) };
}
export function hydrateHistory(snapshot: Snapshot, store: HistoryStore, trackClaimed: boolean): Snapshot {
  const warnings = new Set(snapshot.warnings);
  const chains = snapshot.chains?.map(chain => {
    const { cache, warning } = store.load(snapshot.wallet, chain.chainId);
    if (warning) warnings.add(warning);
    return { ...chain, positions: chain.positions.map(p => attachHistory(p, cache, chain.block ?? '', trackClaimed)), warnings: warning ? [...chain.warnings, warning] : chain.warnings };
  });
  return chains ? { ...snapshot, chains, positions: chains.flatMap(c => c.positions), warnings: [...warnings] } : snapshot;
}
export const historySettingsKey = 'poolser:history-settings:v1';
export function readHistorySettings(storage: StorageLike | null): { track: boolean; warning?: string } {
  try {
    if (!storage) throw new Error();
    const raw = storage.getItem(historySettingsKey);
    if (raw === null) return { track: false };
    const v = JSON.parse(raw);
    if (!record(v) || v.schema !== 1 || typeof v.track !== 'boolean') throw new Error();
    return { track: v.track };
  } catch { return { track: false, warning: 'Claimed tracking settings could not be read. Tracking is off; review Settings.' }; }
}
export function saveHistorySettings(storage: StorageLike | null, track: boolean): string | null {
  try { if (!storage) throw new Error(); storage.setItem(historySettingsKey, JSON.stringify({ schema: 1, track })); return null; }
  catch { return 'Claimed tracking settings could not be saved. This choice lasts only in this tab.'; }
}
