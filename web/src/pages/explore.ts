import type { Market } from "../../../engine/market.ts";
import { get } from "../api.ts";
import { $, ARROW, ago, big, html, left, now, on, picture, tokenLink, whole } from "../dom.ts";
import { every, start } from "../ui.ts";
import { brief, failed, line, message, move, page, where, choice, type Brief } from "../views.ts";

type List = ReturnType<Market["list"]> & { counts: ReturnType<Market["counts"]> };
const url = new URL(location.href);
let show = url.searchParams.get("show") ?? "", sort = url.searchParams.get("sort") ?? "trades", find = url.searchParams.get("find") ?? "";
let list: Brief[] = [], more = false, counts: List["counts"] | null = null, turn = 0;
let copies: ReturnType<Market["copies"]> = [], quiet: ReturnType<Market["quiet"]> = [];

const FILTERS = (c: List["counts"]) => ([["", "All live", c.all], ["here", "On Onefold", c.here], ["elsewhere", "Elsewhere on Solana", c.elsewhere], ["curve", "On the curve", c.curve], ["quiet", "Quiet", c.quiet]] as const).filter(([k, , n]) => k === "" || k === show || (n > 0 && (k !== "elsewhere" || c.here > 0)));

function draw() {
  if (!counts) return;
  const c = counts;
  if (!list.length && find)
    return page(message(`Nothing live matches "${find}".`, "No live token has this name, ticker, old name or address. If it is your idea, you can be the first.", html`<a class="btn btn-navy" href="/launch?name=${encodeURIComponent(find)}">Launch it${ARROW}</a><button class="btn btn-soft" data-clear>Clear search</button>`));
  if (!list.length && !show)
    return page(message("The index is being filled.", "Onefold is reading the live tokens on Solana right now. The first ones show up here in a minute.", html`<button class="btn btn-navy" data-reload>Look again</button>`));
  page(html`<div class="ex"><div class="card big">
<div class="ex-bar"><div class="chips">${FILTERS(c).map(([k, name, n]) => html`<button class="chip ${k === show ? "on" : ""}" aria-pressed="${String(k === show)}" data-show="${k}">${name} <b class="num">${whole(n)}</b></button>`)}</div>
${choice("sort", [["trades", "Trades today"], ["new", "Newest"], ["holders", "Holders"]], sort)}</div>
<div class="rows ex-list" style="margin-top:14px">
<div class="hd"><div>Token</div><div class="c3">Lives</div><div class="c2">24 hours</div><div class="r">Change</div><div class="r c4">Holders</div><div class="c6"></div></div>
${list.map((t) => html`<div class="row"><a class="tok" href="${tokenLink(t.mint)}">${picture(t)}<div><b>${t.name}</b><span>${brief(t)}</span></div></a><div class="c3">${where(t)}</div><div class="c2">${line(t)}</div><div class="r">${move(t)}</div><div class="r num c4">${t.holders === null ? "" : big(t.holders)}</div><div class="r c6"><a class="btn btn-soft btn-sm" href="${tokenLink(t.mint)}">Trade</a></div></div>`)}
${!list.length && html`<div class="gone">Nothing here right now.</div>`}</div>
${more && html`<div class="more"><button class="btn btn-soft" data-more>Show more</button></div>`}
<p class="note" style="margin-top:14px"><span class="live-dot"></span>&nbsp; Index refreshed ${ago(now() - Math.max(0, c.age))}. A token counts as live with at least 50 holders, liquidity and trades in the last 7 days.</p>
</div><div class="gap">
${quiet.length ? html`<div class="card tang"><div class="ch"><h2>Open for a new lead</h2></div>${quiet.slice(0, 3).map((q) => html`<div class="quiet-row">${picture(q.token)}<div class="tok"><div><b>${q.token.name}</b><span>${q.token.vote ? (q.token.vote.stage === "voting" ? html`Vote open, ${left(q.token.vote.ends)} left` : html`New lead waits, ${left(q.token.vote.ends)} left`) : html`Lead silent since ${ago(q.lastSeen)}`}</span></div></div><a class="btn btn-navy btn-sm" href="/lead?t=${q.token.mint}">${q.token.vote?.stage === "voting" ? "Vote" : q.token.vote ? "Look" : "Apply"}</a></div>`)}
<p class="note" style="margin-top:10px">A token is quiet when its lead has signed nothing for 14 days.</p></div>` : ""}
<div class="card"><div class="ch"><h2>Copies that can come home</h2></div>
${copies.length ? copies.slice(0, quiet.length ? 3 : 5).map((x) => html`<div class="quiet-row">${picture(x.token)}<div class="tok"><div><b>${x.token.name}</b><span>$${x.token.ticker}, copy of ${x.first.name === x.token.name ? `the first $${x.first.ticker}` : x.first.name}</span></div></div><a class="btn btn-soft btn-sm" href="/copies?copy=${x.token.mint}">Swap</a></div>`) : html`<p class="note">No live copy right now. They show up here as soon as the index finds one.</p>`}</div>
<div class="card tang"><h3>Earn on a token that already exists</h3><p class="note" style="margin:6px 0 14px">Join any live token as a partner. You get your own link, and trades through it pay you.</p><a class="btn btn-navy btn-sm" href="/partner">Become a partner${ARROW}</a></div>
<div class="card soft"><h3>Have an idea?</h3><p class="note" style="margin:6px 0 14px">The check tells you in a moment if it is new or already live.</p><a class="btn btn-navy btn-sm" href="/launch">Check an idea${ARROW}</a></div>
</div></div>`);
}

async function load(add = false) {
  const mine = ++turn, q = new URLSearchParams({ show, sort, find, from: String(add ? list.length : 0) });
  history.replaceState(null, "", `/explore${show || find || sort !== "trades" ? `?${new URLSearchParams(Object.entries({ show, sort: sort === "trades" ? "" : sort, find }).filter(([, v]) => v))}` : ""}`);
  try {
    const r = await get<List>(`tokens?${q}`);
    if (mine !== turn) return;
    list = add ? [...list, ...r.tokens.filter((t) => !list.some((o) => o.mint === t.mint))] : r.tokens;
    more = r.more;
    counts = r.counts;
    draw();
  } catch (e) {
    if (mine === turn && !add && !list.length) page(failed("The list of tokens could not be loaded.", e));
  }
}
const input = $<HTMLInputElement>("#find")!;
input.value = find;
let typing = 0;
input.addEventListener("input", () => {
  clearTimeout(typing);
  typing = window.setTimeout(() => ((find = input.value.trim()), void load()), 260);
});
on("click", "[data-show]", (e) => ((show = e.dataset.show!), void load()));
on("click", "[data-sort]", (e) => ((sort = e.dataset.sort!), void load()));
on("click", "[data-more]", () => void load(true));
on("click", "[data-clear]", () => ((find = input.value = ""), void load()));

start();
void load();
void Promise.all([get<{ copies: typeof copies }>("copies"), get<{ tokens: typeof quiet }>("quiet")]).then(([a, b]) => {
  copies = a.copies;
  quiet = b.tokens;
  draw();
}).catch(() => {});
// only the first page is refreshed on its own, so that nobody loses their place in a long list
every(20, () => list.length <= 10 && load());
