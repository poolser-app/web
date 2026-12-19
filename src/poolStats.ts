import { feeFraction } from './math.ts';
import { networkById, supportedNetworks, supportsV3, supportsV4 } from './networks.ts';
import { RequestBudget } from './rpc.ts';
import type { Position } from './types.ts';

export const poolStatsTTL = 5 * 60 * 1000;
export type PoolStats = { volumeUSD24h: number | null; tvlUSD: number | null; fetchedAt: number };
export type PoolResult = { stats: PoolStats | null; status: 'ready' | 'stale' | 'unavailable'; message?: string };
const unavailable = (message: string): PoolResult => ({ stats: null, status: 'unavailable', message });

class PoolDataError extends Error {}

type Pool = Pick<Position, 'chainId' | 'version' | 'pool'>;
export function poolStatsURL(p: Pool): string | null {
  if (!supportedNetworks.some(n => n.id === p.chainId)) return null;
  const chain = networkById(p.chainId);
  if (!(p.version === 3 ? supportsV3(chain) : supportsV4(chain))) return null;
  const network = chain.marketNetwork;
  if (!network || !p.pool || !new RegExp(`^0x[0-9a-f]{${p.version === 3 ? 40 : 64}}$`, 'i').test(p.pool) || /^0x0+$/.test(p.pool)) return null;
  return `https://api.geckoterminal.com/api/v2/networks/${network}/pools/${p.pool.toLowerCase()}`;
}

export function parsePoolStats(data: unknown, fetchedAt: number): PoolStats | null {
  const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const number = (v: unknown): number | null => {
    if (!(typeof v === 'number' || typeof v === 'string' && /^\d+(\.\d+)?$/.test(v))) return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  if (!record(data) || !record(data.data) || !record(data.data.attributes)) return null;
  const attrs = data.data.attributes;
  const volumeUSD24h = record(attrs.volume_usd) ? number(attrs.volume_usd.h24) : null;
  const tvlUSD = number(attrs.reserve_in_usd);
  return volumeUSD24h === null && tvlUSD === null ? null : { volumeUSD24h, tvlUSD, fetchedAt };
}

export function poolYield(stats: PoolStats | null, fee: number | null): number | null {
  const fraction = feeFraction(fee);
  if (!stats || stats.volumeUSD24h === null || stats.tvlUSD === null || stats.tvlUSD <= 0 || fraction === null) return null;
  const result = stats.volumeUSD24h * fraction / stats.tvlUSD * 365 * 100;
  return Number.isFinite(result) ? result : null;
}

export class PoolStatsCache {
  private entries = new Map<string, { result: PoolResult; retryAt: number }>();
  private pending = new Map<string, Promise<PoolResult>>();
  private fetcher: typeof fetch;
  private now: () => number;
  private budget: RequestBudget;
  private timeout: number;
  constructor(options: { fetcher?: typeof fetch; now?: () => number; budget?: RequestBudget; timeout?: number } = {}) {
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.now = options.now ?? Date.now;
    this.budget = options.budget ?? new RequestBudget(.5);
    this.timeout = options.timeout ?? 15000;
  }

  peek(p: Pool): PoolResult | null {
    const url = poolStatsURL(p);
    if (!url) return unavailable(p.pool ? 'Pool market data is not supported on this network.' : 'The pool reference is unavailable. Refresh the portfolio to retry.');
    const result = this.entries.get(url)?.result;
    if (!result) return null;
    return result.stats && this.now() - result.stats.fetchedAt >= poolStatsTTL
      ? { ...result, status: 'stale' } : result;
  }

  load(p: Pool): Promise<PoolResult> {
    const url = poolStatsURL(p);
    if (!url) return Promise.resolve(this.peek(p)!);
    const entry = this.entries.get(url);
    if (entry && entry.retryAt > this.now()) return Promise.resolve(this.peek(p)!);
    const pending = this.pending.get(url);
    if (pending) return pending;
    if (this.pending.size >= 32) return Promise.resolve(unavailable('Pool requests are busy. Reopen Details to retry.'));
    // A shared, bounded request survives one dialog closing; other callers still need its result.
    const work = this.fetch(url, entry?.result.stats ?? null).finally(() => { this.pending.delete(url); });
    this.pending.set(url, work);
    return work;
  }

  private async fetch(url: string, previous: PoolStats | null): Promise<PoolResult> {
    let result: PoolResult;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeout);
    try {
      result = await this.budget.run(1, controller.signal, async () => {
        const response = await this.fetcher(url, { signal: controller.signal, headers: { Accept: 'application/json' }, credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors' });
        if (response.status === 429) throw new PoolDataError('Pool data is rate-limited. Reopen Details after a minute to retry.');
        if (response.status === 404) throw new PoolDataError('This pool is not indexed by the market data source.');
        if (!response.ok) throw new PoolDataError('Pool data is unavailable from the market data source.');
        if (Number(response.headers.get('content-length')) > 1_000_000) {
          controller.abort(); throw new PoolDataError('Pool data returned an invalid response.');
        }
        const reader = response.body?.getReader();
        if (!reader) throw new PoolDataError('Pool data returned an invalid response.');
        const decoder = new TextDecoder();
        let body = '', bytes = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > 1_000_000) { await reader.cancel(); throw new PoolDataError('Pool data returned an invalid response.'); }
            body += decoder.decode(value, { stream: true });
          }
          body += decoder.decode();
        } finally { reader.releaseLock(); }
        let parsed: unknown;
        try { parsed = JSON.parse(body); } catch { throw new PoolDataError('Pool data returned an invalid response.'); }
        const stats = parsePoolStats(parsed, this.now());
        if (!stats) throw new PoolDataError('Volume and TVL are unavailable from the market data source.');
        return { stats, status: 'ready', ...(stats.volumeUSD24h === null || stats.tvlUSD === null ? { message: 'Pool data is partial. Missing figures remain unavailable.' } : {}) };
      });
    } catch (error) {
      // Never render raw fetch/provider errors, which may contain unrelated private information.
      const message = error instanceof PoolDataError ? error.message : controller.signal.aborted
        ? 'Pool data timed out. Reopen Details after a minute to retry.'
        : 'Pool data could not be reached. The browser, CORS policy or connection may block access. Reopen Details after a minute to retry.';
      result = { stats: previous, status: previous ? 'stale' : 'unavailable', message };
    } finally { clearTimeout(timer); }
    this.entries.delete(url);
    this.entries.set(url, { result, retryAt: this.now() + (result.status === 'ready' ? poolStatsTTL : 60000) });
    if (this.entries.size > 128) this.entries.delete(this.entries.keys().next().value!);
    return result;
  }
}

export const poolStats = new PoolStatsCache();
