// Release acceptance sweep over the development fixtures: layout, accessibility basics and errors
// across viewports, appearances and enlarged text. Fictional data only; needs `npm run dev`.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as playwright from 'playwright';

const origin = new URL(process.env.POOLSER_QA_ORIGIN ?? 'http://127.0.0.1:5195');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Use a dedicated local fixture origin.');
const engine = process.env.POOLSER_BROWSER ?? 'chromium';
assert.ok(['chromium', 'firefox', 'webkit'].includes(engine), 'POOLSER_BROWSER must be chromium, firefox or webkit.');
const artifacts = process.env.POOLSER_QA_ARTIFACT_DIR ?? join(tmpdir(), 'poolser-acceptance-qa', engine);
const only = process.env.POOLSER_QA_ONLY?.split(',');
await mkdir(artifacts, { recursive: true });

const click = name => async page => { await page.getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(1500); };
const settle = ms => async page => { await page.waitForTimeout(ms); };
const scenarios = [
  { name: 'demo', issues: '#8 #9 #3 #4 #10', path: '/', setup: async page => { await page.getByRole('button', { name: 'Use demo data', exact: true }).click(); await page.waitForTimeout(2500); } },
  { name: 'presentation', issues: '#8', path: '/tests/presentation.html', setup: settle(1500) },
  { name: 'refresh', issues: '#2 #11', path: '/tests/refresh.html', setup: click('Reset fictional setup') },
  { name: 'refresh-unavailable', issues: '#2 #11', path: '/tests/refresh.html', setup: click('Reset with unavailable RPC') },
  { name: 'wallets', issues: '#3', path: '/tests/wallets.html', setup: click('Reset two fictional wallets') },
  { name: 'details', issues: '#9', path: '/tests/details.html', setup: settle(1500) },
  ...['syncing', 'unknown', 'unpriced', 'zero', 'young', 'gaps'].map(state => ({ name: `history-${state}`, issues: '#4', path: `/tests/history.html?state=${state}`, setup: settle(1500) })),
  ...['complete', 'unknown', 'syncing', 'paused'].map(state => ({ name: `motion-${state}`, issues: '#10', path: `/tests/motion.html?level=.5&state=${state}`, setup: settle(2200) })),
  { name: 'operations', issues: '#11', path: '/tests/operations.html?fresh&history', setup: settle(2500) },
  ...['quota', 'unavailable', 'corrupt'].map(storage => ({ name: `operations-storage-${storage}`, issues: '#11 #3', path: `/tests/operations.html?fresh&storage=${storage}`, setup: settle(2500) })),
  { name: 'collect', issues: '#5', path: '/tests/collect.html?fresh', setup: async page => { await page.getByRole('button', { name: 'Collect all', exact: true }).click(); await page.waitForTimeout(800); } },
].filter(s => !only || only.includes(s.name));

const viewports = [{ name: '320', width: 320, height: 640 }, { name: '390', width: 390, height: 844 }, { name: '1280', width: 1280, height: 900 }];
const variants = [];
for (const viewport of viewports) for (const scheme of ['light', 'dark']) variants.push({ viewport, scheme, large: false });
variants.push({ viewport: viewports[0], scheme: 'dark', large: true }, { viewport: viewports[2], scheme: 'light', large: true });

