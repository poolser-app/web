import { Q128, sub256, priced, tokenAmount, usd } from './math.ts';
import type { FeeDay, Growth, Position } from './types.ts';

export const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export function dayStarts(now: number, count: number): Date[] {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  return Array.from({ length: count }, (_, offset) => { const date = new Date(today); date.setDate(date.getDate() - offset); return date; });
}

// Native FeeGrowthSnapshot. Keep uint256 subtraction and Q128/decimal scaling exact.
export function earnedGrowth(start: Growth | null, end: Growth, changedLiquidity = true): [bigint, bigint] | null {
  if (start && start.liquidity !== end.liquidity && !changedLiquidity) return null;
  const grown = (from: string, to: string, liquidity: string) => {
    const delta = sub256(BigInt(to), BigInt(from));
    return delta >= 1n << 255n ? null : delta * BigInt(liquidity) / Q128;
  };
  const result = [0, 1].map(index => {
    const inside = index === 0 ? 'inside0' : 'inside1', last = index === 0 ? 'last0' : 'last1';
    if (!start) return grown(end[last], end[inside], end.liquidity);
    if (start.liquidity === end.liquidity) return grown(start[inside], end[inside], end.liquidity);
    const before = grown(start[inside], end[last], start.liquidity), after = grown(end[last], end[inside], end.liquidity);
    return before === null || after === null ? null : before + after;
  });
  return result[0] === null || result[1] === null ? null : [result[0], result[1]];
}

export function rawAmounts(raw: [string, string], p: Position): [number | null, number | null] {
  return [p.token0, p.token1].map((token, i) => token.decimals === null ? null : Number(raw[i]) / 10 ** token.decimals) as [number | null, number | null];
}
export function rawUSD(raw: [string, string], p: Position): number | null {
  // A known raw zero needs neither metadata nor a price.
  const amounts = rawAmounts(raw, p).map((value, i) => BigInt(raw[i]) === 0n ? 0 : value);
  return priced(amounts[0], p.token0.price, amounts[1], p.token1.price);
}
export function claimedLabel(p: Position): string {
  const h = p.history;
  if (h?.status === 'syncing') return h.syncState === 'blocked' ? 'Unavailable' : h.syncState === 'paused' ? 'Paused' : 'Syncing…';
  if (h?.status !== 'complete' || !h.claimed) return '—';
  const value = rawUSD(h.claimed, p);
  if (value !== null) return usd(value);
  const amounts = rawAmounts(h.claimed, p);
  return [p.token0, p.token1].flatMap((token, i) => BigInt(h.claimed![i]) > 0n ? [`${tokenAmount(amounts[i])} ${token.symbol}`] : []).join(' + ') || '—';
}
export function positionReturn(p: Position, now: number) {
  const h = p.history;
  const claimed = h?.status === 'complete' && h.openedAt !== null && h.claimed ? rawUSD(h.claimed, p) : null;
  const fees = claimed !== null && p.feesUSD !== null && !p.errors.length ? claimed + p.feesUSD : null;
  const value = p.valueUSD !== null && p.valueUSD > 0 ? p.valueUSD : null;
  const age = h?.openedAt === null || h?.openedAt === undefined ? 0 : now - h.openedAt;
  const years = age >= 86_400_000 ? age / (365.25 * 86_400_000) : null;
  const level = fees !== null && value !== null ? fees / value : null;
  return { fees, value, years, level, apr: level !== null && years !== null ? level / years : null };
}
export function returnSummary(positions: Position[], now: number, incomplete = false) {
  let claimed = 0, claimedCount = 0, eligibleFees = 0, eligibleValue = 0, aprFees = 0, valueYears = 0;
  const syncing = positions.some(p => p.history?.status === 'syncing');
  const syncLabel = positions.some(p => p.history?.status === 'syncing' && p.history.syncState === 'pending') ? 'Syncing…' : positions.some(p => p.history?.syncState === 'blocked') ? 'History unavailable' : 'History paused';
  let unknown = incomplete;
  for (const p of positions) {
    const h = p.history;
    const c = h?.status === 'complete' && h.claimed && !p.errors.length ? rawUSD(h.claimed, p) : null;
    if (c === null) unknown = true; else { claimed += c; claimedCount++; }
    const r = positionReturn(p, now);
    if (r.level !== null) { eligibleFees += r.fees!; eligibleValue += r.value!;
      if (r.years !== null) { aprFees += r.fees!; valueYears += r.value! * r.years; }
    }
  }
  return { claimed: claimedCount ? claimed : null, partial: unknown, syncing, syncLabel,
    level: !syncing && eligibleValue > 0 ? eligibleFees / eligibleValue : null,
    apr: !syncing && valueYears > 0 ? aprFees / valueYears : null,
    eligible: positions.filter(p => positionReturn(p, now).level !== null).length };
}

export type ChartDay = { key: string; value: number | null; partial: boolean; observed: boolean };
export function dailySeries(positions: Position[], now: number, count: number, incomplete = false): ChartDay[] {
  return dayStarts(now, count).reverse().map(date => {
    const key = dayKey(date); let sum = 0, known = 0, partial = incomplete, observed = false;
    for (const p of positions) {
      const h = p.history, day = h?.timeZone === timeZone() ? h.days[key] : undefined;
      const value = day ? rawUSD([day.raw0, day.raw1], p) : null;
      if (value === null) { partial = true; continue; }
      sum += value; known++; partial ||= day!.partial; observed ||= day!.source === 'observed';
    }
    return { key, value: known ? sum : null, partial, observed };
  });
}

export function spreadObserved(days: Record<string, FeeDay>, raw: [bigint, bigint], from: number, to: number) {
  let cursor = from; const remaining: [bigint, bigint] = [...raw];
  while (cursor < to) {
    const next = new Date(cursor); next.setHours(24, 0, 0, 0);
    const end = Math.min(to, next.getTime()), final = end === to;
    const portion = raw.map((value, i) => final ? remaining[i] : value * BigInt(end - cursor) / BigInt(to - from));
    const key = dayKey(new Date(cursor)), old = days[key];
    days[key] = { raw0: (BigInt(old?.raw0 ?? '0') + portion[0]).toString(), raw1: (BigInt(old?.raw1 ?? '0') + portion[1]).toString(), partial: true, source: 'observed' };
    remaining[0] -= portion[0]; remaining[1] -= portion[1]; cursor = end;
  }
}
