// The live tokens on the homepage: the newest ones from here beside the top ones on Solana.
import type { Market } from "../../engine/market.ts";
import { get } from "./api.ts";
import { ARROW, $, ago, big, fill, html, percent, picture, spark, tokenLink, way, whole, type Markup } from "./dom.ts";

type List = ReturnType<Market["list"]> & { counts: ReturnType<Market["counts"]> };
type Token = List["tokens"][number];
const ROWS = 5;
const row = (t: Token, about: Markup | string) => html`<li><a class="b-row" href="${tokenLink(t.mint)}">${picture(t)}<span><b>${t.name}</b><small>$${t.ticker.replace(/^\$/, "")}, ${about}</small></span><span>${spark(t.spark, t.change >= 0)}</span><em class="num ${way(t.change)}">${percent(t.change)}</em></a></li>`;

let shown = false;
async function load() {
  try {
    const [fresh, top] = await Promise.all([get<List>("tokens?show=here&sort=new"), get<List>("tokens?show=top&sort=holders")]);
    fill("#bNew", html`${fresh.tokens.slice(0, ROWS - 1).map((t) => row(t, ago(t.bornAt)))}<li class="b-you"><b>${fresh.tokens.length ? "Your idea next?" : "Be the first."}</b><a class="btn btn-navy btn-sm" href="/launch">Launch it${ARROW}</a></li>`);
    fill("#bTop", html`${top.tokens.slice(0, ROWS).map((t) => row(t, t.holders === null ? "live" : `${big(t.holders)} holders`))}`);
    fill("#bAll", html`${whole(top.counts.all)} live`);
    // an index that is still being filled has nothing to show yet
    $("#live")!.hidden = !top.tokens.length && !fresh.tokens.length;
    shown = true;
  } catch {
    // without an answer the last list stays, and a first list that never came leaves no empty boxes behind
    if (!shown) $("#live")!.hidden = true;
  }
}
export function board() {
  void load();
  setInterval(() => document.visibilityState === "visible" && void load(), 30_000);
}
