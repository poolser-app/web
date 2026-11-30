import { useEffect, useRef, useState } from 'react';
import { formatUnits, isAddress, toHex } from 'viem';
import { Modal } from './Modal.tsx';
import { assertReview, BatchUnsupportedError, canCollect, collectKey, CollectError, explorerTx, feeTerms, prepareCollect, reconcile, safeWalletError, sendCollect, walletContext } from './collect.ts';
import type { Review, Submission, WalletProvider } from './collect.ts';
import { networkById, supportedNetworks } from './networks.ts';
import type { Position, Snapshot } from './types.ts';

declare global { interface Window { ethereum?: WalletProvider } }
function readJournal(key: string): Submission[] {
  try {
    const raw = sessionStorage.getItem(key) ?? '[]';
    if (raw.length > 100_000) return [];
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved) || saved.length > 100) return [];
    return saved.filter((s): s is Submission => s && supportedNetworks.some(n => n.id === s.chainId) && Array.isArray(s.ids) && s.ids.length <= 1000 && s.ids.every((id: unknown) => typeof id === 'string' && /^\d+:[34]:\d+$/.test(id)) && typeof s.version === 'string' && s.version.length < 50 && (!s.message || (typeof s.message === 'string' && s.message.length <= 400)) && ['sent', 'confirmed', 'failed', 'unknown'].includes(s.status) && (!s.hash || (typeof s.hash === 'string' && /^0x[0-9a-f]{64}$/i.test(s.hash))) && (!s.batchId || (typeof s.batchId === 'string' && s.batchId.length <= 258 && /^0x[0-9a-f]+$/i.test(s.batchId))) && (!s.hashes || (Array.isArray(s.hashes) && s.hashes.every((h: unknown) => typeof h === 'string' && /^0x[0-9a-f]{64}$/i.test(h))))).map(s => ({ chainId: s.chainId, ids: s.ids, version: s.version, hash: s.hash, hashes: s.hashes, batchId: s.batchId, status: s.status, message: s.message }));
  } catch { return []; }
}
export function useCollect(snapshot: Snapshot, filterContext: string, onRefresh?: () => void) {
  const [open, setOpen] = useState(false), [single, setSingle] = useState(false), [statusPage, setStatusPage] = useState(false);
  const [chainId, setChainId] = useState(1), [selection, setSelection] = useState<string[]>([]);
  const [recipient, setRecipient] = useState<string>(snapshot.wallet);
  const [connection, setConnection] = useState<{ account: string; chainId: number; verified: boolean } | null>(null);
  const connected = connection?.verified === true;
  const [review, setReview] = useState<Review | null>(null), [busy, setBusy] = useState(''), [message, setMessage] = useState('');
  const [separate, setSeparate] = useState(false), [now, setNow] = useState(Date.now()), [statusError, setStatusError] = useState('');
  const key = `poolser:collect:${snapshot.wallet.toLowerCase()}`;
  const [submissions, setSubmissions] = useState<Submission[]>(() => readJournal(key));
  const submissionsRef = useRef(submissions); submissionsRef.current = submissions;
  const provider = useRef<WalletProvider | null>(null), epoch = useRef(0), mounted = useRef(true), busyRef = useRef(false), checking = useRef(false);
  const context = JSON.stringify([snapshot.wallet, snapshot.updatedAt, snapshot.positions, filterContext, chainId, selection, recipient, separate]);
  const latest = useRef(context); latest.current = context;
  const openRef = useRef(open); openRef.current = open;
  const statusRef = useRef(statusPage); statusRef.current = statusPage;
  const positions = snapshot.positions.filter(p => canCollect(p) && p.chainId === chainId);
  const pendingIds = new Set(submissions.filter(s => s.status === 'sent' || s.status === 'unknown').flatMap(s => s.ids));
  const available = snapshot.positions.filter(p => canCollect(p) && !pendingIds.has(collectKey(p)));
  const chains = [...new Set(available.map(p => p.chainId))];
  const chosen = positions.filter(p => selection.includes(collectKey(p)) && !pendingIds.has(collectKey(p)));
  const pending = submissions.filter(s => s.status === 'sent');
  const failedIds = new Set(submissions.filter(s => s.status === 'failed').flatMap(s => s.ids));
  const remaining = available.filter(p => selection.includes(collectKey(p)) || failedIds.has(collectKey(p)));
  const hasProvider = !!provider.current?.on && !!provider.current?.removeListener;
  function invalidate(text = 'Selection changed. Review the fees again before confirming.') { epoch.current++; setReview(null); setMessage(text); }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; epoch.current++; }; }, []);
  useEffect(() => { epoch.current++; if (review) setMessage('Portfolio or selection changed. Review the fees again.'); setReview(null); }, [context]);
  useEffect(() => { try { sessionStorage.setItem(key, JSON.stringify(submissions)); } catch { setMessage('Submission history cannot be saved. Keep transaction hashes before closing this page.'); } }, [key, submissions]);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const change = () => { setConnection(null); invalidate(statusRef.current ? '' : 'Wallet account or network changed, or disconnected. Connect again to review.'); };
    const p = provider.current;
    for (const event of ['accountsChanged', 'chainChanged', 'disconnect']) p?.on?.(event, change);
    return () => { clearInterval(timer); for (const event of ['accountsChanged', 'chainChanged', 'disconnect']) p?.removeListener?.(event, change); };
  }, [open, connected]);
  function show(group: Position[], one: boolean) {
    provider.current = window.ethereum ?? null;
    setChainId(group[0].chainId); setSelection(group.map(collectKey)); setSingle(one); setRecipient(snapshot.wallet); setConnection(null); setSeparate(false); setStatusError(''); setStatusPage(false); invalidate(''); setOpen(true);
  }
  function guard(captured: string, revision: number) { if (!mounted.current || !openRef.current || latest.current !== captured || epoch.current !== revision) throw new CollectError('Review changed or closed. Review the fees again.'); }
  async function work(action: () => Promise<void>, label: string) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(label); setMessage('');
    try { await action(); } catch (error) { setMessage(safeWalletError(error)); setReview(null); }
    finally { busyRef.current = false; if (mounted.current) setBusy(''); }
  }
  async function connect() {
    const p = provider.current;
    if (!p || !p.on || !p.removeListener) throw new CollectError('No compatible browser wallet. Open this page in a wallet browser or use a browser wallet with account and network support.');
    invalidate(''); setConnection(null);
    const captured = latest.current, revision = epoch.current;
    const accounts = await p.request({ method: 'eth_requestAccounts' }); guard(captured, revision);
    if (!Array.isArray(accounts) || typeof accounts[0] !== 'string' || !isAddress(accounts[0])) throw new CollectError('No wallet account is available. Unlock your wallet and choose the position owner.');
    const currentChain = await p.request({ method: 'eth_chainId' }); guard(captured, revision);
    if (typeof currentChain !== 'string' || !/^0x[0-9a-f]+$/i.test(currentChain) || !Number.isSafeInteger(Number(BigInt(currentChain)))) throw new CollectError('The wallet network could not be checked.');
    const account = accounts[0];
    setConnection({ account, chainId: Number(BigInt(currentChain)), verified: false });
    if (account.toLowerCase() !== snapshot.wallet.toLowerCase()) throw new CollectError('Choose the position owner account in your wallet, then retry the connection.');
    if (BigInt(currentChain) !== BigInt(chainId)) await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHex(chainId) }] });
    const current = () => { if (!mounted.current || !openRef.current || latest.current !== captured) throw new CollectError('Selection changed or closed. Review again.'); };
    current(); await walletContext(p, snapshot.wallet, chainId, current);
    setConnection({ account, chainId, verified: true });
  }
  async function prepare() {
    // Reject invalid recipient/selection before opening a wallet connection prompt.
    if (!chosen.length || chosen.length !== selection.length) throw new CollectError('Select positions with remaining fees on this network.');
    if (!isAddress(recipient) || BigInt(recipient) === 0n || (chosen.some(p => p.version === 4) && BigInt(recipient) <= 2n)) throw new CollectError('Enter a valid recipient address. Zero and reserved v4 router addresses cannot receive this collection.');
    if (!connected) await connect();
    const captured = latest.current, revision = epoch.current;
    setBusy('Checking fees and network cost…');
    const result = await prepareCollect(provider.current!, chosen, snapshot.wallet, recipient, captured, () => guard(captured, revision), single);
    guard(captured, revision); setReview(result); setNow(Date.now()); setMessage('');
  }
  function saveSubmissions(next: Submission[]) {
    submissionsRef.current = next;
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { setMessage('Keep transaction hashes; submission history could not be saved.'); }
    setSubmissions(next);
  }
  function addSubmission(s: Submission) {
    const next = [...submissionsRef.current, s];
    while (next.length > 100) { const settled = next.findIndex(item => item.status === 'confirmed' || item.status === 'failed'); if (settled < 0) break; next.splice(settled, 1); }
    saveSubmissions(next);
  }
  async function sign() {
    if (!review) return;
    if (submissionsRef.current.filter(s => s.status === 'sent' || s.status === 'unknown').length >= 99) throw new CollectError('Resolve existing pending submissions before collecting more positions.');
    const captured = latest.current, revision = epoch.current, before = submissionsRef.current;
    assertReview(review, captured);
    try { await sendCollect(provider.current!, review, () => latest.current, () => guard(captured, revision), addSubmission, !separate && review.batch); }
    catch (error) { if (error instanceof BatchUnsupportedError) setSeparate(true); throw error; }
    finally {
      setReview(null);
      const submittedNow = submissionsRef.current.filter(s => !before.includes(s));
      setSelection(old => old.filter(id => !submittedNow.some(s => s.status !== 'failed' && s.ids.includes(id))));
      if (submissionsRef.current !== before) { setStatusPage(true); setStatusError(''); }
    }
  }
  async function checkStatus() {
    if (checking.current || busyRef.current || !openRef.current || !statusRef.current) return;
    checking.current = true;
    try {
      const p = provider.current ?? window.ethereum;
      if (!p) throw new CollectError('Open the submitting wallet to check confirmation.');
      const before = submissionsRef.current;
      const currentChain = Number(BigInt(await p.request({ method: 'eth_chainId' }) as string));
      const next: Submission[] = [];
      let errorMessage = '';
      for (const item of before) {
        if (!mounted.current || !openRef.current || !statusRef.current || submissionsRef.current !== before) return;
        if (item.status !== 'sent' || item.chainId !== currentChain) { next.push(item); continue; }
        try { next.push(await reconcile(p, item, () => { if (!mounted.current || !openRef.current || !statusRef.current || submissionsRef.current !== before || document.visibilityState !== 'visible') throw new CollectError('Status check stopped.'); })); } catch (error) { next.push(item); errorMessage = error instanceof CollectError ? error.message : 'Confirmation could not be checked. Open your wallet and retry.'; }
      }
      if (!mounted.current || !openRef.current || !statusRef.current || submissionsRef.current !== before) return;
      const wrongNetwork = next.find(s => s.status === 'sent' && s.chainId !== currentChain);
      setStatusError(errorMessage || (wrongNetwork ? `Switch your wallet to ${networkById(wrongNetwork.chainId).name} to check its transactions.` : ''));
      if (next.some((s, i) => s.status !== before[i].status)) { saveSubmissions(next); onRefresh?.(); }
    } catch (error) { if (mounted.current && openRef.current && statusRef.current) setStatusError(error instanceof CollectError ? error.message : 'Confirmation could not be checked. Open your wallet and retry.'); }
    finally { checking.current = false; }
  }
  const checkRef = useRef(checkStatus); checkRef.current = checkStatus;
  const pendingKey = pending.map(s => `${s.chainId}:${s.hash ?? s.batchId}`).join('|');
  useEffect(() => {
    if (!open || !statusPage || !pendingKey) return;
    const check = () => { if (document.visibilityState === 'visible') void checkRef.current(); };
    check(); const timer = setInterval(check, 5000);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [open, statusPage, pendingKey]);
  function cancelled(index: number) {
    if (!window.confirm('Confirm only after checking in your wallet that this transaction was cancelled or never sent. A pending transaction can still confirm. A fresh review is required before any retry.')) return;
    saveSubmissions(submissionsRef.current.map((s, i) => i === index ? { ...s, status: 'failed', message: 'Marked cancelled after a wallet check. Refresh and review current fees before retrying.' } : s));
    setReview(null); onRefresh?.();
  }
  function edit() { statusRef.current = false; invalidate(''); setStatusPage(false); }
  function retryRemaining() {
    const nextChain = remaining[0].chainId;
    if (nextChain !== chainId) setConnection(null);
    setChainId(nextChain); setSelection(remaining.filter(p => p.chainId === nextChain).map(collectKey)); setSingle(false); edit();
  }
  const valid = review && now < review.expires && review.context === context;
  const prepareLabel = separate ? 'Review separate transactions' : connection && !connected ? 'Retry connection & review' : connected ? 'Review fees' : 'Connect wallet & review';
  const connectionPanel = connection && <section className={`collect-connection ${connected ? 'connected' : ''}`} aria-label="Wallet connection"><div role="status" aria-atomic="true"><strong>{connected ? '✓ Wallet connected' : 'Wallet connection needs attention'}</strong><code>{connection.account}</code><span>{supportedNetworks.find(n => n.id === connection.chainId)?.name ?? 'Unsupported network'} · chain {connection.chainId}</span><p>{connected ? 'Account matches the position owner.' : connection.account.toLowerCase() !== snapshot.wallet.toLowerCase() ? 'Choose the position owner account in your wallet.' : 'Your wallet must use the collection network.'}</p></div></section>;
  return {
    canCollect: (p: Position) => !pendingIds.has(collectKey(p)),
    collectSingle: !snapshot.demo ? (p: Position) => show([p], true) : undefined,
    toolbar: !snapshot.demo && <div className="collect-toolbar">{available.length > 1 && <button className="secondary-button" onClick={() => show(available.filter(p => p.chainId === chains[0]), false)}>Collect all</button>}{submissions.length > 0 && <button className="text-button" onClick={() => { provider.current = window.ethereum ?? null; setSelection([]); setReview(null); setMessage(''); setStatusError(''); setStatusPage(true); setOpen(true); }}>Collection status ({submissions.length})</button>}</div>,
    dialog: open && <Modal title={statusPage ? 'Collection status' : review ? 'Review collection' : single ? 'Collect fees' : 'Collect selected fees'} focusKey={statusPage ? 'status' : review ? 'review' : 'selection'} closeLabel={statusPage ? 'Close' : 'Cancel'} className="collect-dialog" onClose={() => { openRef.current = false; invalidate(''); setOpen(false); }}>
      {!statusPage && !review && <>
        <p className="field-note">Choose the fees to collect. You will review the transaction before confirming in your wallet.</p>
        {!single && chains.length > 1 ? <label>Network<select value={chainId} disabled={!!busy} onChange={e => { const id = Number(e.target.value); setChainId(id); setConnection(null); setSelection(available.filter(p => p.chainId === id).map(collectKey)); invalidate(''); }}>{[...new Set([...chains, chainId])].map(id => <option key={id} value={id}>{networkById(id).name}</option>)}</select></label> : <p className="collect-network">{networkById(chainId).name} · chain {chainId}</p>}
        <fieldset disabled={!!busy}><legend>{single ? 'Position' : `${chosen.length} positions selected`}</legend>{positions.filter(p => !single || selection.includes(collectKey(p))).map(p => single ? <p className="collect-position" key={collectKey(p)}>{p.token0.symbol}/{p.token1.symbol} · v{p.version} · #{p.id}</p> : <label className="collect-position" key={collectKey(p)}><input type="checkbox" checked={selection.includes(collectKey(p))} disabled={pendingIds.has(collectKey(p))} onChange={e => { setSelection(old => e.target.checked ? [...old, collectKey(p)] : old.filter(id => id !== collectKey(p))); invalidate(''); }}/><span>{p.token0.symbol}/{p.token1.symbol} · v{p.version} · #{p.id}{pendingIds.has(collectKey(p)) && ' · already submitted'}</span></label>)}</fieldset>
        {!single && <p className="field-note">Includes filtered positions on this network. Hidden positions are excluded.</p>}
        <dl><div><dt>Position owner</dt><dd><code>{snapshot.wallet}</code></dd></div></dl>
        <label>Recipient<input spellCheck={false} autoComplete="off" value={recipient} disabled={!!busy} onChange={e => { setRecipient(e.target.value); invalidate(''); }}/></label>
        {connectionPanel}
        {!hasProvider && <p role="status">{provider.current ? 'This wallet cannot report account or network changes. Use a compatible browser wallet.' : 'No browser wallet found. Open this page in a wallet browser or install a browser wallet to collect. Monitoring remains available.'}</p>}
        {!chosen.length && <p role="status">Select at least one position with unclaimed fees.</p>}
      </>}
      {!statusPage && review && <section aria-label="Transaction review">
        {connectionPanel}
        <dl><div><dt>Recipient</dt><dd><code>{review.recipient}</code></dd></div></dl>
        {review.positions.map(item => <div key={collectKey(item.position)} className="collect-item"><h3>{item.position.token0.symbol}/{item.position.token1.symbol} · v{item.position.version} · #{item.position.id}</h3><p>Unclaimed fees <strong>{feeTerms(item)}</strong></p></div>)}
        {review.transactions.map((tx, i) => <dl key={tx.version}><div><dt>Transaction {i + 1} · v{tx.version} position manager</dt><dd><code>{tx.to}</code></dd></div><div><dt>Estimated network fee</dt><dd>{formatUnits(BigInt(tx.gas!) * review.gasPrice, 18)} {networkById(review.chainId).nativeSymbol}</dd></div></dl>)}
        <p className="field-note">{review.batch && !separate ? 'Your wallet supports confirming both versions together.' : `${review.transactions.length} wallet transaction${review.transactions.length > 1 ? 's, one for each version. If you decline the second, the first can still complete' : ''}.`} The wallet shows the final network fee. Fees can change before confirmation.</p>
        <details className="collect-technical"><summary>Transaction details</summary><dl><div><dt>Checked block</dt><dd>{BigInt(review.block).toString()}</dd></div><div><dt>Native value sent</dt><dd>0 {networkById(chainId).nativeSymbol}</dd></div>{review.positions.some(p => p.position.version === 4) && <div><dt>v4 deadline</dt><dd>{new Date(Number(review.deadline) * 1000).toLocaleString()}</dd></div>}{review.positions.map(item => <div key={collectKey(item.position)}><dt>v{item.position.version} #{item.position.id} liquidity</dt><dd>{item.liquidity.toString()}</dd></div>)}{review.transactions.map(tx => <div key={tx.version}><dt>v{tx.version} gas</dt><dd>{BigInt(tx.gas!).toString()} units · {review.gasPrice.toString()} wei per gas</dd></div>)}</dl></details>
        <p className="field-note" role="status">{valid ? `Review valid until ${new Date(review.expires).toLocaleTimeString()}.` : 'This review expired. Check the current fees again to continue.'}</p>
      </section>}
      {message && <p role="status" className="collect-message">{message}</p>}
      {statusPage ? <section className="collect-results" aria-label="Collection status">
        {pending.length > 0 && <p role="status">Sent to your wallet. Waiting for on-chain confirmation. Status updates automatically while this dialog is open.</p>}
        <ul>{submissions.map((s, i) => <li key={i}><h3>{networkById(s.chainId).name} · {s.version}</h3><p role="status"><strong>{s.status === 'sent' ? 'Sent · confirmation pending' : s.status === 'confirmed' ? 'Confirmed' : s.status === 'unknown' ? 'Submission unknown · check your wallet' : 'Failed'}</strong></p>{s.message ? <p>{s.message}</p> : s.status === 'failed' && <p>The transaction failed. Review the current fees before retrying.</p>}{s.hash && (explorerTx(s.chainId, s.hash) ? <a href={explorerTx(s.chainId, s.hash)!} target="_blank" rel="noopener noreferrer">{s.hash}</a> : <code>{s.hash}</code>)}{s.hashes?.map(hash => explorerTx(s.chainId, hash) ? <a key={hash} href={explorerTx(s.chainId, hash)!} target="_blank" rel="noopener noreferrer">{hash}</a> : <code key={hash}>{hash}</code>)}{s.batchId && <details><summary>Wallet reference</summary><code>{s.batchId}</code></details>}{(s.status === 'sent' || s.status === 'unknown') && <details className="collect-recovery"><summary>Cancelled or not sent?</summary><p>Check this transaction in your wallet first. A pending transaction may still confirm.</p><button className="text-button" disabled={!!busy} onClick={() => cancelled(i)}>Confirm cancellation</button></details>}</li>)}</ul>
        {statusError && <div role="status"><p>{statusError}</p><button className="secondary-button" onClick={() => void checkStatus()}>Retry status check</button></div>}
        {remaining.length > 0 && <button className="primary-button" disabled={!!busy} onClick={retryRemaining}>Review remaining positions</button>}
        <p className="field-note">A successful receipt confirms inclusion, not finality. Keep transaction hashes in your wallet if you close this page.</p>
      </section> : <div className="settings-actions">
        {review && <button className="secondary-button" disabled={!!busy} onClick={edit}>Back</button>}
        {(!review || !valid) && hasProvider && <button className="primary-button" disabled={!!busy || !chosen.length} onClick={() => void work(prepare, connected ? 'Checking fees and network cost…' : 'Connecting wallet…')}>{busy || (review ? 'Review again' : prepareLabel)}</button>}
        {review && valid && <button className="primary-button" disabled={!!busy || !connected} onClick={() => void work(sign, 'Confirm the transaction in your wallet…')}>{busy || 'Confirm in wallet'}</button>}
      </div>}
      {busy && <p role="status">{busy} Closing stops further requests. Cancel any open prompt in your wallet.</p>}
    </Modal>
  };
}
