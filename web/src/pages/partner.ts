import type { Market } from "../../../engine/market.ts";
import * as act from "../actions.ts";
import { get } from "../api.ts";
import { $, ago, day, html, now, on, people, picture, short, sol, whole, type Markup } from "../dom.ts";
import { act as signing, every, linkBar, start, windowed } from "../ui.ts";
import { brief, choice, connectButton, failed, page, picker, type Brief, type Person } from "../views.ts";
import { me } from "../wallet.ts";

type Rank = ReturnType<Market["ranking"]>;
let who: string | null = null, p: Person | null = null, popular: Brief[] = [], ranking: Rank = [], chosen = "", list: ReturnType<Market["partners"]> | null = null;
const LAMPORTS = (...v: string[]) => v.reduce((s, x) => s + BigInt(x), 0n);
const due = (x: Person["partner"][number]) => LAMPORTS(x.poolDue, x.linkDue);
const earned = (x: Person["partner"][number]) => LAMPORTS(x.poolDue, x.linkDue, x.taken);

const HOW = html`<div class="points"><div><i>1</i><div><b>Join a token that is live</b><span>One signature writes your wallet down as its partner. It works for tokens launched here and elsewhere on Solana.</span></div></div><div><i>2</i><div><b>Share your own link</b><span>One link per token. Whoever trades through it is counted, on this visit and later ones from the same browser.</span></div></div><div><i>3</i><div><b>Take out what you earned</b><span>Straight from the program to your wallet, in SOL. Your own trades earn nothing.</span></div></div></div>`;
const joinCard = (title: string) => html`<div class="card big"><div class="ch"><h2>${title}</h2></div><label class="inp" id="other"><input type="search" autocomplete="off" spellcheck="false" placeholder="Search a name or ticker" aria-label="Search a token"></label>
<div style="margin-top:8px">${popular.slice(0, 4).map((t) => html`<div class="joinrow">${picture(t)}<div class="tok"><div><b>${t.name}</b><span>${brief(t)}${t.holders === null ? "" : `, ${people(t.holders)}`}</span></div></div><button class="btn btn-soft btn-sm" data-join="${t.mint}">Join</button></div>`)}</div><p class="note" style="margin-top:10px">Most traded today. You can join as many as you like.</p></div>`;
const rankCard = (): Markup | string => (ranking.length ? html`<div class="card"><div class="ch"><h2>All partners</h2><p>By the fees that others paid through their links</p></div><div class="rows rk-list">${ranking.map((r, i) => html`<div class="${r.wallet === who ? "me" : ""}"><span class="muted num">${i + 1}</span><span class="mono">${short(r.wallet)}${r.wallet === who ? " (you)" : ""}</span><span class="c3 num muted">${whole(r.traders)} ${r.traders === 1 ? "trader" : "traders"}, ${r.tokens} ${r.tokens === 1 ? "token" : "tokens"}</span><b class="r num">${sol(r.earned)}</b></div>`)}</div></div>` : "");

function stranger() {
  page(html`<div class="gap"><div class="pt-top"><div class="card big"><div class="ch"><h2>${who ? "You are not a partner yet" : "How it works"}</h2></div>${HOW}${who ? "" : html`<div style="margin-top:20px">${connectButton("Connect wallet")}</div>`}<p class="note" style="margin-top:12px">Whoever trades sees the total fee before signing. What you earn depends on what others trade and can be nothing.</p></div>${joinCard("Join a token")}</div>${rankCard()}</div>`);
}

