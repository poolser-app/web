import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, formatUnits, isAddress, parseAbi, parseAbiParameters, toHex, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { nftAbi, stateAbi, v3Abi, v4Abi } from './contracts.ts';
import { decodeTicks, poolId, unclaimedFee } from './math.ts';
import { networkById, supportedNetworks } from './networks.ts';
import type { Position } from './types.ts';

export type WalletProvider = { request: (args: { method: string; params?: unknown[] }) => Promise<unknown>; on?: (event: string, listener: (...args: unknown[]) => void) => void; removeListener?: (event: string, listener: (...args: unknown[]) => void) => void };
export type CollectTx = { to: Address; data: Hex; value: '0x0'; version: 3 | 4; ids: string[]; gas?: Hex };
export type ReviewedPosition = { position: Position; raw: [bigint, bigint]; liquidity: bigint };
export type Review = { account: Address; recipient: Address; chainId: number; expires: number; deadline: bigint; context: string; positions: ReviewedPosition[]; transactions: CollectTx[]; batch: boolean; block: Hex; gasPrice: bigint };
export type Submission = { chainId: number; ids: string[]; version: string; hash?: Hex; hashes?: Hex[]; batchId?: string; status: 'sent' | 'confirmed' | 'failed' | 'unknown'; message?: string };
const managerAbi = parseAbi(['function multicall(bytes[] data) payable returns (bytes[] results)', 'function modifyLiquidities(bytes unlockData, uint256 deadline) payable']);
const max128 = (1n << 128n) - 1n;
export const collectKey = (p: Position) => `${p.chainId}:${p.version}:${p.id}`;
export function canCollect(p: Position): boolean {
  const n = supportedNetworks.find(n => n.id === p.chainId);
  return !!n && /^(0|[1-9]\d*)$/.test(p.id) && BigInt(p.id) <= (1n << 64n) - 1n && !p.errors.length && p.fees0 !== null && p.fees1 !== null && Number.isFinite(p.fees0) && Number.isFinite(p.fees1) && p.fees0 >= 0 && p.fees1 >= 0 && (p.fees0 > 0 || p.fees1 > 0) && !!(p.version === 3 ? n.v3 : n.v4) && isAddress(p.token0.address) && isAddress(p.token1.address) && [p.token0.decimals, p.token1.decimals].every(d => d !== null && Number.isInteger(d) && d >= 0 && d <= 255) && /^\d+$/.test(p.liquidity);
}
function address(value: string): Address { if (!isAddress(value) || value.toLowerCase() === zeroAddress) throw new CollectError('Enter a valid, nonzero recipient address.'); return value as Address; }
export function buildCollect(positions: Position[], recipient: string, deadline: bigint, single = false): CollectTx[] {
  const toRecipient = address(recipient);
  if (!positions.length || positions.some(p => !canCollect(p) || p.chainId !== positions[0].chainId) || new Set(positions.map(collectKey)).size !== positions.length) throw new CollectError('Select collectable positions on one network.');
  const n = networkById(positions[0].chainId), transactions: CollectTx[] = [];
  for (const version of [3, 4] as const) {
    const group = positions.filter(p => p.version === version);
    if (!group.length) continue;
    let data: Hex;
    if (version === 3) {
      const calls = group.map(p => encodeFunctionData({ abi: v3Abi, functionName: 'collect', args: [{ tokenId: BigInt(p.id), recipient: toRecipient, amount0Max: max128, amount1Max: max128 }] }));
      data = calls.length === 1 ? calls[0] : encodeFunctionData({ abi: managerAbi, functionName: 'multicall', args: [calls] });
    } else {
      // v4 maps addresses 1 and 2 to the sender/manager instead of literal recipients.
      if (BigInt(toRecipient) <= 2n) throw new CollectError('This recipient is a reserved v4 router address. Enter the full receiving wallet address.');
      if (deadline <= 0n) throw new CollectError('Invalid collect deadline.');
      const decrease = group.map(p => encodeAbiParameters(parseAbiParameters('uint256,uint256,uint128,uint128,bytes'), [BigInt(p.id), 0n, 0n, 0n, '0x']));
      const currencies = [...new Set(group.flatMap(p => [p.token0.address.toLowerCase(), p.token1.address.toLowerCase()]))] as Address[];
      const pair = single && group.length === 1;
      const takes = pair ? [encodeAbiParameters(parseAbiParameters('address,address,address'), [group[0].token0.address, group[0].token1.address, toRecipient])] : currencies.map(c => encodeAbiParameters(parseAbiParameters('address,address,uint256'), [c, toRecipient, 0n]));
      const actions = `0x${'01'.repeat(group.length)}${pair ? '11' : '0e'.repeat(currencies.length)}` as Hex;
      data = encodeFunctionData({ abi: managerAbi, functionName: 'modifyLiquidities', args: [encodeAbiParameters(parseAbiParameters('bytes,bytes[]'), [actions, [...decrease, ...takes]]), deadline] });
    }
    transactions.push({ to: (version === 3 ? n.v3 : n.v4)!, data, value: '0x0', version, ids: group.map(collectKey) });
  }
  return transactions;
}
export function safeWalletError(error: unknown): string {
  const code = (error as { code?: number })?.code;
  if (code === 4001) return 'Request rejected in the wallet. Nothing further was sent. Review again to retry.';
  if (code === 4900 || code === 4901 || code === 4100) return 'Wallet disconnected or account unavailable. Connect again.';
  if (code === -32601 || code === 4200) return 'This wallet does not support the required method.';
  return error instanceof CollectError ? error.message : 'Wallet or simulation could not complete the request. Review again; check any pending submission before retrying.';
}
export class CollectError extends Error {}
export class BatchUnsupportedError extends CollectError {}
export async function walletContext(provider: WalletProvider, account: Address, chainId: number, assertCurrent: () => void = () => {}) {
  assertCurrent();
  const accounts = await provider.request({ method: 'eth_accounts' });
  assertCurrent();
  const chain = await provider.request({ method: 'eth_chainId' });
  assertCurrent();
  if (!Array.isArray(accounts) || typeof accounts[0] !== 'string' || accounts[0].toLowerCase() !== account.toLowerCase()) throw new CollectError('Wallet account changed or disconnected. Connect the position owner and review again.');
  if (typeof chain !== 'string' || BigInt(chain) !== BigInt(chainId)) throw new CollectError('Wallet network changed. Switch to the selected network and review again.');
}
export async function prepareCollect(provider: WalletProvider, positions: Position[], owner: Address, recipient: string, context: string, assertCurrent: () => void, single = false, now = Date.now()): Promise<Review> {
  const account = address(owner), toRecipient = address(recipient), chainId = positions[0]?.chainId;
  const deadline = BigInt(Math.floor(now / 1000) + 1200);
  const transactions = buildCollect(positions, toRecipient, deadline, single);
  await walletContext(provider, account, chainId, assertCurrent); assertCurrent();
  const block = await provider.request({ method: 'eth_blockNumber' }) as Hex;
  if (!/^0x[0-9a-f]+$/i.test(block)) throw new CollectError('Wallet returned an invalid block.');
  const read = async (to: Address, abi: typeof nftAbi | typeof v3Abi | typeof v4Abi | typeof stateAbi, functionName: string, args: unknown[]) => {
    assertCurrent();
    const data = encodeFunctionData({ abi, functionName, args } as Parameters<typeof encodeFunctionData>[0]);
    const result = await provider.request({ method: 'eth_call', params: [{ to, data, from: account }, block] });
    assertCurrent();
    return decodeFunctionResult({ abi, functionName, data: result as Hex } as Parameters<typeof decodeFunctionResult>[0]) as any;
  };
  const checked: ReviewedPosition[] = [];
  for (const p of positions) {
    const manager = (p.version === 3 ? networkById(chainId).v3 : networkById(chainId).v4)!;
    const ownerNow = await read(manager, nftAbi, 'ownerOf', [BigInt(p.id)]);
    if (typeof ownerNow !== 'string' || ownerNow.toLowerCase() !== account.toLowerCase()) throw new CollectError(`Position #${p.id} is not owned by the connected account.`);
    let liquidity: bigint, raw: [bigint, bigint];
    if (p.version === 3) {
      const state = await read(manager, v3Abi, 'positions', [BigInt(p.id)]);
      liquidity = state[7];
      if (state[2].toLowerCase() !== p.token0.address.toLowerCase() || state[3].toLowerCase() !== p.token1.address.toLowerCase() || state[4] !== p.fee || state[5] !== p.lower || state[6] !== p.upper) throw new CollectError('Position context changed. Refresh the portfolio.');
      raw = await read(manager, v3Abi, 'collect', [{ tokenId: BigInt(p.id), recipient: toRecipient, amount0Max: max128, amount1Max: max128 }]);
    } else {
      const [key, info] = await read(manager, v4Abi, 'getPoolAndPositionInfo', [BigInt(p.id)]);
      const ticks = decodeTicks(info);
      if (key.currency0.toLowerCase() !== p.token0.address.toLowerCase() || key.currency1.toLowerCase() !== p.token1.address.toLowerCase() || poolId(key).toLowerCase() !== p.pool?.toLowerCase() || ticks.lower !== p.lower || ticks.upper !== p.upper) throw new CollectError('Position pool or currencies changed. Refresh the portfolio.');
      liquidity = await read(manager, v4Abi, 'getPositionLiquidity', [BigInt(p.id)]);
      const view = networkById(chainId).stateView!;
      const slot = await read(view, stateAbi, 'getSlot0', [p.pool]);
      const state = await read(view, stateAbi, 'getPositionInfo', [p.pool, manager, p.lower, p.upper, toHex(BigInt(p.id), { size: 32 })]);
      const lo = await read(view, stateAbi, 'getTickInfo', [p.pool, p.lower]);
      const hi = await read(view, stateAbi, 'getTickInfo', [p.pool, p.upper]);
      const global = await read(view, stateAbi, 'getFeeGrowthGlobals', [p.pool]);
      if (state[0] !== liquidity) throw new CollectError('Position liquidity is inconsistent. Refresh and retry.');
      raw = [0, 1].map(i => unclaimedFee(global[i], lo[i + 2], hi[i + 2], state[i + 1], liquidity, slot[1], p.lower, p.upper)) as [bigint, bigint];
    }
    if (liquidity !== BigInt(p.liquidity)) throw new CollectError(`Position #${p.id} liquidity changed. Refresh before collecting.`);
    if (raw.every(n => n === 0n)) throw new CollectError(`Position #${p.id} has no current unclaimed fees. Refresh the portfolio.`);
    checked.push({ position: p, raw, liquidity }); assertCurrent();
  }
  for (const tx of transactions) {
    const request = { from: account, to: tx.to, data: tx.data, value: tx.value };
    await provider.request({ method: 'eth_call', params: [request, block] });
    assertCurrent();
    const gas = await provider.request({ method: 'eth_estimateGas', params: [request] });
    if (typeof gas !== 'string' || !/^0x[0-9a-f]+$/i.test(gas) || BigInt(gas) <= 0n) throw new CollectError('Gas estimate is unavailable.');
    tx.gas = gas as Hex; assertCurrent();
  }
  const gasPrice = BigInt(await provider.request({ method: 'eth_gasPrice' }) as string);
  let batch = false;
  if (transactions.length > 1) {
    try {
      const caps = await provider.request({ method: 'wallet_getCapabilities', params: [account, [toHex(chainId)]] }) as Record<string, { atomic?: { status?: string } }>;
      batch = (caps?.[toHex(chainId)] ?? caps?.['0x0'])?.atomic?.status === 'supported';
    } catch { /* Capability absence uses explicit sequential confirmation. */ }
  }
  await walletContext(provider, account, chainId, assertCurrent); assertCurrent();
  return { account, recipient: toRecipient, chainId, deadline, context, expires: now + 120_000, positions: checked, transactions, batch, block, gasPrice };
}
export function assertReview(review: Review, context: string, now = Date.now()) {
  if (review.context !== context || now >= review.expires) throw new CollectError('Review expired or changed. Simulate and review again.');
}
export async function sendCollect(provider: WalletProvider, review: Review, context: () => string, assertCurrent: () => void, onSubmission: (s: Submission) => void, useBatch = review.batch) {
  const guard = async () => { assertReview(review, context()); assertCurrent(); await walletContext(provider, review.account, review.chainId, assertCurrent); assertReview(review, context()); assertCurrent(); };
  const checkPositions = async (ids: string[]) => {
    for (const item of review.positions.filter(item => ids.includes(collectKey(item.position)))) {
      const p = item.position, manager = (p.version === 3 ? networkById(p.chainId).v3 : networkById(p.chainId).v4)!;
      const read = async (abi: typeof nftAbi | typeof v3Abi | typeof v4Abi, name: string) => {
        assertCurrent();
        const data = encodeFunctionData({ abi, functionName: name, args: [BigInt(p.id)] } as Parameters<typeof encodeFunctionData>[0]);
        const result = await provider.request({ method: 'eth_call', params: [{ from: review.account, to: manager, data }, 'latest'] });
        assertCurrent();
        return decodeFunctionResult({ abi, functionName: name, data: result as Hex } as Parameters<typeof decodeFunctionResult>[0]) as any;
      };
      const owner = await read(nftAbi, 'ownerOf');
      if (typeof owner !== 'string' || owner.toLowerCase() !== review.account.toLowerCase()) throw new CollectError(`Position #${p.id} ownership changed. Refresh and review again.`);
      const state = await read(p.version === 3 ? v3Abi : v4Abi, p.version === 3 ? 'positions' : 'getPositionLiquidity');
      if ((p.version === 3 ? state[7] : state) !== item.liquidity) throw new CollectError(`Position #${p.id} liquidity changed. Refresh and review again.`);
    }
    await guard();
  };
  await guard();
  if (useBatch && review.batch) {
    await checkPositions(review.transactions.flatMap(tx => tx.ids));
    let result: unknown;
    try { result = await provider.request({ method: 'wallet_sendCalls', params: [{ version: '2.0.0', from: review.account, chainId: toHex(review.chainId), atomicRequired: true, calls: review.transactions.map(({ to, data, value }) => ({ to, data, value })) }] }); }
    catch (error) { if ([-32601, 4200, 5700, 5760].includes((error as { code: number })?.code)) throw new BatchUnsupportedError('Your wallet cannot send both versions together. Review separate transactions to continue.'); if ((error as { code?: number })?.code !== 4001) onSubmission({ chainId: review.chainId, ids: review.transactions.flatMap(t => t.ids), version: 'v3 + v4', status: 'unknown', message: 'Wallet submission outcome is unknown. Check the wallet before retrying.' }); throw error; }
    const id = (result as { id?: unknown })?.id;
    if (typeof id !== 'string' || !/^0x[0-9a-f]+$/i.test(id)) { onSubmission({ chainId: review.chainId, ids: review.transactions.flatMap(t => t.ids), version: 'v3 + v4', status: 'unknown', message: 'Wallet returned no usable batch ID. Check the wallet before retrying.' }); return; }
    onSubmission({ chainId: review.chainId, ids: review.transactions.flatMap(t => t.ids), version: 'v3 + v4', batchId: id, status: 'sent' });
  } else {
    for (const tx of review.transactions) {
      await checkPositions(tx.ids);
      // Recheck the next version after the preceding wallet prompt, without replacing reviewed calldata.
      const request = { from: review.account, to: tx.to, data: tx.data, value: tx.value, gas: tx.gas, chainId: toHex(review.chainId) };
      await provider.request({ method: 'eth_call', params: [request, 'latest'] });
      assertCurrent();
      await provider.request({ method: 'eth_estimateGas', params: [request] }); await guard();
      let hash: unknown;
      try { hash = await provider.request({ method: 'eth_sendTransaction', params: [request] }); }
      catch (error) { if ((error as { code?: number })?.code !== 4001) onSubmission({ chainId: review.chainId, ids: tx.ids, version: `v${tx.version}`, status: 'unknown', message: 'Wallet submission outcome is unknown. Check the wallet before retrying.' }); throw error; }
      if (typeof hash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(hash)) { onSubmission({ chainId: review.chainId, ids: tx.ids, version: `v${tx.version}`, status: 'unknown', message: 'Wallet returned no usable hash. Check the wallet before retrying.' }); return; }
      onSubmission({ chainId: review.chainId, ids: tx.ids, version: `v${tx.version}`, hash: hash as Hex, status: 'sent' });
    }
  }
}
export async function reconcile(provider: WalletProvider, item: Submission, assertCurrent: () => void = () => {}): Promise<Submission> {
  if (item.status !== 'sent') return item;
  assertCurrent();
  const chain = await provider.request({ method: 'eth_chainId' });
  assertCurrent();
  if (BigInt(chain as string) !== BigInt(item.chainId)) throw new CollectError('Switch the wallet to the submission network to check confirmation.');
  if (item.hash) {
    const receipt = await provider.request({ method: 'eth_getTransactionReceipt', params: [item.hash] }) as { status?: string; transactionHash?: string } | null;
    assertCurrent();
    if (!receipt) return item;
    if (receipt.transactionHash?.toLowerCase() !== item.hash.toLowerCase() || !['0x0', '0x1'].includes(receipt.status ?? '')) throw new CollectError('Receipt unavailable or invalid. Check the wallet.');
    return { ...item, status: receipt.status === '0x1' ? 'confirmed' : 'failed' };
  }
  const status = await provider.request({ method: 'wallet_getCallsStatus', params: [item.batchId] }) as { status: number; chainId: string; receipts?: { status: string; transactionHash: Hex }[] };
  assertCurrent();
  if (BigInt(status.chainId) !== BigInt(item.chainId)) throw new CollectError('Wallet returned the wrong receipt network.');
  if (status.status >= 200 && status.status < 300 && status.receipts?.length && status.receipts.every(r => r.status === '0x1')) return { ...item, status: 'confirmed', hashes: status.receipts.map(r => r.transactionHash).filter(h => /^0x[0-9a-f]{64}$/i.test(h)) };
  if (status.status >= 400) return { ...item, status: 'failed', hashes: status.receipts?.map(r => r.transactionHash).filter(h => /^0x[0-9a-f]{64}$/i.test(h)), message: status.status >= 600 ? 'Batch partially failed. Refresh and review remaining fees before retrying.' : 'Batch failed. Refresh before retrying.' };
  return item;
}
export function feeTerms(item: ReviewedPosition): string { return item.raw.flatMap((n, i) => { const token = i ? item.position.token1 : item.position.token0; return n === 0n ? [] : [`${formatUnits(n, token.decimals!)} ${token.symbol}`]; }).join(' + '); }
export function explorerTx(chainId: number, hash: string): string | null {
  const hosts: Record<number, string> = { 1: 'etherscan.io', 8453: 'basescan.org', 42161: 'arbiscan.io', 10: 'optimistic.etherscan.io', 137: 'polygonscan.com', 56: 'bscscan.com', 43114: 'snowtrace.io', 130: 'uniscan.xyz', 42220: 'celoscan.io', 324: 'explorer.zksync.io' };
  return hosts[chainId] && /^0x[0-9a-f]{64}$/i.test(hash) ? `https://${hosts[chainId]}/tx/${hash}` : null;
}
