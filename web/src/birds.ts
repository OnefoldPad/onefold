// The paper birds: a folded crane made of flat pieces, and a sky full of them that makes way for the pointer. Drawn by hand on a canvas, no library.
// The top half has no browser in it, so the build can draw the same birds as a file. People who asked for less motion get one still picture.
type V = [number, number, number];
type RGB = readonly [number, number, number];
export type Face = { p: [number, number][]; from: string; to: string; edge: string };
export type Pose = { x: number; y: number; size: number; yaw: number; pitch: number; roll: number; tilt: number; flap: number; tip: number; air: number; lift: number };

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c: RGB) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V): V => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// ---------------------------------------------------------------- one bird
const DAY = { deep: [150, 50, 4], tang: [243, 106, 10], glow: [255, 152, 52], pale: [255, 196, 122], far: [255, 205, 150] } as const;
const DUSK = { deep: [104, 34, 8], tang: [222, 92, 14], glow: [250, 134, 42], pale: [255, 178, 104], far: [196, 118, 78] } as const;
const SUN = unit([-0.5, 0.78, 0.42]);
type Part = { k: number; t: [V, V, V][]; shade: number[] };

/** The pieces of paper: x forward, y up, z to the side. */
function pieces(flap: number, tip: number): Part[] {
  const body: Part = { k: 0, t: [], shade: [] }, wings: Part[] = [];
  const add = (p: Part, a: V, b: V, c: V, shade = 0) => (p.t.push([a, b, c]), p.shade.push(shade));
  for (const s of [1, -1]) {
    const m = (x: number, y: number, z: number): V => [x, y, z * s];
    const F: V = [0.4, 0.02, 0], R: V = [-0.42, 0.02, 0], K: V = [0.02, -0.34, 0], T: V = [0, 0.13, 0], S = m(0, 0.04, 0.11);
    add(body, F, S, K); add(body, S, R, K); add(body, F, S, T); add(body, S, R, T);
    // neck, head and tail: folded strips, wide where they leave the body
    add(body, [0.1, -0.26, 0], m(0.36, 0.06, 0.1), [0.93, 0.6, 0]); add(body, [0.4, 0.08, 0], m(0.36, 0.06, 0.1), [0.93, 0.6, 0], 0.06);
    add(body, [0.8, 0.47, 0], m(0.86, 0.55, 0.06), [1.24, 0.4, 0], 0.12); add(body, [0.93, 0.62, 0], m(0.86, 0.55, 0.06), [1.24, 0.4, 0], 0.16);
    add(body, [-0.1, -0.26, 0], m(-0.38, 0.06, 0.11), [-1.02, 0.62, 0], -0.04); add(body, [-0.42, 0.08, 0], m(-0.38, 0.06, 0.11), [-1.02, 0.62, 0], 0.04);
    // a wing: root, middle and tip, with a raised crease along it
    const w: Part = { k: s, t: [], shade: [] }, sa = Math.sin(flap), ca = Math.cos(flap), sb = Math.sin(tip), cb = Math.cos(tip);
    const at = (x: number, l1: number, l2: number, up = 0) => m(x, 0.05 + sa * l1 + sb * l2 + up, 0.015 + ca * l1 + cb * l2);
    const rf = at(0.34, 0, 0), rb = at(-0.36, 0, 0), rc = at(0, 0, 0, 0.03), mf = at(0.27, 0.62, 0), mb = at(-0.31, 0.62, 0), mc = at(-0.01, 0.62, 0, 0.065), t = at(-0.16, 0.62, 0.86);
    add(w, rf, mf, mc, 0.03); add(w, rf, mc, rc, 0.03); add(w, rc, mc, mb, -0.05); add(w, rc, mb, rb, -0.05); add(w, mf, t, mc, 0.07); add(w, mc, t, mb, -0.03);
    wings.push(w);
  }
  return [body, ...wings];
}

