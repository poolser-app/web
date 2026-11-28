import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { getAddress, isAddress } from 'viem';
import { compactUSD, positionURL, feeTier, formatPrice, priceLabelCenter, range, tokenAmount, unclaimedLabel, usd } from './math.ts';
import { totals } from './portfolio.ts';
import { RequestBudget, RpcError } from './rpc.ts';
import { loadNetworks, positionKey } from './monitor.ts';
import { networks, networkOptions, networkById, saveNetworks, supportsV3, supportsV4, validSelection } from './networks.ts';
import { scanKey } from './discovery.ts';
import { readBrowserState, saveApiKey, savePreferences, saveSnapshot, validApiKey } from './storage.ts';
import type { Preferences } from './storage.ts';
import { priceAddress } from './prices.ts';
import { poolStats, poolStatsTTL, poolYield } from './poolStats.ts';
import type { PoolResult } from './poolStats.ts';
import { demoSnapshot } from './demo.ts';
import { NetworkAvatar, TokenAvatar } from './Avatar.tsx';
import { applyTheme } from './theme.ts';
import type { Theme } from './theme.ts';
import type { Position, Progress, Snapshot, StorageLike } from './types.ts';

function browserStorage(): StorageLike | null { try { return localStorage; } catch { return null; } }
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
const historyHelp = 'Claimed fee history is not available. Unknown fees are not treated as zero.';
const aprHelp = 'Realized APR is unavailable until opening dates and claimed fees are available. It is not a forecast.';

function Icon({ name }: { name: 'refresh' | 'settings' | 'info' | 'chevron' | 'check' }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{name === 'refresh' ? <><path d="M19 8a8 8 0 1 0 1 7M19 3v5h-5"/></> : name === 'settings' ? <><path d="M3 6h7m4 0h7M3 12h2m4 0h12M3 18h11m4 0h3"/><circle cx="12" cy="6" r="2"/><circle cx="7" cy="12" r="2"/><circle cx="16" cy="18" r="2"/></> : name === 'info' ? <><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/></> : name === 'check' ? <path d="m5 12 4 4L19 6"/> : <path d="m6 9 6 6 6-6"/>}</svg>;
}

function Modal({ title, onClose, children, className }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = title === 'Settings' ? 'settings-title' : 'details-title';
  useEffect(() => {
    const node = dialog.current, opener = document.activeElement;
    node?.showModal();
    return () => { node?.close(); if (opener instanceof HTMLElement) opener.focus({ preventScroll: true }); };
  }, []);
  return <dialog className={className} ref={dialog} aria-labelledby={titleId} onKeyDown={event => {
    if (event.key !== 'Tab') return;
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), summary, [tabindex="0"]')).filter(node => node.getClientRects().length);
    const target = event.shiftKey ? controls.at(-1) : controls[0];
    if (document.activeElement === (event.shiftKey ? controls[0] : controls.at(-1))) { event.preventDefault(); target?.focus(); }
  }} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="dialog-header"><h2 id={titleId}>{title}</h2><button className="text-button" onClick={onClose}>{title === 'Settings' ? 'Cancel' : 'Done'}</button></header>{children}
  </dialog>;
}

function Crest() {
  const edge = 'M1000 0H750C570 0 540 55.18 390 50.84C140 32.86 110 60.76 0 59.52';
  return <div className="crest" aria-hidden="true">
    <svg viewBox="0 0 1000 62" preserveAspectRatio="none"><defs><linearGradient id="crest-gradient"><stop stopColor="#2E82F0"/><stop offset=".34" stopColor="#30B8A6"/><stop offset=".7" stopColor="#59CC6B"/></linearGradient><linearGradient id="crest-rim" x2="0" y2="1"><stop stopColor="white" stopOpacity=".3"/><stop offset=".5" stopColor="white" stopOpacity="0"/></linearGradient><clipPath id="crest-clip"><path d={`${edge}V0Z`}/></clipPath></defs><g clipPath="url(#crest-clip)"><path fill="url(#crest-gradient)" d={`${edge}V0Z`}/><path fill="url(#crest-rim)" d={`${edge}V0Z`}/></g><path d={edge} fill="none" stroke="var(--card)" strokeOpacity=".4" strokeWidth=".6"/></svg>
    <span className="eyes"><i/><i/></span>
  </div>;
}

