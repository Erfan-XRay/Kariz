// The land over the qanat, behind every page: the sky, hills far away, and a line of wells that
// goes off to the horizon. The sign-in is inside the kariz and the map is a cut through the
// earth; this is what both lie under. It does not scroll, and only CSS moves in it.
import { memo, useId } from "react";
import { rng } from "./draw";

const W = 1600;
const H = 360;
const HORIZON = 170;

const r = rng(23);
/** Across the sky in percent; more of them, and brighter, near the top. */
const STARS = Array.from({ length: 90 }, (_, i) => {
  const high = r() ** 1.6;
  return { x: r() * 100, y: high * 100, size: 0.45 + r() * 0.65, a: (0.15 + r() * 0.45) * (1 - high * 0.6), blinks: i % 11 === 0, wait: r() * 7 };
});

/** The wells, the nearest first: each stands further off and smaller than the one before. */
const WELLS = Array.from({ length: 13 }, (_, i) => {
  const s = 1 / (1 + i * 0.42);
  return { x: 1190 - 960 * s + Math.sin(i * 0.7) * 46 * s, y: HORIZON + 6 + 118 * s, s: s * 1.15 };
}).reverse();

/** A hill's outline as a smooth line through a few heights, closed along the bottom. */
function hill(heights: number[]): { line: string; area: string } {
  const step = W / (heights.length - 1);
  let line = `M0 ${heights[0]}`;
  for (let i = 1; i < heights.length; i++) {
    const mid = (i - 0.5) * step;
    line += ` C${mid} ${heights[i - 1]} ${mid} ${heights[i]} ${i * step} ${heights[i]}`;
  }
  return { line, area: `${line} V${H} H0 Z` };
}

const FAR = hill([120, 92, 112, 70, 98, 60, 104, 82, 118, 96, 124]);
const MID = hill([150, 132, 146, 126, 150, 134, 152, 130, 144]);
const LAND = hill([HORIZON + 6, HORIZON - 4, HORIZON + 4, HORIZON - 2, HORIZON + 6]);
const NEAR = hill([318, 300, 326, 340, 322, 298, 312]);

/** `quiet`: only the sky (the map has a landscape of its own). `soft`: fainter, behind long text. */
export type DesertMood = "full" | "soft" | "quiet";

export const Desert = memo(function Desert({ mood }: { mood: DesertMood }) {
  // The wizard has one of its own over the page's, and the names of the gradients are the document's.
  const id = useId();
  return (
    <div className={`desert is-${mood}`} aria-hidden="true">
      <svg className="ds-stars" width="100%" height="100%">
        {STARS.map((s, i) => (
          <circle key={i} className={s.blinks ? "blinks" : undefined} cx={`${s.x.toFixed(2)}%`} cy={`${s.y.toFixed(2)}%`} r={s.size.toFixed(2)} opacity={s.a.toFixed(2)} style={s.blinks ? { animationDelay: `-${s.wait.toFixed(1)}s` } : undefined} />
        ))}
      </svg>
      <div className="ds-dusk" />
      <svg className="ds-land" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax slice">
        <defs>
          <linearGradient id={`${id}far`} x1="0" y1="50" x2="0" y2={HORIZON} gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="var(--ds-far)" />
            <stop offset="1" stopColor="var(--ds-haze)" />
          </linearGradient>
          <linearGradient id={`${id}mid`} x1="0" y1="120" x2="0" y2={HORIZON + 6} gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="var(--ds-mid)" />
            <stop offset="1" stopColor="var(--ds-haze)" />
          </linearGradient>
          <linearGradient id={`${id}ground`} x1="0" y1={HORIZON} x2="0" y2={H} gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="var(--ds-ground)" />
            <stop offset="1" stopColor="var(--ds-ground-near)" />
          </linearGradient>
          <linearGradient id={`${id}rim`} x1="0" x2={W} y1="0" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0.12" stopColor="var(--ds-rim)" stopOpacity="0" />
            <stop offset="0.68" stopColor="var(--ds-rim)" />
            <stop offset="1" stopColor="var(--ds-rim)" stopOpacity="0.1" />
          </linearGradient>
        </defs>
        <path d={FAR.area} fill={`url(#${id}far)`} />
        <path d={MID.area} fill={`url(#${id}mid)`} />
        <path d={LAND.area} fill={`url(#${id}ground)`} />
        <path d={LAND.line} className="ds-rim" stroke={`url(#${id}rim)`} />
        {WELLS.map((w, i) => (
          <g key={i} transform={`translate(${w.x.toFixed(1)} ${w.y.toFixed(1)}) scale(${w.s.toFixed(3)})`}>
            <path className="ds-shade" d="M-66 2 Q-120 10 -168 12 Q-90 20 40 9 Z" />
            <path className="ds-heap" d="M-70 4 Q-46 -10 -27 -23 Q0 -30 27 -23 Q46 -10 70 4 Q0 18 -70 4 Z" />
            <path className="ds-lit" d="M27 -23 Q46 -10 70 4 Q40 11 12 11 Q30 -4 27 -23 Z" />
            <ellipse className="ds-mouth" cx="0" cy="-22" rx="26" ry="7" />
            <path className="ds-lip" d="M-26 -22 A26 7 0 0 0 26 -22" />
          </g>
        ))}
        <path d={NEAR.area} className="ds-near" />
      </svg>
      <div className="ds-mist" />
    </div>
  );
});
