import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { compactUSD, positionURL, feeTier, formatPrice, priceLabelCenter, range, tokenAmount, unclaimedLabel, usd } from './math.ts';
import { totals } from './portfolio.ts';
import { RequestBudget, RpcError } from './rpc.ts';
import { loadWallets, positionKey, syncWalletHistories } from './monitor.ts';
import { networks, networkOptions, networkById, saveNetworks, supportsV3, supportsV4, validSelection } from './networks.ts';
import { scanKey } from './discovery.ts';
import { readBrowserState, saveApiKey, savePreferences, validApiKey } from './storage.ts';
import type { Preferences } from './storage.ts';
import { defaultListOptions, listPositions, positionIdentity, readWalletState, readWalletSnapshot, removeWalletData, saveWalletState, saveWalletSnapshot, visibleSnapshot, walletID, walletAddressError, walletColor as walletColorIndex } from './wallets.ts';
import type { ListOptions, SavedWallet, WalletState } from './wallets.ts';
import colors from './brand/colors.json';
import { priceAddress } from './prices.ts';
import { poolStats, poolStatsTTL, poolYield } from './poolStats.ts';
import type { PoolResult } from './poolStats.ts';
import { FeeHistoryChart, DailyMiniBars, dailyExplanation, useCalendarNow } from './FeeHistory.tsx';
import { claimedLabel, positionReturn, returnSummary, timeZone } from './historyMath.ts';
import { HistoryStore, hydrateHistory, pauseHistory, readHistorySettings, saveHistorySettings } from './historyStore.ts';
import { demoSnapshot } from './demo.ts';
import { NetworkAvatar, TokenAvatar } from './Avatar.tsx';
import { applyTheme } from './theme.ts';
import { operationDefaults, operationDraft, operationFields, operationKeys, parseOperations, readOperations, saveOperations } from './operations.ts';
import { RefreshScheduler } from './refreshScheduler.ts';
import { appendDiagnostic, diagnosticMessages, diagnosticText } from './diagnostics.ts';
import type { Diagnostic, DiagnosticCode } from './diagnostics.ts';
import { RangeNotifications, displayRangeNotification, notificationState, requestRangePermission } from './rangeNotifications.ts';
import { Modal } from './Modal.tsx';
import { useCollect } from './Collect.tsx';
import { canCollect } from './collect.ts';
import { SummaryDecoration } from './SummaryDecoration.tsx';
import type { Theme } from './theme.ts';
import type { Position, Progress, Snapshot, StorageLike } from './types.ts';

function browserStorage(): StorageLike | null { try { return localStorage; } catch { return null; } }
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
const historyHelp = 'Collected v3 fees, excluding withdrawn principal, valued at current token prices. Completed history with no collections is a known zero. Syncing history is partial; missing prices retain token amounts. v4 claims are untracked. Track Claimed Fees in Settings enables request-heavy v3 scanning.';
const aprHelp = 'Realized APR since opening: all-time claimed plus unclaimed fees / (current position value × years open), using 365.25 days/year. Requires complete claimed history, prices, positive value and at least one day of age. Wallet APR uses Σ eligible fees / Σ (value × years open), not an average of percentages; syncing history suppresses APR. Unknown/untracked positions are excluded, and totals identify partial coverage. This is distinct from estimated pool Yield (24h).';
const levelHelp = 'All-time claimed plus unclaimed fees divided by current eligible position value. Only positions with complete history and priced amounts contribute. Unknown/untracked positions are excluded; syncing suppresses the level. Pool TVL never supplies position value.';
const percent = (value: number | null) => value === null || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(1)}%`;

function Icon({ name }: { name: 'refresh' | 'settings' | 'info' | 'chevron' | 'check' }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{name === 'refresh' ? <><path d="M19 8a8 8 0 1 0 1 7M19 3v5h-5"/></> : name === 'settings' ? <><path d="M3 6h7m4 0h7M3 12h2m4 0h12M3 18h11m4 0h3"/><circle cx="12" cy="6" r="2"/><circle cx="7" cy="12" r="2"/><circle cx="16" cy="18" r="2"/></> : name === 'info' ? <><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/></> : name === 'check' ? <path d="m5 12 4 4L19 6"/> : <path d="m6 9 6 6 6-6"/>}</svg>;
}


function HelpMetric({ label, explanation, value = '—', valueLabel }: { label: string; explanation: string; value?: ReactNode; valueLabel?: string }) {
  const [open, setOpen] = useState(false);
  return <><button className="metric" aria-label={`${label}: ${value === '—' ? 'unavailable' : typeof value === 'string' ? value : valueLabel ?? ''}. Show explanation`} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(true); }}><span>{label} <Icon name="info"/></span><strong>{value}</strong></button>{open && <Modal title={label} onClose={() => setOpen(false)}><p className="explanation">{explanation}</p></Modal>}</>;
}

export function PositionCard({ position: p, demo, stale = false, actions, identity, onCollect }: { onCollect?: (p: Position) => void; position: Position; demo?: boolean; stale?: boolean; actions?: ReactNode; identity?: string }) {
  const network = networkById(p.chainId);
  const r = range(p);
  const returns = positionReturn(p, Date.now());
  const recordedDays = p.history?.timeZone === timeZone() ? Object.keys(p.history.days).length : 0;
  const [details, setDetails] = useState(false);
  const feeLabel = unclaimedLabel(p);
  const knownFees = p.fees0 !== null && p.fees1 !== null;
  const fee = feeTier(p.fee);
  const hasPair = p.token0.decimals !== null || p.token1.decimals !== null;
  const base = r.inverted ? p.token1 : p.token0;
  const quote = base === p.token0 ? p.token1 : p.token0;
  const priceBadge = useRef<HTMLSpanElement>(null);
  const [badgeSize, setBadgeSize] = useState({ width: 0, height: 0, track: 0 });
  useEffect(() => {
    const node = priceBadge.current;
    if (!node) return;
    const track = node.parentElement!;
    const observer = new ResizeObserver(() => { const box = node.getBoundingClientRect(); setBadgeSize({ width: box.width, height: box.height, track: track.getBoundingClientRect().width }); });
    observer.observe(node); observer.observe(track); return () => observer.disconnect();
  }, [r.current]);
  return <article id={`position-${identity ?? `${p.chainId}-${p.version}-${p.id}`}`} className={`position ${r.status}`} aria-label={`${hasPair ? `${r.base}/${r.quote}` : 'Unread position'}, ${network.name}, Uniswap v${p.version}, ${r.title}${stale ? ", stale data" : ""}`}>
    <header className="position-header">
      <div className="position-identity"><div className="token-pair"><TokenAvatar token={base.decimals === null ? base : { ...base, address: priceAddress(base.address, network) as typeof base.address }} chainId={network.id} demo={demo}/><TokenAvatar token={quote.decimals === null ? quote : { ...quote, address: priceAddress(quote.address, network) as typeof quote.address }} chainId={network.id} demo={demo}/><NetworkAvatar name={network.name} iconURL={network.iconURL} demo={demo}/></div><div><h3 className="pair">{hasPair ? `${r.base}/${r.quote}` : 'Position unavailable'}</h3><p className="caption">{network.name} · v{p.version} · {fee}{stale && " · stale"}</p></div></div>
      <div className="position-value"><strong>{usd(p.valueUSD)}</strong><span className={knownFees && (p.feesUSD ?? 0) > 0 ? 'fee-amount' : 'quiet'}>{feeLabel}</span>{onCollect && canCollect(p) && <button className="collect-button collect-desktop secondary-button" onClick={() => onCollect(p)}>Collect</button>}</div>
    </header>
    <div className="range-heading"><span>Price range · {r.quote}</span><span className="status"><b aria-hidden="true">●</b> {r.title}</span></div>
    <div className="price-label-track" style={{ height: Math.max(34, badgeSize.height + 6) }} role="img" aria-label={r.current === null ? "Current price unavailable" : `Current price ${formatPrice(r.current)} ${r.quote} per ${r.base}${r.clamped ? ". Price is beyond the displayed scale" : ""}`}>
      {r.marker !== null && r.current !== null ? <span className="price-badge" ref={priceBadge} style={{ left: priceLabelCenter(r.marker, badgeSize.width, badgeSize.track) }}>{formatPrice(r.current)} {r.quote}</span> : <span className="quiet">Current price unavailable</span>}
    </div>
    {r.marker !== null && r.current !== null && <div className="range-track" aria-hidden="true">
      <span className="range-band" style={{ left: `${r.bandStart * 100}%`, width: `${(r.bandEnd - r.bandStart) * 100}%` }}/>
      <span className="range-tick" style={{ left: `${r.bandStart * 100}%` }}/><span className="range-tick" style={{ left: `calc(${r.bandEnd * 100}% - 1px)` }}/>
      {r.marker !== null && <span className="range-marker" style={{ left: `clamp(0px, calc(${r.marker * 100}% - 1.5px), calc(100% - 3px))` }}/>}</div>}
    <div className="range-bounds"><span>Min <strong>{formatPrice(r.min)}</strong></span><span>Max <strong>{formatPrice(r.max)}</strong></span></div>
    {r.distance && <p className="distance">{r.distance.endsWith('below') ? '↙' : '↗'} {r.distance} range</p>}
    {!!p.errors.length && <ul className="read-errors">{p.errors.map(error => <li key={error}>{error}</li>)}</ul>}
    <footer className="position-footer"><HelpMetric label="Claimed" value={claimedLabel(p)} explanation={historyHelp}/><HelpMetric label="APR since open" value={percent(returns.apr)} explanation={aprHelp}/>{recordedDays > 0 && <HelpMetric label="Daily fees" valueLabel={`${recordedDays} recorded days`} value={<>{recordedDays} days <DailyMiniBars positions={[p]} now={Date.now()}/></>} explanation={dailyExplanation(p, Date.now())}/>}<button className="details-button" aria-label={`Details for ${r.base}/${r.quote}, ${network.name}, v${p.version}`} title="Details" onClick={event => { event.currentTarget.focus({ preventScroll: true }); setDetails(true); }}><Icon name="info"/></button></footer>
    {onCollect && canCollect(p) && <button className="collect-button collect-mobile secondary-button" onClick={() => onCollect(p)}>Collect</button>}
    {p.history?.status === 'syncing' && <div className="history-progress" role="status"><span>{p.history.syncState === 'blocked' ? 'History unavailable' : p.history.syncState === 'paused' ? 'History paused' : 'Syncing claimed history'}{p.history.scanProgress && ` · ${p.history.scanProgress.percent}% scanned · ${Number(p.history.scanProgress.remaining).toLocaleString('en-US')} blocks remaining`}</span>{p.history.scanProgress && <progress max={100} value={p.history.scanProgress.percent} aria-label="Claimed history blocks scanned"/>}</div>}
    {p.history?.notice && <p className="history-note">{p.history.notice}</p>}
    {actions}
    {details && <PositionDetails position={p} demo={demo} stale={stale} onClose={() => setDetails(false)}/>}
  </article>;
}

function PoolMetric({ label, value, explanation }: { label: string; value: string; explanation: string }) {
  return <div className="pool-metric"><details><summary>{label} <Icon name="info"/></summary><p>{explanation}</p></details><strong>{value}</strong></div>;
}

function PoolMarketData({ position: p, demo }: { position: Position; demo?: boolean }) {
  const [result, setResult] = useState<PoolResult | null>(() => demo ? { stats: null, status: 'unavailable', message: 'Pool market data is unavailable in the offline demo.' } : poolStats.peek(p));
  const [loading, setLoading] = useState(() => !demo && poolStats.peek(p)?.status !== 'ready');
  useEffect(() => {
    if (demo) return;
    let active = true;
    void poolStats.load(p).then(next => { if (active) { setResult(next); setLoading(false); } });
    return () => { active = false; };
  }, [p.chainId, p.version, p.pool, demo]);
  useEffect(() => {
    if (result?.status !== 'ready' || !result.stats) return;
    const timer = setTimeout(() => setResult(previous => previous && { ...previous, status: 'stale', message: 'Reopen Details to update.' }), Math.max(0, result.stats.fetchedAt + poolStatsTTL - Date.now()));
    return () => clearTimeout(timer);
  }, [result]);
  const stats = result?.stats ?? null;
  const yieldAPR = poolYield(stats, p.fee);
  return <section className="pool-market" aria-label="Pool · last 24h" aria-busy={loading}>
    <h3>Pool · last 24h</h3>
    <div className="pool-metrics">
      <PoolMetric label="Volume" value={compactUSD(stats?.volumeUSD24h ?? null)} explanation="The pool’s trading volume over the last 24 hours."/>
      <PoolMetric label="TVL" value={compactUSD(stats?.tvlUSD ?? null)} explanation="Total value of liquidity in the pool. This is separate from the value of this position."/>
      <PoolMetric label="Pool yield" value={yieldAPR === null ? '—' : `${yieldAPR.toFixed(1)}%`} explanation="Estimated annual yield if the pool’s last 24 hours repeated for a year: trading volume × fee rate ÷ TVL × 365. This is the pool’s estimate, distinct from your realized APR. An out-of-range position earns none of it. Unknown or dynamic fees, missing data and zero TVL leave this estimate unavailable."/>
    </div>
    <p className={`pool-data-note ${result?.status === 'stale' ? 'stale' : ''}`} role="status">{loading ? stats ? 'Updating pool data · showing stale data.' : 'Loading pool data…' : [result?.status === 'stale' ? 'Stale pool data.' : '', result?.message].filter(Boolean).join(' ')}{stats && <span>GeckoTerminal · fetched {new Date(stats.fetchedAt).toLocaleString()}</span>}</p>
  </section>;
}

function PositionDetails({ position: p, demo, stale, onClose }: { position: Position; demo?: boolean; stale: boolean; onClose: () => void }) {
  const inverted = range(p).inverted;
  const assets = [{ token: p.token0, amount: p.amount0 }, { token: p.token1, amount: p.amount1 }];
  if (inverted) assets.reverse();
  const url = demo ? null : positionURL(p, networkById(p.chainId).uniswapSlug);
  return <Modal title="Position details" className="position-dialog" onClose={onClose}>
    <div className="details-body">
      <section aria-label="Assets"><h3>Assets</h3><div className="balance-tiles">{assets.map(({ token, amount }, i) => <div key={i}><span>{token.symbol}</span><strong>{tokenAmount(amount)}</strong></div>)}</div></section>
      <dl><div><dt>Position</dt><dd>{p.id.startsWith('unread-') ? 'Unavailable' : `#${p.id}`}</dd></div>{p.history?.openedAt !== null && p.history?.openedAt !== undefined && <div><dt>Opened</dt><dd>{new Date(p.history.openedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}</dd></div>}</dl>
      {positionReturn(p, Date.now()).level !== null && <PoolMetric label="Position Pool level" value={percent(positionReturn(p, Date.now()).level)} explanation={levelHelp}/>}
      {stale && <p className="pool-data-note stale">Position data is stale. Refresh the portfolio to update holdings.</p>}
      {!!p.errors.length && <ul className="read-errors">{p.errors.map(error => <li key={error}>{error}</li>)}</ul>}
      <PoolMarketData key={`${p.chainId}:${p.version}:${p.pool}`} position={p} demo={demo}/>
    </div>
    {url && <footer className="details-action"><a className="primary-button uniswap-link" href={url} target="_blank" rel="noopener noreferrer">Open in Uniswap ↗</a></footer>}
  </Modal>;
}

