import type { Address } from "@solana/kit";
import type { Market, Point } from "../../../engine/market.ts";
import { TOKEN_PROGRAM, wallet } from "../../../lib/addresses.ts";
import * as act from "../actions.ts";
import { api, get } from "../api.ts";
import { accounts, amountIn, solOf } from "../chain.ts";
import { sized, $, ARROW, ago, big, coins, day, figure, fill, html, left, now, on, picture, percent, short, sol, state, tokenLink, typed, way, whole, type Markup } from "../dom.ts";
import { hover, type Look, money, plot, type Unit } from "../plot.ts";
import { act as signing, every, linkBar, partnerFor, site, start, windowed, wrong } from "../ui.ts";
import { choice, failed, page } from "../views.ts";
import { me } from "../wallet.ts";

type Token = act.TokenPage;
type Trades = Awaited<ReturnType<Market["trades"]>>;
type Holders = Awaited<ReturnType<Market["holders"]>>;
const mint = location.pathname.split("/")[2] ?? "";
let t: Token | null = null, trades: Trades | null = null, holders: Holders | null = null, points: Point[] | null = null, unit: Unit = "SOL", chartWhy = "", tapeWhy = "", dollar = 0;
let look: Look = "line";
try { if (localStorage.getItem("onefold-chart") === "candles") look = "candles"; } catch { /* a private window */ }
const LOOKS = [["line", html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Line"><path d="M3 17l5-6 4 3 8-9"/></svg>`], ["candles", html`<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" role="img" aria-label="Candles"><path d="M7 3v18M17 3v18" fill="none"/><rect x="4.5" y="8" width="5" height="8" rx="1"/><rect x="14.5" y="6" width="5" height="7" rx="1"/></svg>`]] as const;
/** What was read for each span, so that going back to one shows it at once. */
const read = new Map<string, { points: Point[]; unit: Unit }>();
let range = "1D", buy = true, text = "", slippage = 100, estimate: { gets: bigint; least: bigint; fee: bigint } | null = null, why = "", asking = false;
let mine: { sol: bigint; coins: bigint } | null = null, partner = false, seen = new Set<string>();

const DOWN_LINK = (to: string, name: string) => html`<a href="${to}" target="_blank" rel="noopener noreferrer nofollow">${name}</a>`;
const web = (url: string) => { try { const u = new URL(url); return `${u.host.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}`.slice(0, 40); } catch { return ""; } };
const price = () => (t!.here ? (t!.home!.price !== "0" ? Number(t!.home!.price) / 1e9 : 0) : t!.price);
const amount = () => typed(text, buy ? 9 : t!.decimals);

// ---------------------------------------------------------------- the head

function head() {
  const h = t!.home, first = t!.copyOf;
  document.title = `${t!.name} $${t!.ticker} | Onefold`;
  fill("#title", html`<div class="thead">${picture(t!, "l")}<div><h1>${t!.name} <span style="opacity:.6">$${t!.ticker}</span></h1><div class="sub">
${first ? html`<a class="tag" href="${tokenLink(first.mint)}">Copy of ${first.name}</a>` : t!.copies ? html`<span class="tag">The first of its idea</span>` : ""}<span class="tag sky">${h ? (h.place === "curve" ? "On Onefold, on the curve" : "On Onefold") : "Elsewhere on Solana"}</span>
${t!.copies ? html`<span>${t!.copies} ${t!.copies === 1 ? "copy" : "copies"} found</span>` : ""}${t!.was ? html`<span>was ${t!.was}</span>` : ""}${t!.live ? "" : html`<span>not live any more</span>`}</div></div></div>`);
}

// ---------------------------------------------------------------- cards

function chartCard(): Markup {
  const p = points?.length ? points.at(-1)![4] : price(), h = t!.home;
  const full = h && h.place === "curve" && BigInt(h.threshold) > 0n ? Number((BigInt(h.reserve) * 1000n) / BigInt(h.threshold)) / 10 : null;
  return html`<div class="card big"><div class="ch"><div><div class="price num">${unit === "USD" ? `$${figure(p)}` : html`${figure(p)} <small>SOL</small>`}</div><p><span class="num ${way(t!.change)}">${percent(t!.change)} today</span>${unit === "SOL" && dollar ? html` &nbsp;<span class="num">$${figure(p * dollar)}</span>` : ""}</p></div><div class="picks">${choice("look", LOOKS, look, "seg navy looks")}${choice("range", [["1H", "1H"], ["1D", "1D"], ["1W", "1W"], ["ALL", "All"]], range)}</div></div>
${points && points.length > 1 ? html`<div class="chartbox">${plot(points, unit, look)}</div>` : html`<div class="chartbox"><div class="none">${points || chartWhy ? html`<b>${points?.length === 1 ? (t!.trades === 1 ? "One trade so far" : "The chart has just started") : t!.trades ? "No chart for this span" : "No trades yet"}</b><span>${chartWhy || (t!.trades ? "Choose a longer span, or wait for the next trades." : "The first buy draws the first point of the chart.")}</span>` : html`<i class="sk" style="width:240px"></i><i class="sk" style="width:180px"></i>`}</div></div>`}
<div class="stats4" style="margin-top:18px"><div class="stat"><small>Holders</small><b class="num">${holders?.count == null && t!.holders === null ? "not known" : big(holders?.count ?? t!.holders ?? 0)}</b></div><div class="stat"><small>Trades today</small><b class="num">${big(t!.trades)}</b></div><div class="stat"><small>${h ? "In the pool" : "In its pools"}</small><b class="num">${h ? html`${figure(Number(h.reserve) / 1e9)}<em>SOL</em>` : `$${big(t!.liquidity)}`}</b></div><div class="stat"><small>${h ? "Partners" : "Value"}</small><b class="num">${h ? whole(t!.partnerCount) : `$${big(t!.worth)}`}</b></div></div>
${full === null ? "" : html`<div class="curve"><div class="ch"><b>On the curve</b><span class="num"><b>${full.toFixed(1)}%</b> <span class="muted">of the way to the full pool</span></span></div><div class="bar"><i style="width:${full}%"></i></div></div>`}</div>`;
}
function tradesCard(): Markup {
  const list = trades?.slice(0, 24);
  return html`<div class="card fillup"><div class="ch"><h2>Trades</h2>${tapeWhy ? html`<span class="tag plain">Waiting</span>` : html`<span class="tag ok"><span class="live-dot"></span>&nbsp; Live</span>`}</div><div class="scroll"><div class="rows tr-list">${!list ? html`<div class="gone">Reading the latest trades.</div>` : !list.length ? html`<div class="hush"><b>${tapeWhy ? "The trades cannot be read right now" : "No trades to show yet"}</b><span>${tapeWhy ? "The public source for this token did not answer. This page asks again on its own." : "The next one appears here on its own."}</span>${t!.here ? "" : html`<a class="btn btn-soft btn-sm" href="https://solscan.io/token/${mint}" target="_blank" rel="noopener noreferrer">See this token on Solscan</a>`}</div>` : list.map((r) => {
    const fresh = seen.size > 0 && !seen.has(r.signature);
    return html`<div class="${fresh ? "new" : ""}"><b class="${r.buy ? "up" : "dn"}">${r.buy ? "Buy" : "Sell"}</b><a class="mono" href="https://solscan.io/tx/${r.signature}" target="_blank" rel="noopener noreferrer">${short(r.who)}</a><span class="num">${r.sol ? `${figure(r.sol, 3)} SOL` : ""}</span><span class="num c3 muted">${figure(r.tokens, 3)}</span><span class="r muted">${ago(r.at)}</span></div>`;
  })}</div></div></div>`;
}
function tradeCard(): Markup {
  const v = amount(), held = mine && (buy ? mine.sol : mine.coins), short_ = held !== null && v !== null && v > held;
  const quick = buy ? ["0.1", "0.5", "1", "5"] : ["25", "50", "100"];
  const gets = estimate && (buy ? `${coins(estimate.gets, t!.decimals)} ${t!.ticker}` : sol(estimate.gets));
  const button = !me() ? html`<button class="btn btn-tang btn-wide" data-connect>Connect wallet to ${buy ? "buy" : "sell"}</button>` : html`<button class="btn btn-tang btn-wide" data-trade ${v && !short_ && !why ? "" : "disabled"}>${short_ ? `Not enough ${buy ? "SOL" : t!.ticker}` : `${buy ? "Buy" : "Sell"} ${t!.ticker}`}</button>`;
  return html`<div class="card big">${choice("side", [["buy", "Buy"], ["sell", "Sell"]], buy ? "buy" : "sell", "seg full")}
<div class="gap" style="gap:10px;margin-top:14px"><label class="amount"><small>You pay</small><input id="amount" inputmode="decimal" autocomplete="off" placeholder="0" aria-label="Amount"><em>${buy ? "SOL" : t!.ticker}</em></label>
${held !== null ? html`<div class="under"><span>You have ${buy ? sol(held) : `${coins(held, t!.decimals)} ${t!.ticker}`}</span></div>` : ""}
<div class="quick" style="${buy ? "" : "grid-template-columns:repeat(3,1fr)"}">${quick.map((q) => html`<button type="button" data-quick="${q}" class="${buy && text === q ? "on" : ""}">${buy ? q : `${q}%`}</button>`)}</div>
<div class="amount"><small>You get about</small><b class="num" style="${gets && gets.length > 16 ? "font-size:20px" : ""}">${asking ? "..." : (gets ?? (buy ? `0 ${t!.ticker}` : "0 SOL"))}</b></div>
<div class="kv"><div><span>Price limit</span><b><label class="sr" for="limit">Price limit</label><select id="limit" class="pickone">${[[50, "0.5%"], [100, "1%"], [300, "3%"], [1000, "10%"]].map(([b, n]) => html`<option value="${b!}" ${slippage === b ? "selected" : ""}>${n} worse at most</option>`)}</select></b></div>
<div><span>Total fee</span><b class="num">${estimate ? sol(estimate.fee, 6) : t!.here ? "shown with the amount" : "shown with the amount"}</b></div></div>
${why && html`<p class="win-bad" style="margin:0!important">${why}</p>`}${button}
<p class="note">${t!.here ? "The trade is tried out first and shown in plain words. Tokens go straight to your wallet." : "Takes the best way through public pools on Solana. Their own fees are already in the price you see."}</p></div></div>`;
}
function partnerCard(): Markup {
  const who = me();
  if (who && partner) return html`<div class="card tang"><h2>Your link for ${t!.name}</h2><p style="margin:8px 0 12px;font-size:16px">You are a partner. Trades of other wallets through this link pay you.</p>${linkBar(mint, who)}<p class="note" style="margin-top:12px"><a href="/partner">Your partner page</a> shows what it brought.</p></div>`;
  return html`<div class="card tang"><h2>Bring people, earn on their trades</h2><p style="margin:8px 0 14px;font-size:16px">Become a partner in ${t!.name} and get your own link. When other wallets trade through it, the program writes down what you earned.</p><button class="btn btn-navy btn-wide" data-partner>${who ? "Become a partner" : "Connect wallet to join"}</button></div>`;
}
function leadCard(): Markup {
  const h = t!.home!, who = me(), silent = Math.floor((now() - h.lastSeen) / 86_400), app = h.applications.find((a) => a.stage === "voting" || a.stage === "waiting");
  const tag = t!.vote ? html`<span class="tag">${t!.vote.stage === "voting" ? "Vote open" : "New lead waits"}</span>` : t!.quiet ? html`<span class="tag">Quiet</span>` : html`<span class="tag ok">Active</span>`;
  return html`<div class="card grow"><div class="ch"><h2>The lead</h2>${tag}</div><div class="kv"><div><span>Wallet</span><b class="mono">${short(h.lead)}${h.lead === who ? " (you)" : ""}</b></div><div><span>Last active</span><b>${ago(h.lastSeen)}</b></div><div><span>Lead since</span><b>${day(h.leadSince)}${h.leadBefore ? ", by holder vote" : ""}</b></div></div>
${h.lead === who ? html`<div class="grid2" style="gap:10px;margin-top:14px"><button class="btn btn-navy btn-sm" data-here>I am still here</button><a class="btn btn-soft btn-sm" href="/launch?change=${mint}">Change name</a></div><p class="note" style="margin-top:12px">Earned and not taken out yet: <b class="num">${sol(h.leadDue)}</b>, plus what still waits in the pool. <button class="link" data-lead>Take it out</button></p>`
    : app ? html`<p class="note" style="margin-top:10px">${app.stage === "voting" ? html`Somebody applied to lead this token. The vote ends in ${left(app.voteEnds)}.` : html`The holders chose a new lead. It takes over in ${left(app.handOverAt)}.`} <a href="/lead?t=${mint}">Look at it</a>.</p>`
      : t!.quiet ? html`<p class="note" style="margin-top:10px">The lead has done nothing for this token in ${silent} days. Anybody can <a href="/lead?t=${mint}">apply to lead</a>.</p>`
        : html`<p class="note" style="margin-top:10px">After 14 days without a sign of life the token is quiet and anybody can <a href="/lead?t=${mint}">apply to lead</a>.</p>`}</div>`;
}
function facts(): Markup {
  const h = t!.home;
  const links = [t!.x && DOWN_LINK(t!.x, web(t!.x)), t!.website && DOWN_LINK(t!.website, web(t!.website))].filter(Boolean) as Markup[];
  return html`<div class="card ${h ? "" : "grow"}"><div class="ch"><h2>About ${t!.name}</h2></div>${t!.about && html`<p class="about" style="margin:0 0 12px">${t!.about}</p>`}<div class="kv"><div><span>${h ? "Launched" : "First seen trading"}</span><b>${h ? `${day(h.launchedAt)}, on Onefold` : t!.bornAt ? day(t!.bornAt) : "not known"}</b></div>
${h ? html`<div><span>The check</span><b>${h.similar ? html`Passed after an appeal, similar to <a class="link" href="${tokenLink(h.similar.mint)}">${h.similar.name}</a>` : "Passed as a new idea"}</b></div>` : ""}
${links.length ? html`<div><span>Links</span><b>${links.map((l, i) => html`${i ? html`<br>` : ""}${l}`)}</b></div>` : ""}<div><span>Address</span><b class="mono">${short(mint)} <button class="link" data-copy="${mint}">Copy</button></b></div></div>
${h ? "" : html`<p class="note" style="margin-top:10px">Not launched on Onefold. Prices and holders come from public sources and are ${ago(t!.seenAt)}.</p>`}</div>`;
}
function low(): Markup {
  const h = t!.home, list = t!.partners, who = me(), rows = Math.max(5, Math.min(10, list.length + 2)), cards: Markup[] = [];
  cards.push(html`<div class="card"><div class="ch"><h2>Holders</h2><p class="num">${t!.holders === null ? "" : `${whole(holders?.count ?? t!.holders)} ${(holders?.count ?? t!.holders) === 1 ? "wallet" : "wallets"}`}</p></div><div class="rows ho-list">${!holders ? html`<div class="gone">Reading the holders.</div>` : holders.list?.length ? holders.list.slice(0, rows).map((o, i) => html`<div><span class="muted num">${i + 1}</span><span class="mono">${short(o.owner)}${o.owner === who ? " (you)" : ""}</span><span class="muted">${o.what}</span><b class="r num">${o.share < 0.01 ? "under 0.01%" : `${o.share.toFixed(o.share < 1 ? 2 : 1)}%`}</b></div>`) : html`<div class="gone" style="display:block">${holders.list ? "Nobody holds it yet." : "This token has so many holders that the list of the largest is not read here."}</div>`}</div>${holders?.list?.length ? html`<p class="note">Largest holders, without the pool.</p>` : ""}</div>`);
  cards.push(html`<div class="card"><div class="ch"><h2>Partners</h2>${list.length ? html`<p class="num">${t!.partnerCount} in all</p>` : ""}</div>
${list.length ? html`<div class="rows rk-list pa-list">${list.slice(0, 8).map((p, i) => html`<div class="${p.wallet === who ? "me" : ""}"><span class="muted num">${i + 1}</span><span class="mono">${short(p.wallet)}${p.wallet === who ? " (you)" : ""}</span><b class="r num">${sol(p.earned)}</b></div>`)}</div><p class="note">Ranked by the fees that traders paid through each link. A partner's own wallet never counts.</p>`
    : html`<div class="points"><div><i>1</i><div><b>Nobody has joined yet</b><span>The first partner of ${t!.name} could be you. Joining is one signature.</span></div></div><div><i>2</i><div><b>Share your own link</b><span>Everybody who trades through it is counted by the program, not by us.</span></div></div><div><i>3</i><div><b>Take out what you earned</b><span>Straight from the program to your wallet, whenever you want.</span></div></div></div>`}</div>`);
  if (h) cards.push(facts());
  if (h && (h.names.length || true)) cards.push(html`<div class="card"><div class="ch"><h2>Names and pictures</h2><p>Every old one stays here</p></div><ul class="names"><li>${picture(t!, "s")}<div><b>${t!.name}</b> <span class="muted">$${t!.ticker}</span></div><span class="tag">Now, since ${day(h.namedAt)}</span></li>${h.names.map((n) => html`<li>${n.picture ? html`<img class="tp s" src="${n.picture}" alt="" loading="lazy">` : html`<i class="tp s"></i>`}<div><b>${n.name}</b> <span class="muted">$${n.ticker}</span></div><span class="tag plain">${day(n.from)} to ${day(n.until)}</span></li>`)}</ul><p class="note">The lead can change the name, picture and links. A new name goes through the check again.</p></div>`);
  const others = t!.copyList;
  if (t!.copyOf || others.length) cards.push(html`<div class="card"><div class="ch"><h2>${t!.copyOf ? "The first token of this idea" : "Copies elsewhere"}</h2><p>${t!.copyOf ? "" : "They can come home"}</p></div><div class="gap" style="gap:10px">
${t!.copyOf ? html`<div class="copy"><img class="tp" src="/p/${t!.copyOf.mint}" alt=""><div class="tok"><div><b>${t!.copyOf.name}</b><span>The oldest live one</span></div></div><a class="btn btn-navy btn-sm" href="/copies?copy=${mint}">Swap home</a></div>` : ""}
${others.filter((c) => c.mint !== t!.copyOf?.mint).slice(0, t!.copyOf ? 2 : 4).map((c) => html`<div class="copy">${picture(c)}<div class="tok"><div><b>${c.name}</b><span>$${c.ticker}, ${c.holders === null ? "another copy" : `${whole(c.holders)} holders`}</span></div></div><a class="btn btn-soft btn-sm" href="/copies?copy=${c.mint}">Swap home</a></div>`)}</div>
<p class="note">${t!.copyOf ? "This token came later than the first one. If you hold it, you can swap it into the first token in one transaction." : `${t!.name} is the oldest live token of this idea. Holders of a copy can swap into it in one transaction.`}</p></div>`);
  return html`<div class="tk-low">${cards}</div>`;
}

let drawing = false;
function draw() {
  if (!t || drawing) return;
  drawing = true;
  const h = t.home, active = document.activeElement?.id === "amount";
  const place = html`<div class="tk even"><div class="tk-main" id="main"></div><div class="tk-side" id="side"></div></div><div id="low"></div>`;
  if (!$("#main")) page(place);
  head();
  fill("#main", html`<div id="chart"></div><div id="tape" class="fillup"></div>`);
  fill("#chart", chartCard());
  fill("#tape", tradesCard());
  fill("#side", html`<div id="trade"></div><div id="partner"></div><div id="who" class="grow"></div>`);
  fill("#trade", tradeCard());
  fill("#partner", partnerCard());
  fill("#who", h ? leadCard() : facts());
  fill("#low", low());
  const input = $<HTMLInputElement>("#amount");
  if (input && input.value !== text) input.value = text;
  sized(input);
  if (active) input?.focus();
  const box = $(".chartbox");
  if (box && points && points.length > 1) hover(box, points, unit, look);
  if (trades) seen = new Set(trades.map((r) => r.signature));
  state("live");
  drawing = false;
}

// ---------------------------------------------------------------- reading

async function load() {
  try {
    t = await get<Token>(`token/${mint}`);
    draw();
  } catch (e) {
    if (!t) page(failed("This token cannot be shown.", e)), fill("#title", html`<div><h1>Token</h1><p>One live token on Solana.</p></div>`);
  }
}
let tries = 0, later = 0;
async function loadChart() {
  clearTimeout(later);
  const mineRange = range;
  try {
    const r = await get<{ points: Point[]; unit: Unit }>(`token/${mint}/chart?range=${range}`);
    if (mineRange !== range) return;
    points = r.points;
    unit = r.unit;
    read.set(mineRange, r);
    chartWhy = "";
    tries = 0;
  } catch (e) {
    if (mineRange !== range) return;
    // a source that is busy now answers a little later: keep asking, and say so only when it takes long
    if (!points && ++tries > 4) chartWhy = wrong(e);
    if (!points) later = window.setTimeout(() => void loadChart(), Math.min(10_000, 1_500 * tries));
  }
  draw();
}
const loadTrades = () => get<{ trades: Trades }>(`token/${mint}/trades`).then((r) => ((trades = r.trades), (tapeWhy = ""), draw())).catch((e) => ((tapeWhy = trades?.length ? "" : wrong(e)), (trades ??= []), draw()));
const loadHolders = () => get<Holders>(`token/${mint}/holders`).then((r) => ((holders = r), draw())).catch(() => {});
async function loadMine() {
  const who = me();
  if (!who || !t) return void ((mine = null), (partner = false), draw());
  try {
    const s = await site();
    const [lamports, [a], p] = await Promise.all([solOf(who), accounts([await wallet(who, mint as Address, (t.program || TOKEN_PROGRAM) as Address)]), s.network.curve ? get<ReturnType<Market["person"]>>(`person/${who}`) : null]);
    mine = { sol: lamports, coins: amountIn(a) };
    partner = Boolean(p?.partner.some((x) => x.mint === mint));
  } catch { /* the page works without it */ }
  draw();
}
let turn = 0;
async function ask() {
  const v = amount(), id = ++turn;
  why = "";
  if (!v) return void ((estimate = null), (asking = false), (why = text.trim() && v === null ? "Please type a number." : ""), draw());
  asking = true;
  draw();
  await new Promise((r) => setTimeout(r, 250));
  if (id !== turn) return;
  try {
    await site();
    const e = await act.estimate(t!, buy, v, slippage);
    if (id !== turn) return;
    estimate = e;
  } catch (e) {
    if (id !== turn) return;
    estimate = null;
    why = wrong(e);
  }
  asking = false;
  draw();
}

on("input", "#amount", (e) => ((text = (e as HTMLInputElement).value), void ask()));
on("change", "#limit", (e) => ((slippage = Number((e as HTMLSelectElement).value)), void ask()));
on("click", "[data-side]", (e) => ((buy = e.dataset.side === "buy"), (text = ""), (estimate = null), (why = ""), turn++, (asking = false), draw()));
on("click", "[data-quick]", (e) => {
  const q = e.dataset.quick!;
  if (buy) text = q;
  else if (mine) text = plain((mine.coins * BigInt(q)) / 100n, t!.decimals);
  void ask();
});
const plain = (v: bigint, d: number) => `${v / 10n ** BigInt(d)}.${(v % 10n ** BigInt(d)).toString().padStart(d, "0")}`.replace(/\.?0+$/, "");
on("click", "[data-range]", (e) => ((range = e.dataset.range!), (points = read.get(range)?.points ?? null), (unit = read.get(range)?.unit ?? unit), (chartWhy = ""), (tries = 0), draw(), void loadChart()));
on("click", "[data-look]", (e) => {
  look = e.dataset.look as Look;
  try { localStorage.setItem("onefold-chart", look); } catch { /* a private window */ }
  draw();
});
const after = () => {
  text = "";
  estimate = null;
  void Promise.all([load(), loadTrades(), loadMine()]);
};
on("click", "[data-trade]", async () => {
  const v = amount();
  if (v && (await signing((who) => act.trade(who, t!, buy, v, slippage, partnerFor(mint))))) after();
});
on("click", "[data-partner]", async () => {
  if (!(await signing((who) => act.becomePartner(who, t!), true))) return;
  partner = true;
  draw();
  windowed(`Your link for ${t!.name}`, html`<p>Share it anywhere. When other wallets trade through it, the program writes down what you earned.</p><div style="margin-top:14px">${linkBar(mint, me()!)}</div><div class="win-a"><a class="btn btn-soft btn-wide" href="/partner">Open your partner page${ARROW}</a></div>`);
});
on("click", "[data-here]", async () => (await signing((who) => act.stillHere(who, t!))) && after());
on("click", "[data-lead]", async () => (await signing((who) => act.claimLead(who, t!))) && after());

partnerFor(mint);
start(() => void loadMine());
void load().then(async () => {
  if (!t) return;
  void loadChart();
  void loadTrades();
  void loadHolders();
  void loadMine();
  void site().then((s) => ((dollar = s.solUsd), draw())).catch(() => {});
  if (!t.here) return;
  const live = new EventSource(`${api.base}/api/live?mint=${mint}`);
  let soon = 0;
  live.onmessage = (e) => {
    const m = JSON.parse(e.data as string) as { trade?: { signature: string; at: number; who: string; buy: boolean; sol: string; tokens: string } };
    if (m.trade && trades && !trades.some((r) => r.signature === m.trade!.signature)) trades = [{ ...m.trade, sol: Number(m.trade.sol) / 1e9, tokens: Number(m.trade.tokens) / 10 ** t!.decimals }, ...trades].slice(0, 60);
    clearTimeout(soon);
    soon = window.setTimeout(() => void Promise.all([load(), loadChart()]), 400);
  };
});
every(20, () => t && !t.here && Promise.all([loadTrades(), loadChart()]));
every(60, () => t && Promise.all([load(), loadHolders()]));
