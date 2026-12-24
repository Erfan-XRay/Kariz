// The map: servers are wells on the horizon, tunnels are channels of water between them,
// and the traffic is the particles in the water. Drawn on a canvas; the page around it
// (numbers, tooltip, text alternative) is React.
import { clamp, fitCanvas, lerp, quad, rgba, rng, uiFont } from "./draw";
import type { Palette } from "./draw";

export interface MapServer {
  id: string;
  name: string;
  /** Under the name: the role or place. */
  sub: string;
  st: "up" | "warn" | "down";
}

export interface MapTunnel {
  id: string;
  a: string;
  b: string;
  st: "up" | "down" | "off";
  /** Mbit/s, both directions together. */
  rate: number;
  /** The tunnel's name, on the channel. */
  label: string;
  /** Next to the name: the rate while it flows, else its state. */
  value: string;
}

export interface MapData {
  servers: MapServer[];
  tunnels: MapTunnel[];
}

export interface MapHit {
  kind: "server" | "tunnel";
  id: string;
  x: number;
  y: number;
  /** Chosen with a finger: it stays until another tap, and a second tap opens it. */
  touch?: boolean;
}

export interface MapOptions {
  data: () => MapData;
  palette: () => Palette;
  low: () => boolean;
  rtl: () => boolean;
  /** Said under a crowded map, where the names show only on what is chosen. */
  hint: () => string;
  onHover: (hit: MapHit | null) => void;
  onOpen: (hit: MapHit) => void;
}

interface Particle {
  k: number;
  dir: number;
  s: number;
  j: number;
}

interface Geo {
  key: string;
  yH: number;
  narrow: boolean;
  /** Too many tunnels for a name on each: they share levels, and names come on demand. */
  crowded: boolean;
  /** The height of a level. */
  step: number;
  pos: Record<string, number>;
  chans: { t: MapTunnel; pts: { x: number; y: number }[]; len: number }[];
  depth: Record<string, number>;
  stars: { x: number; y: number; z: number; ph: number }[];
  pebbles: { x: number; y: number; r: number }[];
  /** The layers of the earth, as lines across the width. */
  strata: { y: number; amp: number; f: number; ph: number }[];
}

/** With more tunnels than this, a name on each channel no longer fits the map. */
const CROWDED = 10;

/**
 * Puts the tunnels on as few levels as it takes for none to touch another. Two that meet at a
 * well do not share a level either: they would look like one channel.
 */
function pack(spans: [number, number][]): number[] {
  const ends: number[] = [];
  const level: number[] = new Array(spans.length).fill(0);
  const order = spans.map((_, i) => i).sort((a, b) => spans[a][0] - spans[b][0] || spans[a][1] - spans[b][1]);
  for (const i of order) {
    const free = ends.findIndex((end) => end < spans[i][0]);
    level[i] = free < 0 ? ends.length : free;
    ends[level[i]] = spans[i][1];
  }
  return level;
}

/** Where everything stands across the map, and how many levels it takes. */
function plan(data: MapData, narrow: boolean) {
  const at = new Map(data.servers.map((s, i) => [s.id, i]));
  const tunnels = data.tunnels.filter((t) => at.has(t.a) && at.has(t.b));
  const crowded = tunnels.length > CROWDED;
  const level = crowded
    ? pack(tunnels.map((t) => [Math.min(at.get(t.a)!, at.get(t.b)!), Math.max(at.get(t.a)!, at.get(t.b)!)]))
    : tunnels.map((_, i) => i);
  const levels = level.reduce((n, l) => Math.max(n, l + 1), 1);
  const yH = narrow ? 110 : 150;
  const base = yH + (narrow ? 52 : 64);
  const foot = 44;
  // As tall as the levels need, up to a point; from there on they come closer.
  const need = Math.min(base + (levels - 1) * (crowded ? 20 : narrow ? 28 : 32) + foot, narrow ? 560 : 640);
  return { tunnels, crowded, level, levels, yH, base, foot, need };
}

