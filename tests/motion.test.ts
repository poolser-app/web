import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crestEdge, eyePose, entranceDuration, slosh, SummaryMotion, waterFill, wavePath } from '../src/summaryMotion.ts';
import type { MotionClock, MotionFrame } from '../src/summaryMotion.ts';
import { positionReturn, returnSummary } from '../src/historyMath.ts';
import { historyPosition } from './history-fixtures.ts';
import { visibleSnapshot } from '../src/wallets.ts';

function harness(random = .5) {
  let now = 0, next = 0;
  const frames = new Map<number, () => void>(), timers = new Map<number, { at: number; callback: () => void }>();
  const clock: MotionClock = { now: () => now, random: () => random,
    frame: fn => { frames.set(++next, fn); return next; }, cancelFrame: id => { frames.delete(id); },
    delay: (callback, ms) => { timers.set(++next, { at: now + ms, callback }); return next; }, cancelDelay: id => { timers.delete(id); } };
  const samples: MotionFrame[] = [], motion = new SummaryMotion(clock, frame => samples.push(frame));
  function advance(ms: number) {
    const end = now + ms;
    while (now < end) {
      now = Math.min(end, now + 10);
      const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(fn => fn());
      for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.callback(); }
    }
  }
  return { motion, frames, timers, advance, samples, last: () => samples.at(-1)! };
}

test('native full-height linear water has no minimum, true zero and clamped overshoot', () => {
  for (const level of [0, .25, .5, 1, 1.5]) {
    const fill = waterFill(level)!;
    assert.equal(fill, Math.min(level, 1));
    const path = wavePath(648, 400, fill, 0, 0);
    if (!level) assert.equal(path, '');
    else if (level >= 1) assert.equal(path, 'M0 0H648V400H0Z');
    else assert.ok(path.startsWith(`M0 400L0 ${400 * (1 - level)}`));
  }
  for (const unknown of [null, NaN, Infinity, -Infinity]) assert.equal(waterFill(unknown), null);
  assert.equal(waterFill(-1), 0);
  assert.equal(wavePath(0, 400, .5, 0, 3.5), '');
});

test('native waves taper at the edges and cannot cross full-card boundaries', () => {
  for (const height of [240, 400, 800]) for (const level of [.00001, .001, .25, .5, .999, .99999]) {
    for (const tilt of [-100, 100]) {
      const path = wavePath(320, height, level, Math.PI / 2, 100, tilt);
      for (const point of path.matchAll(/L[\d.]+ ([\d.e+-]+)/g)) {
        assert.ok(Number(point[1]) >= -1e-9 && Number(point[1]) <= height + 1e-9);
      }
    }
  }
  assert.equal(crestEdge, 'M1 0H.75C.57 0 .54 .89 .39 .82C.14 .53 .11 .98 0 .96');
});

test('eyes preserve the native peek, retreat, pop and settle timing with no financial travel', () => {
  assert.equal(entranceDuration, 1500);
  assert.equal(eyePose(0).depth, 1.1);
  assert.equal(eyePose(440).depth, .42);
  assert.equal(eyePose(730).depth, 1.1);
  assert.equal(eyePose(980).depth, -.04);
  assert.equal(eyePose(980).roll, 6);
  assert.equal(eyePose(740).stretch, .86);
  assert.deepEqual(eyePose(1500), { depth: 0, roll: 0, stretch: 1 });
});

test('native slosh travels for three seconds and has a quiet resting pose', () => {
  assert.deepEqual(slosh(null), { tilt: 0, swell: 1, travel: 0 });
  assert.equal(slosh(0).swell, 2.3);
  assert.equal(slosh(3000).travel, Math.PI * 3);
  assert.deepEqual(slosh(4000), slosh(3000));
  assert.ok(Math.abs(slosh(2500).tilt) < Math.abs(slosh(250).tilt));
});

test('pouring starts empty, reaches target in 1.2 seconds and stops all frames after settling', () => {
  const h = harness(); h.motion.setLevel(.5); h.motion.setEnvironment(true, false);
  assert.equal(h.last().level, 0); assert.equal(h.last().pose.depth, 1.1);
  h.advance(600); assert.ok(h.last().level! > 0 && h.last().level! < .5);
  h.advance(600); assert.equal(h.last().level, .5);
  h.advance(1800); assert.equal(h.last().elapsed, null); assert.equal(h.frames.size, 0);
  assert.equal(h.timers.size, 1);
});

