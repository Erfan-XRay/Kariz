// The sign-in scene: looking straight down a qanat well. Courses of fired bricks go down
// into the dark, with the climber's footholds cut in them, and the water lies at the bottom.
//
// Each course is drawn once, on its own canvas. After that only CSS transforms move them (the
// parallax under the pointer, the dive when the sign-in worked), so nothing is painted per
// frame and a weak phone keeps up.
import { useEffect, useRef } from "react";
import { rng } from "./draw";

const COURSES = 12;
/** Radius of course i, for an opening of 1: things of one size, seen further and further down. */
const radius = (i: number) => 1 / (1 + i * 0.5);

const hex = (v: string) => {
  const n = parseInt(v.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a: number[], b: number[], k: number) => a.map((x, i) => Math.round(x + (b[i] - x) * k));
const css = (c: number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;

function drawCourse(cv: HTMLCanvasElement, i: number, R: number, dpr: number, colors: { clay: number[]; deep: number[]; mortar: number[] }) {
  const out = R * radius(i);
  const inn = R * radius(i + 1);
  // Behind the course above it, so the parallax never opens a gap.
  const over = out * 1.09;
  const size = Math.ceil(over * 2);
  cv.width = Math.round(size * dpr);
  cv.height = Math.round(size * dpr);
  cv.style.width = cv.style.height = `${size}px`;
  const g = cv.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, (size * dpr) / 2, (size * dpr) / 2);
  const r = rng(97 + i * 31);
  // The light falls in from the opening: bright at the top courses, nearly gone at the water.
  const dark = Math.min(0.94, 0.08 + i * 0.086);
  const mortar = mix(colors.mortar, colors.deep, dark);
  g.fillStyle = css(mortar);
  g.beginPath();
  g.arc(0, 0, over, 0, Math.PI * 2);
  g.arc(0, 0, inn, 0, Math.PI * 2, true);
  g.fill();

  const rows = 3;
  const n = 34;
  for (let k = 0; k < rows; k++) {
    const r1 = k === 0 ? over : out - ((out - inn) * k) / rows;
    const r0 = out - ((out - inn) * (k + 1)) / rows;
    const gap = Math.max(0.7, (out - inn) * 0.035);
    const turn = ((k + i) % 2) * (Math.PI / n) + i * 0.013;
    for (let b = 0; b < n; b++) {
      const a0 = turn + (b / n) * Math.PI * 2;
      const a1 = turn + ((b + 1) / n) * Math.PI * 2;
      const mid = (a0 + a1) / 2;
      // One side of the shaft is lit more than the other.
      const side = 0.5 + 0.5 * Math.cos(mid + 2.3);
      const shade = Math.min(0.97, dark + (1 - side) * 0.3 * (1 - dark) + (r() - 0.5) * 0.13 + (k / rows) * 0.06);
      const ga = gap / r1;
      g.fillStyle = css(mix(colors.clay, colors.deep, Math.max(0, shade)));
      g.beginPath();
      g.arc(0, 0, r1 - gap / 2, a0 + ga, a1 - ga);
      g.arc(0, 0, r0 + gap / 2, a1 - ga, a0 + ga, true);
      g.closePath();
      g.fill();
    }
  }
  // Footholds: the well digger climbs with a foot on each side.
  if (i > 0 && i < COURSES - 2) {
    for (const base of [0.42, 0.42 + Math.PI]) {
      const a = base + (i % 2 ? 0.1 : -0.1);
      const w = 0.085;
      const r1 = out - (out - inn) * 0.3;
      const r0 = out - (out - inn) * 0.72;
      g.fillStyle = css(mix(colors.mortar, colors.deep, Math.min(1, dark + 0.5)));
      g.beginPath();
      g.arc(0, 0, r1, a - w, a + w);
      g.arc(0, 0, r0, a + w * 0.8, a - w * 0.8, true);
      g.closePath();
      g.fill();
    }
  }
  // The lip of the course above throws a soft shadow on this one.
  if (i > 0) {
    const s = g.createRadialGradient(0, 0, inn, 0, 0, out);
    s.addColorStop(0, "rgba(0,0,0,0)");
    s.addColorStop(0.72, "rgba(0,0,0,0)");
    s.addColorStop(1, "rgba(0,0,0,0.42)");
    g.fillStyle = s;
    g.beginPath();
    g.arc(0, 0, over, 0, Math.PI * 2);
    g.arc(0, 0, inn, 0, Math.PI * 2, true);
    g.fill();
  }
}

export function Well({ theme, low, wrong }: { theme: string; low: boolean; /** Counts the refused tries: each rings the water once. */ wrong: number }) {
  const box = useRef<HTMLDivElement>(null);

  // Drawn again when the theme or the size changes, not otherwise.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let last = "";
    const draw = () => {
      const { width: W, height: H } = el.getBoundingClientRect();
      const key = `${Math.round(W / 40)}x${Math.round(H / 40)}`;
      if (!W || !H || key === last) return;
      last = key;
      const cs = getComputedStyle(document.documentElement);
      const v = (n: string) => hex(cs.getPropertyValue(n).trim());
      const colors = { clay: v("--clay"), deep: v("--clay-deep"), mortar: v("--mortar") };
      // The first course covers the corners, with room for the parallax.
      const R = Math.hypot(W, H) / 2 / radius(1) + 40;
      const dpr = Math.min(window.devicePixelRatio || 1, low ? 1 : 1.5);
      el.querySelectorAll("canvas").forEach((cv, i) => drawCourse(cv, i + 1, R, dpr, colors));
      const water = el.querySelector<HTMLElement>(".well-water");
      if (water) water.style.width = water.style.height = `${Math.ceil(R * radius(COURSES) * 2) + 4}px`;
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(el);
    return () => watch.disconnect();
  }, [theme, low]);

  // The nearer a course, the more it moves against the pointer.
  useEffect(() => {
    const el = box.current;
    if (!el || low || !matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)").matches) return;
    let raf = 0;
    let to = { x: 0, y: 0 };
    let at = { x: 0, y: 0 };
    const step = () => {
      at = { x: at.x + (to.x - at.x) * 0.09, y: at.y + (to.y - at.y) * 0.09 };
      el.style.setProperty("--px", at.x.toFixed(3));
      el.style.setProperty("--py", at.y.toFixed(3));
      const moving = Math.hypot(to.x - at.x, to.y - at.y) > 0.004;
      el.classList.toggle("is-moving", moving);
      raf = moving ? requestAnimationFrame(step) : 0;
    };
    const move = (e: PointerEvent) => {
      to = { x: -(e.clientX / innerWidth - 0.5) * 2, y: -(e.clientY / innerHeight - 0.5) * 2 };
      if (!raf) raf = requestAnimationFrame(step);
    };
    addEventListener("pointermove", move);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("pointermove", move);
    };
  }, [low]);

  return (
    <div className={`well ${low ? "is-still" : ""}`} ref={box} aria-hidden="true">
      <div className="well-water">
        <i />
        <i />
        <i />
        {wrong > 0 && !low && <b key={wrong} />}
      </div>
      {/* the deepest first, so each course lies over the one below it */}
      {Array.from({ length: COURSES - 1 }, (_, k) => (
        <canvas key={k} style={{ zIndex: COURSES - k, ["--near" as string]: 2 + 26 * radius(k + 1) }} />
      ))}
    </div>
  );
}
