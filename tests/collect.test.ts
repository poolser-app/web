import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeAbiParameters, decodeFunctionData, encodeFunctionData, parseAbi, parseAbiParameters, zeroAddress } from 'viem';
import { assertReview, buildCollect, canCollect, feeTerms, prepareCollect, reconcile, safeWalletError, sendCollect } from '../src/collect.ts';
import type { Submission } from '../src/collect.ts';
import { v3Abi } from '../src/contracts.ts';
import { collectFixture } from './collect-fixtures.ts';
import { wallet } from './fixtures.ts';
const manager = parseAbi(['function modifyLiquidities(bytes,uint256) payable', 'function multicall(bytes[]) payable returns (bytes[])']);
const expiry = 1800000000000;
async function prepared(batch = false) { const f = await collectFixture(); f.options.batch = batch; const review = await prepareCollect(f.provider, f.snapshot.positions, wallet, wallet, 'context', () => {}); return { ...f, review }; }

test('native v3 calldata uses full uint128 maxima; one transaction per version and multicall order', async () => {
  const f = await collectFixture(), p = f.snapshot.positions.find(p => p.version === 3)!;
  const [single] = buildCollect([p], wallet, 1n);
  assert.equal(single.data, encodeFunctionData({ abi: v3Abi, functionName: 'collect', args: [{ tokenId: 1n, recipient: wallet, amount0Max: (1n << 128n) - 1n, amount1Max: (1n << 128n) - 1n }] }));
  const txs = buildCollect([...f.snapshot.positions, { ...p, id: '2' }], wallet, 1n);
  assert.deepEqual(txs.map(t => t.version), [3, 4]);
  assert.equal(decodeFunctionData({ abi: manager, data: txs[0].data }).functionName, 'multicall');
});
test('native v4 single TAKE_PAIR and batch DECREASE_BY_ZERO/unique TAKE preserve native currency, recipient and deadline', async () => {
  const f = await collectFixture(), p = f.snapshot.positions.find(p => p.version === 4)!;
  for (const single of [true, false]) {
    const [tx] = buildCollect([p], wallet, 1200n, single);
    const parsed = decodeFunctionData({ abi: manager, data: tx.data });
    assert.equal(parsed.args![1], 1200n);
    const [actions, params] = decodeAbiParameters(parseAbiParameters('bytes,bytes[]'), parsed.args![0] as `0x${string}`);
    if (single) assert.equal((tx.data.length - 2) / 2, 4 + 3 * 32 + 18 * 32);
    assert.equal(actions, single ? '0x0111' : '0x010e0e');
    assert.deepEqual(decodeAbiParameters(parseAbiParameters('uint256,uint256,uint128,uint128,bytes'), params[0]), [1n, 0n, 0n, 0n, '0x']);
    assert.equal(decodeAbiParameters(parseAbiParameters(single ? 'address,address,address' : 'address,address,uint256'), params[1])[0], zeroAddress);
  }
  const [tx] = buildCollect([p, { ...p, id: '2' }], wallet, 1200n);
  const parsed = decodeFunctionData({ abi: manager, data: tx.data });
  assert.equal(decodeAbiParameters(parseAbiParameters('bytes,bytes[]'), parsed.args![0] as `0x${string}`)[0], '0x01010e0e');
  const [threeCurrencies] = buildCollect([p, { ...p, id: '2', token1: { ...p.token1, address: '0x0000000000000000000000000000000000000033' } }], wallet, 1200n);
  assert.equal((threeCurrencies.data.length - 2) / 2, 4 + 3 * 32 + 36 * 32);
});
test('unknown, zero, unread, negative, invalid recipient, duplicate selection and mixed chains fail closed', async () => {
  const { snapshot } = await collectFixture(), p = snapshot.positions[0];
  for (const bad of [{ ...p, fees0: null }, { ...p, fees0: 0, fees1: 0 }, { ...p, errors: ['read failed'] }, { ...p, fees0: -1 }, { ...p, id: 'unread-1' }, { ...p, id: '01' }, { ...p, chainId: -1 }, { ...p, token0: { ...p.token0, decimals: 256 } }]) assert.equal(canCollect(bad), false);
  for (const recipient of ['bad', zeroAddress]) assert.throws(() => buildCollect([p], recipient, 1n));
  for (const reserved of ['0x0000000000000000000000000000000000000001', '0x0000000000000000000000000000000000000002']) assert.throws(() => buildCollect(snapshot.positions, reserved, 1n), /reserved v4/);
  assert.throws(() => buildCollect([p, p], wallet, 1n));
  assert.throws(() => buildCollect([p, { ...p, chainId: 8453 }], wallet, 1n));
});
test('review reads current raw fees/liquidity, pins simulation to block, estimates both versions before signing', async () => {
  const { review, calls, sends } = await prepared();
  assert.equal(review.transactions.length, 2); assert.equal(review.batch, false); assert.equal(sends(), 0);
  assert.ok(review.positions.every(p => p.raw.some(n => n > 0n)));
  assert.match(feeTerms(review.positions[0]), /USDC/);
  assert.equal(calls.filter(c => c.method === 'eth_estimateGas').length, 2);
  assert.ok(calls.filter(c => c.method === 'eth_call').every(c => c.params![1] === review.block));
});
for (const failure of ['failSimulation', 'failEstimate'] as const) test(`${failure} prevents any wallet signature`, async () => {
  const f = await collectFixture(); f.options[failure] = true;
  await assert.rejects(prepareCollect(f.provider, f.snapshot.positions, wallet, wallet, 'c', () => {})); assert.equal(f.sends(), 0);
});
test('ownership/account/network mismatch and disconnect reject before signing', async () => {
  const f = await collectFixture();
  f.account('0x0000000000000000000000000000000000009999');
  await assert.rejects(prepareCollect(f.provider, f.snapshot.positions, wallet, wallet, 'c', () => {}), /account/);
  f.account(wallet); f.chain('0x2105');
  await assert.rejects(prepareCollect(f.provider, f.snapshot.positions, wallet, wallet, 'c', () => {}), /network/);
  f.chain('0x1'); f.account('');
  await assert.rejects(prepareCollect(f.provider, f.snapshot.positions, wallet, wallet, 'c', () => {}), /account/);
  const other = '0x0000000000000000000000000000000000009999'; f.account(other);
  await assert.rejects(prepareCollect(f.provider, f.snapshot.positions, other, wallet, 'c', () => {}), /not owned/);
});
test('changed current liquidity and zero current fees reject even when displayed fees were positive', async () => {
  const f = await collectFixture();
  await assert.rejects(prepareCollect(f.provider, [{ ...f.snapshot.positions[0], liquidity: '2' }], wallet, wallet, 'c', () => {}), /liquidity changed/);
  const original = f.provider.request;
  f.provider.request = args => args.method === 'eth_call' && (args.params![0] as { data: string }).data.startsWith('0xfc6f7865') ? Promise.resolve(`0x${'0'.repeat(128)}`) : original(args);
  await assert.rejects(prepareCollect(f.provider, [f.snapshot.positions[0]], wallet, wallet, 'c', () => {}), /no current/);
});
test('changed review context prevents signatures', async () => {
  const f = await prepared();
  const results: Submission[] = [];
  await assert.rejects(sendCollect(f.provider, f.review, () => 'changed selection/recipient', () => {}, s => results.push(s)), /Review expired or changed/);
  assert.equal(f.sends(), 0);
});
test('expiry is enforced at exact boundary and checked again after awaited wallet context', async () => {
  const f = await prepared();
  const review = { ...f.review, expires: expiry };
  assert.doesNotThrow(() => assertReview(review, 'context', expiry - 1)); assert.throws(() => assertReview(review, 'context', expiry));
  review.expires = 0; await assert.rejects(sendCollect(f.provider, review, () => 'context', () => {}, () => {})); assert.equal(f.sends(), 0);
});
test('sequential fallback records sent first version if second wallet prompt is rejected; retry is reviewed separately', async () => {
  const f = await prepared(); f.options.rejectVersion = 2; const results: Submission[] = [];
  await assert.rejects(sendCollect(f.provider, f.review, () => 'context', () => {}, s => results.push(s)));
  assert.equal(results.length, 1); assert.equal(results[0].status, 'sent'); assert.equal(results[0].version, 'v3');
  assert.equal((await reconcile(f.provider, results[0])).status, 'sent');
  f.options.receipt = 'success'; assert.equal((await reconcile(f.provider, results[0])).status, 'confirmed');
  f.options.receipt = 'failed'; assert.equal((await reconcile(f.provider, results[0])).status, 'failed');
});
test('account/network change between version prompts stops the remaining version but preserves first hash', async () => {
  const f = await prepared(), results: Submission[] = [];
  await assert.rejects(sendCollect(f.provider, f.review, () => 'context', () => {}, s => { results.push(s); f.chain('0x2105'); }));
  assert.equal(f.sends(), 1); assert.equal(results.length, 1);
});
test('EIP-5792 only with proven capability; unsupported send does not silently resubmit', async () => {
  const f = await prepared(true), results: Submission[] = [];
  assert.equal(f.review.batch, true); f.options.unsupportedSend = true;
  await assert.rejects(sendCollect(f.provider, f.review, () => 'context', () => {}, s => results.push(s)), /separate transactions/);
  assert.equal(f.sends(), 0); assert.equal(results.length, 0);
  await sendCollect(f.provider, f.review, () => 'context', () => {}, s => results.push(s), false);
  assert.equal(results.length, 2);
});
test('batch pending, successful receipt hashes, partial failure and wrong chain stay distinct', async () => {
  const f = await prepared(true), results: Submission[] = [];
  await sendCollect(f.provider, f.review, () => 'context', () => {}, s => results.push(s)); assert.equal(results.length, 1);
  assert.equal((await reconcile(f.provider, results[0])).status, 'sent');
  f.options.receipt = 'success'; assert.equal((await reconcile(f.provider, results[0])).hashes?.length, 1);
  f.options.receipt = 'failed'; const result = await reconcile(f.provider, results[0]); assert.equal(result.status, 'failed'); assert.match(result.message!, /partially/);
  f.chain('0x2105'); await assert.rejects(reconcile(f.provider, results[0]), /submission network/);
});
test('ambiguous send is recorded as unknown, no automatic retry; provider errors are sanitized', async () => {
  const f = await prepared(); f.options.ambiguous = true; const results: Submission[] = [];
  await assert.rejects(sendCollect(f.provider, f.review, () => 'context', () => {}, s => results.push(s)));
  assert.equal(results[0].status, 'unknown'); assert.equal(f.sends(), 1);
  assert.ok(!safeWalletError(new Error('https://secret.invalid/key')).includes('secret'));
});

