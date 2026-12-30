// The price line of a token page: drawn as plain SVG, with the numbers under the pointer.
import type { Point } from "../../engine/market.ts";
import { $, day, figure, html, type Markup } from "./dom.ts";

export type Unit = "SOL" | "USD";
export const money = (n: number, unit: Unit) => (unit === "USD" ? `$${figure(n)}` : `${figure(n)} SOL`);
const time = (at: number, long: boolean) => (long ? day(at) : new Date(at * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }));

export function plot(points: Point[], unit: Unit): Markup {
  const W = 800, H = 300, from = points[0]![0], span = points.at(-1)![0] - from || 1;
  const prices = points.map((p) => p[4]), low = Math.min(...prices), high = Math.max(...prices), flat = high === low;
  const y = (p: number) => (flat ? H / 2 : 24 + (1 - (p - low) / (high - low)) * (H - 48)), x = (at: number) => ((at - from) / span) * W;
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[4]).toFixed(1)}`).join(" "), long = span > 2 * 86_400;
  const marks = flat ? [low] : [high, (high + low) / 2, low];
  return html`<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Price from ${money(prices[0]!, unit)} to ${money(prices.at(-1)!, unit)}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--tang)" stop-opacity=".32"/><stop offset="1" stop-color="var(--tang)" stop-opacity="0"/></linearGradient></defs>
${marks.map((m) => html`<path d="M0 ${y(m).toFixed(1)}H${W}" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>`)}<path d="${d} L${W} ${H} L0 ${H}Z" fill="url(#g)"/><path d="${d}" fill="none" stroke="var(--tang)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>
${marks.map((m) => html`<span class="axis" style="top:${((y(m) / H) * 100).toFixed(1)}%">${money(m, unit)}</span>`)}<i class="cross"></i><span class="tip"></span>
</div><div class="times"><span>${time(from, long)}</span><span>${time(from + span / 2, long)}</span><span>${time(from + span, long)}</span>`;
}
/** Shows the price under the pointer or the finger. */
export function hover(box: HTMLElement, points: Point[], unit: Unit) {
  const tip = $(".tip", box), cross = $(".cross", box);
  if (!tip || !cross) return;
  const from = points[0]![0], span = points.at(-1)![0] - from || 1;
  box.onpointermove = (e) => {
    const r = box.getBoundingClientRect(), share = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), at = from + share * span;
    let p = points[0]!;
    for (const q of points) if (Math.abs(q[0] - at) < Math.abs(p[0] - at)) p = q;
    const place = ((p[0] - from) / span) * r.width;
    cross.style.left = `${place}px`;
    tip.textContent = `${money(p[4], unit)}, ${day(p[0])} ${time(p[0], false)}`;
    tip.style.left = `${Math.min(r.width - tip.offsetWidth / 2, Math.max(tip.offsetWidth / 2, place))}px`;
    box.classList.add("on");
  };
  box.onpointerleave = () => box.classList.remove("on");
}