/** The pieces of one bird as flat shapes on the screen, the farthest first. `dusk` goes from 0 (light theme) to 1 (dark theme). */
export function bird(o: Pose, dusk = 0): Face[] {
  const cp = Math.cos(o.pitch), f: V = unit([Math.cos(o.yaw) * cp, Math.sin(o.pitch), Math.sin(o.yaw) * cp + 0.0001]);
  const r = unit(cross(f, unit([o.roll, 1, o.tilt]))), u = cross(r, f), s = o.size;
  const turn = (p: V): V => [p[0] * f[0] + p[1] * u[0] + p[2] * r[0], p[0] * f[1] + p[1] * u[1] + p[2] * r[1], p[0] * f[2] + p[1] * u[2] + p[2] * r[2]];
  const C = dusk <= 0 ? DAY : dusk >= 1 ? DUSK : { deep: mix(DAY.deep, DUSK.deep, dusk), tang: mix(DAY.tang, DUSK.tang, dusk), glow: mix(DAY.glow, DUSK.glow, dusk), pale: mix(DAY.pale, DUSK.pale, dusk), far: mix(DAY.far, DUSK.far, dusk) };
  const tone = (v: number) => { const q = clamp(v, 0, 1); return css(mix(q < 0.5 ? mix(C.deep, C.tang, q * 2) : q < 0.85 ? mix(C.tang, C.glow, (q - 0.5) / 0.35) : mix(C.glow, C.pale, ((q - 0.85) / 0.15) * 0.8), C.far, o.air * 0.5)); };
  // far wing, body, near wing: whole parts are ordered first, so that nothing jumps while a wing beats
  const side = r[2] >= 0 ? 1 : -1, out: Face[] = [];
  for (const part of pieces(o.flap, o.tip).sort((a, b) => a.k * side - b.k * side)) {
    const list = part.t.map((t, i) => { const p = [turn(t[0]), turn(t[1]), turn(t[2])] as const; return { p, i, z: p[0][2] + p[1][2] + p[2][2] }; }).sort((a, b) => a.z - b.z);
    for (const { p, i } of list) {
      let n = unit(cross(sub(p[1], p[0]), sub(p[2], p[0])));
      if (n[2] < 0) n = [-n[0], -n[1], -n[2]];
      const d = dot(n, SUN), v = (d > 0 ? 0.3 + 0.7 * d : 0.3 - 0.34 * d) + part.shade[i]! + o.lift; // paper lets some light through from behind
      out.push({ p: p.map((q) => { const e = s * (1 + q[2] * 0.1); return [o.x + q[0] * e, o.y - q[1] * e] as [number, number]; }), from: tone(v - 0.055), to: tone(v + 0.055), edge: tone(v + 0.1) });
    }
  }
  return out;
}

