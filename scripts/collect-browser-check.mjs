import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const origin = new URL(process.env.POOLSER_QA_ORIGIN ?? 'http://127.0.0.1:5195');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Use a dedicated local fixture origin.');
const artifacts = process.env.POOLSER_QA_ARTIFACT_DIR ?? join(tmpdir(), 'poolser-collect-qa');
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.POOLSER_BROWSER_CHANNEL || undefined });
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await context.newPage(), errors = [], passed = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error' && !message.text().includes('404')) errors.push(message.text()); });
const button = name => page.getByRole('button', { name, exact: true });
const reviewPanel = () => page.getByRole('region', { name: 'Transaction review' });
const statusPanel = () => page.getByRole('region', { name: 'Collection status' });
async function fresh(query = '') {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(new URL(`/tests/collect.html?fresh&${query}`, origin).href);
  await button('Collect all').waitFor();
}
async function configure(options) { await page.evaluate(options => Object.assign(window.collectQA.options, options), options); }
async function external(method, value) { await page.evaluate(({ method, value }) => window.collectQA[method](value), { method, value }); }
async function open() { await button('Collect all').click(); }
async function review() {
  await page.getByRole('button', { name: /^(Connect wallet & review|Review fees|Review separate transactions|Retry connection & review|Review again)$/ }).click();
  await reviewPanel().waitFor();
  assert.equal(await button('Confirm in wallet').isEnabled(), true);
}
async function noSigning() { assert.equal(await page.evaluate(() => window.collectQA.sends()), 0); }
async function capture(name) { await page.screenshot({ path: join(artifacts, `${name}.png`) }); }
async function noOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(await page.locator('dialog').evaluate(d => d.scrollWidth > d.clientWidth), false);
}
try {
  await fresh(); await open();
  assert.equal(await page.getByRole('combobox', { name: 'Network', exact: true }).count(), 0);
  assert.equal(await button('Confirm in wallet').count(), 0);
  assert.equal(await page.getByRole('checkbox', { name: /separate wallet/ }).count(), 0);
  await noSigning(); await capture('collect-selection-desktop'); await review();
  assert.equal(await page.getByRole('textbox', { name: 'Recipient', exact: true }).count(), 0);
  assert.equal(await page.getByRole('region', { name: 'Wallet connection' }).getByRole('button').count(), 0);
  assert.match(await reviewPanel().innerText(), /✓ Wallet connected/);
  assert.match(await reviewPanel().innerText(), /0x0000000000000000000000000000000000001234/);
  assert.equal(await button('Review fees').count(), 0);
  assert.equal(await button('Back').count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Review collection');
  assert.equal(await reviewPanel().getByText('0.0001 ETH', { exact: true }).count(), 2);
  await reviewPanel().getByText('Transaction details', { exact: true }).click();
  assert.match(await reviewPanel().innerText(), /22000000/);
  await reviewPanel().getByText('Transaction details', { exact: true }).click();
  await noSigning(); await noOverflow(); await capture('collect-review-desktop');
  passed.push('one explicit connect/review action, separate review screen, one signing action, title focus and full connection/recipient/destinations');

  await button('Back').click();
  assert.equal(await button('Confirm in wallet').count(), 0);
  await page.getByRole('textbox', { name: 'Recipient', exact: true }).fill('0x0000000000000000000000000000000000009999');
  await review(); assert.match(await reviewPanel().innerText(), /0x0000000000000000000000000000000000009999/);
  assert.equal(await page.evaluate(() => window.collectQA.calls.filter(c => c.method === 'eth_requestAccounts').length), 1);
  await button('Back').click();
  await page.getByRole('checkbox', { name: 'USDC/WETH · v3 · #1', exact: true }).uncheck();
  await review(); assert.doesNotMatch(await reviewPanel().innerText(), /Transaction 1 · v3/); await noSigning();
  passed.push('Back edits recipient/selection, requires new simulation and reuses verified connection without another connection prompt');

  await external('account', '0x0000000000000000000000000000000000009999');
  await page.getByRole('textbox', { name: 'Recipient', exact: true }).waitFor();
  assert.equal(await button('Confirm in wallet').count(), 0);
  await button('Connect wallet & review').click();
  await page.getByText('Choose the position owner account in your wallet, then retry the connection.', { exact: true }).waitFor();
  assert.match(await page.getByRole('region', { name: 'Wallet connection' }).innerText(), /0000009999/);
  await external('account', '0x0000000000000000000000000000000000001234'); await review();
  await external('chain', '0x2105');
  await page.getByRole('textbox', { name: 'Recipient', exact: true }).waitFor(); await review();
  await external('account', '');
  await page.getByRole('textbox', { name: 'Recipient', exact: true }).waitFor(); await noSigning();
  passed.push('account/network/disconnect events return to selection, hide signing and recover through the same primary action');

  await fresh(); await configure({ failSimulation: true }); await open(); await button('Connect wallet & review').click();
  await page.getByText('Wallet or simulation could not complete the request.', { exact: false }).waitFor();
  assert.equal(await button('Confirm in wallet').count(), 0); await noSigning();
  await configure({ failSimulation: false }); await review();
  await button('Cancel').click();
  assert.equal(await button('Collect all').evaluate(e => e === document.activeElement), true);
  passed.push('simulation failure exposes no signing action; retry rechecks; Cancel returns focus to the opener');

  await fresh(); await configure({ failEstimate: true }); await open(); await button('Connect wallet & review').click();
  await page.getByText('Wallet or simulation could not complete the request.', { exact: false }).waitFor(); await noSigning();
  await fresh('missing'); await open(); assert.match(await page.getByRole('dialog').innerText(), /No browser wallet found/);
  assert.equal(await button('Connect wallet & review').count(), 0);
  await fresh(); await configure({ rejectSwitch: true }); await external('chain', '0x2105'); await open(); await button('Connect wallet & review').click();
  await page.getByText('Request rejected in the wallet.', { exact: false }).waitFor();
  assert.equal(await button('Retry connection & review').count(), 1); await noSigning();
  passed.push('estimate failure, missing provider and declined network switch show truthful recovery without dead signing buttons');

  await fresh(); await open();
  await page.getByRole('textbox', { name: 'Recipient', exact: true }).fill('bad recipient');
  await button('Connect wallet & review').click(); await page.getByText('Enter a valid recipient address.', { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => window.collectQA.calls.filter(c => c.method === 'eth_requestAccounts').length), 0);
  await noSigning();
  passed.push('invalid recipient is explained before any connection prompt');

  await fresh('multi'); await open();
  await page.getByRole('combobox', { name: 'Network', exact: true }).selectOption('8453'); await review();
  assert.match(await reviewPanel().innerText(), /Base · chain 8453/); await noSigning();
  passed.push('choose network before connecting; one action switches and reviews only that network');

  await fresh(); await configure({ rejectVersion: 2 }); await open(); await review(); await button('Confirm in wallet').click();
  await statusPanel().waitFor(); assert.match(await statusPanel().innerText(), /Sent · confirmation pending/);
  assert.equal(await button('Confirm in wallet').count(), 0); assert.equal(await page.getByRole('textbox').count(), 0);
  assert.equal(await button('Review remaining positions').count(), 1);
  await capture('collect-status-pending');
  await configure({ receipt: 'success' });
  await statusPanel().getByText('Confirmed', { exact: true }).waitFor({ timeout: 12000 });
  await page.getByText('Refresh reconciliations: 1', { exact: true }).waitFor();
  await button('Review remaining positions').click(); await review();
  assert.doesNotMatch(await reviewPanel().innerText(), /Transaction 1 · v3/);
  await configure({ receipt: 'failed' }); await button('Confirm in wallet').click();
  await statusPanel().getByText('Failed', { exact: true }).waitFor({ timeout: 12000 });
  await page.getByText('Refresh reconciliations: 2', { exact: true }).waitFor();
  await capture('collect-status-partial');
  await button('Close').click(); await page.reload(); await button('Collection status (2)').click();
  assert.match(await statusPanel().innerText(), /Confirmed/); assert.match(await statusPanel().innerText(), /Failed/);
  assert.equal(await page.getByRole('textbox').count(), 0);
  passed.push('partial rejection preserves first hash, automatic receipts refresh portfolio, remaining-version retry, failure and status-only reload');

  await fresh(); await configure({ rejectVersion: 2 }); await open(); await review();
  await page.evaluate(() => {
    const original = window.ethereum.request;
    let held = false;
    window.ethereum.request = async args => {
      if (args.method === 'eth_getTransactionReceipt' && !held) {
        held = true;
        return new Promise(resolve => { window.releaseReceipt = () => resolve({ status: '0x1', transactionHash: args.params[0] }); });
      }
      return original(args);
    };
  });
  await button('Confirm in wallet').click(); await statusPanel().waitFor();
  await page.waitForFunction(() => !!window.releaseReceipt, null, { timeout: 12000 });
  await button('Review remaining positions').click(); await review(); await button('Confirm in wallet').click();
  await statusPanel().waitFor(); await page.evaluate(() => window.releaseReceipt());
  assert.equal(await statusPanel().getByRole('link').count(), 2);
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('poolser:collect:0x0000000000000000000000000000000000001234')).length), 2);
  passed.push('a delayed receipt from the previous status page cannot overwrite a later version submission');

  await fresh(); await open(); await review(); await button('Confirm in wallet').click(); await statusPanel().waitFor();
  await external('chain', '0x2105');
  await page.getByText('Switch your wallet to Ethereum to check its transactions.', { exact: true }).waitFor({ timeout: 12000 });
  assert.doesNotMatch(await page.getByRole('dialog').innerText(), /Connect again to review/);
  await external('chain', '0x1'); await configure({ receipt: 'success' }); await button('Retry status check').click();
  await statusPanel().getByText('Confirmed', { exact: true }).first().waitFor();
  assert.equal(await button('Retry status check').count(), 0);
  await button('Close').click();
  const receiptCalls = await page.evaluate(() => window.collectQA.calls.filter(c => c.method === 'eth_getTransactionReceipt').length);
  await page.waitForTimeout(5200);
  assert.equal(await page.evaluate(() => window.collectQA.calls.filter(c => c.method === 'eth_getTransactionReceipt').length), receiptCalls);
  passed.push('wrong-network status offers a contextual retry, recovery confirms automatically and closing stops receipt polling');

  await fresh(); await open(); await review(); await button('Confirm in wallet').click(); await statusPanel().waitFor();
  await page.waitForFunction(() => window.collectQA.calls.some(c => c.method === 'eth_getTransactionReceipt'));
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  const hiddenCalls = await page.evaluate(() => window.collectQA.calls.filter(c => c.method === 'eth_getTransactionReceipt').length);
  await page.waitForTimeout(5200);
  assert.equal(await page.evaluate(() => window.collectQA.calls.filter(c => c.method === 'eth_getTransactionReceipt').length), hiddenCalls);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForFunction(previous => window.collectQA.calls.filter(c => c.method === 'eth_getTransactionReceipt').length > previous, hiddenCalls);
  await button('Close').click();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'portfolio');
  const closedCalls = await page.evaluate(() => window.collectQA.calls.filter(c => c.method === 'eth_getTransactionReceipt').length);
  await page.waitForTimeout(5200);
  assert.equal(await page.evaluate(() => window.collectQA.calls.filter(c => c.method === 'eth_getTransactionReceipt').length), closedCalls);
  passed.push('pending receipt polling pauses under a visibility double, resumes on visible and stops after closing the status dialog');

  await fresh(); await configure({ receipt: 'success' }); await open(); await review(); await button('Confirm in wallet').click();
  await statusPanel().getByText('Confirmed', { exact: true }).nth(1).waitFor({ timeout: 12000 });
  await button('Close').click(); await configure({ rejectVersion: 3 }); await open(); await review(); await button('Confirm in wallet').click();
  await page.getByText('Request rejected in the wallet.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('dialog').getByRole('checkbox', { checked: true }).count(), 2);
  assert.equal(await statusPanel().count(), 0); await review();
  assert.equal(await page.evaluate(() => window.collectQA.sends()), 3);
  passed.push('a declined later collection keeps its selection even when older confirmed journal records contain the same positions');

  await fresh(); await configure({ batch: true, unsupportedSend: true }); await open(); await review();
  assert.match(await reviewPanel().innerText(), /confirming both versions together/);
  await button('Confirm in wallet').click(); await button('Review separate transactions').waitFor(); await noSigning();
  assert.equal(await statusPanel().count(), 0); await review();
  assert.match(await reviewPanel().innerText(), /2 wallet transactions/);
  await button('Confirm in wallet').click(); await statusPanel().waitFor();
  assert.equal(await statusPanel().getByRole('link').count(), 2);
  passed.push('unsupported batch returns an explicit review-separate-transactions action, without a technical checkbox or automatic resend');

  await fresh(); await configure({ batch: true, receipt: 'failed' }); await open(); await review(); await button('Confirm in wallet').click();
  await page.getByText('Batch partially failed.', { exact: false }).waitFor({ timeout: 12000 });
  assert.equal(await statusPanel().getByRole('link').count(), 1);
  passed.push('automatic batch receipt shows partial failure and returned hash');

  await fresh(); await configure({ ambiguous: true }); await open(); await review(); await button('Confirm in wallet').click();
  await statusPanel().waitFor(); assert.match(await statusPanel().innerText(), /Submission unknown/);
  assert.equal(await button('Confirm cancellation').count(), 0);
  await statusPanel().getByText('Cancelled or not sent?', { exact: true }).click();
  page.once('dialog', dialog => dialog.accept()); await button('Confirm cancellation').click();
  await statusPanel().getByText('Failed', { exact: true }).waitFor(); assert.equal(await button('Review remaining positions').count(), 1);
  passed.push('unknown submissions block duplicate retry; cancellation recovery is inside an explicit troubleshooting disclosure');

  await fresh(); await open(); await review();
  await page.evaluate(() => {
    const original = window.ethereum.request;
    window.sendCount = 0;
    window.ethereum.request = async args => {
      if (args.method === 'eth_sendTransaction') { window.sendCount++; return new Promise(resolve => { window.releaseSend = () => resolve(`0x${'a'.repeat(64)}`); }); }
      return original(args);
    };
  });
  await button('Confirm in wallet').click(); await page.waitForFunction(() => !!window.releaseSend);
  await button('Cancel').click(); await page.evaluate(() => window.releaseSend());
  await button('Collection status (1)').click(); assert.equal(await page.evaluate(() => window.sendCount), 1);
  assert.equal(await statusPanel().getByRole('link').count(), 1);
  passed.push('closing during wallet prompt preserves returned hash and stops the next version');

  await fresh(); await button('Collect').last().click();
  assert.equal(await page.getByRole('dialog').getByRole('checkbox').count(), 0);
  await review(); assert.match(await reviewPanel().innerText(), /Transaction 1 · v4/);
  await button('Change snapshot').dispatchEvent('click');
  await page.getByRole('textbox', { name: 'Recipient', exact: true }).waitFor(); await noSigning();
  passed.push('single-card collection has no disabled selection checkbox; snapshot changes invalidate review');

  await fresh(); await page.getByText('Filter', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Version', exact: true }).selectOption('3');
  await open(); assert.equal(await page.getByRole('dialog').getByRole('checkbox').count(), 2);
  await button('Cancel').click(); await page.getByText('Position actions', { exact: true }).click(); await button('Hide Position').click();
  assert.equal(await button('Collect all').count(), 0);
  passed.push('Collect all includes display-filtered positions and excludes hidden positions');

  for (const variant of ['', 'dark&large']) {
    await fresh(variant); await page.setViewportSize({ width: 390, height: 844 }); await open(); await noOverflow();
    await capture(variant ? 'collect-selection-dark-large-mobile' : 'collect-selection-mobile');
    await review(); await noOverflow(); await capture(variant ? 'collect-review-dark-large-mobile' : 'collect-review-mobile');
    for (const code of await reviewPanel().locator('code').all()) assert.equal(await code.evaluate(e => getComputedStyle(e).userSelect), 'text');
    await button('Confirm in wallet').scrollIntoViewIfNeeded(); await capture(variant ? 'collect-actions-dark-large-mobile' : 'collect-actions-mobile');
    const controls = page.getByRole('dialog').locator('button:enabled'); await controls.last().focus();
    await page.keyboard.press('Tab'); assert.equal(await controls.first().evaluate(e => e === document.activeElement), true);
    await page.keyboard.press('Shift+Tab'); assert.equal(await controls.last().evaluate(e => e === document.activeElement), true);
    await page.keyboard.press('Escape'); assert.equal(await page.getByRole('dialog').count(), 0);
  }
  passed.push('390px light/dark 200% text selection/review/actions, full selectable addresses, no horizontal clipping and keyboard containment');

  await fresh(); await open(); await review(); await page.clock.install(); await page.clock.fastForward(120001);
  await button('Review again').waitFor(); assert.equal(await button('Confirm in wallet').count(), 0); await noSigning();
  await review(); await noSigning(); await page.clock.resume();
  passed.push('expiry replaces signing with Review again, which rebuilds the review without sending');

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed, errors, artifacts }, null, 2));
} catch (error) {
  await capture('failure').catch(() => {});
  throw error;
} finally { await browser.close(); }