test('ordinary refresh/history updates never replay entrance or restart unchanged water', () => {
  const h = harness(); h.motion.setLevel(.25); h.motion.setEnvironment(true, false); h.advance(3100);
  const count = h.samples.length; h.motion.setLevel(.25);
  assert.equal(h.samples.length, count); assert.equal(h.frames.size, 0);
  h.motion.setLevel(.5); assert.equal(h.last().pose.depth, 0);
  h.advance(3000); assert.equal(h.last().level, .5); assert.equal(h.last().pose.depth, 0);
  h.motion.setLevel(1.5); h.advance(3000); assert.equal(h.last().level, 1);
  h.motion.setLevel(1.8); assert.equal(h.frames.size, 0, 'already full has no new pour');
});

test('unknown history removes water immediately even mid-pour; known zero remains empty', () => {
  const h = harness(); h.motion.setLevel(.5); h.motion.setEnvironment(true, false); h.advance(600);
  h.motion.setLevel(null); assert.equal(h.last().level, null); assert.equal(h.last().elapsed, null);
  h.motion.setLevel(0); assert.equal(h.last().level, 0); h.advance(3500); assert.equal(h.last().level, 0);
});

test('hover blink is brief, rate-limited and reopens fully', () => {
  const h = harness(); h.motion.setEnvironment(true, false); h.advance(1600); h.motion.hover();
  h.advance(80); assert.ok(Math.abs(h.last().blink - .08) < 1e-10);
  h.advance(140); assert.equal(h.last().blink, 1); assert.equal(h.frames.size, 0);
  h.motion.hover(); assert.equal(h.frames.size, 0);
  h.advance(1000); h.motion.hover(); assert.equal(h.frames.size, 1);
});

test('sparse blink timer spans native 12–24 seconds and never runs a continuous frame loop', () => {
  for (const [random, wait] of [[0, 12000], [.5, 18000], [1, 24000]]) {
    const h = harness(random); h.motion.setEnvironment(true, false); h.advance(1600);
    assert.equal([...h.timers.values()][0].at, wait); assert.equal(h.frames.size, 0);
    h.advance(wait - 1600 + 80); assert.ok(h.last().blink < .1);
    h.advance(140); assert.equal(h.frames.size, 0); assert.equal(h.timers.size, 1);
  }
});

test('background/offscreen cancels entrance, slosh and blinks; resume never replays them', () => {
  for (const delay of [0, 440, 730, 980, 1700, 3100]) {
    const h = harness(); h.motion.setLevel(.5); h.motion.setEnvironment(true, false); h.advance(delay);
    h.motion.hover(); h.motion.setEnvironment(false, false);
    assert.equal(h.frames.size, 0); assert.equal(h.timers.size, 0); assert.equal(h.last().blink, 1);
    const count = h.samples.length; h.advance(30000); assert.equal(h.samples.length, count);
    h.motion.setEnvironment(true, false); assert.equal(h.last().pose.depth, 0); assert.equal(h.last().level, .5);
    assert.equal(h.frames.size, 0); assert.equal(h.timers.size, 1);
  }
});

test('reduced motion uses only a 150ms eye dissolve, with immediate level and no blink/slosh', () => {
  const h = harness(); h.motion.setLevel(.5); h.motion.setEnvironment(true, true);
  assert.equal(h.last().opacity, 0); assert.equal(h.last().pose.depth, 0); assert.equal(h.last().level, .5);
  assert.equal(h.last().elapsed, null); assert.equal(h.last().still, true);
  h.advance(150); assert.equal(h.last().opacity, 1); assert.equal(h.frames.size, 0); assert.equal(h.timers.size, 0);
  h.motion.hover(); h.motion.setLevel(.75); assert.equal(h.frames.size, 0); assert.equal(h.last().level, .75);
});

