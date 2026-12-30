// Pieces that several pages use: messages that fill a page, rows, small figures.
import type { Card } from "../../engine/check.ts";
import type { Market } from "../../engine/market.ts";
import { ARROW, $, fill, html, now, percent, picture, spark, tokenLink, way, type Markup } from "./dom.ts";
import { wrong } from "./ui.ts";

export type Brief = ReturnType<Market["list"]>["tokens"][number];
export type Person = ReturnType<Market["person"]>;
export type Group = NonNullable<ReturnType<Market["group"]>>;

const LINKS = [["/how-it-works", "How Onefold works"], ["/docs", "The rules in plain words"], ["/explore", "Every live token"]] as const;
/** A page or a part of it that has something to say instead of something to show. */
export const message = (title: string, text: string, actions: Markup | string = "", o: { bad?: boolean; links?: readonly (readonly [string, string])[] } = {}) => html`<div class="card big msg ${o.bad ? "err" : ""}"><div class="mtxt"><h2>${title}</h2><p>${text}</p>${actions && html`<div class="acts">${actions}</div>`}
<ul class="mmore">${(o.links ?? LINKS).map(([to, name]) => html`<li><a href="${to}">${name}${ARROW}</a></li>`)}</ul></div>
<div class="art"><img class="light" src="/hero-sky-light.jpg" alt=""><img class="dark" src="/hero-sky-dark.jpg" alt=""><img class="paper" src="/birds.svg" alt=""></div></div>`;
export const failed = (title: string, e: unknown) => message(title, `${wrong(e)} Nothing was signed and nothing was changed.`, html`<button class="btn btn-navy" data-reload>Try again</button>`, { bad: true });

export const page = (m: Markup) => fill("#page", m);
export const bones = (rows: number) => html`${Array.from({ length: rows }, () => html`<div class="skrow"><i class="sk sq"></i><i class="sk" style="width:70%"></i><i class="sk x" style="width:60%"></i><i class="sk x" style="width:50%"></i><i class="sk"></i></div>`)}`;

export const connectButton = (text: string, look = "btn-navy btn-wide") => html`<button class="btn ${look}" data-connect>${text}</button>`;
export const token = (t: { mint: string; picture: string; name: string }, line: Markup | string) => html`<a class="tok" href="${tokenLink(t.mint)}">${picture(t)}<div><b>${t.name}</b><span>${line}</span></div></a>`;
export const where = (t: Pick<Card, "here"> & { place?: string | null }) => (t.here ? html`<span class="tag">${t.place === "curve" ? "On the curve" : "On Onefold"}</span>` : html`<span class="tag plain">Elsewhere</span>`);
export const move = (t: Pick<Card, "change">) => html`<span class="num ${way(t.change)}">${percent(t.change)}</span>`;
export const line = (t: Pick<Card, "spark">) => spark(t.spark, (t.spark.at(-1)?.[1] ?? 0) >= (t.spark[0]?.[1] ?? 0));

/** What is special about a token, in a few words. */
export function brief(t: Brief): Markup {
  const word = t.vote ? (t.vote.stage === "voting" ? "vote open" : "new lead waits") : t.quiet ? "quiet" : t.copyOf ? html`copy of ${t.copyOf.name}` : t.was ? html`<span class="was brief">was ${t.was}</span>` : t.similar ? html`similar to ${t.similar}` : t.copies ? html`the first of ${t.copies + 1}` : "";
  return html`$${t.ticker}${word && html`, ${word}`}`;
}

/** Tabs and filters: one of several buttons is on. */
export const choice = (name: string, list: readonly (readonly [string, Markup | string])[], on: string, look = "seg navy") => html`<div class="${look}" role="group">${list.map(([v, t]) => html`<button class="${v === on ? "on" : ""}" aria-pressed="${String(v === on)}" data-${name}="${v}">${t}</button>`)}</div>`;

/** A list to choose a token from, filled while somebody types. */
export function picker(box: HTMLElement, find: (word: string) => Promise<Brief[]>, take: (t: Brief) => void) {
  const input = $<HTMLInputElement>("input", box)!, list = document.createElement("ul");
  list.hidden = true;
  box.classList.add("pick");
  box.append(list);
  let turn = 0, found: Brief[] = [];
  const show = async () => {
    const mine = ++turn;
    await new Promise((r) => setTimeout(r, 180));
    if (mine !== turn) return;
    try {
      found = await find(input.value.trim());
    } catch {
      return;
    }
    if (mine !== turn) return;
    list.hidden = false;
    fill(list, found.length ? html`${found.slice(0, 8).map((t, i) => html`<li><button type="button" data-at="${i}">${picture(t, "s")}<b>${t.name}</b><small>$${t.ticker}</small></button></li>`)}` : html`<li class="gone">No live token with this name.</li>`);
  };
  input.addEventListener("input", () => void show());
  input.addEventListener("focus", () => void show());
  document.addEventListener("click", (e) => !box.contains(e.target as Node) && (list.hidden = true));
  list.addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-at]");
    if (!b) return;
    turn++;
    list.hidden = true;
    take(found[Number(b.dataset.at)]!);
  });
}
export { now };
