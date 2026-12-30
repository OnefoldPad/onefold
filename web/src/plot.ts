// One price chart, as a line or as candles: drawn by hand, no library, sharp at every width.
import type { Point } from "../../engine/market.ts";
import { $, day, figure, html, type Markup } from "./dom.ts";

export type Unit = "SOL" | "USD";
export type Look = "line" | "candles";
export const money = (n: number, unit: Unit) => (unit === "USD" ? `$${figure(n)}` : `${figure(n)} SOL`);
const time = (at: number, long: boolean) => (long ? day(at) : new Date(at * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }));

/** Neighbours become one candle, so that a year still reads as candles on a phone. */
export function gather(points: Point[], most: number): Point[] {
  if (points.length <= most) return points;
  const step = Math.min(...points.slice(1).map((p, i) => p[0] - points[i]![0]).filter((n) => n > 0)), list: Point[] = [];
  let size = step * Math.ceil(points.length / most);
  while (new Set(points.map((p) => Math.floor(p[0] / size))).size > most) size += step;
  for (const p of points) {
    const at = Math.floor(p[0] / size) * size, last = list.at(-1);
    if (last?.[0] === at) (last[2] = Math.max(last[2], p[2])), (last[3] = Math.min(last[3], p[3])), (last[4] = p[4]), (last[5] += p[5]);
    else list.push([at, p[1], p[2], p[3], p[4], p[5]]);
  }
  return list;
}
export const room = () => (innerWidth > 700 ? 96 : 46);

export function plot(all: Point[], unit: Unit, look: Look): Markup {
  const sticks = look === "candles", points = sticks ? gather(all, room()) : all;
  const W = 800, H = 300, from = points[0]![0], span = points.at(-1)![0] - from || 1, long = span > 2 * 86_400;
  const low = Math.min(...points.map((p) => p[sticks ? 3 : 4])), high = Math.max(...points.map((p) => p[sticks ? 2 : 4])), flat = high === low;
  const y = (p: number) => (flat ? H / 2 : 24 + (1 - (p - low) / (high - low)) * (H - 48)), x = (at: number) => ((at - from) / span) * W;
  const marks = flat ? [low] : [high, (high + low) / 2, low], names = marks.map((m) => (unit === "USD" ? money(m, unit) : figure(m))), side = `--axis:${Math.max(...names.map((n) => n.length)) * 8 + 8}px`;
  const slot = W / points.length, middle = points[Math.floor(points.length / 2)]![0];
  const d = sticks ? "" : points.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[4]).toFixed(1)}`).join(" ");
  const candle = (p: Point, i: number) => {
    const at = (i + 0.5) * slot, top = y(Math.max(p[1], p[4])), tall = Math.max(1.6, y(Math.min(p[1], p[4])) - top), ink = p[4] >= p[1] ? "var(--good)" : "var(--tang)";
    return html`<path d="M${at.toFixed(2)} ${y(p[2]).toFixed(1)}V${y(p[3]).toFixed(1)}" stroke="${ink}" stroke-width="1.4" vector-effect="non-scaling-stroke"/><rect x="${(at - slot * 0.34).toFixed(2)}" y="${top.toFixed(1)}" width="${(slot * 0.68).toFixed(2)}" height="${tall.toFixed(1)}" fill="${ink}"/>`;
  };
  return html`<svg class="chart" style="${side}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Price from ${money(points[0]![sticks ? 1 : 4], unit)} to ${money(points.at(-1)![4], unit)}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--tang)" stop-opacity=".32"/><stop offset="1" stop-color="var(--tang)" stop-opacity="0"/></linearGradient></defs>
${marks.map((m) => html`<path d="M0 ${y(m).toFixed(1)}H${W}" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>`)}${sticks ? points.map(candle) : html`<path d="${d} L${W} ${H} L0 ${H}Z" fill="url(#g)"/><path d="${d}" fill="none" stroke="var(--tang)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`}</svg>
${marks.map((m, i) => html`<span class="axis" style="top:${((y(m) / H) * 100).toFixed(1)}%">${names[i]!}</span>`)}<i class="cross"></i><span class="tip"></span>
</div><div class="times" style="${side}"><span>${time(from, long)}</span><span>${time(sticks ? middle : from + span / 2, long)}</span><span>${time(all.at(-1)![0], long)}</span>`;
}
/** Shows the price under the pointer or the finger. */
export function hover(box: HTMLElement, all: Point[], unit: Unit, look: Look) {
  const tip = $(".tip", box), cross = $(".cross", box), area = box.querySelector(".chart");
  if (!tip || !cross || !area) return;
  const sticks = look === "candles", points = sticks ? gather(all, room()) : all, from = points[0]![0], span = points.at(-1)![0] - from || 1;
  box.onpointerdown = box.onpointermove = (e) => {
    const r = area.getBoundingClientRect(), share = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), at = from + share * span;
    let p = points[Math.min(points.length - 1, Math.floor(share * points.length))]!, place = ((points.indexOf(p) + 0.5) / points.length) * r.width;
    if (!sticks) {
      for (const q of points) if (Math.abs(q[0] - at) < Math.abs(p[0] - at)) p = q;
      place = ((p[0] - from) / span) * r.width;
    }
    const when = points.length > 1 && points[1]![0] - points[0]![0] >= 86_400 ? day(p[0]) : `${day(p[0])} ${time(p[0], false)}`, m = (n: number) => money(n, unit);
    cross.style.left = `${place}px`;
    tip.textContent = sticks ? `${when}\nOpen ${m(p[1])}  Close ${m(p[4])}\nHigh ${m(p[2])}  Low ${m(p[3])}` : `${m(p[4])}, ${when}`;
    tip.style.left = `${Math.min(box.clientWidth - tip.offsetWidth / 2, Math.max(tip.offsetWidth / 2, place))}px`;
    box.classList.add("on");
  };
  box.onpointerleave = () => box.classList.remove("on");
}