export function startMap(canvas: HTMLCanvasElement, opts: MapOptions): () => void {
  let raf = 0;
  let stopped = false;
  let geo: Geo | null = null;
  let last = 0;
  let born = 0;
  let mouse: { x: number; y: number } | null = null;
  let hover: MapHit | null = null;
  const fill = new Map<string, number>();
  const parts = new Map<string, Particle[]>();

  const layout = (W: number, H: number): Geo => {
    const data = opts.data();
    const { servers } = data;
    const rtl = opts.rtl();
    const narrow = W < 640;
    const { tunnels, crowded, level, levels, yH, base, foot } = plan(data, narrow);
    const pad = narrow ? 44 : 110;
    const n = servers.length;
    const pos: Record<string, number> = {};
    servers.forEach((s, i) => {
      const x = n === 1 ? W / 2 : pad + (i * (W - 2 * pad)) / (n - 1);
      pos[s.id] = rtl ? W - x : x;
    });
    const step = Math.min(crowded ? 26 : narrow ? 32 : 38, (H - base - foot) / Math.max(1, levels - 1));
    // The fall from one well to the other, and the sag between them; small where levels are close.
    const fall = crowded ? step * 0.25 : 16;
    const sag = crowded ? step * 0.6 : 26;
    const depth: Record<string, number> = {};
    const chans = tunnels.map((t, i) => {
      const y0 = base + level[i] * step;
      const p0 = { x: pos[t.a], y: y0 };
      const p1 = { x: pos[t.b], y: y0 + fall };
      const c = { x: (p0.x + p1.x) / 2, y: y0 + sag };
      const pts = Array.from({ length: 61 }, (_, i) => quad(p0, c, p1, i / 60));
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      depth[t.a] = Math.max(depth[t.a] ?? 0, p0.y);
      depth[t.b] = Math.max(depth[t.b] ?? 0, p1.y);
      return { t, pts, len };
    });
    const r = rng(11);
    return {
      key: key(W, H),
      yH,
      narrow,
      crowded,
      step,
      pos,
      chans,
      depth,
      stars: Array.from({ length: Math.round(W / 14) }, () => ({ x: r() * W, y: r() * (yH - 70) + 6, z: 0.3 + r() * 0.7, ph: r() * 6.28 })),
      pebbles: Array.from({ length: Math.round(W / 9) }, () => ({ x: r() * W, y: yH + 10 + r() * (H - yH - 14), r: 0.6 + r() * 1.4 })),
      strata: Array.from({ length: 5 }, (_, i) => ({ y: yH + (H - yH) * (0.12 + i * 0.19), amp: 3 + r() * 5, f: 0.004 + r() * 0.005, ph: r() * 6.28 })),
    };
  };

  const key = (W: number, H: number) => {
    const { servers, tunnels } = opts.data();
    return `${W}x${H}${opts.rtl()}${servers.map((s) => s.id).join()}|${tunnels.map((t) => `${t.id}:${t.a}>${t.b}`).join()}`;
  };

  const frame = (now: number) => {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    if (!canvas.isConnected || canvas.getBoundingClientRect().width === 0) return;
    const P = opts.palette();
    // The stylesheet gives the usual height; many tunnels ask for more.
    const width = canvas.getBoundingClientRect().width;
    const wanted = `${plan(opts.data(), width < 640).need}px`;
    if (canvas.style.minHeight !== wanted) canvas.style.minHeight = wanted;
    const { ctx, W, H } = fitCanvas(canvas);
    if (!geo || geo.key !== key(W, H)) geo = layout(W, H);
    const g = geo;
    const { servers, tunnels } = opts.data();
    // The layout is kept while the servers and tunnels stay the same, but what they show
    // (state, rate, labels) is read fresh on every frame.
    const fresh = new Map(tunnels.map((t) => [t.id, t]));
    const current = (t: MapTunnel) => fresh.get(t.id) ?? t;
    const time = now / 1000;
    const dt = Math.min(0.05, last ? time - last : 0.016);
    last = time;
    const still = opts.low();
    // As the map opens the wells are dug first; then the water comes (`fill`).
    if (!born) born = time;
    const age = still ? 9 : time - born;
    const ease = (k: number) => 1 - (1 - clamp(k, 0, 1)) ** 3;
    const dug = (i: number) => ease((age - 0.1 - Math.min(i, 8) * 0.09) / 0.75);
    const rtl = opts.rtl();
    ctx.clearRect(0, 0, W, H);

    // The sky is the card itself, with the last light over the horizon and the moon, or the sun, in it.
    const orbX = W * (rtl ? 0.36 : 0.64);
    const orbY = g.narrow ? 30 : 58;
    const orbR = g.narrow ? 70 : 105;
    const dusk = ctx.createLinearGradient(0, 0, 0, g.yH);
    dusk.addColorStop(0, rgba(P.gold, 0));
    dusk.addColorStop(1, rgba(P.night ? P.gold : "#ffb45e", P.night ? 0.17 : 0.26));
    ctx.fillStyle = dusk;
    ctx.fillRect(0, 0, W, g.yH);
    const halo = ctx.createRadialGradient(orbX, orbY, 0, orbX, orbY, orbR);
    halo.addColorStop(0, P.night ? "rgba(196,216,255,0.20)" : "rgba(255,196,110,0.50)");
    halo.addColorStop(1, P.night ? "rgba(196,216,255,0)" : "rgba(255,196,110,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, g.yH);
    ctx.fillStyle = P.night ? "#dfe8fb" : "#ffc56b";
    ctx.beginPath();
    ctx.arc(orbX, orbY, g.narrow ? 8 : 11, 0, 6.28);
    ctx.fill();
    for (const s of g.stars) {
      if (!P.night) break;
      const a = 0.55 * s.z * (still ? 0.8 : 0.6 + 0.4 * Math.sin(time * 1.3 + s.ph));
      ctx.fillStyle = `rgba(233,240,255,${a})`;
      ctx.fillRect(s.x, s.y, s.z * 1.6, s.z * 1.6);
    }

    // Earth.
    const earth = ctx.createLinearGradient(0, g.yH, 0, H);
    earth.addColorStop(0, P.earth);
    earth.addColorStop(1, P.night ? "#100d0d" : "#ceb399");
    ctx.fillStyle = earth;
    ctx.fillRect(0, g.yH, W, H - g.yH);
    ctx.lineWidth = 9;
    ctx.strokeStyle = P.night ? "rgba(214,160,110,0.045)" : "rgba(120,72,34,0.075)";
    for (const l of g.strata) {
      ctx.beginPath();
      for (let x = -10; x <= W + 10; x += 20) ctx.lineTo(x, l.y + Math.sin(x * l.f + l.ph) * l.amp + Math.sin(x * l.f * 2.7) * l.amp * 0.4);
      ctx.stroke();
    }
    ctx.fillStyle = rgba(P.gold, P.night ? 0.07 : 0.12);
    for (const q of g.pebbles) {
      ctx.beginPath();
      ctx.arc(q.x, q.y, q.r, 0, 6.28);
      ctx.fill();
    }

    // Shafts: open wells, with the light falling down them and spreading at the water.
    servers.forEach((s, i) => {
      const x = g.pos[s.id];
      const k = dug(i);
      if (k <= 0) return;
      const w = g.narrow ? 5 : 7;
      const foot = g.yH + ((g.depth[s.id] ?? g.yH + 40) + 6 - g.yH) * k;
      ctx.fillStyle = P.bed;
      ctx.fillRect(x - w, g.yH, w * 2, foot - g.yH);
      ctx.fillStyle = rgba(P.gold, 0.55);
      ctx.fillRect(x - w - 1.5, g.yH, 1.5, foot - g.yH);
      ctx.fillRect(x + w, g.yH, 1.5, foot - g.yH);
      if (s.st === "down") return;
      const wide = g.narrow ? 16 : 26;
      const sway = still ? 0 : Math.sin(time * 0.5 + i * 1.7) * 0.05;
      const beam = ctx.createLinearGradient(0, g.yH, 0, foot + 14);
      const light = P.night ? "174,208,255" : "255,236,190";
      beam.addColorStop(0, `rgba(${light},${(P.night ? 0.62 : 0.95) + sway})`);
      beam.addColorStop(1, `rgba(${light},0)`);
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(x - w + 1, g.yH);
      ctx.lineTo(x + w - 1, g.yH);
      ctx.lineTo(x + w + 1, g.yH + (foot - g.yH) * 0.4);
      ctx.lineTo(x + wide, foot + 14);
      ctx.lineTo(x - wide, foot + 14);
      ctx.lineTo(x - w - 1, g.yH + (foot - g.yH) * 0.4);
      ctx.fill();
    });

    // On a crowded map what is chosen (a tunnel, or a server with all of its own) stands out
    // and the rest steps back.
    const chosen = (t: MapTunnel) => hover !== null && (hover.kind === "tunnel" ? hover.id === t.id : hover.id === t.a || hover.id === t.b);
    const thin = g.crowded ? Math.min(1, g.step / 20) : 1;

    // Channels.
    ctx.lineCap = "round";
    for (const ch of g.chans) {
      const t = current(ch.t);
      const lit = hover?.kind === "tunnel" && hover.id === t.id;
      const seen = g.crowded && hover && !chosen(t) ? 0.16 : 1;
      ctx.globalAlpha = seen;
      const target = t.st === "off" || age < 0.75 ? 0 : 1;
      const cur = fill.get(t.id) ?? 0;
      const speed = still ? 10 : 1.1;
      const now2 = cur < target ? Math.min(target, cur + dt * speed) : Math.max(target, cur - dt * speed);
      fill.set(t.id, now2);
      const reach = t.st === "down" ? 0.55 : 1;
      const path = (from: number, to: number) => {
        ctx.beginPath();
        for (let i = Math.floor(from * 60); i <= Math.ceil(to * 60); i++) {
          if (i === Math.floor(from * 60)) ctx.moveTo(ch.pts[i].x, ch.pts[i].y);
          else ctx.lineTo(ch.pts[i].x, ch.pts[i].y);
        }
      };
      ctx.lineWidth = (g.narrow || g.crowded ? 12 : 16) * thin;
      ctx.strokeStyle = P.bed;
      path(0, 1);
      ctx.stroke();
      if (t.st === "off" || now2 < 1) {
        ctx.save();
        ctx.setLineDash([4, 6]);
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = rgba(P.text3, lit ? 0.9 : 0.55);
        path(0, 1);
        ctx.stroke();
        ctx.restore();
      }
      const w = Math.min(now2, reach);
      if (w > 0.01) {
        const a = ch.pts[0];
        const b = ch.pts[60];
        const grad = ctx.createLinearGradient(a.x, 0, b.x, 0);
        grad.addColorStop(0, P.waterDeep);
        grad.addColorStop(1, lit ? P.waterBright : P.water);
        // the light the water gives to the earth around it
        if (P.night && t.st === "up") {
          ctx.lineWidth = (g.narrow || g.crowded ? 24 : 34) * thin;
          ctx.strokeStyle = rgba(P.water, 0.055 + 0.07 * clamp(t.rate / 500, 0, 1));
          path(0, w);
          ctx.stroke();
        }
        ctx.lineWidth = (g.narrow || g.crowded ? 6 : 8) * thin;
        ctx.strokeStyle = grad;
        ctx.globalAlpha = seen * (still ? 0.35 + 0.65 * clamp(t.rate / 400, 0.2, 1) : 1);
        path(0, w);
        ctx.stroke();
        ctx.globalAlpha = seen;
      }
      if (t.st === "down" && now2 > 0.5) {
        const b = ch.pts[Math.round(reach * 60)];
        const k = still ? 0.5 : (time * 0.8) % 1;
        ctx.strokeStyle = rgba(P.danger, 1 - k);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 6 + k * 16, 0, 6.28);
        ctx.stroke();
        ctx.fillStyle = P.danger;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 4, 0, 6.28);
        ctx.fill();
        ctx.save();
        ctx.setLineDash([3, 5]);
        ctx.strokeStyle = rgba(P.danger, 0.5);
        ctx.lineWidth = 1.2;
        path(reach, 1);
        ctx.stroke();
        ctx.restore();
      }
      // Particles: downloads flow from the exit to the entry, uploads the other way.
      if (!still && t.st === "up") {
        const list = parts.get(t.id) ?? [];
        parts.set(t.id, list);
        const want = Math.round(clamp(6 + t.rate / 9, 6, 56));
        while (list.length < want) list.push({ k: Math.random(), dir: Math.random() < 0.8 ? -1 : 1, s: 0.5 + Math.random() * 0.7, j: Math.random() * 6 });
        list.length = Math.min(list.length, want);
        const v = clamp(50 + t.rate * 0.35, 50, 240) / ch.len;
        ctx.globalCompositeOperation = P.night ? "lighter" : "source-over";
        for (const q of list) {
          q.k += q.dir * v * dt * (q.dir < 0 ? 1 : 0.8);
          if (q.k < 0) q.k += 1;
          if (q.k > 1) q.k -= 1;
          if (q.k > now2) continue;
          const i = q.k * 60;
          const i0 = Math.floor(i);
          const f = i - i0;
          const a = ch.pts[i0];
          const b = ch.pts[Math.min(60, i0 + 1)];
          const x = lerp(a.x, b.x, f);
          const y = lerp(a.y, b.y, f) + Math.sin(time * 3 + q.j) * 1.5;
          const r = (q.dir < 0 ? 7 : 5) * q.s * (g.narrow || g.crowded ? 0.8 : 1) * thin;
          ctx.globalAlpha = seen * (q.dir < 0 ? 1 : 0.6);
          ctx.drawImage(P.sprite, x - r, y - r, r * 2, r * 2);
        }
        ctx.globalCompositeOperation = "source-over";
      }
    }
    ctx.globalAlpha = 1;

    // Channel labels: a pill with the name, and the rate (or the state) after it. Each part
    // is drawn on its own, left to right, so a number and its unit never turn around in RTL.
    // A crowded map has them only on what is chosen, or on what is broken while nothing is,
    // and never one over another.
    ctx.textBaseline = "middle";
    ctx.direction = "ltr";
    const placed: { x: number; y: number; w: number }[] = [];
    g.chans.forEach((ch, i) => {
      const t = current(ch.t);
      if (g.crowded && !(hover ? chosen(t) : t.st === "down")) return;
      const fs = g.narrow ? 10 : 12;
      const nameFont = uiFont(600, fs);
      const valueFont = uiFont(500, fs);
      ctx.font = nameFont;
      const nw = ctx.measureText(t.label).width;
      ctx.font = valueFont;
      const vw = ctx.measureText(t.value).width;
      const gap = 8;
      const padX = 9;
      const w = nw + gap + vw + padX * 2 + 8;
      const h = g.narrow ? 18 : 22;
      // `aside` moves it off the channel: past its left end (-1) or its right one (1)
      const spot = (k: number, aside = 0) => {
        const p = ch.pts[Math.round(k * 60)];
        return { x: clamp(p.x - w / 2 + aside * (w / 2 + 10), 6, W - w - 6), y: p.y - (g.crowded ? 0 : g.narrow ? 13 : 17), w };
      };
      const free = (s: { x: number; y: number }) => placed.every((o) => Math.abs(o.y - s.y) >= h || s.x + w + 4 < o.x || o.x + o.w + 4 < s.x);
      const left = ch.pts[0].x < ch.pts[60].x ? -1 : 1;
      const at = g.crowded ? [spot(0.5), spot(0.25), spot(0.75), spot(0, left), spot(1, -left)].find(free) : spot(0.3 + 0.13 * (i % 3));
      if (!at) return;
      placed.push(at);
      const { x, y } = at;
      const lit = hover?.kind === "tunnel" && hover.id === t.id;
      ctx.fillStyle = rgba(P.night ? P.s1 : "#ffffff", 0.94);
      ctx.beginPath();
      ctx.roundRect(x, y - h / 2, w, h, h / 2);
      ctx.fill();
      if (lit) {
        ctx.strokeStyle = t.st === "down" ? P.danger : t.st === "up" ? P.water : P.text3;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      // the state dot, then the two parts in reading order
      const dotX = rtl ? x + w - padX - 2 : x + padX + 2;
      ctx.fillStyle = t.st === "up" ? P.water : t.st === "down" ? P.danger : P.text3;
      ctx.beginPath();
      ctx.arc(dotX, y + 0.5, 3, 0, 6.28);
      ctx.fill();
      const inner = rtl ? x + padX : x + padX + 8;
      const nameX = rtl ? inner + vw + gap : inner;
      const valueX = rtl ? inner : inner + nw + gap;
      ctx.textAlign = "left";
      ctx.font = nameFont;
      ctx.fillStyle = t.st === "off" ? P.text3 : P.text;
      ctx.fillText(t.label, nameX, y + 1);
      ctx.font = valueFont;
      ctx.fillStyle = t.st === "up" ? P.water : t.st === "down" ? P.danger : P.text3;
      ctx.fillText(t.value, valueX, y + 1);
    });
    ctx.direction = rtl ? "rtl" : "ltr";
    if (g.crowded && !hover) {
      ctx.textAlign = "center";
      ctx.font = uiFont(400, 12);
      ctx.fillStyle = P.text3;
      ctx.fillText(opts.hint(), W / 2, H - 15);
    }

    // The horizon, the mounds and the servers' names.
    ctx.strokeStyle = P.gold;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, g.yH);
    ctx.lineTo(W, g.yH);
    ctx.stroke();
    // Where the wells stand close, their names take two rows and lose the line under them.
    const close = servers.length > 1 && Math.abs(g.pos[servers[1].id] - g.pos[servers[0].id]) < 110;
    servers.forEach((s, i) => {
      const x = g.pos[s.id];
      const lit = hover?.kind === "server" && hover.id === s.id;
      ctx.fillStyle = P.gold;
      ctx.beginPath();
      ctx.ellipse(x, g.yH, (lit ? 22 : 18) * ease((age - i * 0.08) / 0.5), (lit ? 13 : 11) * ease((age - i * 0.08) / 0.5), 0, Math.PI, 0);
      ctx.fill();
      // the mouth of the well in its mound
      ctx.fillStyle = P.bed;
      ctx.beginPath();
      ctx.ellipse(x, g.yH, g.narrow ? 5 : 7, 5 * ease(age / 0.6), 0, Math.PI, 0);
      ctx.fill();
      const lift = (g.narrow || close) && i % 2 ? 26 : 0;
      ctx.textAlign = "center";
      ctx.font = uiFont(600, g.narrow ? 11 : 14);
      ctx.fillStyle = P.text;
      const ny = g.yH - (g.narrow || close ? 26 : 44) - lift;
      const nw = ctx.measureText(s.name).width;
      const lx = clamp(x, nw / 2 + 18, W - nw / 2 - 18);
      ctx.fillText(s.name, lx, ny);
      ctx.fillStyle = s.st === "up" ? P.water : s.st === "warn" ? P.warn : P.danger;
      ctx.beginPath();
      ctx.arc(lx - (nw / 2 + 8) * (rtl ? -1 : 1), ny, 3.5, 0, 6.28);
      ctx.fill();
      if (!g.narrow && !close) {
        ctx.font = uiFont(400, 12);
        ctx.fillStyle = P.text3;
        ctx.fillText(s.sub, lx, ny + 18);
      }
    });

    // What a finger chose has no pointer over it to keep it up to date.
    if (hover?.touch && !(hover.kind === "server" ? servers : tunnels).some((x) => x.id === hover?.id)) {
      hover = null;
      opts.onHover(null);
    }
    if (mouse) {
      const h = hit(g, opts.data(), mouse.x, mouse.y);
      if (h?.id !== hover?.id || h?.kind !== hover?.kind) {
        hover = h;
        opts.onHover(h);
        canvas.style.cursor = h ? "pointer" : "default";
      } else if (h) opts.onHover(h);
    }
  };

  const hit = (g: Geo, data: MapData, x: number, y: number): MapHit | null => {
    let best: MapHit | null = null;
    if (y > g.yH - 70 && y < g.yH + 8) {
      // the nearest one: many wells stand closer than a finger is wide
      let near = 40;
      for (const s of data.servers) {
        const d = Math.abs(x - g.pos[s.id]);
        if (d < near) {
          near = d;
          best = { kind: "server", id: s.id, x, y };
        }
      }
      if (best) return best;
    }
    let bd = 14;
    for (const ch of g.chans) {
      for (const p of ch.pts) {
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < bd) {
          bd = d;
          best = { kind: "tunnel", id: ch.t.id, x, y };
        }
      }
    }
    return best;
  };

  // A finger does not hover: the first tap chooses, the second opens, one elsewhere lets go.
  let finger = false;
  const onDown = (e: PointerEvent) => {
    finger = e.pointerType === "touch";
    if (finger) mouse = null;
    if (finger && hover && e.target !== canvas) {
      hover = null;
      opts.onHover(null);
    }
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    const r = canvas.getBoundingClientRect();
    mouse = { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onLeave = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    mouse = null;
    if (hover) opts.onHover(null);
    hover = null;
    canvas.style.cursor = "default";
  };
  const onClick = (e: MouseEvent) => {
    if (finger && geo) {
      const r = canvas.getBoundingClientRect();
      const h = hit(geo, opts.data(), e.clientX - r.left, e.clientY - r.top);
      if (!h || h.id !== hover?.id || h.kind !== hover.kind) {
        hover = h && { ...h, touch: true };
        opts.onHover(hover);
        return;
      }
    }
    if (hover) opts.onOpen(hover);
  };
  document.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("click", onClick);
  raf = requestAnimationFrame(frame);

  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
    document.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerleave", onLeave);
    canvas.removeEventListener("click", onClick);
  };
}