function NetworkStatus({ snapshot }: { snapshot: Snapshot }) {
  return <>{!!snapshot.warnings.length && <div className="notices" aria-label="Read notices">{snapshot.warnings.map(w => <p key={w}>{w}</p>)}</div>}{snapshot.chains && <section className="chain-statuses" aria-label="Network status">{snapshot.chains.map(s => <div key={s.chainId} className={s.status === 'ready' ? '' : 'stale'}><strong>{networkById(s.chainId).name}</strong><span>{s.status === 'ready' ? 'Updated' : s.status === 'loading' ? 'Updating…' : s.status === 'stale' ? 'Stale · last available data' : s.status === 'partial' ? 'Partial' : 'Unavailable'}{s.block !== null && ` · block ${s.block}`}{s.updatedAt !== null && ` · ${new Date(s.updatedAt).toLocaleString()}`}</span></div>)}</section>}</>;
}

async function copyText(value: string, notify: (message: string) => void) {
  try { await navigator.clipboard.writeText(value); notify('Copied to clipboard.'); }
  catch { notify(`Copy is unavailable. Select and copy: ${value}`); }
}

function PositionActions({ position: p, snapshot, onHide, onChain }: { position: Position; snapshot: Snapshot; onHide?: (p: Position) => void; onChain: (id: number) => void }) {
  const [notice, setNotice] = useState('');
  const url = snapshot.demo ? null : positionURL(p, networkById(p.chainId).uniswapSlug);
  return <details className="position-actions"><summary className="text-button" aria-label={`Actions for position ${p.id}, ${networkById(p.chainId).name}, v${p.version}`}>Position actions</summary><div>
    {!p.id.startsWith('unread-') && <button onClick={() => void copyText(p.id, setNotice)}>Copy Position ID</button>}
    {p.pool && <button onClick={() => void copyText(p.pool!, setNotice)}>Copy Pool {p.version === 4 ? 'ID' : 'Address'}</button>}
    <button onClick={() => onChain(p.chainId)}>Show Only {networkById(p.chainId).name} Positions</button>
    {onHide && !p.id.startsWith('unread-') && <button onClick={() => onHide(p)}>Hide Position</button>}
    {url && <a href={url} target="_blank" rel="noopener noreferrer">Open in Uniswap ↗</a>}
  </div>{notice && <p className="field-note" role="status">{notice}</p>}</details>;
}