function HelpMetric({ label, explanation }: { label: string; explanation: string }) {
  const [open, setOpen] = useState(false);
  return <><button className="metric" aria-label={`${label}: unavailable. Show explanation`} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(true); }}><span>{label} <Icon name="info"/></span><strong>—</strong></button>{open && <Modal title={label} onClose={() => setOpen(false)}><p className="explanation">{explanation}</p></Modal>}</>;
}

export function PositionCard({ position: p, demo, stale = false }: { position: Position; demo?: boolean; stale?: boolean }) {
  const network = networkById(p.chainId);
  const r = range(p);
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
  return <article id={`position-${p.chainId}-${p.version}-${p.id}`} className={`position ${r.status}`} aria-label={`${hasPair ? `${r.base}/${r.quote}` : 'Unread position'}, ${network.name}, Uniswap v${p.version}, ${r.title}${stale ? ", stale data" : ""}`}>
    <header className="position-header">
      <div className="position-identity"><div className="token-pair"><TokenAvatar token={base.decimals === null ? base : { ...base, address: priceAddress(base.address, network) as typeof base.address }} chainId={network.id} demo={demo}/><TokenAvatar token={quote.decimals === null ? quote : { ...quote, address: priceAddress(quote.address, network) as typeof quote.address }} chainId={network.id} demo={demo}/><NetworkAvatar name={network.name} iconURL={network.iconURL} demo={demo}/></div><div><h3 className="pair">{hasPair ? `${r.base}/${r.quote}` : 'Position unavailable'}</h3><p className="caption">{network.name} · v{p.version} · {fee}{stale && " · stale"}</p></div></div>
      <div className="position-value"><strong>{usd(p.valueUSD)}</strong><span className={knownFees && (p.feesUSD ?? 0) > 0 ? 'fee-amount' : 'quiet'}>{feeLabel}</span></div>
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
    <footer className="position-footer"><HelpMetric label="Claimed" explanation={historyHelp}/><HelpMetric label="APR since open" explanation={aprHelp}/><button className="details-button" aria-label={`Details for ${r.base}/${r.quote}, ${network.name}, v${p.version}`} title="Details" onClick={event => { event.currentTarget.focus({ preventScroll: true }); setDetails(true); }}><Icon name="info"/></button></footer>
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
      <dl><div><dt>Position</dt><dd>{p.id.startsWith('unread-') ? 'Unavailable' : `#${p.id}`}</dd></div></dl>
      {stale && <p className="pool-data-note stale">Position data is stale. Refresh the portfolio to update holdings.</p>}
      {!!p.errors.length && <ul className="read-errors">{p.errors.map(error => <li key={error}>{error}</li>)}</ul>}
      <PoolMarketData key={`${p.chainId}:${p.version}:${p.pool}`} position={p} demo={demo}/>
    </div>
    {url && <footer className="details-action"><a className="primary-button uniswap-link" href={url} target="_blank" rel="noopener noreferrer">Open in Uniswap ↗</a></footer>}
  </Modal>;
}