/** Always the same numbers for the same seed. */
export const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** The same birds as an SVG file, for places that do not move. */
export function drawing(w: number, h: number, list: Pose[]): string {
  let defs = "", body = "", n = 0;
  const f = (v: number) => v.toFixed(1);
  for (const o of [...list].sort((a, b) => a.size - b.size))
    for (const { p, from, to, edge } of bird(o)) {
      const [a, b, c] = p as [[number, number], [number, number], [number, number]], id = `g${n++}`;
      defs += `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f(a[0])}" y1="${f(a[1])}" x2="${f((b[0] + c[0]) / 2)}" y2="${f((b[1] + c[1]) / 2)}"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;
      body += `<path fill="url(#${id})" stroke="${edge}" stroke-width="${f(Math.max(0.4, o.size * 0.008))}" stroke-linejoin="round" d="M${p.map((q) => q.map(f).join(" ")).join("L")}Z"/>`;
    }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><defs>${defs}</defs>${body}</svg>`;
}

// ---------------------------------------------------------------- the flock
type Box = { l: number; t: number; r: number; b: number };
type Bird = {
  x: number; y: number; vx: number; vy: number; size: number; air: number; yaw: number; pitch: number; roll: number; tilt: number; side: number;
  beat: number; pace: number; seed: number; course: number; free: number; cruise: number;
};
export type World = { w: number; h: number; top: number; low: number; keep: Box[]; most: number; big: number; gap: number };

/** Everything that moves, without a screen: where each bird is, and what it wants. */
export class Flock {
  birds: Bird[] = [];
  world: World;
  private rand: () => number;
  private time = 0;
  private near = { x: 0, y: 0, at: -99 };
  constructor(world: World, seed = 5) {
    this.world = world;
    this.rand = dice(seed);
    this.fill();
  }
  /** Spreads the birds over the free sky: few big ones, many small ones, none on the words. */
  fill() {
    const { w, h, top, low, most, big, gap } = this.world, R = this.rand, many = Math.round(clamp((w * h) / gap, Math.min(5, most), most));
    this.birds = [];
    for (let tries = 0; this.birds.length < many && tries < 9000; tries++) {
      const n = this.birds.length, kind = n < many * 0.11 ? 0 : n < many * 0.36 ? 1 : 2, size = big * (kind === 0 ? 0.8 + R() * 0.2 : kind === 1 ? 0.4 + R() * 0.16 : 0.16 + R() * 0.15);
      const x = size + R() * (w - size * 2), y = top + size + R() * Math.max(1, h - low - top - size * 2);
      if (this.world.keep.some((k) => x > k.l - size * 1.15 && x < k.r + size * 1.15 && y > k.t - size && y < k.b + size)) continue; // no room beside the words: fewer birds
      if (this.birds.some((o) => Math.hypot(o.x - x, o.y - y) < (o.size + size) * (tries < 5000 ? 1.35 : 0.9))) continue;
      const course = (R() < 0.5 ? 0 : Math.PI) + (R() - 0.5) * 1.1, cruise = 26 + size * 0.42 + R() * 14;
      const o: Bird = {
        x, y, vx: Math.cos(course) * cruise, vy: Math.sin(course) * cruise * 0.4, size, air: clamp((big * 0.3 - size) / (big * 0.16), 0, 1), yaw: 0, pitch: 0, roll: 0, tilt: 0.55 + R() * 0.45, side: (R() - 0.35) * 0.7,
        beat: R() * 6.28, pace: 9.5 - 4.2 * Math.min(1, size / big) + R(), seed: R() * 100, course, free: 0, cruise,
      };
      o.yaw = this.heading(o);
      this.birds.push(o);
    }
  }
  /** Is a bird on the words? That happens when words arrive after the birds. */
  covers() {
    return this.birds.some((o) => this.world.keep.some((k) => o.x > k.l - o.size && o.x < k.r + o.size && o.y > k.t - o.size * 0.8 && o.y < k.b + o.size * 0.8));
  }
  private heading(o: Bird) {
    return Math.acos(clamp(o.vx / Math.sqrt(o.vx * o.vx + 0.15 * o.vy * o.vy + 60), -1, 1));
  }
  /** The pointer moved here. */
  shy(x: number, y: number) {
    this.near = { x, y, at: this.time };
  }
  /** A click: everybody away from here for a moment. */
  scatter(x: number, y: number) {
    for (const o of this.birds) {
      const dx = o.x - x, dy = o.y - y, d = Math.hypot(dx, dy) || 1, push = 420 * Math.exp(-d / 240), a = Math.atan2(dy, dx) + (this.rand() - 0.5) * 0.7;
      o.vx += Math.cos(a) * push;
      o.vy += Math.sin(a) * push * 0.8;
      if (push < 25) continue;
      o.free = 0.5 + this.rand() * 0.5;
      o.course = a;
    }
  }
  step(dt: number) {
    const { w, h, top, low, keep, big } = this.world, R = this.rand, floor = h - low;
    this.time += dt;
    // the pointer counts for a while after it moved, then the sky closes again
    const shy = clamp(1.6 - (this.time - this.near.at) / 1.2, 0, 1), room = clamp(w * 0.13, 70, 190);
    for (const o of this.birds) {
      o.free = Math.max(0, o.free - dt);
      // a slow course of its own that wanders
      o.course += (Math.sin(this.time * 0.31 + o.seed) * 0.35 + Math.sin(this.time * 0.13 + o.seed * 3.1) * 0.3 - Math.sin(o.course * 2) * 0.3) * dt; // mostly level
      let dx = Math.cos(o.course) * o.cruise, dy = Math.sin(o.course) * o.cruise * 0.45;
      const m = o.size * 1.25;
      if ((o.x < m + 20 && dx < 0) || (o.x > w - m - 20 && dx > 0)) (o.course = Math.PI - o.course), (dx = -dx);
      if (o.x < m) dx += (m - o.x) * 1.4;
      if (o.x > w - m) dx -= (o.x - w + m) * 1.4;
      if (o.y < top + m) dy += (top + m - o.y) * 1.4;
      if (o.y > floor - m * 0.8) dy -= (o.y - floor + m * 0.8) * 1.4;
      let k = 1.5;
      if (o.free > 0) k = 0.9;
      let ax = (dx - o.vx) * k, ay = (dy - o.vy) * k;
      // the pointer comes close: turn away in time, softly, and keep going that way
      const px = o.x - this.near.x, py = o.y - this.near.y, pd = Math.hypot(px, py) || 1, reach = room + o.size;
      if (shy > 0 && pd < reach) {
        const e = 1 - pd / reach, f = e * e * (3 - 2 * e) * 640 * shy;
        ax += (px / pd) * f;
        ay += (py / pd) * f * 0.8;
        const away = Math.atan2(py, px) - o.course;
        o.course += Math.atan2(Math.sin(away), Math.cos(away)) * Math.min(1, dt * 5 * e * shy);
      }
      // not on the words, and not on each other
      for (const b of keep) {
        const p = o.size * 0.95 + 10, l = o.x - (b.l - p), r = b.r + p - o.x, t = o.y - (b.t - p), u = b.b + p - o.y;
        if (l > 0 && r > 0 && t > 0 && u > 0) {
          const f = (460 + 700 * shy) * (1 + Math.min(l, r, t, u) / 60), s = Math.min(l, r, t, u);
          if (s === u) ay += f; else if (s === t) ay -= f; else if (s === l) { ax -= f; if (dx > 0) o.course = Math.PI - o.course; } else { ax += f; if (dx < 0) o.course = Math.PI - o.course; }
        }
      }
      for (const q of this.birds) {
        if (q === o) continue;
        const ex = o.x - q.x, ey = o.y - q.y, near = (o.size + q.size) * 0.95, d2 = ex * ex + ey * ey;
        if (d2 < near * near && d2 > 0.01) { const d = Math.sqrt(d2), f = (1 - d / near) * 260 * (q.size / (o.size + q.size)) * 1.6; (ax += (ex / d) * f), (ay += (ey / d) * f); }
      }
      const a = Math.hypot(ax, ay), most = 1300;
      if (a > most) (ax *= most / a), (ay *= most / a);
      o.vx += ax * dt;
      o.vy += ay * dt;
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      // the body turns after the flight: round towards us, never through itself
      const old = o.yaw, v = Math.hypot(o.vx, o.vy);
      o.yaw += clamp((this.heading(o) - o.yaw) * 3, -2.8, 2.8) * dt;
      o.pitch += (clamp((-o.vy / (v + 24)) * 0.75, -0.55, 0.7) - o.pitch) * Math.min(1, dt * 4);
      o.roll += (clamp(((old - o.yaw) / Math.max(dt, 0.001)) * 0.28, -0.7, 0.7) - o.roll) * Math.min(1, dt * 5);
      o.beat += dt * o.pace * (0.8 + clamp((a / 900) + v / 700, 0, 1.1));
    }
  }
  poses(): Pose[] {
    return this.birds.map((o) => {
      // wings beat for a while and then glide for a while; work makes them beat
      const work = clamp(Math.hypot(o.vx, o.vy) / 260, 0, 1), glide = 0.5 + 0.5 * Math.sin(this.time * 0.55 + o.seed * 7), amp = 0.2 + 0.8 * Math.max(work, clamp(glide * 1.9 - 0.45, 0, 1));
      return {
        x: o.x, y: o.y - Math.cos(o.beat) * o.size * 0.055 * amp, size: o.size, yaw: o.yaw + o.side * (1 - (2 * o.yaw) / Math.PI), pitch: o.pitch, roll: o.roll, tilt: o.tilt,
        flap: 0.34 + 0.5 * amp * Math.sin(o.beat), tip: 0.52 + 0.72 * amp * Math.sin(o.beat - 0.75), air: o.air, lift: 0,
      };
    });
  }
}

// ---------------------------------------------------------------- on the page
type Look = { most: number; big: number; gap: number; low?: number };
const flocks: { theme(): void }[] = [];

/** `sky` holds the canvas, `zone` feels the pointer, `keep` are the words that stay free. */
export function fly(sky: HTMLElement | null, zone: HTMLElement | null, keep: string, look: Look) {
  const canvas = sky?.querySelector("canvas"), g = canvas?.getContext("2d");
  if (!canvas || !g || !zone) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches, root = document.documentElement, dark = () => (root.dataset.theme === "dark" ? 1 : 0);
  let flock: Flock | null = null, dpr = 1, w = 0, h = 0, dusk = dark(), on = false, seen = false, last = 0, slow = 0, times: number[] = [], cut = Infinity;
  const measure = (): World => {
    const at = canvas.getBoundingClientRect(), z = zone.getBoundingClientRect(), scale = clamp(z.width / 1440, 0.52, 1.12);
    // the words themselves, not the wide boxes they stand in
    const words = document.createRange(), boxes = [...zone.querySelectorAll(keep)].map((e) => (words.selectNodeContents(e), words.getBoundingClientRect())).filter((r) => r.width && r.height);
    const heads = [...document.querySelectorAll(".top,.mnav")].map((e) => e.getBoundingClientRect()).filter((r) => r.height && r.bottom > at.top && r.bottom < at.top + z.height * 0.6).map((r) => r.bottom - at.top);
    return {
      w: z.width, h: z.bottom - at.top, top: Math.max(8, ...heads), low: look.low ?? 6, most: Math.min(look.most, cut), big: look.big * scale, gap: look.gap * (scale < 0.8 ? 0.62 : 1),
      keep: boxes.map((r) => ({ l: r.left - at.left, t: r.top - at.top, r: r.right - at.left, b: r.bottom - at.top })),
    };
  };
  const draw = () => {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.lineJoin = "round";
    for (const o of flock!.poses().sort((a, b) => a.size - b.size)) {
      const fine = o.size > 26;
      for (const { p, from, to, edge } of bird(o, dusk)) {
        const [a, b, c] = p as [[number, number], [number, number], [number, number]];
        g.beginPath();
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
        g.lineTo(c[0], c[1]);
        g.closePath();
        if (fine) {
          const s = g.createLinearGradient(a[0], a[1], (b[0] + c[0]) / 2, (b[1] + c[1]) / 2);
          s.addColorStop(0, from);
          s.addColorStop(1, to);
          g.fillStyle = s;
        } else g.fillStyle = to;
        g.fill();
        g.strokeStyle = fine ? edge : to;
        g.lineWidth = Math.max(0.35, o.size * 0.008);
        g.stroke();
      }
    }
  };
  const size = () => {
    const nw = canvas.clientWidth, nh = canvas.clientHeight;
    if (!nw || !nh) return;
    const fresh = !flock || Math.abs(nw - w) > 40;
    (w = nw), (h = nh);
    dpr = Math.min(devicePixelRatio || 1, slow ? 1 : 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) (canvas.width = Math.round(w * dpr)), (canvas.height = Math.round(h * dpr));
    if (fresh) flock = new Flock(measure());
    else {
      flock!.world = measure();
      // birds that fly move away by themselves, birds that hold still get new places
      if (still && flock!.covers()) flock = new Flock(flock!.world);
    }
    draw();
    canvas.classList.add("on");
  };
  const frame = (now: number) => {
    if (!on) return;
    requestAnimationFrame(frame);
    const gap = now - last, dt = Math.min(gap, 50) / 1000;
    last = now;
    dusk += (dark() - dusk) * Math.min(1, dt * 5);
    flock!.step(dt);
    draw();
    // a slow computer gets fewer pixels first, then fewer birds, and in the end a flock that holds still
    if (gap < 200 && times.push(gap) >= 90) {
      const middle = times.sort((a, b) => a - b)[45]!;
      times = [];
      if (middle > 34 && now > 4000) {
        slow++;
        if (slow === 1) size();
        else if (slow === 2) (cut = Math.ceil(flock!.birds.length / 2)), flock!.birds.splice(cut);
        else if (slow > 4) on = seen = false;
      }
    }
  };
  const go = () => {
    if (on || !seen || still || document.hidden || !flock || slow > 4) return;
    on = true;
    last = performance.now();
    requestAnimationFrame(frame);
  };
  const spot = (e: { clientX: number; clientY: number }): [number, number] => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  size();
  flocks.push({ theme: () => { if (!on) (dusk = dark()), draw(); } });
  // letters change their width when the fonts arrive
  void document.fonts?.ready.then(() => { if (flock) size(); });
  let later = 0;
  const again = (wait: number) => { clearTimeout(later); later = window.setTimeout(size, wait); };
  new ResizeObserver(() => again(150)).observe(zone);
  // the name of a token arrives after the page
  new MutationObserver(() => again(40)).observe(zone, { childList: true, characterData: true, subtree: true });
  if (still) return;
  // a finger that scrolls the page is not a pointer that comes close
  zone.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") flock?.shy(...spot(e)); }, { passive: true });
  zone.addEventListener("click", (e) => { if (!(e.target as Element).closest("a,button,input,textarea,select")) flock?.scatter(...spot(e)); }, { passive: true });
  document.addEventListener("visibilitychange", () => (document.hidden ? (on = false) : go()));
  new IntersectionObserver((es) => { seen = es.at(-1)!.isIntersecting; if (seen) go(), again(2100); else on = false; }).observe(sky!);
}
if (typeof addEventListener === "function" && typeof document !== "undefined") addEventListener("onefold-theme", () => flocks.forEach((f) => f.theme()));