function PositionList({ snapshot, view, onViewChange, onHide, chainIds, onRefresh }: { onRefresh?: () => void; snapshot: Snapshot; view: ListOptions; onViewChange: (patch: Partial<ListOptions>) => void; onHide?: (p: Position) => void; chainIds?: number[] }) {
  const collect = useCollect(snapshot, JSON.stringify(view), onRefresh);
  const [yields, setYields] = useState<Record<string, number | null>>({});
  const [yieldLoading, setYieldLoading] = useState(false);
  const marketIdentity = snapshot.positions.map(p => `${p.chainId}:${p.version}:${p.id}:${p.pool}:${p.fee}`).join('|');
  useEffect(() => {
    if (view.sort !== 'yield' || snapshot.demo) return;
    let active = true;
    setYieldLoading(true); setYields({});
    void (async () => {
      // Sequential reads keep the bounded market queue usable for Details as well.
      for (const p of snapshot.positions) {
        const result = await poolStats.load(p);
        if (!active) return;
        setYields(old => ({ ...old, [positionIdentity(snapshot.wallet, p)]: poolYield(result.stats, p.fee) }));
      }
      if (active) setYieldLoading(false);
    })();
    return () => { active = false; };
  }, [view.sort, snapshot.wallet, snapshot.demo, snapshot.updatedAt, marketIdentity]);
  const attention = snapshot.positions.filter(p => ['outOfRange', 'nearEdge', 'unknown'].includes(range(p).status) || p.errors.length > 0);
  const positions = listPositions(snapshot.positions, view, p => yields[positionIdentity(snapshot.wallet, p)] ?? null);
  return <>
    <h2 className="sr-only">Positions</h2>{collect.toolbar}{collect.dialog}
    <nav className="position-controls" aria-label="Position filters">
      <div><button className={`chip ${!view.attentionOnly ? 'selected' : ''}`} aria-pressed={!view.attentionOnly} onClick={() => onViewChange({ attentionOnly: false })}>All {snapshot.positions.length}</button>{(attention.length > 0 || view.attentionOnly) && <button className={`chip attention ${view.attentionOnly ? 'selected' : ''}`} aria-pressed={view.attentionOnly} onClick={() => onViewChange({ attentionOnly: !view.attentionOnly })}>Needs attention {attention.length}</button>}</div>
      <label className="select-control"><span className="sr-only">Sort positions</span><select value={view.sort} onChange={e => onViewChange({ sort: e.target.value as ListOptions['sort'] })}><option value="valueUSD">Sort: Value</option><option value="feesUSD">Sort: Unclaimed Fees</option><option value="yield">Sort: Yield (24h)</option><option value="pair">Sort: Pair</option></select><Icon name="chevron"/></label>
      <details className="list-filters"><summary className="text-button">Filter</summary><div>
        <label><input type="checkbox" checked={view.inRangeOnly} onChange={e => onViewChange({ inRangeOnly: e.target.checked })}/> In Range Only</label>
        <label>Version<span className="select-control"><select value={view.version} onChange={e => onViewChange({ version: e.target.value as ListOptions['version'] })}><option value="all">All Versions</option><option value="3">v3 Only</option><option value="4">v4 Only</option></select><Icon name="chevron"/></span></label>
        <label>Display chain<span className="select-control"><select value={view.chainId ?? ''} onChange={e => onViewChange({ chainId: e.target.value ? Number(e.target.value) : null })}><option value="">All chains</option>{[...new Set([...(chainIds ?? snapshot.chains?.map(s => s.chainId) ?? []), ...snapshot.positions.map(p => p.chainId)])].map(id => <option key={id} value={id}>{networkById(id).name}</option>)}</select><Icon name="chevron"/></span></label>
        <button className="text-button" onClick={() => onViewChange({ attentionOnly: false, inRangeOnly: false, version: 'all', chainId: null })}>Clear filters</button>
        <p className="field-note">Filters and sorting change this list only. Monitored networks are in Settings.</p>
      </div></details>
    </nav>
    {view.sort === 'yield' && <p className="field-note" role="status">{yieldLoading ? 'Loading pool estimates… ' : ''}Yield (24h) is an annualized pool estimate, not realized position return. Unavailable estimates sort last; retained market data may be stale.</p>}
    {positions.length ? <div className="positions">{positions.map(p => <PositionCard key={positionKey(snapshot.wallet, p.chainId, p.version, p.id)} identity={positionIdentity(snapshot.wallet, p)} position={p} onCollect={collect.canCollect(p) ? collect.collectSingle : undefined} demo={snapshot.demo} stale={snapshot.chains?.some(s => s.chainId === p.chainId && (s.status === 'stale' || s.status === 'loading') && s.updatedAt !== null)} actions={<PositionActions position={p} snapshot={snapshot} onHide={onHide} onChain={chainId => onViewChange({ chainId })}/>}/>)}</div>
      : <section className="empty-positions"><h2>{view.attentionOnly || view.inRangeOnly || view.version !== 'all' || view.chainId !== null ? 'No positions match the filters' : snapshot.complete ? 'No active positions found' : 'Portfolio incomplete'}</h2>{!snapshot.complete && <p>Refresh to resume discovery. Unknown amounts are not treated as zero.</p>}</section>}
  </>;
}

export function Portfolio({ snapshot, view, onViewChange, onHide, chainIds, onRefresh }: { onRefresh?: () => void; snapshot: Snapshot; view?: Partial<ListOptions>; onViewChange?: (patch: Partial<ListOptions>) => void; onHide?: (p: Position) => void; chainIds?: number[] }) {
  const total = totals(snapshot, 'valueUSD'), fees = totals(snapshot, 'feesUSD');
  const now = useCalendarNow();
  const returns = returnSummary(snapshot.positions, now, !snapshot.complete);
  const [localView, setLocalView] = useState<ListOptions>({ ...defaultListOptions });
  const current = { ...localView, ...view };
  return <>
    <h1 className="sr-only">Portfolio</h1>
    <section className="portfolio-summary" aria-label="Portfolio summary"><SummaryDecoration level={returns.level}/>
      <div className="summary-metrics"><div className="summary-fees"><p>{fees.partial ? 'Unclaimed fees · partial' : 'Unclaimed fees'}</p><strong>{usd(fees.value)}</strong></div><div className="summary-value"><p>{total.partial ? 'Total value · partial' : 'Total value'}</p><strong>{usd(total.value)}</strong></div></div>
      <p className={`partial-note ${fees.partial || total.partial ? '' : 'reserved'}`} aria-hidden={!fees.partial && !total.partial}>Partial totals include known values and labelled stale data.</p>
      <FeeHistoryChart positions={snapshot.positions} now={now} incomplete={!snapshot.complete}/>
      <div className="summary-stats"><HelpMetric label="Claimed" value={returns.syncing ? returns.syncLabel : `${usd(returns.claimed)}${returns.claimed !== null && returns.partial ? ' · partial' : ''}`} explanation={historyHelp}/><HelpMetric label="Pool level" value={percent(returns.level)} explanation={levelHelp}/><HelpMetric label="APR" value={percent(returns.apr)} explanation={aprHelp}/></div>
      {returns.eligible > 0 && <p className="history-note">Returns use {returns.eligible} of {snapshot.positions.length} positions{!snapshot.complete ? ' · portfolio partial/stale' : ''}.</p>}
    </section>
    <NetworkStatus snapshot={snapshot}/>
    <PositionList snapshot={snapshot} view={current} onViewChange={patch => { setLocalView(old => ({ ...old, ...patch })); onViewChange?.(patch); }} onHide={onHide} chainIds={chainIds} onRefresh={onRefresh}/>
  </>;
}

const walletColor = (wallet: SavedWallet) => `var(--wallet-${wallet.color % colors.light.walletColors.length})`;
const walletLabel = (wallet: SavedWallet) => wallet.name || short(wallet.address);
const percentage = (value: number | null, total: number | null) => value === null || total === null || total <= 0 ? '—' : value > 0 && value / total < .01 ? '<1%' : `${Math.round(value / total * 100)}%`;