// Runs in the page. Approximates accessible names and composited text contrast; gradients and images are reported as unknown.
function audit() {
  const visible = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05; };
  const text = el => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const name = el => {
    const by = el.getAttribute('aria-labelledby');
    if (by) return by.split(/\s+/).map(id => text(document.getElementById(id))).join(' ').trim();
    if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').trim();
    if (el.labels?.length) return [...el.labels].map(text).join(' ').trim();
    if (el.matches('input[type=button],input[type=submit]')) return el.value;
    const own = text(el) || [...el.querySelectorAll('img[alt],svg[aria-label]')].map(i => i.getAttribute('alt') ?? i.getAttribute('aria-label')).join(' ').trim();
    return own || el.getAttribute('title') || el.getAttribute('placeholder') || '';
  };
  const describe = el => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
  const rgba = value => { const m = value.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [r, g, b, a]; };
  const lum = ([r, g, b]) => { const c = [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
  const blend = (top, bottom) => { const a = top[3]; return [0, 1, 2].map(i => top[i] * a + bottom[i] * (1 - a)).concat(1); };
  function background(el) {
    const layers = [];
    for (let node = el; node; node = node.parentElement) {
      const s = getComputedStyle(node);
      if (s.backgroundImage !== 'none') return null;
      const c = rgba(s.backgroundColor); if (c && c[3] > 0) layers.push(c);
      if (c && c[3] >= 1) break;
    }
    let base = getComputedStyle(document.documentElement).colorScheme.includes('dark') && !layers.length ? [0, 0, 0, 1] : [255, 255, 255, 1];
    for (const layer of layers.reverse()) base = blend(layer, base);
    return base;
  }
  const result = { overflow: [], unnamed: [], noAlt: [], duplicateIds: [], contrast: [], unknownContrast: 0, smallTargets: [] };
  const doc = document.documentElement;
  if (doc.scrollWidth > innerWidth + 1) result.overflow = [...document.querySelectorAll('body *')].filter(el => visible(el) && el.getBoundingClientRect().right > innerWidth + 1 && !el.closest('[data-qa-scroll],pre,.table-scroll') && getComputedStyle(el.parentElement).overflowX !== 'auto').slice(0, 6).map(el => `${describe(el)} right=${Math.round(el.getBoundingClientRect().right)}`);
  const interactive = [...document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button],[role=checkbox],[role=tab],[role=switch],[role=menuitem]')].filter(visible);
  for (const el of interactive) {
    if (!name(el)) result.unnamed.push(describe(el));
    const r = el.getBoundingClientRect();
    if (!el.matches('a') && (r.width < 24 || r.height < 24) && !el.closest('p,li')) result.smallTargets.push(`${describe(el)} ${Math.round(r.width)}x${Math.round(r.height)} "${name(el).slice(0, 30)}"`);
  }
  result.noAlt = [...document.querySelectorAll('img:not([alt])')].filter(visible).map(i => i.getAttribute('src')?.slice(0, 60));
  const ids = new Map(); for (const el of document.querySelectorAll('[id]')) ids.set(el.id, (ids.get(el.id) ?? 0) + 1);
  result.duplicateIds = [...ids].filter(([, n]) => n > 1).map(([id]) => id);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let node; (node = walker.nextNode());) {
    const el = node.parentElement;
    if (!el || seen.has(el) || !node.textContent.trim() || !visible(el) || el.closest('[aria-hidden=true],svg,option,script,style')) continue;
    seen.add(el);
    const s = getComputedStyle(el), fg = rgba(s.color), bg = background(el);
    if (!fg || !bg) { result.unknownContrast++; continue; }
    const effective = blend([...fg.slice(0, 3), fg[3] * Number(s.opacity)], bg);
    const [a, b] = [lum(effective), lum(bg)];
    const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    const size = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700;
    const required = el.closest(':disabled,[aria-disabled=true]') ? 0 : size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    if (ratio < required) result.contrast.push(`${ratio.toFixed(2)}<${required} ${describe(el)} "${text(el).slice(0, 40)}"`);
  }
  return result;
}

const browser = await playwright[engine].launch({ headless: true, channel: process.env.POOLSER_BROWSER_CHANNEL || undefined });
const version = browser.version();
const report = [];
let problems = 0;
try {
  for (const scenario of scenarios) for (const variant of variants) {
    const label = `${scenario.name} ${variant.viewport.name}${variant.scheme === 'dark' ? ' dark' : ''}${variant.large ? ' 200%' : ''}`;
    const context = await browser.newContext({ viewport: { width: variant.viewport.width, height: variant.viewport.height }, colorScheme: variant.scheme, reducedMotion: 'no-preference' });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Failed requests are recorded with their URL. Fixture pages have no favicon, and fictional tokens have no public
    // artwork: the app caches that 404 and shows its fallback glyph, so neither is an application fault.
    page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text()); });
    const artwork = ['token-icons.llamao.fi', 'icons.llamao.fi', 'coin-images.coingecko.com'];
    page.on('response', response => { const url = new URL(response.url()); if (response.status() >= 400 && url.pathname !== '/favicon.ico' && !(response.status() === 404 && artwork.includes(url.host))) errors.push(`${response.status()} ${url.origin === origin.origin ? url.pathname : url.host}`); });
    try {
      await page.goto(new URL(scenario.path, origin).href, { waitUntil: 'networkidle' });
      if (variant.large) await page.addStyleTag({ content: 'html{font-size:200% !important}' });
      await scenario.setup(page);
      const found = await page.evaluate(audit);
      const file = `${scenario.name}-${variant.viewport.name}-${variant.scheme}${variant.large ? '-large' : ''}.png`;
      await page.screenshot({ path: join(artifacts, file), fullPage: true });
      const issues = { errors: [...new Set(errors)], ...found };
      const count = ['errors', 'overflow', 'unnamed', 'noAlt', 'duplicateIds', 'contrast'].reduce((n, k) => n + issues[k].length, 0);
      problems += count;
      report.push({ scenario: scenario.name, issues: scenario.issues, variant: label, file, ...issues });
      console.log(`${count ? '✖' : '✔'} ${label}${count ? ` (${count})` : ''}`);
    } catch (error) {
      problems++;
      report.push({ scenario: scenario.name, variant: label, failure: String(error.message ?? error).split('\n')[0] });
      console.log(`✖ ${label}: ${String(error.message ?? error).split('\n')[0]}`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
await writeFile(join(artifacts, 'report.json'), JSON.stringify({ engine, version, origin: origin.href, problems, report }, null, 2));
console.log(`\n${engine} ${version}: ${report.length} runs, ${problems} findings. Report and screenshots: ${artifacts}`);
process.exitCode = problems ? 1 : 0;
