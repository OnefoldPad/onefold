// Small helpers for pages. Every value that goes into the markup is escaped, unless it was made by `html` itself.
export class Markup {
  text: string;
  constructor(text: string) {
    this.text = text;
  }
  toString() {
    return this.text;
  }
}
type Part = Markup | string | number | bigint | null | undefined | false | Part[];
const SIGNS: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" };
export const escape = (s: string) => s.replace(/[&<>"'`]/g, (c) => SIGNS[c]!);
const put = (p: Part): string => (p instanceof Markup ? p.text : Array.isArray(p) ? p.map(put).join("") : p === null || p === undefined || p === false ? "" : escape(String(p)));
export const html = (strings: TemplateStringsArray, ...parts: Part[]) => new Markup(strings.reduce((s, x, i) => s + x + (i < parts.length ? put(parts[i]) : ""), ""));

export const $ = <T extends HTMLElement = HTMLElement>(where: string, inside: ParentNode = document) => inside.querySelector<T>(where);
export const $$ = <T extends HTMLElement = HTMLElement>(where: string, inside: ParentNode = document) => [...inside.querySelectorAll<T>(where)];
const drawn = new WeakMap<Element, string>();
export function fill(where: string | HTMLElement | null, m: Markup) {
  const e = typeof where === "string" ? $(where) : where;
  // unchanged parts are left alone, so that nothing flickers and nobody loses their place
  if (e && drawn.get(e) !== m.text) (e.innerHTML = m.text), drawn.set(e, m.text);
}
/** Listens on the whole page, so that it also works for parts that are drawn later. */
export function on(event: string, where: string, act: (e: HTMLElement, event: Event) => unknown) {
  document.addEventListener(event, (ev) => {
    const e = (ev.target as Element | null)?.closest?.<HTMLElement>(where);
    if (e) act(e, ev);
  });
}
export const state = (name: string) => void (document.body.dataset.state = name);

// ---------------------------------------------------------------- numbers, dates and addresses as people read them

let ahead = 0;
/** The server's clock counts, because the clock of a phone can be wrong. */
export const setClock = (seconds: number) => void (ahead = seconds - Date.now() / 1000);
export const now = () => Math.floor(Date.now() / 1000 + ahead);

export const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}...${a.slice(-4)}` : a);
export const whole = (n: number | bigint) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
/** Three to four digits that matter, never a power of ten. */
export function figure(n: number, digits = 4): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  const size = Math.abs(n);
  if (size >= 1_000_000) return whole(Math.round(n));
  if (size >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: size >= 10_000 ? 0 : 1 });
  if (size >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: size >= 100 ? 1 : 2 });
  return n.toFixed(Math.min(18, Math.max(2, digits - 1 - Math.floor(Math.log10(size))))).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}
export const big = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 10_000 ? `${(n / 1e3).toFixed(0)}K` : whole(Math.round(n)));
export const dollars = (n: number) => `$${n >= 10_000 ? big(n) : figure(n, 3)}`;
/** A whole number of smallest units, exactly, without ever turning into a floating number. */
export function exact(amount: bigint, decimals: number, most = 6): string {
  const minus = amount < 0n, v = minus ? -amount : amount, one = 10n ** BigInt(decimals);
  let rest = (v % one).toString().padStart(decimals, "0").slice(0, most).replace(/0+$/, "");
  if (!rest && v > 0n && v < one) rest = (v % one).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${minus ? "-" : ""}${(v / one).toLocaleString("en-US")}${rest ? `.${rest}` : ""}`;
}
export const sol = (lamports: bigint | string, most = 4) => `${exact(BigInt(lamports), 9, most)} SOL`;
export const coins = (amount: bigint | string, decimals: number) => { const v = BigInt(amount); return exact(v, decimals, v > 1000n * 10n ** BigInt(decimals) ? 0 : 4); };
/** What somebody typed, as smallest units. Null when it is not a number. */
export function typed(text: string, decimals: number): bigint | null {
  const t = text.replace(/[\s,]/g, "");
  if (!/^\d{0,15}(\.\d*)?$/.test(t) || !/\d/.test(t)) return null;
  const [a = "", b = ""] = t.split(".");
  return BigInt(a || "0") * 10n ** BigInt(decimals) + BigInt(b.slice(0, decimals).padEnd(decimals, "0") || "0");
}
export const percent = (n: number) => Math.abs(n) < 0.05 ? "0.0%" : `${n > 0 ? "+" : ""}${Math.abs(n) >= 1000 ? whole(Math.round(n)) : n.toFixed(1)}%`;
export const way = (n: number) => (n >= 0 ? "up" : "dn");
const several = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
export function ago(at: number): string {
  const s = Math.max(0, now() - at);
  return s < 5 ? "just now" : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86_400 ? `${Math.floor(s / 3600)} h ago` : s < 40 * 86_400 ? `${several(Math.floor(s / 86_400), "day")} ago` : day(at);
}
export function left(until: number): string {
  const s = Math.max(0, until - now());
  return s >= 2 * 86_400 ? `${Math.floor(s / 86_400)} days` : s >= 86_400 ? "1 day" : s >= 7200 ? `${Math.floor(s / 3600)} hours` : s >= 3600 ? "1 hour" : several(Math.max(1, Math.floor(s / 60)), "minute");
}
export const day = (at: number) => {
  const d = new Date(at * 1000), year = d.getFullYear() !== new Date(now() * 1000).getFullYear();
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
};
export const people = (n: number) => several(n, "holder").replace(/^\d+/, whole(n));

export const ARROW = html`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10h12M11 5l5 5-5 5"/></svg>`;
export const DOWN = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v16M5 13l7 7 7-7"/></svg>`;
export const picture = (t: { picture: string; name: string }, size = "") => html`<img class="tp ${size}" src="${t.picture}" alt="" width="44" height="44" loading="lazy">`;
export const tokenLink = (mint: string) => `/t/${mint}`;

/** The line in a list: what the price did. */
export function spark(line: [ago: number, price: number][], good: boolean): Markup {
  if (line.length < 2) return html``;
  const points = line.map(([, p]) => p), from = line[0]![0], span = from - line.at(-1)![0] || 1;
  const low = Math.min(...points), high = Math.max(...points), h = high - low || 1;
  const d = points.map((p, i) => `${(((from - line[i]![0]) / span) * 120).toFixed(1)},${(33 - ((p - low) / h) * 30).toFixed(1)}`).join(" ");
  return html`<svg class="spark" viewBox="0 0 120 36" fill="none" preserveAspectRatio="none" aria-hidden="true"><polyline points="${d}" stroke="${good ? "var(--good)" : "var(--tang)"}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}

/** Smaller type for a long number, so that it is never cut. */
export const sized = (e: HTMLInputElement | null) => {
  if (e) e.classList.toggle("long", e.value.length > 10 && e.value.length <= 14), e.classList.toggle("longer", e.value.length > 14);
};
