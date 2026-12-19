import { useEffect, useState } from 'react';
import { dailySeries } from './historyMath.ts';
import type { ChartDay } from './historyMath.ts';
import { usd } from './math.ts';
import type { Position } from './types.ts';

const dateLabel = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const describe = (day: ChartDay) => `${dateLabel(day.key)} · ${day.value === null ? 'Unavailable' : `${usd(day.value)}${day.partial ? ' · partial' : ''}`}${day.observed ? ' · refresh observations' : ''}`;
export function useCalendarNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer); const current = Date.now(); setNow(current);
      const next = new Date(current); next.setHours(24, 0, 0, 0);
      timer = setTimeout(update, next.getTime() - current + 50);
    };
    update(); window.addEventListener('focus', update); document.addEventListener('visibilitychange', update);
    return () => { clearTimeout(timer); window.removeEventListener('focus', update); document.removeEventListener('visibilitychange', update); };
  }, []);
  return now;
}
export function FeeHistoryChart({ positions, now, incomplete = false }: { positions: Position[]; now: number; incomplete?: boolean }) {
  const [period, setPeriod] = useState(7), [selected, setSelected] = useState<string | null>(null);
  const days = dailySeries(positions, now, period, incomplete), known = days.filter(d => d.value !== null);
  const total = known.reduce((sum, day) => sum + day.value!, 0), peak = Math.max(0, ...known.map(d => d.value!));
  const current = days.find(d => d.key === selected) ?? days.at(-1)!;
  const partial = days.some(day => day.value === null || day.partial), today = current.key === days.at(-1)!.key;
  return <section className="fee-history" aria-label="Daily fees">
    <div className="chart-heading"><details><summary>{period}D fees · {known.length ? usd(total) : '—'}{known.length && partial ? ' · partial' : ''}</summary><p>{known.length} of {period} days have priced records. {known.length ? `${usd(total)} recorded total · Average ${usd(total / known.length)}/recorded day.` : 'No priced daily history yet.'} Missing days are unavailable and excluded from this average. Hatched days have incomplete coverage. Observation intervals are split by elapsed local-day time, valued at current token prices; they do not prove continuous coverage.</p></details><output className={`chart-badge ${today ? 'today' : ''}`} aria-live="polite">{today ? `Today ${current.value === null ? '—' : usd(current.value)}${current.value !== null && current.partial ? ' · partial' : ''}` : describe(current)}</output></div>
    <div className="daily-bars" role="group" aria-label={`Daily fees, last ${period} days`}>
      {days.map((day, i) => <button type="button" key={day.key} aria-label={describe(day)} aria-pressed={day.key === current.key} onMouseEnter={() => setSelected(day.key)} onMouseLeave={() => { if (document.activeElement?.getAttribute('data-day') !== day.key) setSelected(null); }} onFocus={() => setSelected(day.key)} onClick={() => setSelected(day.key)} data-day={day.key} onKeyDown={event => {
        const next = event.key === 'ArrowLeft' ? Math.max(0, i - 1) : event.key === 'ArrowRight' ? Math.min(days.length - 1, i + 1) : event.key === 'Home' ? 0 : event.key === 'End' ? days.length - 1 : null;
        if (next !== null) { event.preventDefault(); (event.currentTarget.parentElement?.children[next] as HTMLButtonElement)?.focus(); }
      }}><span className={`${day.value === null ? 'unknown-bar' : day.partial ? 'partial-bar' : ''} ${i === days.length - 1 && day.value !== null ? 'today-bar' : ''}`} style={{ height: day.value === null ? 3 : day.value === 0 ? 2 : Math.max(6, 48 * day.value / (peak || 1)) }}/></button>)}
    </div>
    <div className="chart-footer"><span>{dateLabel(days[0].key)}</span><div role="group" aria-label="History period">{[7, 14, 30].map(days => <button key={days} type="button" aria-pressed={period === days} onClick={() => { setPeriod(days); setSelected(null); }}>{days}D</button>)}</div><span>{dateLabel(days.at(-1)!.key)}</span></div>
    {(!known.length || partial) && <p className="history-note">{!known.length ? 'Daily history unavailable. Refresh to record observations or resume on-chain history.' : 'Partial history · gaps are unavailable. Hatched bars show partial days.'}</p>}
  </section>;
}
export function DailyMiniBars({ positions, now }: { positions: Position[]; now: number }) {
  const days = dailySeries(positions, now, 7), peak = Math.max(0, ...days.map(d => d.value ?? 0));
  return <span className="mini-bars" aria-hidden="true">{days.map((day, i) => <i key={day.key} className={`${day.value === null ? 'unknown-bar' : ''} ${i === days.length - 1 && day.value !== null ? 'today-bar' : ''}`} style={{ height: day.value === null ? 2 : day.value === 0 ? 2 : Math.max(3, 18 * day.value / (peak || 1)) }}/>)}</span>;
}
export function dailyExplanation(p: Position, now: number) {
  const days = dailySeries([p], now, 30), known = days.filter(d => d.value !== null);
  if (!known.length) return 'Recorded token amounts have no complete USD price. Missing days and prices remain unavailable.';
  const best = known.reduce((a, b) => a.value! > b.value! ? a : b);
  return `Today: ${describe(days.at(-1)!)}. Best recorded day: ${describe(best)}. ${known.length} priced days. Observation totals are lower bounds; their allocation across days is estimated by elapsed time, at current token prices. Gaps remain unavailable; no monitoring is promised while this page is closed.`;
}
