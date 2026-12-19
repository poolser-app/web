import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RangeNotifications, displayRangeNotification, notificationState, requestRangePermission } from '../src/rangeNotifications.ts';
import { demoSnapshot } from '../src/demo.ts';
import { positionKey } from '../src/monitor.ts';
import type { Snapshot } from '../src/types.ts';
const source = demoSnapshot(), p = { ...source.positions[0], id: '1', errors: [], lower: 0, upper: 100, tick: 50 };
const identity = positionKey(source.wallet, 1, p.version, '1');
const snapshot = (patch = {}): Snapshot => ({ ...source, demo: false, positions: [{ ...p, ...patch }], chains: [{ chainId: 1, block: '100', updatedAt: 1000, complete: true, status: 'ready', warnings: [], positions: [{ ...p, ...patch }] }] });

test('first read/reload is a baseline; transitions use inclusive lower/exclusive upper and deduplicate repeats', () => {
  const tracker = new RangeNotifications();
  assert.deepEqual(tracker.observe([snapshot()], [1], {}), []);
  assert.deepEqual(tracker.observe([snapshot({ tick: 100 })], [1], {}), [{ identity, inRange: false }]);
  assert.deepEqual(tracker.observe([snapshot({ tick: 101 })], [1], {}), []);
  assert.deepEqual(tracker.observe([snapshot({ tick: 0 })], [1], {}), [{ identity, inRange: true }]);
  tracker.reset(); assert.deepEqual(tracker.observe([snapshot({ tick: 101 })], [1], {}), []);
});

test('unknown, errors, stale/partial networks, demo, disabled, hidden and removed positions cannot alert or retain a baseline', () => {
  const tracker = new RangeNotifications();
  const stale = snapshot({ tick: 200 }); stale.chains![0].status = 'stale';
  const partial = snapshot({ tick: 200 }); partial.chains![0].complete = false;
  for (const [reads, ids, hidden] of [
    [[snapshot({ tick: null })], [1], {}], [[snapshot({ errors: ['unreadable'], tick: 200 })], [1], {}], [[stale], [1], {}], [[partial], [1], {}],
    [[{ ...snapshot({ tick: 200 }), demo: true }], [1], {}], [[snapshot({ tick: 200 })], [8453], {}], [[snapshot({ tick: 200 })], [1], { [source.wallet.toLowerCase()]: [identity] }], [[], [1], {}],
  ] as const) {
    tracker.reset(); tracker.observe([snapshot()], [1], {});
    assert.deepEqual(tracker.observe([...reads], ids, hidden), []);
    assert.deepEqual(tracker.observe([snapshot({ tick: 200 })], [1], {}), []);
  }
});

test('permission is requested only explicitly; unsupported, denied, granted and construction errors are truthful and generic', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Notification');
  let requests = 0; const notifications: unknown[] = [];
  try {
    Reflect.deleteProperty(globalThis, 'Notification');
    assert.equal(notificationState(), 'unsupported'); assert.equal(await requestRangePermission(), 'unsupported');
    class MockNotification {
      static permission = 'default';
      static async requestPermission() { requests++; return 'granted'; }
      constructor(title: string, options: unknown) { notifications.push([title, options]); }
    }
    Object.defineProperty(globalThis, 'Notification', { configurable: true, value: MockNotification });
    assert.equal(displayRangeNotification({ identity, inRange: false }), false); assert.equal(requests, 0);
    MockNotification.permission = 'denied'; assert.equal(displayRangeNotification({ identity, inRange: false }), false);
    assert.equal(await requestRangePermission(), 'granted'); assert.equal(requests, 1);
    MockNotification.permission = 'granted'; assert.equal(displayRangeNotification({ identity, inRange: true }), true);
    assert.ok(!JSON.stringify(notifications).includes(identity)); assert.ok(!JSON.stringify(notifications).includes(source.wallet));
    Object.defineProperty(globalThis, 'Notification', { configurable: true, value: class { static permission = 'granted'; constructor() { throw new Error('unsupported constructor'); } } });
    assert.equal(displayRangeNotification({ identity, inRange: true }), false);
  } finally { if (descriptor) Object.defineProperty(globalThis, 'Notification', descriptor); else Reflect.deleteProperty(globalThis, 'Notification'); }
});