function days(): Markup {
  const today = Math.floor(now() / 86_400) * 86_400, map = new Map(p!.days.map(([d, v]) => [Number(d), Number(v)])), all = Array.from({ length: 14 }, (_, i) => [today - (13 - i) * 86_400, map.get(today - (13 - i) * 86_400) ?? 0] as const);
  const most = Math.max(...all.map(([, v]) => v)), best = all.find(([, v]) => v === most);
  return html`<div class="card" style="display:flex;flex-direction:column"><div class="ch"><h2>Earned per day</h2><p>Last 14 days</p></div><div class="bars" style="flex:1;min-height:190px">${all.map(([d, v], i) => html`<i class="${d === today ? "t" : ""}" style="height:${most ? ((v / most) * 100).toFixed(0) : 0}%;animation-delay:${i * 40}ms" title="${day(d)}: ${sol(BigInt(Math.round(v)))}"></i>`)}</div><div class="day0"><span>${day(all[0]![0])}</span><span>Today, <b class="num" style="color:var(--ink)">${sol(BigInt(Math.round(all[13]![1])))}</b></span></div>
<div class="kv" style="margin-top:10px"><div><span>Best day</span><b class="num">${most ? `${sol(BigInt(Math.round(most)))}, ${best![0] === today ? "today" : day(best![0])}` : "none yet"}</b></div></div></div>`;
}
function draw() {
  if (!p || !p.partner.length) return stranger();
  const open = p.partner.filter((x) => due(x) > 0n), total = p.partner.reduce((s, x) => s + due(x), 0n), all = p.partner.reduce((s, x) => s + earned(x), 0n), taken = p.partner.reduce((s, x) => s + BigInt(x.taken), 0n);
  const best = p.partner.filter((x) => x.rank).sort((a, b) => a.rank! - b.rank!)[0];
  page(html`<div class="gap"><div class="pt-top"><div class="card big" style="display:flex;flex-direction:column"><div class="ch"><h2>Your links</h2><p>One per token. Share it anywhere.</p></div><div class="gap" style="gap:18px">${p.partner.map((x, i) => html`<div><div class="ch" style="margin-bottom:8px"><a class="tok" href="/t/${x.mint}">${x.token ? picture(x.token) : html`<i class="tp"></i>`}<div><b>${x.token?.name ?? short(x.mint)}</b><span>${x.token ? html`$${x.token.ticker}, ${x.token.here ? "on Onefold" : "elsewhere on Solana"}` : "not live any more"}</span></div></a><span class="num"><b>${sol(earned(x))}</b> <span class="muted">earned</span></span></div>${linkBar(x.mint, who!, i ? "btn-soft" : "btn-navy")}</div>`)}</div>${p.partner.length < 3 ? html`<p class="note" style="margin-top:auto;padding-top:18px">The link names the token and your wallet. Whoever opens it sees the token's own page, and the same total fee as without a link.</p>` : ""}</div>
<div class="card tang claim"><h2>To take out</h2><div class="big num">${sol(total).replace(" SOL", "")}<em>SOL</em></div><div class="kv"><div><span>Earned in all</span><b class="num">${sol(all)}</b></div><div><span>Taken out so far</span><b class="num">${sol(taken)}</b></div>${open.length > 1 ? open.map((x) => html`<div><span>${x.token?.name ?? short(x.mint)}, ${sol(due(x))}</span><button class="link" data-claim="${x.mint}">Take out</button></div>`) : ""}</div>
${open.length > 1 ? html`<p class="note">One signature for each token.</p>` : html`<button class="btn btn-navy btn-wide" ${open.length ? html`data-claim="${open[0]!.mint}"` : "disabled"}>${open.length ? `Take out ${sol(total)}` : "Nothing to take out yet"}</button>`}<p class="note">It comes from the program straight to your wallet.</p></div></div>
<div class="stats4"><div class="stat"><small>Traders you brought</small><b class="num">${whole(p.traders)}</b></div><div class="stat"><small>Their trades</small><b class="num">${whole(p.partner.reduce((s, x) => s + x.trades, 0))}</b></div><div class="stat"><small>Tokens you are partner in</small><b class="num">${p.partner.length}</b></div><div class="stat t"><small>Best place</small><b class="num">${best ? html`${best.rank!}<em>of ${best.of} in ${best.token?.name ?? "a token"}</em>` : "none yet"}</b></div></div>
<div class="grid2">${days()}<div class="card"><div class="ch"><h2>Trades through your links</h2><span class="tag ok"><span class="live-dot"></span>&nbsp; Live</span></div>${p.feed.length ? html`<div class="rows fd-list"><div class="hd"><div>Trader</div><div class="c2">Token</div><div class="c3">Trade</div><div class="c4 r">When</div></div>${p.feed.slice(0, 7).map((f) => html`<div><span class="mono">${short(f.who)}</span><span class="c2 muted">${f.name}</span><span class="c3">${f.buy ? "bought" : "sold"}</span><span class="c4 r muted">${ago(f.at)}</span></div>`)}</div>` : html`<div class="gone">No trade through your links yet. The first one shows up here by itself.</div><p class="note">Post your link where people already talk about the token. It stays with a visitor for later trades too.</p>`}</div></div>
<div class="grid2">${rankIn()}${joinCard("Join another token")}</div></div>`);
  const box = $("#other");
  if (box && !box.dataset.on) watch(box);
}
function rankIn(): Markup {
  const some = p!.partner.filter((x) => x.token).slice(0, 4);
  chosen ||= some[0]?.mint ?? "";
  const x = p!.partner.find((y) => y.mint === chosen);
  return html`<div class="card"><div class="ch"><h2>Ranking in ${x?.token?.name ?? "this token"}</h2>${some.length > 1 ? choice("rank", some.map((y) => [y.mint, y.token!.name] as const), chosen) : ""}</div>${!list ? html`<div class="gone">Reading the ranking.</div>` : html`<div class="rows rk-list">${list.map((r, i) => html`<div class="${r.wallet === who ? "me" : ""}"><span class="muted num">${i + 1}</span><span class="mono">${short(r.wallet)}${r.wallet === who ? " (you)" : ""}</span><span class="c3 num muted">${whole(r.traders)} ${r.traders === 1 ? "trader" : "traders"}</span><b class="r num">${sol(r.earned)}</b></div>`)}</div>`}
<p class="note" style="margin-top:12px">Ranked by the fees that the traders paid. Your own wallet never counts, and what you earn on a trade is always less than the fee that trade paid, so trading with yourself only loses money.</p></div>`;
}
const watch = (box: HTMLElement) => {
  box.dataset.on = "1";
  picker(box, async (w) => (w ? (await get<{ tokens: Brief[] }>(`tokens?find=${encodeURIComponent(w)}`)).tokens : popular), (t) => void join(t));
};
async function rank() {
  if (!chosen) return;
  const mine = chosen, t = await get<act.TokenPage>(`token/${mine}`).catch(() => null);
  if (t && mine === chosen) (list = t.partners), draw();
}
async function load() {
  who = me();
  try {
    if (!popular.length) popular = (await get<{ tokens: Brief[] }>("tokens")).tokens.filter((t) => !t.copyOf);
    const [a, b] = await Promise.all([who ? get<Person>(`person/${who}`) : null, get<{ partners: Rank }>("ranking")]);
    p = a;
    ranking = b.partners;
    draw();
    const box = $("#other");
    if (box && !box.dataset.on) watch(box);
    if (p?.partner.length) void rank();
  } catch (e) {
    if (!popular.length) page(failed("Your partner page could not be loaded.", e));
  }
}
async function join(t: Pick<Brief, "mint" | "name">) {
  if (!(await signing((w) => act.becomePartner(w, t)))) return;
  windowed(`Your link for ${t.name}`, html`<p>Share it anywhere. When other wallets trade through it, the program writes down what you earned.</p><div style="margin-top:14px">${linkBar(t.mint, me()!)}</div>`, () => void load());
}
on("click", "[data-join]", (e) => { const t = popular.find((x) => x.mint === e.dataset.join); if (t) void join(t); });
on("click", "[data-rank]", (e) => ((chosen = e.dataset.rank!), (list = null), draw(), void rank()));
on("click", "[data-claim]", async (e) => {
  const x = p?.partner.find((y) => y.mint === e.dataset.claim);
  if (!x) return;
  const ok = await signing(async (w) => act.claim(w, { mint: x.mint, poolDue: x.poolDue, linkDue: x.linkDue, name: x.token?.name ?? short(x.mint), page: BigInt(x.poolDue) > 0n ? await get<act.TokenPage>(`token/${x.mint}`) : null }));
  if (ok) void load();
});
start(() => void load());
every(20, () => p?.partner.length && !document.activeElement?.closest("#other") && load());
