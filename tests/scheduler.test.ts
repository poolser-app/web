import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RefreshScheduler } from '../src/refreshScheduler.ts';
const settle = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };

test('automatic cadence waits for the whole run including history, with no overlap or catch-up burst', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let starts = 0, finish!: () => void;
  const scheduler = new RefreshScheduler(async () => { starts++; await new Promise<void>(r => { finish = r; }); }, () => {});
  scheduler.configure(true, 60_000); scheduler.start();
  t.mock.timers.tick(180_000); assert.equal(starts, 1);
  finish(); await settle(); t.mock.timers.tick(59_999); assert.equal(starts, 1);
  t.mock.timers.tick(1); assert.equal(starts, 2); scheduler.dispose(); finish(); await settle();
});

test('manual/settings replacements cancel immediately and coalesce until cancelled work settles', async () => {
  const signals: AbortSignal[] = [], finishes: (() => void)[] = [];
  const scheduler = new RefreshScheduler(async c => { signals.push(c.signal); await new Promise<void>(r => finishes.push(r)); }, () => {});
  scheduler.configure(true, 1000); scheduler.start();
  scheduler.refresh(); scheduler.configure(true, 2000); scheduler.refresh(); scheduler.refresh();
  assert.equal(signals[0].aborted, true); assert.equal(signals.length, 1);
  finishes[0](); await settle(); assert.equal(signals.length, 2);
  scheduler.dispose(); finishes[1](); await settle();
});

test('offline and visibility stop pending work; reconnect requires visible; Pause survives both until explicit Refresh', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let starts = 0; const reasons: string[] = [];
  const scheduler = new RefreshScheduler(async () => { starts++; }, r => reasons.push(r));
  scheduler.configure(true, 60_000); scheduler.start(); await settle();
  scheduler.setOnline(false); scheduler.setActive(false); t.mock.timers.tick(600_000);
  scheduler.setOnline(true); assert.equal(starts, 1);
  scheduler.setActive(true); await settle(); assert.equal(starts, 2);
  scheduler.pause(); scheduler.setActive(false); scheduler.setOnline(false); scheduler.setOnline(true); scheduler.setActive(true); t.mock.timers.tick(600_000); await settle(); assert.equal(starts, 2);
  scheduler.refresh(); await settle(); assert.equal(starts, 3);
  assert.ok(reasons.includes('offline')); assert.ok(reasons.includes('hidden')); scheduler.dispose();
});

test('disabled/demo/unmount cannot start or reschedule; reactivation uses a single run', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); let starts = 0;
  const scheduler = new RefreshScheduler(async () => { starts++; }, () => {});
  scheduler.configure(false, 1000); scheduler.start(); scheduler.refresh(); assert.equal(starts, 0);
  scheduler.configure(true, 1000); scheduler.refresh(); await settle(); assert.equal(starts, 1);
  scheduler.configure(false, 1000); t.mock.timers.tick(10000); assert.equal(starts, 1);
  scheduler.dispose(); scheduler.configure(true, 1000); scheduler.refresh(); assert.equal(starts, 1);
});