test('ownership transfer after review is rechecked before wallet signing even if approval permits simulation', async () => {
  const f = await prepared(), original = f.provider.request;
  f.provider.request = async args => {
    if (args.method === 'eth_call' && (args.params![0] as { data: string }).data.startsWith('0x6352211e')) return `0x${'0'.repeat(60)}9999`;
    return original(args);
  };
  await assert.rejects(sendCollect(f.provider, f.review, () => 'context', () => {}, () => {}), /ownership changed/); assert.equal(f.sends(), 0);
});
test('in-flight review invalidation is checked after asynchronous wallet reads', async () => {
  const f = await prepared(), original = f.provider.request;
  let current = true;
  f.provider.request = async args => { const result = await original(args); if (args.method === 'eth_chainId') current = false; return result; };
  await assert.rejects(sendCollect(f.provider, f.review, () => 'context', () => { if (!current) throw new Error('invalidated'); }, () => {})); assert.equal(f.sends(), 0);
});

test('review omits zero token terms and preserves exact positive dust', async () => {
  const f = await prepared();
  const item = f.review.positions.find(item => item.position.version === 3)!;
  assert.equal(feeTerms({ ...item, raw: [1000000n, 0n] }), '1 USDC');
  assert.equal(feeTerms({ ...item, raw: [0n, 1n] }), '0.000000000000000001 WETH');
});

test('closing a status check while the chain read is pending prevents the receipt request', async () => {
  const f = await prepared(), results: Submission[] = [];
  await sendCollect(f.provider, f.review, () => 'context', () => {}, s => results.push(s));
  const original = f.provider.request;
  let active = true;
  f.provider.request = async args => { const result = await original(args); if (args.method === 'eth_chainId') active = false; return result; };
  const before = f.calls.filter(c => c.method === 'eth_getTransactionReceipt').length;
  await assert.rejects(reconcile(f.provider, results[0], () => { if (!active) throw new Error('closed'); }), /closed/);
  assert.equal(f.calls.filter(c => c.method === 'eth_getTransactionReceipt').length, before);
});