function AllWallets({ state, snapshots, busy, pending, onSelect, onView, onHide, chainIds, onRefresh }: { onRefresh?: () => void; state: WalletState; snapshots: Record<string, Snapshot>; busy: boolean; pending: Set<string>; onSelect: (id: string) => void; onView: (id: string, patch: Partial<ListOptions>) => void; onHide: (wallet: string, p: Position) => void; chainIds: number[] }) {
  const now = useCalendarNow();
  const [highlight, setHighlight] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  function focusWallet(id: string) { setHighlight(id); document.getElementById(`wallet-open-${id}`)?.focus(); }
  const rows = state.wallets.map(w => { const id = walletID(w.address), raw = snapshots[id]; const snapshot = raw ? visibleSnapshot(raw, state.hidden[id] ?? []) : null; return { w, id, snapshot, total: snapshot ? totals(snapshot, 'valueUSD') : { value: null, partial: true }, fees: snapshot ? totals(snapshot, 'feesUSD') : { value: null, partial: true } }; });
  function aggregate(field: 'total' | 'fees') { const known = rows.flatMap(r => r[field].value === null ? [] : [r[field].value!]); return { value: known.length ? known.reduce((a, b) => a + b, 0) : null, partial: rows.some(r => r[field].partial) }; }
  const total = aggregate('total'), fees = aggregate('fees');
  const returnPositions = rows.flatMap(r => r.snapshot?.positions ?? []);
  const returns = returnSummary(returnPositions, now, rows.some(r => !r.snapshot?.complete));
  const sorted = [...rows].sort((a, b) => a.total.value === null ? b.total.value === null ? 0 : 1 : b.total.value === null ? -1 : b.total.value - a.total.value);
  return <>
    <section className="all-summary" aria-label="All Wallets summary"><header><h1>All wallets</h1><span>{rows.length} wallets</span></header><p>Total value{total.partial ? ' · partial' : ''}</p><strong className="all-value" tabIndex={0} aria-label={`Total value: ${usd(total.value)}${total.partial ? ", partial" : ""}`}>{usd(total.value)}</strong>
      <div className="allocation-bar" aria-label={total.partial ? 'Allocation of known values only' : 'Wallet allocation'}>{rows.filter(r => r.total.value !== null && r.total.value > 0 && total.value !== null && total.value > 0).map(r => <button key={r.id} style={{ flexGrow: r.total.value!, background: walletColor(r.w) }} aria-label={`${walletLabel(r.w)}: ${percentage(r.total.value, total.value)}${total.partial ? ' of known values' : ''}`} aria-pressed={highlight === r.id} onMouseEnter={() => setHighlight(r.id)} onMouseLeave={() => setHighlight(null)} onFocus={() => setHighlight(r.id)} onBlur={() => setHighlight(null)} onClick={() => focusWallet(r.id)}/>)}</div>
      <div className="allocation-legend">{rows.map(r => <button key={r.id} onFocus={() => setHighlight(r.id)} onBlur={() => setHighlight(null)} onMouseEnter={() => setHighlight(r.id)} onMouseLeave={() => setHighlight(null)} aria-pressed={highlight === r.id} onClick={() => focusWallet(r.id)}><i style={{ background: walletColor(r.w) }}/>{walletLabel(r.w)} <span>{percentage(r.total.value, total.value)}</span></button>)}</div>
      {total.partial && <p className="allocation-note">Partial totals include known and stale values. Percentages show known values only; unavailable allocation is —.</p>}
      <div className="summary-stats"><div className="metric"><span>Unclaimed fees{fees.partial ? ' · partial' : ''}</span><strong>{usd(fees.value)}</strong></div><HelpMetric label="Claimed" value={returns.syncing ? returns.syncLabel : `${usd(returns.claimed)}${returns.claimed !== null && returns.partial ? ' · partial' : ''}`} explanation={historyHelp}/><HelpMetric label="APR" value={percent(returns.apr)} explanation={aprHelp}/></div>
      {returns.eligible > 0 && <p className="history-note">Weighted returns use {returns.eligible} of {returnPositions.length} positions{total.partial ? ' · portfolio partial/stale' : ''}.</p>}
    </section>
    <div className="wallets-heading"><h2>Wallets</h2><span>By value</span></div>
    <div className="wallet-cards">{sorted.map(({ w, id, snapshot, total, fees }) => {
      const attention = snapshot?.positions.filter(p => ['outOfRange', 'nearEdge', 'unknown'].includes(range(p).status) || p.errors.length).length ?? 0;
      const count = snapshot?.positions.length ?? 0;
      const hasData = snapshot && (!snapshot.chains || snapshot.chains.some(s => s.updatedAt !== null));
      return <section key={id} id={`wallet-card-${id}`} className={`wallet-card ${highlight === id ? 'highlighted' : ''}`} style={{ '--wallet-color': walletColor(w) } as React.CSSProperties}>
        <button id={`wallet-open-${id}`} className="wallet-card-header" aria-label={`Open ${walletLabel(w)} wallet`} aria-describedby={`wallet-counts-${id} wallet-value-${id}`} onFocus={() => setHighlight(id)} onBlur={() => setHighlight(null)} title={w.address} onClick={() => onSelect(id)}><i aria-hidden="true"/><span><strong>{walletLabel(w)}</strong><small id={`wallet-counts-${id}`}>{hasData ? `${count} ${snapshot.complete ? '' : 'loaded '}position${count === 1 ? '' : 's'} · ${new Set(snapshot.positions.map(p => p.chainId)).size} chain${new Set(snapshot.positions.map(p => p.chainId)).size === 1 ? '' : 's'}${snapshot.complete ? '' : ' with positions'}` : 'Position and chain counts unavailable'}</small></span><b id={`wallet-value-${id}`}><span className="sr-only">Total value </span>{usd(total.value)}{total.partial && <small>partial</small>}</b><span aria-hidden="true">↗</span></button>
        <div className="wallet-card-metrics"><div><span>Unclaimed fees{fees.partial ? ' · partial' : ''}</span><strong>{usd(fees.value)}</strong></div><span className={attention ? 'attention-label' : 'quiet'}>{attention ? <><i aria-hidden="true"/>{`${attention} need${attention === 1 ? 's' : ''} attention`}</> : snapshot?.complete && !snapshot.positions.some(p => p.errors.length) ? count ? 'All in range' : 'No active positions' : 'Range status incomplete'}</span></div>
        {busy && pending.has(id) && <p className="field-note" role="status">Updating… {snapshot ? 'Showing last available data.' : 'Unknown amounts are not zero.'}</p>}
        {snapshot ? <NetworkStatus snapshot={snapshot}/> : <p className="field-note">{busy && pending.has(id) ? 'Loading selected networks…' : 'Unavailable. Refresh to load this wallet.'}</p>}
        <button className="wallet-disclosure" aria-expanded={expanded.includes(id)} aria-controls={`wallet-positions-${id}`} onClick={() => setExpanded(old => old.includes(id) ? old.filter(s => s !== id) : [...old, id])}>{hasData ? `View ${count} ${snapshot.complete ? '' : 'loaded '}position${count === 1 ? '' : 's'}` : `View positions · ${busy && pending.has(id) ? 'loading' : 'unavailable'}`} <Icon name="chevron"/></button>
        {expanded.includes(id) && <div id={`wallet-positions-${id}`}>{snapshot ? <PositionList snapshot={snapshot} view={state.lists[id] ?? { ...defaultListOptions }} onViewChange={patch => onView(id, patch)} onHide={p => onHide(id, p)} chainIds={chainIds} onRefresh={onRefresh}/> : <p className="field-note">No position data available.</p>}</div>}
      </section>;
    })}</div>
  </>;
}