export function Portfolio({ snapshot, view, onViewChange }: { snapshot: Snapshot; view?: Pick<Preferences, 'attentionOnly' | 'sort'>; onViewChange?: (patch: Partial<Preferences>) => void }) {
  const total = totals(snapshot, 'valueUSD'), fees = totals(snapshot, 'feesUSD');
  const [localView, setLocalView] = useState({ attentionOnly: false, sort: 'valueUSD' as 'valueUSD' | 'feesUSD' });
  const { attentionOnly, sort } = view ?? localView;
  function changeView(patch: Partial<typeof localView>) { setLocalView(previous => ({ ...previous, ...patch })); onViewChange?.(patch); }
  const attention = snapshot.positions.filter(p => ['outOfRange', 'nearEdge', 'unknown'].includes(range(p).status));
  const positions = [...(attentionOnly ? attention : snapshot.positions)].sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
  return <>
    <h1 className="sr-only">Portfolio</h1>
    <section className="portfolio-summary" aria-label="Portfolio summary"><Crest/>
      <div className="summary-metrics"><div className="summary-fees"><p>{fees.partial ? 'Unclaimed fees · partial' : 'Unclaimed fees'}</p><strong>{usd(fees.value)}</strong></div><div className="summary-value"><p>{total.partial ? 'Total value · partial' : 'Total value'}</p><strong>{usd(total.value)}</strong></div></div>
      <p className={`partial-note ${fees.partial || total.partial ? '' : 'reserved'}`} aria-hidden={!fees.partial && !total.partial}>Partial totals include known values and labelled stale data.</p>
      <div className="summary-stats"><HelpMetric label="Claimed" explanation={historyHelp}/><HelpMetric label="Pool level" explanation="Pool level includes claimed and unclaimed fees relative to position value. It is unavailable until claimed fee history is available."/><HelpMetric label="APR" explanation={aprHelp}/></div>
    </section>
    {!!snapshot.warnings.length && <div className="notices" aria-label="Read notices">{snapshot.warnings.map(warning => <p key={warning}>{warning}</p>)}</div>}
    {snapshot.chains && <section className="chain-statuses" aria-label="Network status">{snapshot.chains.map(state => <div key={state.chainId} className={state.status === 'ready' ? '' : 'stale'}><strong>{networkById(state.chainId).name}</strong><span>{state.status === 'ready' ? 'Updated' : state.status === 'loading' ? 'Updating…' : state.status === 'stale' ? 'Stale · last available data' : state.status === 'partial' ? 'Partial' : 'Unavailable'}{state.block !== null && ` · block ${state.block}`}{state.updatedAt !== null && ` · ${new Date(state.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}</span></div>)}</section>}
    <h2 className="sr-only">Positions</h2>
    <nav className="position-controls" aria-label="Position filters"><div><button className={`chip ${!attentionOnly ? 'selected' : ''}`} aria-pressed={!attentionOnly} onClick={() => changeView({ attentionOnly: false })}>All {snapshot.positions.length}</button><button className={`chip attention ${attentionOnly ? 'selected' : ''}`} aria-pressed={attentionOnly} onClick={() => changeView({ attentionOnly: true })}>Needs attention {attention.length}</button></div><span className="select-control"><select aria-label="Sort positions" value={sort} onChange={event => changeView({ sort: event.target.value as typeof sort })}><option value="valueUSD">Sort: Value</option><option value="feesUSD">Sort: Fees</option></select><Icon name="chevron"/></span></nav>
    {positions.length ? <div className="positions">{positions.map(p => <PositionCard key={positionKey(snapshot.wallet, p.chainId, p.version, p.id)} position={p} demo={snapshot.demo} stale={snapshot.chains?.some(s => s.chainId === p.chainId && (s.status === 'stale' || s.status === 'loading') && s.updatedAt !== null)}/>)}</div>
      : <section className="empty-positions"><h2>{attentionOnly ? 'No positions match the filters' : snapshot.complete ? 'No active positions found' : 'Portfolio incomplete'}</h2>{!snapshot.complete && <p>Refresh to resume discovery. Unknown amounts are not treated as zero.</p>}</section>}
  </>;
}

export default function App() {
  const [initial] = useState(() => readBrowserState(browserStorage()));
  const [preferences, setPreferences] = useState(initial.preferences);
  const [wallet, setWallet] = useState(initial.preferences.wallet);
  const [key, setKey] = useState(initial.key);
  const [publicRpc, setPublicRpc] = useState(initial.preferences.publicRpc);
  const [networkIds, setNetworkIds] = useState(initial.networkIds);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => initial.preferences.mode === 'demo' ? demoSnapshot() : initial.snapshot);
  const [busy, setBusy] = useState(initial.preferences.mode !== 'demo' && initial.canRefresh);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [completed, setCompleted] = useState(0);
  const [statusVisible, setStatusVisible] = useState(true);
  const [statusFocused, setStatusFocused] = useState(false);
  const [message, setMessage] = useState('');
  const [storageNotice, setStorageNotice] = useState(initial.warning);
  const [error, setError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsBefore = useRef({ wallet, key, publicRpc, networkIds });
  const running = useRef<AbortController | null>(null);
  const budget = useRef(new RequestBudget());
  const anchor = useRef<{ id: string; top: number } | null>(null);

  useEffect(() => {
    applyTheme(preferences.theme);
    const media = matchMedia('(prefers-color-scheme: dark)');
    const change = () => applyTheme(preferences.theme);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, [preferences.theme]);
  useEffect(() => {
    // Defer startup so StrictMode can cancel its first mount before any RPC work.
    const timer = setTimeout(() => { if (initial.preferences.mode !== 'demo' && initial.canRefresh) void load(); }, 0);
    return () => { clearTimeout(timer); running.current?.abort(); running.current = null; };
  }, []);
  useEffect(() => {
    if (busy || !snapshot?.complete || snapshot.demo || message || error || statusFocused) return;
    const timer = setTimeout(() => setStatusVisible(false), 5000);
    return () => clearTimeout(timer);
  }, [busy, snapshot, message, error, statusFocused]);
  useLayoutEffect(() => {
    const saved = anchor.current;
    anchor.current = null;
    const node = saved && document.getElementById(saved.id);
    if (node && saved) window.scrollBy(0, node.getBoundingClientRect().top - saved.top);
  }, [snapshot]);

  function updatePreferences(patch: Partial<Preferences>) {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    const warning = savePreferences(browserStorage(), next);
    if (warning) setStorageNotice(warning);
  }
  function commitSnapshot(next: Snapshot) {
    const node = Array.from(document.querySelectorAll<HTMLElement>('.position')).find(node => {
      const box = node.getBoundingClientRect(); return box.top <= 80 && box.bottom > 80;
    });
    anchor.current = node && window.scrollY > 0 ? { id: node.id, top: node.getBoundingClientRect().top } : null;
    setSnapshot(next);
    const warning = saveSnapshot(browserStorage(), next);
    if (warning) setStorageNotice(warning);
  }
  function focusPortfolio() { requestAnimationFrame(() => document.getElementById('portfolio')?.focus({ preventScroll: true })); }
  function openSettings() {
    if (!snapshot) { document.getElementById('wallet')?.focus(); return; }
    settingsBefore.current = { wallet, key, publicRpc, networkIds }; setSettingsOpen(true);
  }
  function closeSettings() { setWallet(settingsBefore.current.wallet); setKey(settingsBefore.current.key); setPublicRpc(settingsBefore.current.publicRpc); setNetworkIds(settingsBefore.current.networkIds); setError(''); setSettingsOpen(false); }

  async function load(event?: FormEvent) {
    event?.preventDefault();
    if (running.current && !running.current.signal.aborted) return;
    setError(''); setMessage('');
    const address = wallet.trim();
    if (!isAddress(address)) { setError('Enter a valid EVM address starting with 0x. ENS names are not supported yet.'); setBusy(false); return; }
    if (!validSelection(networkIds)) { setError('Select at least one supported network.'); setBusy(false); return; }
    if (!publicRpc && !validApiKey(key.trim())) { setError('Enter your Infura project API key, without a URL or API secret.'); setBusy(false); if (snapshot) openSettings(); return; }
    setSettingsOpen(false);
    const controller = new AbortController(); running.current = controller;
    const previous = snapshot && !snapshot.demo && snapshot.wallet.toLowerCase() === address.toLowerCase() ? snapshot : null;
    if (!previous) setSnapshot(null);
    setBusy(true); setStatusVisible(true); setProgress(null); setCompleted(0);
    const storage = browserStorage();
    const nextPreferences: Preferences = { ...preferences, wallet: address, publicRpc, mode: 'live' };
    setPreferences(nextPreferences);
    const notices = [savePreferences(storage, nextPreferences), saveApiKey(storage, key.trim()), saveNetworks(storage, networkIds)].filter(Boolean);
    setStorageNotice(notices.join(' '));
    if (event) focusPortfolio();
    try {
      const loaded = await loadNetworks({ networkIds, publicRPC: publicRpc, key: key.trim(), previous, budget: budget.current, wallet: getAddress(address), signal: controller.signal, storage,
        progress: next => { if (running.current === controller && !controller.signal.aborted) setProgress(next); },
        update: next => { if (running.current === controller) setCompleted(next.chains?.filter(s => s.status !== 'loading').length ?? 0); } });
      if (running.current === controller) {
        commitSnapshot(loaded); setProgress(null);
        setMessage(controller.signal.aborted ? 'Refresh paused' : '');
      }
    } catch (failure) {
      if (running.current === controller) {
        setError(failure instanceof RpcError ? failure.message : 'Portfolio loading failed. Check your connection and try again.');
        if (previous) commitSnapshot({ ...previous, complete: false, chains: previous.chains?.map(s => ({ ...s, complete: false, status: s.updatedAt === null ? 'unavailable' : 'stale' })) });
      }
    } finally { if (running.current === controller) { running.current = null; setBusy(false); } }
  }

  function demo() {
    running.current?.abort(); running.current = null; setBusy(false); setProgress(null); setError(''); setMessage('');
    setStatusVisible(true); updatePreferences({ mode: 'demo' }); setSnapshot(demoSnapshot()); setSettingsOpen(false); focusPortfolio();
  }
  function cancel() { running.current?.abort(); setMessage('Pausing refresh…'); }
  function forgetKey() {
    setKey(''); settingsBefore.current.key = '';
    const warning = saveApiKey(browserStorage(), '');
    if (warning) setStorageNotice(warning); else { setStorageNotice(''); setMessage('The API key has been removed from this browser.'); }
  }
  function resetScan() {
    if (!isAddress(wallet.trim())) { setError('Enter the wallet address whose saved scan you want to clear.'); return; }
    try { for (const network of networks.filter(supportsV4)) localStorage.removeItem(scanKey(getAddress(wallet.trim()), network)); setMessage('Saved v4 scans cleared for this address on all networks. Refresh to start discovery again.'); }
    catch { setError('Browser storage is unavailable. The saved scan could not be cleared.'); }
  }
  const scanPercent = progress?.scanned !== undefined && progress.head !== undefined ? Math.min(100, Math.max(0, Number(progress.scanned - (progress.deployment ?? 0n)) / Number(progress.head - (progress.deployment ?? 0n) || 1n) * 100)) : null;
  const connection = <form onSubmit={load} noValidate aria-label="Portfolio settings">
    <fieldset><legend>Wallet</legend><label className="sr-only" htmlFor="wallet">Wallet address</label><input id="wallet" value={wallet} onChange={e => setWallet(e.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" disabled={busy} aria-describedby="wallet-note"/><p id="wallet-note" className="field-note">Public address · no wallet connection</p></fieldset>
    <fieldset><legend>Infura</legend><label className="sr-only" htmlFor="api-key">API key</label><input id="api-key" type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="off" placeholder="API key" disabled={busy || publicRpc} aria-describedby="key-note"/><p id="key-note" className="field-note">Saved in this browser on Save. Anyone with access to this browser profile can read the key. Forget API key removes it. Positions are read directly from RPC.</p>
      <label className="provider-option"><input type="checkbox" checked={publicRpc} onChange={event => setPublicRpc(event.target.checked)} disabled={busy}/> Use public RPC instead</label>{publicRpc && <p className="field-note">The listed public RPC providers receive chain queries. No API key is sent. History scans may be rate-limited or unavailable; each network reports its own status.</p>}</fieldset>
    <fieldset><legend>Networks</legend><p className="field-note">Select at least one network. Provider access and history limits vary by network.</p><div className="network-options">{networkOptions.map(network => {
      const supported = supportsV3(network) || supportsV4(network);
      return <label className="network-option" key={network.id}><input type="checkbox" checked={networkIds.includes(network.id)} disabled={busy || !supported} onChange={event => setNetworkIds(ids => event.target.checked ? [...ids, network.id] : ids.filter(id => id !== network.id))}/><span>{network.name}<small>{supported ? supportsV4(network) ? 'v3 + v4' : 'v3 only' : 'No supported deployment'}{publicRpc && supported && ` · ${network.publicRPC ? new URL(network.publicRPC).hostname : 'Public RPC unavailable'}`}</small></span></label>;
    })}</div></fieldset>
    <label className="appearance-row">Appearance<span className="select-control"><select value={preferences.theme} onChange={event => updatePreferences({ theme: event.target.value as Theme })}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select><Icon name="chevron"/></span></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    {storageNotice && <p className="field-note" role="status">{storageNotice}</p>}
    {message && <p className="field-note" role="status">{message}</p>}
    <div className="settings-actions"><button className="primary-button" type="submit" disabled={busy}>Save</button><button className="secondary-button" type="button" onClick={demo} disabled={busy}>Use demo data</button></div>
    <details className="data-settings"><summary>Data & privacy</summary><p>Settings, the Infura key, the last portfolio and scan progress are saved only in this browser. Clearing site storage removes them. Prices come from CoinGecko and DefiLlama; pool statistics come from GeckoTerminal when Details opens. <a href="https://github.com/poolser-app/web/blob/codex/web-prototype/docs/PRIVACY.md" target="_blank" rel="noopener noreferrer">Data flow ↗</a></p><button className="text-button" type="button" disabled={busy} onClick={resetScan}>Clear saved v4 scan</button>{key && <button className="text-button" type="button" disabled={busy} onClick={forgetKey}>Forget API key</button>}</details>
  </form>;

  return <div className="app-shell">
    <a className="skip-link" href="#portfolio">Skip to portfolio</a>
    <header className="app-header"><button type="button" className="wordmark" onClick={() => { focusPortfolio(); window.scrollTo({ top: 0, behavior: 'instant' }); }} aria-label="Poolser home"><img src="/brand/AppLogo.png" width="28" height="28" alt=""/>Poolser</button><span className="wallet-badge" title={snapshot && !snapshot.demo ? snapshot.wallet : undefined}>{snapshot?.demo ? 'Demo' : snapshot ? short(snapshot.wallet) : busy && isAddress(wallet.trim()) ? short(wallet.trim()) : 'no wallet'}</span><div className="header-tools"><button className={`icon-button ${busy ? 'refreshing' : ''}`} aria-label="Refresh" title={busy ? 'Refreshing portfolio' : 'Refresh'} disabled={busy || !snapshot} onClick={() => snapshot?.demo ? demo() : void load()}><Icon name="refresh"/></button><button className="icon-button" aria-label="Settings" title="Settings" disabled={busy} onClick={openSettings}><Icon name="settings"/></button></div></header>
    {(snapshot || busy) && (busy || statusVisible) && <section className={`refresh-status ${busy ? 'updating' : ''}`} aria-label="Refresh status" onFocus={() => setStatusFocused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setStatusFocused(false); }}>
      <span className={`refresh-state-icon ${busy ? 'refreshing' : ''}`} aria-hidden="true"><Icon name={busy ? 'refresh' : snapshot?.complete && !snapshot.demo && !message && !error ? 'check' : 'info'}/></span>
      <div className="refresh-copy"><p className="refresh-heading" role="status" aria-live="polite">{busy ? <>Refreshing portfolio <span>· {completed}/{networkIds.length}</span></> : snapshot?.demo ? 'Fictional data · not connected' : message || (snapshot?.complete ? 'Refresh complete' : 'Portfolio includes partial or stale data')}</p>
        {busy && <><p className="refresh-phase" title={progress?.phase}>{(progress?.phase ?? 'Connecting to selected networks…') + (scanPercent === null ? '' : ` · ${scanPercent.toFixed(1)}% of this network’s v4 history scanned`)}</p><progress max={networkIds.length} value={completed} aria-label="Networks completed"/></>}
      </div>
      {busy ? <button className="text-button" disabled={running.current?.signal.aborted} onClick={cancel}>Pause refresh</button> : <button type="button" className="icon-button dismiss-status" aria-label="Dismiss refresh status" title="Dismiss" onClick={() => { setStatusVisible(false); setStatusFocused(false); document.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')?.focus({ preventScroll: true }); }}><span aria-hidden="true">×</span></button>}
    </section>}
    <main id="portfolio" tabIndex={-1} aria-label="Portfolio overview" aria-busy={busy}>
      {!snapshot && !busy ? <section className="setup-card"><h1>Settings</h1>{connection}</section> : <>
        {snapshot ? <Portfolio key={snapshot.wallet} snapshot={snapshot} view={preferences} onViewChange={updatePreferences}/> : <section className="empty-positions"><h1>Loading portfolio</h1><p>Reading selected networks. Unknown balances are not zero.</p></section>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {storageNotice && <p className="field-note" role="status">{storageNotice}</p>}
      </>}
    </main>
    <footer className="app-footer"><span className={snapshot && !snapshot.complete ? 'stale' : ''}><i aria-hidden="true"/>{busy ? 'Updating…' : snapshot?.demo ? 'Fictional data · not connected' : snapshot && snapshot.updatedAt > 0 ? `Last available update ${new Date(snapshot.updatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}${!snapshot.complete ? ' · incomplete' : ''}` : snapshot ? 'No portfolio data available' : 'Not updated yet'}</span><a href="https://github.com/poolser-app/web" target="_blank" rel="noopener noreferrer">Source ↗</a></footer>
    <p className="prototype-note">Read-only prototype<span>Independent of Uniswap Labs and the Uniswap Protocol.</span></p>
    {settingsOpen && <Modal title="Settings" onClose={closeSettings}>{connection}</Modal>}
  </div>;
}
