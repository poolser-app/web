import type { Snapshot } from './types.ts';
import { range } from './math.ts';
import { positionKey } from './monitor.ts';

// Session-only baselines start from fresh, readable reads, never restored snapshots.
export class RangeNotifications {
  private previous = new Map<string, boolean>();
  reset() { this.previous.clear(); }
  observe(snapshots: Snapshot[], networkIds: readonly number[], hidden: Record<string, readonly string[]>): { identity: string; inRange: boolean }[] {
    const next = new Map<string, boolean>(), changes: { identity: string; inRange: boolean }[] = [];
    for (const snapshot of snapshots) {
      if (snapshot.demo) continue;
      for (const chain of snapshot.chains ?? []) {
        if (!networkIds.includes(chain.chainId) || chain.status !== 'ready' || !chain.complete) continue;
        for (const p of chain.positions) {
          const identity = positionKey(snapshot.wallet, p.chainId, p.version, p.id), status = range(p).status;
          if (p.errors.length || hidden[snapshot.wallet.toLowerCase()]?.includes(identity) || status === 'unknown') continue;
          const inRange = status !== 'outOfRange';
          next.set(identity, inRange);
          if (this.previous.has(identity) && this.previous.get(identity) !== inRange) changes.push({ identity, inRange });
        }
      }
    }
    this.previous = next;
    return changes;
  }
}
export type NotificationState = NotificationPermission | 'unsupported';
export function notificationState(): NotificationState { return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission; }
export async function requestRangePermission(): Promise<NotificationState> {
  if (notificationState() === 'unsupported') return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return notificationState(); }
}
export function displayRangeNotification(change: { identity: string; inRange: boolean }): boolean {
  if (notificationState() !== 'granted') return false;
  try {
    // Generic lock-screen text deliberately excludes wallet names, assets, amounts and IDs.
    new Notification(change.inRange ? 'Position back in range' : 'Position out of range', { body: 'A monitored position changed range. Open Poolser to review.', tag: 'poolser-range-change' });
    return true;
  } catch { return false; }
}