test('changing motion preference mid-entrance/blink/pour cancels immediately without replay', () => {
  for (const delay of [440, 730, 980, 1800]) {
    const h = harness(); h.motion.setLevel(.75); h.motion.setEnvironment(true, false); h.advance(delay); h.motion.hover(); h.advance(50);
    h.motion.setEnvironment(true, true);
    assert.equal(h.frames.size, 0); assert.equal(h.timers.size, 0); assert.equal(h.last().level, .75); assert.equal(h.last().blink, 1); assert.equal(h.last().pose.depth, 0);
    h.motion.setEnvironment(true, false); assert.equal(h.frames.size, 0); assert.equal(h.last().pose.depth, 0);
  }
});

test('unmount disposes every callback and ignores late input', () => {
  const h = harness(); h.motion.setLevel(.5); h.motion.setEnvironment(true, false); h.advance(440);
  const lateFrame = [...h.frames.values()][0], lateBlink = [...h.timers.values()][0].callback;
  h.motion.dispose(); assert.equal(h.frames.size, 0); assert.equal(h.timers.size, 0);
  const count = h.samples.length; lateFrame(); lateBlink(); h.motion.setLevel(.75); h.motion.setEnvironment(true, false); h.motion.hover(); h.advance(30000);
  assert.equal(h.samples.length, count); assert.equal(h.frames.size, 0); assert.equal(h.timers.size, 0);
});

test('water eligibility consumes real returns, retaining price/history/errors/age and hidden exclusions', () => {
  const now = Date.now(), p = historyPosition();
  p.history = { status: 'complete', claimed: ['0', '0'], openedAt: now - 86400000, days: {}, timeZone: 'UTC' };
  assert.equal(waterFill(returnSummary([p], now).level), p.feesUSD! / p.valueUSD!);
  assert.equal(positionReturn({ ...p, history: { ...p.history, openedAt: now - 1000 } }, now).apr, null, 'water does not alter the existing APR age floor');
  for (const status of ['unknown', 'untracked', 'syncing'] as const) assert.equal(waterFill(returnSummary([{ ...p, history: { ...p.history, status } }], now).level), null);
  for (const syncState of ['pending', 'paused', 'blocked'] as const) assert.equal(waterFill(returnSummary([{ ...p, history: { ...p.history, status: 'syncing', syncState } }], now).level), null);
  for (const bad of [{ ...p, valueUSD: null }, { ...p, valueUSD: 0 }, { ...p, feesUSD: null }, { ...p, errors: ['unreadable'] }]) assert.equal(waterFill(returnSummary([bad], now).level), null);
  p.history.claimed = ['1000000', '0']; p.token0.price = null;
  assert.equal(waterFill(returnSummary([p], now).level), null);
  const snapshot = { wallet: '0x0000000000000000000000000000000000000001', block: '1', updatedAt: now, complete: true, warnings: [], positions: [p] };
  assert.equal(waterFill(returnSummary(visibleSnapshot(snapshot, [`${snapshot.wallet}:${p.chainId}:v${p.version}:${p.id}`]).positions, now).level), null);
});

test('pinned water composition preserves secondary text and semantic bar contrast across both gradients', () => {
  const colors = JSON.parse(readFileSync(new URL('../src/brand/colors.json', import.meta.url), 'utf8'));
  const rgb = (hex: string): number[] => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const luminance = (color: number[]) => color.map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4).reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
  const contrast = (a: number[], b: number[]) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
  for (const theme of ['light', 'dark']) {
    const palette = colors[theme], card = rgb(palette.card), [start, end] = colors.waterGradient.map(rgb);
    for (let step = 0; step <= 100; step++) for (const alpha of [0, palette.waterFront, palette.waterBack, 1 - (1 - palette.waterFront) * (1 - palette.waterBack)]) {
      const background = card.map((n, i) => n * (1 - alpha) + (start[i] + (end[i] - start[i]) * step / 100) * alpha);
      assert.ok(contrast(rgb(palette.secondaryText), background) >= 4.5, `${theme} secondary text`);
      assert.ok(contrast(rgb(palette.primaryText), background) >= 4.5, `${theme} primary text`);
      assert.ok(contrast(rgb(palette.fees), background) >= 3, `${theme} opaque fees bar`);
      assert.ok(contrast(rgb(palette.barToday), background) >= 3, `${theme} Today bar`);
    }
  }
});