function WalletEditor({ wallets, onChange, onEditingChange }: { wallets: SavedWallet[]; onChange: (wallets: SavedWallet[]) => void; onEditingChange: (editing: boolean) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [address, setAddress] = useState(''), [name, setName] = useState(''), [error, setError] = useState('');
  function edit(wallet?: SavedWallet) { setEditing(wallet ? walletID(wallet.address) : 'new'); setAddress(wallet?.address ?? ''); setName(wallet?.name ?? ''); setError(''); onEditingChange(true); }
  function apply() {
    const failure = walletAddressError(address, wallets, editing === 'new' ? undefined : editing ?? undefined);
    if (failure) { setError(failure); return; }
    const old = wallets.find(w => walletID(w.address) === editing);
    const next: SavedWallet = { address: address.trim() as SavedWallet['address'], name: name.trim(), color: old?.color ?? Array.from({ length: 8 }, (_, i) => i).find(color => !wallets.some(w => w.color === color)) ?? walletColorIndex(address) };
    onChange(old ? wallets.map(w => w === old ? next : w) : [...wallets, next]); setEditing(null); onEditingChange(false);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('form[aria-label="Portfolio settings"] button[type="submit"]')?.focus());
  }
  function move(index: number, direction: number) { const next = [...wallets]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; onChange(next); }
  return <fieldset><legend>Wallets</legend><p className="field-note">Named public addresses · no wallet connection. Removal clears only that wallet’s saved portfolio, list preferences and scan progress when you Save.</p>
    <ol className="saved-wallets">{wallets.map((w, i) => <li key={walletID(w.address)}><div><strong>{walletLabel(w)}</strong><code>{w.address}</code></div><div className="wallet-edit-actions"><button type="button" onClick={() => edit(w)} aria-label={`Edit ${walletLabel(w)}`}>Edit</button><button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${walletLabel(w)} up`}>↑</button><button type="button" onClick={() => move(i, 1)} disabled={i === wallets.length - 1} aria-label={`Move ${walletLabel(w)} down`}>↓</button><button type="button" onClick={() => { onChange(wallets.filter(s => s !== w)); if (editing === walletID(w.address)) { setEditing(null); onEditingChange(false); } }} aria-label={`Remove ${walletLabel(w)}`}>Remove</button></div></li>)}</ol>
    {editing === null ? <button type="button" className="secondary-button" disabled={wallets.length >= 100} onClick={() => edit()}>Add Wallet</button> : <div className="wallet-editor" onKeyDown={e => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); apply(); } }}><label htmlFor="wallet-name">Name (optional)</label><input id="wallet-name" autoFocus value={name} maxLength={80} onChange={e => setName(e.target.value)} autoComplete="off"/><label htmlFor="wallet">Public address</label><input id="wallet" value={address} onChange={e => setAddress(e.target.value)} spellCheck={false} autoComplete="off" placeholder="0x…" aria-describedby="wallet-help"/><p id="wallet-help" className="field-note">Full public EVM address (42 characters). ENS names are not supported.</p>{error && <p className="form-error" role="alert">{error}</p>}<div className="wallet-edit-actions"><button type="button" className="secondary-button" onClick={apply}>{editing === 'new' ? 'Add' : 'Apply'}</button><button type="button" className="text-button" onClick={() => { setEditing(null); onEditingChange(false); }}>Cancel wallet edit</button></div></div>}
  </fieldset>;
}

export default function App() {
  const [initial] = useState(() => {
    const storage = browserStorage(), browser = readBrowserState(storage), saved = readWalletState(storage), tracking = readHistorySettings(storage), operations = readOperations(storage), historyStore = new HistoryStore(storage);
    const snapshots: Record<string, Snapshot> = {};
    const warnings = [browser.warning, saved.warning, tracking.warning, operations.warning];
    for (const w of saved.state.wallets) { const result = readWalletSnapshot(storage, w.address, browser.networkIds); if (result.snapshot) snapshots[walletID(w.address)] = hydrateHistory(result.snapshot, historyStore, tracking.track); warnings.push(result.warning); }
    if (browser.preferences.mode === 'demo' || warnings.some(Boolean) || !(browser.preferences.publicRpc || validApiKey(browser.key))) for (const id of Object.keys(snapshots)) snapshots[id] = pauseHistory(snapshots[id]);
    return { ...browser, operations: operations.settings, historyStore, tracking: tracking.track, state: saved.state, snapshots, warning: warnings.filter(Boolean).join(' ') };
  });
  const [preferences, setPreferences] = useState(initial.preferences);
  const [trackClaimed, setTrackClaimed] = useState(initial.tracking);
  const savedTracking = useRef(initial.tracking);
  const [operations, setOperations] = useState(initial.operations);
  const [operationInputs, setOperationInputs] = useState(operationDraft(initial.operations));
  const [notifyRange, setNotifyRange] = useState(initial.operations.notifyRange);
  const [permission, setPermission] = useState(notificationState);
  const [monitorNotice, setMonitorNotice] = useState('Automatic refresh runs only while this page is visible and online.');
  const [logs, setLogs] = useState<Diagnostic[]>([]), [logsOpen, setLogsOpen] = useState(false), [copyNotice, setCopyNotice] = useState('');
  const ranges = useRef(new RangeNotifications());
  const config = useRef({ key: initial.key, publicRpc: initial.preferences.publicRpc, networkIds: initial.networkIds, operations: initial.operations });
  const [resetHistoryWallet, setResetHistoryWallet] = useState<string | null>(null);
  const historyStore = initial.historyStore;
  const [state, setState] = useState(initial.state);
  const stateRef = useRef(state); stateRef.current = state;
  const [snapshots, setSnapshots] = useState(initial.snapshots);
  const snapshotsRef = useRef(snapshots); snapshotsRef.current = snapshots;
  const pendingRemovals = useRef<SavedWallet[]>([]);
  const [editorPending, setEditorPending] = useState(false);
  const [draftWallets, setDraftWallets] = useState(state.wallets);
  const [key, setKey] = useState(initial.key), [publicRpc, setPublicRpc] = useState(initial.preferences.publicRpc), [networkIds, setNetworkIds] = useState(initial.networkIds);
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState<Progress | null>(null), [completed, setCompleted] = useState(0);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [pending, setPending] = useState(new Set<string>());
  const [statusVisible, setStatusVisible] = useState(true), [statusFocused, setStatusFocused] = useState(false);
  const [message, setMessage] = useState(''), [storageNotice, setStorageNotice] = useState(initial.warning), [error, setError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsBefore = useRef({ key, publicRpc, networkIds });
  const running = useRef<AbortController | null>(null), sharedBudget = useRef(new RequestBudget(initial.operations.credits, initial.operations.concurrency));
  const [scheduler] = useState(() => new RefreshScheduler(controller => load(controller), reason => {
    if (reason === 'changed' || reason === 'disabled') running.current = null;
    if (reason === 'hidden' || reason === 'offline' || reason === 'paused') for (const w of stateRef.current.wallets) for (const id of config.current.networkIds) notice(historyStore.suspend(w.address, id));
    pauseSnapshots(reason === 'hidden' || reason === 'offline'); setHistoryBusy(false); setBusy(false); setProgress(null); setPending(new Set());
    log(reason);
    if (reason !== 'changed') setMonitorNotice(reason === 'paused' ? 'Paused. Automatic refresh stays stopped until Refresh or Save.' : reason === 'hidden' ? 'Page hidden. Refresh resumes when visible; unobserved history stays missing.' : reason === 'offline' ? 'Offline. Refresh resumes when online and visible.' : 'Automatic refresh inactive. Review saved wallets/provider or leave demo.');
  }));
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const [demoState, setDemoState] = useState<WalletState | null>(null);
  const inDemo = preferences.mode === 'demo';
  const shownState = inDemo ? demoState ?? fictionalWallets().state : state;
  const shownSnapshots = inDemo ? fictionalWallets().snapshots : snapshots;
  const selected = shownState.wallets.find(w => walletID(w.address) === shownState.selected);
  const raw = selected && shownSnapshots[walletID(selected.address)];
  const snapshot = raw ? visibleSnapshot(raw, shownState.hidden[walletID(raw.wallet)] ?? []) : null;
  const all = shownState.selected === 'all';
  const lastUpdate = Math.max(0, ...Object.values(shownSnapshots).map(s => s.updatedAt));
  const complete = shownState.wallets.length > 0 && shownState.wallets.every(w => shownSnapshots[walletID(w.address)]?.complete);

  useEffect(() => {
    applyTheme(preferences.theme);
    const media = matchMedia('(prefers-color-scheme: dark)'), change = () => applyTheme(preferences.theme);
    media.addEventListener('change', change); return () => media.removeEventListener('change', change);
  }, [preferences.theme]);
  useEffect(() => {
    const visibility = () => scheduler.setActive(document.visibilityState === 'visible');
    const connectivity = () => scheduler.setOnline(navigator.onLine);
    const hidePage = () => scheduler.setActive(false);
    const permissions = () => setPermission(notificationState());
    visibility(); connectivity();
    scheduler.configure(initial.preferences.mode !== 'demo' && !initial.warning && initial.state.wallets.length > 0 && (initial.preferences.publicRpc || validApiKey(initial.key)), initial.operations.refreshMinutes * 60_000);
    const timer = setTimeout(() => scheduler.start(), 0);
    document.addEventListener('visibilitychange', visibility); window.addEventListener('online', connectivity); window.addEventListener('offline', connectivity); window.addEventListener('focus', permissions); window.addEventListener('pagehide', hidePage); window.addEventListener('pageshow', visibility);
    return () => { clearTimeout(timer); scheduler.dispose(); running.current = null; document.removeEventListener('visibilitychange', visibility); window.removeEventListener('online', connectivity); window.removeEventListener('offline', connectivity); window.removeEventListener('focus', permissions); window.removeEventListener('pagehide', hidePage); window.removeEventListener('pageshow', visibility); };
  }, []);
  useEffect(() => {
    if (busy || !complete || inDemo || message || error || statusFocused) return;
    const timer = setTimeout(() => setStatusVisible(false), 5000); return () => clearTimeout(timer);
  }, [busy, complete, inDemo, message, error, statusFocused]);
  useLayoutEffect(() => { const saved = anchor.current; anchor.current = null; const node = saved && document.getElementById(saved.id); if (node && saved) window.scrollBy(0, node.getBoundingClientRect().top - saved.top); }, [snapshots, state.lists]);

  function log(code: DiagnosticCode) { setLogs(old => appendDiagnostic(old, code)); }
  function rememberAnchor() { const node = Array.from(document.querySelectorAll<HTMLElement>('.position, .wallet-card')).find(n => { const b = n.getBoundingClientRect(); return b.top <= 80 && b.bottom > 80; }); anchor.current = node && window.scrollY > 0 ? { id: node.id, top: node.getBoundingClientRect().top } : null; }
  function notice(warning: string | null | undefined) { if (warning) setStorageNotice(old => old.includes(warning) ? old : [old, warning].filter(Boolean).join(' ')); }
  function updatePreferences(patch: Partial<Preferences>) { const next = { ...preferences, ...patch }; setPreferences(next); notice(savePreferences(browserStorage(), next)); }
  function persist(next: WalletState) { stateRef.current = next; setState(next); const warning = saveWalletState(browserStorage(), next); notice(warning); return warning; }
  function changeShown(next: WalletState) { if (inDemo) setDemoState(next); else persist(next); }
  function focusPortfolio() { requestAnimationFrame(() => document.getElementById('portfolio')?.focus({ preventScroll: true })); }
  function select(id: string) { changeShown({ ...shownState, selected: id }); focusPortfolio(); }
  function changeView(id: string, patch: Partial<ListOptions>) { rememberAnchor(); changeShown({ ...shownState, lists: { ...shownState.lists, [id]: { ...defaultListOptions, ...shownState.lists[id], ...patch } } }); }
  function hide(id: string, p: Position) { if (!inDemo) { stopRun(); notice(historyStore.exclude(id, p)); } changeShown({ ...shownState, hidden: { ...shownState.hidden, [id]: [...new Set([...(shownState.hidden[id] ?? []), positionIdentity(id, p)])] } }); setMessage('Position hidden. Restore it in Settings → Hidden Positions.'); focusPortfolio(); }
  function showHidden(id: string, identity: string) { if (!inDemo) stopRun(); ranges.current.reset(); changeShown({ ...shownState, hidden: { ...shownState.hidden, [id]: (shownState.hidden[id] ?? []).filter(s => s !== identity) } }); }
  function openSettings() { setOperationInputs(operationDraft(operations)); setNotifyRange(operations.notifyRange); setPermission(notificationState()); setTrackClaimed(savedTracking.current); setResetHistoryWallet(null); if (!state.wallets.length && !inDemo) { document.querySelector<HTMLButtonElement>('.setup-card button')?.focus(); return; } setDraftWallets(state.wallets); settingsBefore.current = { key, publicRpc, networkIds }; setError(''); setEditorPending(false); setSettingsOpen(true); }
  function closeSettings() { setOperationInputs(operationDraft(operations)); setNotifyRange(operations.notifyRange); setTrackClaimed(savedTracking.current); setResetHistoryWallet(null); setDraftWallets(state.wallets); setKey(settingsBefore.current.key); setPublicRpc(settingsBefore.current.publicRpc); setNetworkIds(settingsBefore.current.networkIds); setError(''); setEditorPending(false); setSettingsOpen(false); }
  function pauseSnapshots(stale = false) { const next = Object.fromEntries(Object.entries(snapshotsRef.current).map(([id, snapshot]) => [id, pauseHistory(stale ? { ...snapshot, complete: false, chains: snapshot.chains?.map(c => ({ ...c, complete: false, status: c.updatedAt === null ? 'unavailable' : 'stale' })) } : snapshot)])); snapshotsRef.current = next; setSnapshots(next); }
  function stopRun() { scheduler.pause(); running.current = null; ranges.current.reset(); }
  function refresh() {
    const current = config.current;
    const valid = stateRef.current.wallets.length > 0 && validSelection(current.networkIds) && (current.publicRpc || validApiKey(current.key.trim()));
    scheduler.configure(valid, current.operations.refreshMinutes * 60_000);
    if (!valid) { openSettings(); setError('Save a wallet, supported networks and a valid provider before refreshing.'); return; }
    scheduler.refresh();
  }

  async function load(controller: AbortController) {
    const target = stateRef.current, { networkIds: ids, publicRpc: usePublic, key: apiKey, operations: settings } = config.current, tracking = savedTracking.current;
    const budget = sharedBudget.current; budget.configure(settings.credits, settings.concurrency);
    running.current = controller;
    setMonitorNotice(`Automatic refresh every ${settings.refreshMinutes} min after work finishes, while visible and online. No monitoring in a suspended or closed browser.`);
    log('started');
    setError(''); setMessage(''); setHistoryBusy(false); setBusy(true); setStatusVisible(true); setProgress(null); setCompleted(0); setPending(new Set(target.wallets.map(w => walletID(w.address))));
    const counts = new Map<string, number>();
    try {
      const loaded = await loadWallets({ wallets: target.wallets.map(w => ({ wallet: w.address, previous: snapshotsRef.current[walletID(w.address)], hidden: target.hidden[walletID(w.address)] ?? [] })), networkIds: ids, publicRPC: usePublic, key: apiKey.trim(), signal: controller.signal, storage: browserStorage(), budget, settings, rpcError: kind => log(`rpc_${kind}`), historyStore, trackClaimed: tracking,
        progress: (address, next) => { if (running.current === controller && !controller.signal.aborted) { const w = target.wallets.find(w => walletID(w.address) === walletID(address))!; setProgress({ ...next, phase: `${walletLabel(w)} · ${next.phase}` }); } },
        update: (address, next) => { if (running.current !== controller) return; counts.set(walletID(address), next.chains?.filter(s => s.status !== 'loading').length ?? 0); setCompleted([...counts.values()].reduce((a, b) => a + b, 0)); },
      });
      if (running.current !== controller) return;
      rememberAnchor();
      const next = { ...snapshotsRef.current };
      for (const result of loaded) { const id = walletID(result.wallet); if (stateRef.current.wallets.some(w => walletID(w.address) === id)) { next[id] = result; notice(saveWalletSnapshot(browserStorage(), result)); } }
      snapshotsRef.current = next; setSnapshots(next); setPending(new Set());
      if (controller.signal.aborted) { pauseSnapshots(); setMessage('Refresh paused. Refresh resumes saved history.'); return; }
      const transitions = ranges.current.observe(loaded, ids, target.hidden);
      if (settings.notifyRange && notificationState() === 'granted') for (const change of transitions) if (!displayRangeNotification(change)) log('notifications');
      setPermission(notificationState());
      log('history'); setHistoryBusy(true);
      await syncWalletHistories({ wallets: loaded.map(snapshot => ({ snapshot, hidden: target.hidden[walletID(snapshot.wallet)] ?? [] })), publicRPC: usePublic, key: apiKey.trim(), signal: controller.signal, store: historyStore, trackClaimed: tracking, budget, settings, rpcError: kind => log(`rpc_${kind}`),
        progress: (address, progress) => { if (running.current === controller) setProgress({ ...progress, phase: `${walletLabel(target.wallets.find(w => walletID(w.address) === walletID(address))!)} · ${progress.phase}` }); },
        update: snapshot => { if (running.current !== controller || controller.signal.aborted) return; const id = walletID(snapshot.wallet); if (!stateRef.current.wallets.some(w => walletID(w.address) === id)) return; rememberAnchor(); const next = { ...snapshotsRef.current, [id]: snapshot }; snapshotsRef.current = next; setSnapshots(next); },
      });
      if (running.current === controller && Object.values(snapshotsRef.current).some(s => visibleSnapshot(s, target.hidden[walletID(s.wallet)] ?? []).positions.some(p => p.history?.status === 'syncing'))) setMessage('Fee history is incomplete. See position progress/notices; Refresh retries paused or unavailable reads.');
      if (running.current === controller && !controller.signal.aborted) log(loaded.every(s => s.complete) ? 'complete' : 'partial');
    } catch (failure) { if (running.current === controller) { pauseSnapshots(); if (controller.signal.aborted) setMessage('History sync paused. Refresh resumes saved progress.'); else { log('failed'); setError(failure instanceof RpcError ? failure.message : 'Portfolio loading failed. Check your connection and try again.'); } } }
    finally { if (running.current === controller) { running.current = null; setHistoryBusy(false); setBusy(false); setProgress(null); setPending(new Set()); } }
  }
  function saveSettings(event: FormEvent) {
    event.preventDefault();
    if (editorPending) { setError('Add or Apply the wallet edit, or cancel it, before Save.'); return; }
    if (!validSelection(networkIds)) { setError('Select at least one supported network.'); return; }
    if (key.trim() && !validApiKey(key.trim())) { setError('Enter only the Infura project API key, without a URL or API secret, or clear the field.'); return; }
    const parsed = parseOperations(operationInputs, notifyRange);
    if (parsed.error) { setError(parsed.error); return; }
    stopRun();
    const settings = parsed.settings; setOperations(settings); setOperationInputs(operationDraft(settings));
    config.current = { key: key.trim(), publicRpc, networkIds, operations: settings };
    notice(saveOperations(browserStorage(), settings));
    const storage = browserStorage(), ids = new Set(draftWallets.map(w => walletID(w.address)));
    const removed = [...new Map([...pendingRemovals.current, ...state.wallets].filter(w => !ids.has(walletID(w.address))).map(w => [walletID(w.address), w])).values()];
    pendingRemovals.current = removed;
    const next: WalletState = { wallets: draftWallets, selected: ids.has(state.selected) || state.selected === 'all' && draftWallets.length > 1 ? state.selected : draftWallets.length > 1 ? 'all' : draftWallets[0] ? walletID(draftWallets[0].address) : '', lists: Object.fromEntries(Object.entries(state.lists).filter(([id]) => id === 'all' || ids.has(id)).map(([id, list]) => [id, { ...list, chainId: list.chainId !== null && !networkIds.includes(list.chainId) ? null : list.chainId }])), hidden: Object.fromEntries(Object.entries(state.hidden).filter(([id]) => ids.has(id))) };
    const walletSaveWarning = persist(next);
    if (!walletSaveWarning) pendingRemovals.current = removed.filter(w => { const warning = removeWalletData(storage, w.address); const historyWarning = historyStore.reset(w.address); notice(warning); notice(historyWarning); return Boolean(warning || historyWarning); });
    else if (removed.length) notice('Removal could not be saved. Old wallet data remains in browser storage; retry Save when storage is available.');
    for (const w of draftWallets) for (const oldId of settingsBefore.current.networkIds) if (!networkIds.includes(oldId)) notice(historyStore.suspend(w.address, oldId));
    const nextSnapshots: Record<string, Snapshot> = {};
    for (const w of draftWallets) { const id = walletID(w.address); if (snapshots[id]) { const s = snapshots[id]; const chains = networkIds.map(chainId => s.chains?.find(c => c.chainId === chainId) ?? { chainId, block: null, updatedAt: null, positions: [], complete: false, warnings: [], status: 'unavailable' as const }); nextSnapshots[id] = hydrateHistory({ ...s, chains, positions: chains.flatMap(c => c.positions), complete: chains.every(c => c.complete), updatedAt: Math.max(0, ...chains.map(c => c.updatedAt ?? 0)) }, historyStore, trackClaimed); } }
    if (!publicRpc && !validApiKey(key.trim())) for (const id of Object.keys(nextSnapshots)) nextSnapshots[id] = pauseHistory(nextSnapshots[id]);
    snapshotsRef.current = nextSnapshots; setSnapshots(nextSnapshots);
    const nextPreferences = { ...preferences, wallet: draftWallets[0]?.address ?? '', publicRpc, mode: 'live' as const }; setPreferences(nextPreferences);
    savedTracking.current = trackClaimed; notice(saveHistorySettings(storage, trackClaimed));
    notice(savePreferences(storage, nextPreferences)); notice(saveApiKey(storage, key.trim())); notice(saveNetworks(storage, networkIds));
    setSettingsOpen(false); setError(''); setEditorPending(false); focusPortfolio();
    scheduler.configure(next.wallets.length > 0 && (publicRpc || validApiKey(key.trim())), settings.refreshMinutes * 60_000);
    if (publicRpc || validApiKey(key.trim())) scheduler.refresh(); else setMessage('Wallets saved. Add an Infura key or choose public RPC in Settings to refresh.');
  }
  function demo() { stopRun(); scheduler.configure(false, operations.refreshMinutes * 60_000); setError(''); setMessage(''); setStatusVisible(true); updatePreferences({ mode: 'demo' }); setDemoState(inDemo ? shownState : fictionalWallets().state); setSettingsOpen(false); focusPortfolio(); }
  function forgetKey() { stopRun(); config.current = { ...config.current, key: '' }; scheduler.configure(config.current.publicRpc, operations.refreshMinutes * 60_000); setKey(''); settingsBefore.current.key = ''; const warning = saveApiKey(browserStorage(), ''); notice(warning); if (!warning) setMessage('The API key has been removed from this browser.'); }
  function resetScan(address: string) { stopRun(); try { for (const n of networks.filter(supportsV4)) browserStorage()?.removeItem(scanKey(address as SavedWallet['address'], n)); if (!browserStorage()) throw new Error(); setMessage('Saved v4 scans cleared for this wallet on all networks. Refresh to resume discovery.'); } catch { setError('Browser storage is unavailable. The saved scan could not be cleared.'); } }
  function resetFeeHistory(address: string) {
    stopRun(); const warning = historyStore.reset(address); notice(warning);
    const next = { ...snapshotsRef.current }, id = walletID(address);
    if (next[id]) {
      const clear = (p: Position) => { const { history: _history, ...rest } = p; return rest; };
      next[id] = { ...next[id], positions: next[id].positions.map(clear), chains: next[id].chains?.map(c => ({ ...c, positions: c.positions.map(clear) })) };
      snapshotsRef.current = next; setSnapshots(next);
    }
    setResetHistoryWallet(null); setMessage(warning ? 'Local history reset is incomplete. Review the storage notice before reloading.' : 'Local fee history cleared. v3 rebuilds on Refresh; v4 needs two new observations. Wallets, balances and settings are kept.');
  }
  const connection = <form onSubmit={saveSettings} noValidate aria-label="Portfolio settings">
    <WalletEditor wallets={draftWallets} onChange={setDraftWallets} onEditingChange={setEditorPending}/>
    <fieldset><legend>Infura</legend><label className="sr-only" htmlFor="api-key">API key</label><input id="api-key" type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="off" placeholder="API key" disabled={publicRpc} aria-describedby="key-note"/><p id="key-note" className="field-note">Saved separately in this browser on Save. Anyone with access to this browser profile can read the plain-text key. Forget API key removes it. Positions are read directly from RPC.</p><label className="provider-option"><input type="checkbox" checked={publicRpc} onChange={e => setPublicRpc(e.target.checked)}/> Use public RPC instead</label>{publicRpc && <p className="field-note">The listed public providers receive chain queries. No key is sent. History scans may be rate-limited or unavailable.</p>}</fieldset>
    <fieldset><legend>Monitored networks</legend><p className="field-note">At least one network. These settings control reads for all saved wallets; display filters only change lists.</p><div className="network-options">{networkOptions.map(n => { const supported = supportsV3(n) || supportsV4(n); return <label className="network-option" key={n.id}><input type="checkbox" checked={networkIds.includes(n.id)} disabled={!supported} onChange={e => setNetworkIds(old => e.target.checked ? [...old, n.id] : old.filter(id => id !== n.id))}/><span>{n.name}<small>{supported ? supportsV4(n) ? 'v3 + v4' : 'v3 only' : 'No supported deployment'}{publicRpc && supported && ` · ${n.publicRPC ? new URL(n.publicRPC).hostname : 'Public RPC unavailable'}`}</small></span></label>; })}</div></fieldset>
    <fieldset><legend>Performance & RPC</legend><p className="field-note">One credit allowance across all wallets, networks and retries. Concurrency limits parallel RPC requests across these scans; each contiguous log stream advances in order. Provider limits still apply.</p><div className="operation-fields">{operationKeys.map(field => { const item = operationFields[field]; return <label key={field} htmlFor={`operation-${field}`}><span>{item.label}<small>{item.min}–{item.max} {item.unit}</small></span><input id={`operation-${field}`} type="number" inputMode="numeric" min={item.min} max={item.max} step="1" value={operationInputs[field]} onChange={e => setOperationInputs(old => ({ ...old, [field]: e.target.value }))}/></label>; })}</div><button type="button" className="text-button" onClick={() => setOperationInputs(operationDraft(operationDefaults))}>Reset to defaults</button><p className="field-note">Defaults apply on Save; Cancel keeps saved values. Refresh runs only while visible and online, after the previous balance/history cycle finishes. Pause stops automatic work until Refresh or Save. No monitoring after suspension or closing this page.</p></fieldset>
    <fieldset><legend>Range notifications</legend><label className="provider-option"><input type="checkbox" checked={notifyRange} disabled={permission !== 'granted' && !notifyRange} onChange={e => setNotifyRange(e.target.checked)}/> Notify on Range Change</label>{permission === 'default' && <button type="button" className="secondary-button" onClick={() => { void requestRangePermission().then(result => { setPermission(result); if (result === 'granted') setNotifyRange(true); }); }}>Allow browser notifications</button>}<p className="field-note" role="status">{permission === 'unsupported' ? 'Notifications are unsupported in this browser. No background or push service is used.' : permission === 'denied' ? 'Notifications are denied in browser settings. No permission prompt will be repeated here.' : permission === 'granted' ? 'Browser permission granted. Save enables the choice; Cancel discards it.' : 'Off until you explicitly allow browser notifications and Save.'} Fresh readable positions establish a baseline first; only later in/out-of-range transitions alert. Save, Hide/Show and reload restart baselines. Hidden, removed, disabled and unreadable positions never alert. Notification text is generic; no wallet, asset or amount is shown. Delivery depends on browser support while this page runs.</p></fieldset>
    <fieldset><legend>Fee history</legend><label className="provider-option"><input type="checkbox" checked={trackClaimed} onChange={e => setTrackClaimed(e.target.checked)}/> Track Claimed Fees</label><p className="field-note">Request-heavy v3 on-chain scanning; off by default. Save applies this choice. Refresh resumes bounded checkpoints. v4 claims and opening dates remain untracked. Daily v3 history needs historical RPC state; v4 records only actual refresh observations while this page runs. Gaps and missing prices stay unavailable.</p></fieldset>
    <label className="appearance-row">Appearance<span className="select-control"><select value={preferences.theme} onChange={e => updatePreferences({ theme: e.target.value as Theme })}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select><Icon name="chevron"/></span></label>
    <details className="data-settings"><summary>Hidden Positions</summary><p>Excluded from totals and All Wallets. Show restores a position. Hidden positions do not contribute to fee history or returns; observation baselines restart when shown.</p>{shownState.wallets.map(w => { const id = walletID(w.address), hidden = shownState.hidden[id] ?? []; return hidden.length ? <section className="hidden-group" key={id}><h3>{walletLabel(w)}</h3>{hidden.map(identity => { const [, chain, version, nft] = identity.split(':'); return <div key={identity}><span>{networkById(Number(chain)).name} · {version} · #{nft}</span><button type="button" className="text-button" onClick={() => showHidden(id, identity)} aria-label={`Show position ${nft}, ${networkById(Number(chain)).name}, ${walletLabel(w)}`}>Show</button></div>; })}</section> : null; })}{!Object.values(shownState.hidden).some(ids => ids.length) && <p>No hidden positions.</p>}</details>
    {error && <p className="form-error" role="alert">{error}</p>}{storageNotice && <p className="field-note" role="status">{storageNotice}</p>}{message && <p className="field-note" role="status">{message}</p>}
    {editorPending && <p className="field-note">Add or Apply the wallet edit, or cancel it, before Save.</p>}
    <div className="settings-actions"><button className="primary-button" type="submit" disabled={editorPending}>Save</button><button className="secondary-button" type="button" onClick={demo}>Use demo data</button></div>
    <details className="data-settings"><summary>Data & privacy</summary><p>Wallets, lists, the key, last available portfolios, token fee history and scan progress are saved only in this browser. Clearing site storage removes them. Prices come from CoinGecko/DefiLlama; pool estimates come from GeckoTerminal when Details opens or Yield sorting is selected. <a href="https://github.com/poolser-app/web/blob/codex/web-prototype/docs/PRIVACY.md" target="_blank" rel="noopener noreferrer">Data flow ↗</a></p>{state.wallets.map(w => <button className="text-button" type="button" key={w.address} disabled={busy} onClick={() => resetScan(w.address)}>Clear saved v4 scan · {walletLabel(w)}</button>)}{state.wallets.map(w => <div key={`history-${w.address}`}><button className="text-button" type="button" onClick={() => setResetHistoryWallet(walletID(w.address))}>Reset local fee history · {walletLabel(w)}</button>{resetHistoryWallet === walletID(w.address) && <div className="field-note"><p>This immediately removes this wallet’s local daily/claimed history on every network and cancels running reads. v3 can be rebuilt; unobserved v4 days cannot be recovered. Wallets, settings and last balances are kept.</p><button type="button" className="text-button" onClick={() => resetFeeHistory(w.address)}>Reset history for {walletLabel(w)}</button><button className="text-button" type="button" onClick={() => setResetHistoryWallet(null)}>Keep history</button></div>}</div>)}{key && <button className="text-button" type="button" onClick={forgetKey}>Forget API key</button>}</details>
  </form>;
  const selectedIndex = shownState.wallets.findIndex(w => walletID(w.address) === shownState.selected), pages = ['all', ...shownState.wallets.map(w => walletID(w.address))], pageIndex = all ? 0 : selectedIndex + 1;
  return <div className="app-shell">
    <a className="skip-link" href="#portfolio">Skip to portfolio</a>
    <header className="app-header"><button type="button" className="wordmark" onClick={() => { focusPortfolio(); window.scrollTo({ top: 0, behavior: 'instant' }); }} aria-label="Poolser home"><img src="/brand/AppLogo.png" width="28" height="28" alt=""/>Poolser</button>{shownState.wallets.length > 0 ? <label className="wallet-selector select-control"><span className="sr-only">Select wallet</span><select value={shownState.selected} onChange={e => select(e.target.value)}>{shownState.wallets.length > 1 && <option value="all">All {shownState.wallets.length} wallets</option>}{shownState.wallets.map(w => <option key={w.address} value={walletID(w.address)}>{walletLabel(w)}</option>)}</select><Icon name="chevron"/></label> : <span className="wallet-badge">no wallet</span>}<div className="header-tools"><button className={`icon-button ${busy ? 'refreshing' : ''}`} aria-label="Refresh" disabled={!shownState.wallets.length} onClick={() => inDemo ? demo() : refresh()}><Icon name="refresh"/></button><button className="icon-button" aria-label="Settings" onClick={openSettings}><Icon name="settings"/></button></div></header>
    {shownState.wallets.length > 1 && <nav className="wallet-pages" aria-label="Wallet pages"><button className={`chip ${all ? 'selected' : ''}`} aria-label="All Wallets" aria-current={all ? 'page' : undefined} onClick={() => select('all')}><svg aria-hidden="true" viewBox="0 0 34 20" width="28" height="18"><ellipse cx="12" cy="10" rx="9" ry="7" fill="none" stroke="currentColor" strokeWidth="2"/><ellipse cx="22" cy="10" rx="9" ry="7" fill="none" stroke="currentColor" strokeWidth="2"/></svg>All</button><button className="text-button" aria-label="Previous wallet page" disabled={pageIndex === 0} onClick={() => select(pages[pageIndex - 1])}>←</button><span>{all ? 'All Wallets' : `${selectedIndex + 1} / ${shownState.wallets.length}`}{inDemo ? ' · Demo' : ''}</span><button className="text-button" aria-label="Next wallet page" disabled={pageIndex === pages.length - 1} onClick={() => select(pages[pageIndex + 1])}>→</button></nav>}
    {selected && <details className="wallet-address"><summary>{walletLabel(selected)} · address & help</summary><code>{selected.address}</code><button className="text-button" onClick={() => void copyText(selected.address, setMessage)}>Copy full address</button><p>Monitoring this public address needs no wallet connection. Wallets and portfolios stay in this browser; RPC providers receive public address queries.</p></details>}
    {(shownState.wallets.length > 0 || busy) && (busy || statusVisible) && <section className={`refresh-status ${busy ? 'updating' : ''}`} aria-label="Refresh status" onFocus={() => setStatusFocused(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setStatusFocused(false); }}><span className={`refresh-state-icon ${busy ? 'refreshing' : ''}`} aria-hidden="true"><Icon name={busy ? 'refresh' : complete && !inDemo && !message && !error ? 'check' : 'info'}/></span><div className="refresh-copy"><p className="refresh-heading" role="status">{busy ? <>{historyBusy ? 'Syncing fee history' : 'Refreshing wallets'} {!historyBusy && <span>· {completed}/{config.current.networkIds.length * state.wallets.length}</span>}</> : inDemo ? 'Fictional data · not connected' : message || (complete ? 'Refresh complete' : 'Portfolio includes partial or stale data')}</p>{busy && <><p className="refresh-phase" title={progress?.phase}>{progress?.phase ?? 'Connecting to selected networks…'}</p>{!historyBusy && <progress max={config.current.networkIds.length * state.wallets.length} value={completed} aria-label="Wallet networks completed"/>}</>}</div>{busy ? <button type="button" className="text-button pause-status" disabled={running.current?.signal.aborted} onClick={() => { scheduler.pause(); setMessage('Refresh paused. Refresh resumes saved history.'); }}>{historyBusy ? 'Pause history sync' : 'Pause refresh'}</button> : <button className="icon-button dismiss-status" aria-label="Dismiss refresh status" onClick={() => { setStatusVisible(false); document.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')?.focus({ preventScroll: true }); }}>×</button>}</section>}
    <main id="portfolio" tabIndex={-1} aria-label="Portfolio overview" aria-busy={busy && !historyBusy}>
      {!shownState.wallets.length ? <section className="setup-card"><h1>Settings</h1>{connection}</section> : all ? <AllWallets state={shownState} snapshots={shownSnapshots} busy={busy} pending={pending} onSelect={select} onView={changeView} onHide={hide} chainIds={config.current.networkIds} onRefresh={() => scheduler.refresh()}/> : snapshot ? <Portfolio key={snapshot.wallet} snapshot={snapshot} view={shownState.lists[shownState.selected]} onViewChange={patch => changeView(shownState.selected, patch)} onHide={p => hide(shownState.selected, p)} chainIds={config.current.networkIds} onRefresh={() => scheduler.refresh()}/> : <section className="empty-positions"><h1>{busy ? 'Loading portfolio' : 'No portfolio data available'}</h1><p>{busy ? 'Reading selected networks. Unknown balances are not zero.' : 'Refresh to load this wallet.'}</p></section>}
      {shownState.wallets.length > 0 && <>{error && <p className="form-error" role="alert">{error}</p>}{storageNotice && <p className="field-note" role="status">{storageNotice}</p>}{message && <p className="field-note" role="status">{message}</p>}</>}
    </main>
    <p className="monitor-notice" role="status">{inDemo ? 'Demo is offline. Automatic refresh and notifications are inactive.' : monitorNotice}</p>
    <footer className="app-footer">
      <button className="text-button" onClick={() => { setCopyNotice(''); setLogsOpen(true); }}>Logs</button>
      <span className={!complete ? 'stale' : ''}><i aria-hidden="true"/>{busy && !historyBusy ? 'Updating…' : inDemo ? 'Fictional data · not connected' : (all ? lastUpdate : snapshot?.updatedAt ?? 0) > 0 ? `Last available update ${new Date(all ? lastUpdate : snapshot!.updatedAt).toLocaleString()}${!complete ? ' · incomplete' : ''}` : 'No portfolio data available'}</span>
      <nav className="app-footer-links" aria-label="Poolser links">
        <a href="https://poolser.app/">Website</a>
        <a href="https://github.com/poolser-app/web" target="_blank" rel="noopener noreferrer">Source ↗</a>
      </nav>
    </footer>
    <p className="app-disclaimer">Independent of Uniswap Labs and the Uniswap Protocol.</p>
    {logsOpen && <Modal title="Logs" className="logs-dialog" onClose={() => setLogsOpen(false)}><p className="field-note">Last {logs.length} of at most 100 session events. Fixed refresh/lifecycle messages only; no keys, URLs, wallet configuration or portfolio data. Reload clears logs.</p><div className="settings-actions"><button className="secondary-button" disabled={!logs.length} onClick={() => void copyText(diagnosticText(logs), setCopyNotice)}>Copy logs</button><button className="text-button" disabled={!logs.length} onClick={() => { setLogs([]); setCopyNotice('Logs cleared.'); }}>Clear logs</button></div>{copyNotice && <p role="status">{copyNotice}</p>}<ol className="diagnostic-log">{[...logs].reverse().map((entry, i) => <li key={`${entry.time}-${i}`}><time dateTime={new Date(entry.time).toISOString()}>{new Date(entry.time).toLocaleTimeString()}</time><span>{diagnosticMessages[entry.code]}</span></li>)}</ol>{!logs.length && <p>No logs yet.</p>}</Modal>}
    {settingsOpen && <Modal title="Settings" className="settings-dialog" onClose={closeSettings}>{connection}</Modal>}
  </div>;
}

function fictionalWallets(): { state: WalletState; snapshots: Record<string, Snapshot> } {
  const a = '0x0000000000000000000000000000000000000001', b = '0x0000000000000000000000000000000000000002';
  const source = demoSnapshot();
  return { state: { wallets: [{ address: a, name: 'Anchor', color: 0 }, { address: b, name: 'Tide', color: 1 }], selected: 'all', lists: {}, hidden: {} }, snapshots: { [a]: { ...source, wallet: a, positions: source.positions.slice(0, 1) }, [b]: { ...source, wallet: b, positions: source.positions.slice(1) } } };
}
