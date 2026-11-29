export type StopReason = 'paused' | 'hidden' | 'offline' | 'changed' | 'disabled';

// One owner for balance refresh and its fixed-block history continuation. Replacement waits
// for aborted work to settle, even if a provider takes time to honour cancellation.
export class RefreshScheduler {
  private active = true;
  private online = true;
  private enabled = false;
  private paused = false;
  private interval = 600_000;
  private pending = false;
  private current: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private run: (controller: AbortController) => Promise<void>;
  private stopped: (reason: StopReason) => void;
  constructor(run: (controller: AbortController) => Promise<void>, stopped: (reason: StopReason) => void) { this.run = run; this.stopped = stopped; }
  configure(enabled: boolean, interval: number) { this.enabled = enabled; this.interval = interval; if (!enabled) this.cancel('disabled'); }
  start() { this.disposed = false; this.pending = true; this.drain(); }
  refresh() { this.paused = false; this.replace('changed'); }
  pause() { this.paused = true; this.pending = false; this.cancel('paused'); }
  setActive(active: boolean) { if (this.active === active) return; this.active = active; if (!active) this.suspend('hidden'); else this.drain(); }
  setOnline(online: boolean) { if (this.online === online) return; this.online = online; if (!online) this.suspend('offline'); else this.drain(); }
  dispose() { this.disposed = true; this.pending = false; this.clearTimer(); this.current?.abort(); }
  private clearTimer() { clearTimeout(this.timer); this.timer = undefined; }
  private cancel(reason: StopReason) { this.clearTimer(); this.current?.abort(); this.stopped(reason); }
  private suspend(reason: StopReason) { this.pending = true; this.cancel(reason); }
  private replace(reason: StopReason) { this.pending = true; this.cancel(reason); this.drain(); }
  private drain() {
    if (this.disposed || this.current || !this.enabled || !this.active || !this.online || this.paused || !this.pending) return;
    this.clearTimer(); this.pending = false;
    const controller = new AbortController(); this.current = controller;
    void this.run(controller).catch(() => { /* The caller reports sanitized failures. */ }).finally(() => {
      this.current = null;
      if (this.disposed) return;
      if (this.pending) this.drain();
      else if (this.enabled && this.active && this.online && !this.paused) this.timer = setTimeout(() => { this.pending = true; this.drain(); }, this.interval);
    });
  }
}
