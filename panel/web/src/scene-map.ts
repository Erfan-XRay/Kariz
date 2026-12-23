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
}

export interface MapOptions {
  data: () => MapData;
  palette: () => Palette;
  low: () => boolean;
  rtl: () => boolean;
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
  pos: Record<string, number>;
  chans: { t: MapTunnel; pts: { x: number; y: number }[]; len: number }[];
  depth: Record<string, number>;
  stars: { x: number; y: number; z: number; ph: number }[];
  pebbles: { x: number; y: number; r: number }[];
  /** The layers of the earth, as lines across the width. */
  strata: { y: number; amp: number; f: number; ph: number }[];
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
    const { servers, tunnels } = opts.data();
    const rtl = opts.rtl();
    const narrow = W < 640;
    const yH = narrow ? 110 : 150;
    const pad = narrow ? 44 : 110;
    const n = servers.length;
    const pos: Record<string, number> = {};
    servers.forEach((s, i) => {
      const x = n === 1 ? W / 2 : pad + (i * (W - 2 * pad)) / (n - 1);
      pos[s.id] = rtl ? W - x : x;
    });
    const base = yH + (narrow ? 52 : 64);
    const levels = Math.max(1, tunnels.length);
    const step = Math.min(narrow ? 32 : 38, (H - base - 44) / Math.max(1, levels - 1));
    const depth: Record<string, number> = {};
    const chans = tunnels
      .filter((t) => pos[t.a] !== undefined && pos[t.b] !== undefined)
      .map((t, level) => {
        const y0 = base + level * step;
        const p0 = { x: pos[t.a], y: y0 };
        const p1 = { x: pos[t.b], y: y0 + 16 };
        const c = { x: (p0.x + p1.x) / 2, y: y0 + 26 };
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
    return `${W}x${H}${opts.rtl()}${servers.map((s) => s.id).join()}|${tunnels.map((t) => t.id).join()}`;
  };

  const frame = (now: number) => {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    if (!canvas.isConnected || canvas.getBoundingClientRect().width === 0) return;
    const P = opts.palette();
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

    // Channels.
    ctx.lineCap = "round";
    for (const ch of g.chans) {
      const t = current(ch.t);
      const lit = hover?.kind === "tunnel" && hover.id === t.id;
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
      ctx.lineWidth = g.narrow ? 12 : 16;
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
          ctx.lineWidth = g.narrow ? 24 : 34;
          ctx.strokeStyle = rgba(P.water, 0.055 + 0.07 * clamp(t.rate / 500, 0, 1));
          path(0, w);
          ctx.stroke();
        }
        ctx.lineWidth = g.narrow ? 6 : 8;
        ctx.strokeStyle = grad;
        ctx.globalAlpha = still ? 0.35 + 0.65 * clamp(t.rate / 400, 0.2, 1) : 1;
        path(0, w);
        ctx.stroke();
        ctx.globalAlpha = 1;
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
          const r = (q.dir < 0 ? 7 : 5) * q.s * (g.narrow ? 0.8 : 1);
          ctx.globalAlpha = q.dir < 0 ? 1 : 0.6;
          ctx.drawImage(P.sprite, x - r, y - r, r * 2, r * 2);
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
      }
    }

    // Channel labels: a pill with the name, and the rate (or the state) after it. Each part
    // is drawn on its own, left to right, so a number and its unit never turn around in RTL.
    ctx.textBaseline = "middle";
    ctx.direction = "ltr";
    g.chans.forEach((ch, i) => {
      const t = current(ch.t);
      const p = ch.pts[Math.round((0.3 + 0.13 * (i % 3)) * 60)];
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
      const x = clamp(p.x - w / 2, 6, W - w - 6);
      const y = p.y - (g.narrow ? 13 : 17);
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

    // The horizon, the mounds and the servers' names.
    ctx.strokeStyle = P.gold;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, g.yH);
    ctx.lineTo(W, g.yH);
    ctx.stroke();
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
      const lift = g.narrow && i % 2 ? 26 : 0;
      ctx.textAlign = "center";
      ctx.font = uiFont(600, g.narrow ? 11 : 14);
      ctx.fillStyle = P.text;
      const ny = g.yH - (g.narrow ? 26 : 44) - lift;
      const nw = ctx.measureText(s.name).width;
      const lx = clamp(x, nw / 2 + 18, W - nw / 2 - 18);
      ctx.fillText(s.name, lx, ny);
      ctx.fillStyle = s.st === "up" ? P.water : s.st === "warn" ? P.warn : P.danger;
      ctx.beginPath();
      ctx.arc(lx - (nw / 2 + 8) * (rtl ? -1 : 1), ny, 3.5, 0, 6.28);
      ctx.fill();
      if (!g.narrow) {
        ctx.font = uiFont(400, 12);
        ctx.fillStyle = P.text3;
        ctx.fillText(s.sub, lx, ny + 18);
      }
    });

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
    for (const s of data.servers) {
      if (Math.abs(x - g.pos[s.id]) < 40 && y > g.yH - 70 && y < g.yH + 8) return { kind: "server", id: s.id, x, y };
    }
    let best: MapHit | null = null;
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

  const onMove = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    mouse = { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onLeave = () => {
    mouse = null;
    if (hover) opts.onHover(null);
    hover = null;
    canvas.style.cursor = "default";
  };
  const onClick = () => {
    if (hover) opts.onOpen(hover);
  };
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("click", onClick);
  raf = requestAnimationFrame(frame);

  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerleave", onLeave);
    canvas.removeEventListener("click", onClick);
  };
}
