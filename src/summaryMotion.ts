export const entranceDuration = 1500;
export const pourDuration = 1200;
export const sloshDuration = 3000;
const fullTravel = Math.PI * 3;
export const crestEdge = 'M1 0H.75C.57 0 .54 .89 .39 .82C.14 .53 .11 .98 0 .96';
export const crestShape = `${crestEdge}V0Z`;

export function waterFill(level: number | null): number | null {
  return level === null || !Number.isFinite(level) ? null : Math.min(1, Math.max(0, level));
}

type Key = readonly [number, number];
function track(time: number, keys: readonly Key[]) {
  for (let i = 1; i < keys.length; i++) {
    const [end, value] = keys[i], [start, previous] = keys[i - 1];
    if (time === end) return value;
    if (time < end) {
      const t = Math.max(0, (time - start) / (end - start));
      return previous + (value - previous) * t * t * (3 - 2 * t);
    }
  }
  return keys.at(-1)![1];
}
export function eyePose(time: number) {
  return {
    depth: track(time, [[0, 1.1], [120, 1.1], [360, .42], [520, .42], [660, 1.1], [740, 1.1], [980, -.04], [1180, .07], [1500, 0]]),
    roll: track(time, [[0, -8], [520, -8], [740, -12], [980, 6], [1180, -4], [1500, 0]]),
    stretch: track(time, [[0, 1], [520, 1], [740, .86], [980, 1.07], [1180, .96], [1500, 1]]),
  };
}
export function slosh(elapsed: number | null) {
  if (elapsed === null) return { tilt: 0, swell: 1, travel: 0 };
  const t = Math.max(0, Math.min(elapsed, sloshDuration)) / 1000;
  return { tilt: 9 * Math.exp(-t / .7) * Math.sin(2 * Math.PI * t / .95),
    swell: 1 + 1.3 * Math.exp(-t / .8), travel: fullTravel * (1 - (1 - t / 3) ** 3) };
}
export function wavePath(width: number, height: number, level: number, phase: number, amplitude: number, tilt = 0) {
  if (width <= 0 || height <= 0 || level <= 0) return '';
  if (level >= 1) return `M0 0H${width}V${height}H0Z`;
  const surface = height * (1 - level), room = Math.max(0, Math.min(surface, height - surface));
  const crest = Math.min(amplitude, room / 2), lean = Math.max(-room / 2, Math.min(tilt, room / 2));
  const points = [];
  for (let x = 0; x <= width; x += 2) {
    const y = surface + crest * Math.sin(x / (width / 1.5) * 2 * Math.PI + phase) + lean * (x - width / 2) / Math.max(width / 2, 1);
    points.push(`L${x} ${y}`);
  }
  return `M0 ${height}${points.join('')}L${width} ${height}Z`;
}

export type MotionFrame = {
  pose: ReturnType<typeof eyePose>; opacity: number; blink: number;
  level: number | null; elapsed: number | null; phase: number; still: boolean;
};
export type MotionClock = {
  now: () => number;
  frame: (callback: () => void) => number;
  cancelFrame: (id: number) => void;
  delay: (callback: () => void, ms: number) => number;
  cancelDelay: (id: number) => void;
  random: () => number;
};

// One finite frame loop and one sparse blink timer; no work survives hiding or disposal.
export class SummaryMotion {
  private clock: MotionClock;
  private draw: (frame: MotionFrame) => void;
  private visible = false;
  private reduced = false;
  private appeared = false;
  private disposed = false;
  private entrance: number | null = null;
  private dissolve: number | null = null;
  private pouring: number | null = null;
  private blinking: number | null = null;
  private lastBlink = -Infinity;
  private frame: number | null = null;
  private timer: number | null = null;
  private target: number | null = null;
  private from = 0;
  private shown: number | null = null;
  private phase = 0;

  constructor(clock: MotionClock, draw: (frame: MotionFrame) => void) { this.clock = clock; this.draw = draw; }

  setLevel(level: number | null) {
    if (this.disposed) return;
    const target = waterFill(level);
    if (target === this.target) return;
    this.from = this.shown ?? 0;
    this.target = target;
    if (this.visible && !this.reduced && target !== null) this.pouring = this.clock.now();
    else { this.pouring = null; this.shown = target; }
    this.tick();
  }

  setEnvironment(visible: boolean, reduced: boolean) {
    if (this.disposed || (visible === this.visible && reduced === this.reduced)) return;
    this.stop();
    this.visible = visible; this.reduced = reduced;
    if (visible && !this.appeared) {
      this.appeared = true;
      if (reduced) this.dissolve = this.clock.now();
      else {
        this.entrance = this.clock.now();
        if (this.target !== null) { this.from = 0; this.pouring = this.clock.now(); }
      }
    }
    this.tick(); this.scheduleBlink();
  }

  hover() {
    if (this.disposed || !this.visible || this.reduced || this.blinking !== null || this.clock.now() - this.lastBlink < 1000) return;
    this.lastBlink = this.clock.now(); this.blinking = this.lastBlink; this.tick();
  }

  dispose() { this.stop(); this.disposed = true; }

  private stop() {
    if (this.frame !== null) this.clock.cancelFrame(this.frame);
    if (this.timer !== null) this.clock.cancelDelay(this.timer);
    if (this.pouring !== null) this.phase = (this.phase + fullTravel) % (2 * Math.PI);
    this.frame = this.timer = this.entrance = this.dissolve = this.pouring = this.blinking = null;
    this.shown = this.target;
  }

  private scheduleBlink() {
    if (!this.visible || this.reduced || this.disposed || this.timer !== null) return;
    this.timer = this.clock.delay(() => { this.timer = null; this.hover(); this.scheduleBlink(); }, 12000 + this.clock.random() * 12000);
  }

  private tick = () => {
    if (this.disposed) return;
    if (this.frame !== null) { this.clock.cancelFrame(this.frame); this.frame = null; }
    const now = this.clock.now();
    const since = (start: number) => Math.max(0, now - start);
    if (this.entrance !== null && since(this.entrance) >= entranceDuration) this.entrance = null;
    if (this.dissolve !== null && since(this.dissolve) >= 150) this.dissolve = null;
    if (this.blinking !== null && since(this.blinking) >= 220) this.blinking = null;
    if (this.pouring !== null && since(this.pouring) >= sloshDuration) {
      this.phase = (this.phase + fullTravel) % (2 * Math.PI); this.pouring = null;
    }
    const elapsed = this.pouring === null ? null : since(this.pouring);
    const progress = elapsed === null ? 1 : Math.min(1, elapsed / pourDuration);
    this.shown = this.target === null ? null : this.from + (this.target - this.from) * (1 - (1 - progress) ** 3);
    const blinkTime = this.blinking === null ? null : since(this.blinking);
    const blink = blinkTime === null ? 1 : blinkTime < 80 ? 1 - .92 * (blinkTime / 80) ** 2 : blinkTime <= 100 ? .08 : .08 + .92 * (1 - (1 - (blinkTime - 100) / 120) ** 2);
    this.draw({ pose: eyePose(this.entrance === null ? entranceDuration : since(this.entrance)),
      opacity: this.dissolve === null ? 1 : 1 - (1 - since(this.dissolve) / 150) ** 2,
      blink, level: this.shown, elapsed, phase: this.phase, still: this.reduced });
    if (this.visible && (this.entrance !== null || this.dissolve !== null || this.pouring !== null || this.blinking !== null)) this.frame = this.clock.frame(this.tick);
  };
}
