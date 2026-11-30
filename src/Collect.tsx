import { useEffect, useRef, useState } from 'react';
import { isAddress, toHex } from 'viem';
import { Modal } from './Modal.tsx';
import { assertReview, canCollect, collectKey, CollectError, explorerTx, feeTerms, prepareCollect, reconcile, safeWalletError, sendCollect, walletContext } from './collect.ts';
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
  const [open, setOpen] = useState(false), [single, setSingle] = useState(false);
  const [chainId, setChainId] = useState(1), [selection, setSelection] = useState<string[]>([]);
  const [recipient, setRecipient] = useState<string>(snapshot.wallet);
  const [connection, setConnection] = useState<{ account: string; chainId: number; verified: boolean } | null>(null);
  const connected = connection?.verified === true;
  const [review, setReview] = useState<Review | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [separate, setSeparate] = useState(false), [now, setNow] = useState(Date.now());
  const key = `poolser:collect:${snapshot.wallet.toLowerCase()}`;
  const [submissions, setSubmissions] = useState<Submission[]>(() => readJournal(key));
  const submissionsRef = useRef(submissions); submissionsRef.current = submissions;
  const provider = useRef<WalletProvider | null>(null), epoch = useRef(0), mounted = useRef(true), busyRef = useRef(false);
  const context = JSON.stringify([snapshot.wallet, snapshot.updatedAt, snapshot.positions, filterContext, chainId, selection, recipient, separate]);
  const latest = useRef(context); latest.current = context;
  const openRef = useRef(open); openRef.current = open;
  const positions = snapshot.positions.filter(p => canCollect(p) && p.chainId === chainId);
  const pendingIds = new Set(submissions.filter(s => s.status === 'sent' || s.status === 'unknown').flatMap(s => s.ids));
  const available = snapshot.positions.filter(p => canCollect(p) && !pendingIds.has(collectKey(p)));
  const chains = [...new Set(available.map(p => p.chainId))];
  function invalidate(text = 'Review changed. Simulate and review again.') { epoch.current++; setReview(null); setMessage(text); }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; epoch.current++; }; }, []);
  useEffect(() => { epoch.current++; if (review) setMessage('Portfolio or selection changed. Simulate and review again.'); setReview(null); }, [context]);
  useEffect(() => { try { sessionStorage.setItem(key, JSON.stringify(submissions)); } catch { setMessage('Submission history cannot be saved. Keep transaction hashes before closing this page.'); } }, [key, submissions]);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const change = () => { setConnection(null); invalidate('Wallet account or network changed, or disconnected. Connect again and review.'); };
    const p = provider.current;
    for (const event of ['accountsChanged', 'chainChanged', 'disconnect']) p?.on?.(event, change);
    return () => { clearInterval(timer); for (const event of ['accountsChanged', 'chainChanged', 'disconnect']) p?.removeListener?.(event, change); };
  }, [open, connected]);
  function show(group: Position[], one: boolean) {
    provider.current = window.ethereum ?? null;
    setChainId(group[0].chainId); setSelection(group.map(collectKey)); setSingle(one); setRecipient(snapshot.wallet); setConnection(null); setSeparate(false); invalidate(''); setOpen(true);
  }
  function guard(captured: string, revision: number) { if (!mounted.current || latest.current !== captured || epoch.current !== revision) throw new CollectError('Review changed or closed. Simulate and review again.'); }
  async function work(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setMessage('');
    try { await action(); } catch (error) { setMessage(safeWalletError(error)); setReview(null); }
    finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  }
  async function connect() {
    const p = provider.current;
    if (!p || !p.on || !p.removeListener) throw new CollectError('No compatible browser wallet provider. Install or open an EIP-1193 wallet with account/network events, then reopen Collect.');
    invalidate(''); setConnection(null);
    const captured = latest.current, revision = epoch.current;
    const accounts = await p.request({ method: 'eth_requestAccounts' }); guard(captured, revision);
    if (!Array.isArray(accounts) || typeof accounts[0] !== 'string' || !isAddress(accounts[0])) throw new CollectError('No wallet account is available. Unlock your wallet and connect the position owner.');
    const currentChain = await p.request({ method: 'eth_chainId' }); guard(captured, revision);
    if (typeof currentChain !== 'string' || !/^0x[0-9a-f]+$/i.test(currentChain) || !Number.isSafeInteger(Number(BigInt(currentChain)))) throw new CollectError('The wallet network could not be checked.');
    const account = accounts[0];
    setConnection({ account, chainId: Number(BigInt(currentChain)), verified: false });
    if (account.toLowerCase() !== snapshot.wallet.toLowerCase()) throw new CollectError('Choose the position owner account in your wallet, then check the connection again.');
    if (BigInt(currentChain) !== BigInt(chainId)) await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHex(chainId) }] });
    if (!mounted.current || !openRef.current || latest.current !== captured) throw new CollectError('Selection changed. Connect again.');
    await walletContext(p, snapshot.wallet, chainId, () => { if (!openRef.current || latest.current !== captured) throw new CollectError('Review closed or changed.'); });
    setConnection({ account, chainId, verified: true });
  }
  async function simulate() {
    const captured = latest.current, revision = epoch.current;
    const chosen = positions.filter(p => selection.includes(collectKey(p)) && !pendingIds.has(collectKey(p)));
    if (chosen.length !== selection.length) throw new CollectError('Selection changed or contains an existing submission. Reopen Collect.');
    const result = await prepareCollect(provider.current!, chosen, snapshot.wallet, recipient, captured, () => guard(captured, revision), single);
    guard(captured, revision); setReview(result); setNow(Date.now()); setMessage('Simulation passed. Review every destination and fee before signing.');
  }
  function addSubmission(s: Submission) {
    const next = [...submissionsRef.current, s];
    while (next.length > 100) { const settled = next.findIndex(item => item.status === 'confirmed' || item.status === 'failed'); if (settled < 0) break; next.splice(settled, 1); }
    submissionsRef.current = next;
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { setMessage('Keep transaction hashes; submission history could not be saved.'); }
    setSubmissions(next);
    // Submission does not imply confirmation; refresh only after receipt reconciliation.
  }
  async function sign() {
    if (!review) return;
    if (submissionsRef.current.filter(s => s.status === 'sent' || s.status === 'unknown').length >= 99) throw new CollectError('Resolve existing pending submissions before collecting more positions.');
    const captured = latest.current, revision = epoch.current;
    assertReview(review, captured);
    try { await sendCollect(provider.current!, review, () => latest.current, () => guard(captured, revision), addSubmission, !separate && review.batch); setMessage('Sent to the wallet. Check confirmation before retrying.'); }
    finally { setReview(null); setSelection(old => old.filter(id => !submissionsRef.current.some(s => s.status !== 'failed' && s.ids.includes(id)))); }
  }
  async function check() {
    const p = provider.current ?? window.ethereum;
    if (!p) throw new CollectError('Open the submitting wallet to check confirmation.');
    const next: Submission[] = [];
    for (const item of submissions) next.push(await reconcile(p, item));
    setSubmissions(next);
    const changed = next.some((s, i) => s.status !== submissions[i].status);
    if (changed) onRefresh?.();
    setMessage(next.some(s => s.status === 'unknown') ? 'Submission outcome remains unknown. Check the wallet before retrying.' : next.some(s => s.status === 'sent') ? 'Still pending. No confirmation receipt yet.' : changed ? 'Receipt check complete. Portfolio refresh requested; review current remaining fees before retrying.' : 'No submission status changed. Refresh the portfolio before reviewing another collection.');
  }
  const valid = review && now < review.expires && review.context === context;
  function cancelled(index: number) {
    if (!window.confirm('Only continue after checking this submission in the wallet. Confirm that it was cancelled, replaced, or never submitted. Poolser will refresh and require a new simulation before retrying.')) return;
    setSubmissions(old => old.map((s, i) => i === index ? { ...s, status: 'failed', message: 'Marked cancelled or replaced after wallet check. Refresh and review current fees before retrying.' } : s));
    setReview(null); onRefresh?.();
  }
  const journal = submissions.length > 0 && <section className="collect-results" aria-label="Collection status"><h3>Collection status</h3><ul>{submissions.map((s, i) => <li key={i}><strong>{networkById(s.chainId).name} · {s.version} · {s.status === 'sent' ? 'Sent · confirmation pending' : s.status === 'confirmed' ? 'Confirmed' : s.status === 'unknown' ? 'Submission unknown · check wallet before retrying' : 'Failed'}</strong>{s.message && <p>{s.message}</p>}{(s.status === 'sent' || s.status === 'unknown') && <button className="text-button" disabled={busy} onClick={() => cancelled(i)}>Resolve cancelled or replaced submission</button>}{s.hash && (explorerTx(s.chainId, s.hash) ? <a href={explorerTx(s.chainId, s.hash)!} target="_blank" rel="noopener noreferrer">{s.hash}</a> : <code>{s.hash}</code>)}{s.hashes?.map(hash => explorerTx(s.chainId, hash) ? <a key={hash} href={explorerTx(s.chainId, hash)!} target="_blank" rel="noopener noreferrer">{hash}</a> : <code key={hash}>{hash}</code>)}{s.batchId && <p>Wallet batch ID <code>{s.batchId}</code></p>}</li>)}</ul><button className="secondary-button" disabled={busy} onClick={() => void work(check)}>Check confirmation & refresh</button><p className="field-note">Confirmation means a successful inclusion receipt; chain reorganizations remain possible. Sent or unknown submissions are excluded from retry. Check the wallet for replacement or cancellation.</p></section>;
  return {
    canCollect: (p: Position) => !pendingIds.has(collectKey(p)),
    collectSingle: !snapshot.demo ? (p: Position) => show([p], true) : undefined,
    toolbar: !snapshot.demo && <div className="collect-toolbar">{available.length > 1 && <button className="secondary-button" onClick={() => show(available.filter(p => p.chainId === chains[0]), false)}>Collect all</button>}{submissions.length > 0 && <button className="text-button" onClick={() => { provider.current = window.ethereum ?? null; setOpen(true); }}>Collection status ({submissions.length})</button>}</div>,
    dialog: open && <Modal title={single ? 'Collect fees' : 'Collect selected fees'} className="collect-dialog" onClose={() => { openRef.current = false; invalidate(''); setOpen(false); }}>
      <p className="field-note">Signing stays in your wallet. Collect all includes filtered positions; hidden positions are excluded. Choose one network and review its selected positions.</p>
      <section className={`collect-connection ${connected ? 'connected' : ''}`} aria-label="Wallet connection">
        <div role="status" aria-atomic="true"><strong>{connected ? '✓ Wallet connected' : connection ? 'Wallet connection needs attention' : 'Wallet not connected'}</strong>
          {connection ? <><code>{connection.account}</code><span>{supportedNetworks.find(n => n.id === connection.chainId)?.name ?? 'Unsupported network'} · chain {connection.chainId}</span><p>{connected ? 'Account matches the position owner. Next: simulate and review.' : connection.account.toLowerCase() !== snapshot.wallet.toLowerCase() ? 'This account does not match the position owner below.' : 'The wallet must use the selected collection network.'}</p></> : <p>{provider.current ? 'Connect the account that owns these positions to continue.' : 'No browser wallet found. Monitoring remains available without a wallet.'}</p>}
        </div>
        <button className={connected ? "text-button" : "primary-button"} disabled={busy || !provider.current} onClick={() => void work(connect)}>{connection ? 'Check connection' : 'Connect wallet'}</button>
      </section>
      {!single && <label>Network<select value={chainId} disabled={busy} onChange={e => { const id = Number(e.target.value); setChainId(id); setConnection(null); setSelection(available.filter(p => p.chainId === id).map(collectKey)); invalidate(); }}>{[...new Set([...chains, chainId])].map(id => <option key={id} value={id}>{networkById(id).name}</option>)}</select></label>}
      <dl><div><dt>Position owner</dt><dd><code>{snapshot.wallet}</code></dd></div><div><dt>Network</dt><dd>{networkById(chainId).name} · chain {chainId}</dd></div></dl>
      <label>Recipient<input spellCheck={false} autoComplete="off" value={recipient} disabled={busy} onChange={e => { setRecipient(e.target.value); invalidate(); }}/></label>
      <fieldset disabled={busy}><legend>Positions on {networkById(chainId).name}</legend>{positions.filter(p => !single || selection.includes(collectKey(p))).map(p => <label className="collect-position" key={collectKey(p)}><input type="checkbox" checked={selection.includes(collectKey(p))} disabled={single || pendingIds.has(collectKey(p))} onChange={e => { setSelection(old => e.target.checked ? [...old, collectKey(p)] : old.filter(id => id !== collectKey(p))); invalidate(); }}/><span>{p.token0.symbol}/{p.token1.symbol} · v{p.version} · #{p.id}{pendingIds.has(collectKey(p)) && ' · already submitted'}</span></label>)}</fieldset>
      {new Set(positions.filter(p => selection.includes(collectKey(p))).map(p => p.version)).size > 1 && <label><input type="checkbox" checked={separate} disabled={busy} onChange={e => { setSeparate(e.target.checked); invalidate(); }}/> Use separate wallet confirmations for each version</label>}
      {message && <p role="status" className="collect-message">{message}</p>}
      {review && <section className="collect-review" aria-label="Transaction review"><h3>Transaction review</h3><dl><div><dt>Account</dt><dd><code>{review.account}</code></dd></div><div><dt>Recipient</dt><dd><code>{review.recipient}</code></dd></div><div><dt>Network</dt><dd>{networkById(review.chainId).name} · {review.chainId}</dd></div><div><dt>Checked block</dt><dd>{BigInt(review.block).toString()}</dd></div><div><dt>Review expires</dt><dd>{new Date(review.expires).toLocaleTimeString()} {now >= review.expires && '· Expired'}</dd></div><div><dt>v4 deadline</dt><dd>{new Date(Number(review.deadline) * 1000).toLocaleString()}</dd></div></dl>
        {review.positions.map(item => <div key={collectKey(item.position)} className="collect-item"><h4>{item.position.token0.symbol}/{item.position.token1.symbol} · v{item.position.version} · #{item.position.id}</h4><p>Current unclaimed fees <strong>{feeTerms(item)}</strong></p><p>Current liquidity <code>{item.liquidity.toString()}</code></p></div>)}
        {review.transactions.map(tx => <dl key={tx.version}><div><dt>v{tx.version} destination · position manager</dt><dd><code>{tx.to}</code></dd></div><div><dt>Estimated gas</dt><dd>{BigInt(tx.gas!).toString()} units · gas price {review.gasPrice.toString()} wei</dd></div><div><dt>Native value</dt><dd>0 {networkById(chainId).nativeSymbol} · wallet charges network gas separately</dd></div></dl>)}
        <p>{review.batch && !separate ? 'Wallet reports atomic EIP-5792 support for this network. Two version calls are submitted together.' : `${review.transactions.length} separate transaction${review.transactions.length > 1 ? 's, one per version. A later rejection can leave partial success' : ''}. EIP-5792 is not used.`}</p>
      </section>}
      <div className="settings-actions"><button className={review ? "secondary-button" : "primary-button"} disabled={busy || !connected || !selection.length} onClick={() => void work(simulate)}>Simulate & review</button>{review && <button className="primary-button" disabled={busy || !valid || !connected} onClick={() => void work(sign)}>Collect in wallet</button>}</div>{busy && <p role="status">Waiting for wallet or simulation… You can close to cancel further requests. An open wallet prompt must be cancelled in the wallet.</p>}
      {journal}
    </Modal>
  };
}
