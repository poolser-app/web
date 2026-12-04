import { useId, useLayoutEffect, useRef } from 'react';
import { crestEdge, crestShape, SummaryMotion, slosh, wavePath } from './summaryMotion.ts';
import type { MotionFrame } from './summaryMotion.ts';
import colors from './brand/colors.json';

export function SummaryDecoration({ level }: { level: number | null }) {
  const id = useId().replace(/:/g, ''), root = useRef<HTMLDivElement>(null);
  const motion = useRef<SummaryMotion | null>(null);
  useLayoutEffect(() => {
    const node = root.current!, card = node.parentElement!, eyes = node.querySelector<HTMLElement>('.eye-pose')!;
    const blink = node.querySelector<HTMLElement>('.eyes')!, water = node.querySelector<SVGSVGElement>('.fee-water')!;
    const paths = [...water.querySelectorAll('path')];
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    let inView = card.getBoundingClientRect().bottom > 0 && card.getBoundingClientRect().top < innerHeight;
    let width = card.clientWidth, height = card.clientHeight;
    let latest: MotionFrame | null = null;
    function draw(frame: MotionFrame) {
      latest = frame;
      eyes.style.transform = `translateY(${frame.pose.depth * 100 / (416 / 700)}%) rotate(${frame.pose.roll}deg) scaleY(${frame.pose.stretch})`;
      eyes.style.opacity = String(frame.opacity);
      blink.style.transform = `scaleY(${frame.blink})`;
      water.setAttribute('viewBox', `0 0 ${width} ${height}`);
      water.dataset.level = frame.level === null ? 'unavailable' : String(frame.level);
      water.dataset.motion = frame.elapsed === null ? 'rest' : 'settling';
      const front = slosh(frame.elapsed), back = slosh(frame.elapsed === null ? null : Math.max(0, frame.elapsed - 120));
      [back, front].forEach((wave, i) => paths[i].setAttribute('d', frame.level === null ? '' : wavePath(width, height, frame.level,
        frame.phase + wave.travel + (i === 0 ? Math.PI * .8 : 0), frame.still ? 0 : 3.5 * wave.swell, frame.still ? 0 : wave.tilt)));
    }
    const controller = new SummaryMotion({ now: () => performance.now(), frame: fn => requestAnimationFrame(fn),
      cancelFrame: id => cancelAnimationFrame(id), delay: (fn, ms) => window.setTimeout(fn, ms), cancelDelay: id => clearTimeout(id), random: Math.random }, draw);
    motion.current = controller;
    controller.setLevel(level);
    const environment = () => controller.setEnvironment(document.visibilityState === 'visible' && inView, preference.matches);
    environment();
    const observer = new IntersectionObserver(entries => { inView = entries[0].isIntersecting; environment(); });
    observer.observe(card);
    const resize = new ResizeObserver(() => { width = card.clientWidth; height = card.clientHeight; if (latest) draw(latest); });
    resize.observe(card);
    preference.addEventListener('change', environment); document.addEventListener('visibilitychange', environment);
    const hover = () => controller.hover(); blink.addEventListener('pointerenter', hover);
    return () => {
      controller.dispose(); motion.current = null; observer.disconnect(); resize.disconnect();
      preference.removeEventListener('change', environment); document.removeEventListener('visibilitychange', environment); blink.removeEventListener('pointerenter', hover);
    };
    // The mounted decoration owns entrance; return updates only change the water target.
  }, []);
  useLayoutEffect(() => motion.current?.setLevel(level), [level]);
  return <div className="summary-decoration" ref={root} aria-hidden="true">
    <svg className="fee-water" preserveAspectRatio="none"><defs><linearGradient id={`${id}-water`} x1="0" y1="0" x2="1" y2="1"><stop stopColor={colors.waterGradient[0]}/><stop offset="1" stopColor={colors.waterGradient[1]}/></linearGradient></defs><path fill={`url(#${id}-water)`} style={{ opacity: 'var(--waterBack)' }}/><path fill={`url(#${id}-water)`} style={{ opacity: 'var(--waterFront)' }}/></svg>
    <div className="crest" style={{ clipPath: `url(#${id}-crest)` }}>
      <svg viewBox="0 0 1 1" preserveAspectRatio="none"><defs>
        <clipPath id={`${id}-crest`} clipPathUnits="objectBoundingBox"><path d={crestShape}/></clipPath>
        <linearGradient id={`${id}-gradient`}><stop stopColor="#2E82F0"/><stop offset=".34" stopColor="#30B8A6"/><stop offset=".7" stopColor="#59CC6B"/></linearGradient>
        <linearGradient id={`${id}-rim`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="white" stopOpacity=".3"/><stop offset=".5" stopColor="white" stopOpacity="0"/></linearGradient>
      </defs><path fill={`url(#${id}-gradient)`} d={crestShape}/><path fill={`url(#${id}-rim)`} d={crestShape}/></svg>
      <span className="eye-pose"><span className="eyes"><svg viewBox="0 0 700 416"><defs><clipPath id={`${id}-eyes`}><ellipse cx="165" cy="208" rx="165" ry="208"/><ellipse cx="535" cy="208" rx="165" ry="208"/></clipPath></defs><image href="/brand/PoolserCharacter.png" x="-160" y="-306" width="1024" height="1024" clipPath={`url(#${id}-eyes)`}/></svg></span></span>
      <svg className="crest-edge" viewBox="0 0 1 1" preserveAspectRatio="none"><path d={crestEdge} fill="none" stroke="var(--card)" strokeOpacity=".4" strokeWidth=".6" vectorEffect="non-scaling-stroke"/></svg>
    </div>
  </div>;
}
