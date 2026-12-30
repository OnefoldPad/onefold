import type { Market } from "../../../engine/market.ts";
import { TOKEN_2022, TOKEN_PROGRAM } from "../../../lib/addresses.ts";
import { RULES } from "../../../lib/rules.ts";
import * as act from "../actions.ts";
import { get, post } from "../api.ts";
import { heldBy } from "../chain.ts";
import { sized, $, ARROW, coins, day, exact, html, left, now, on, people, picture, typed, whole, type Markup } from "../dom.ts";
import { act as signing, every, start, wrong } from "../ui.ts";
import { choice, failed, message, page, type Group, type Person } from "../views.ts";
import { me } from "../wallet.ts";

type Copies = ReturnType<Market["copies"]>;
const at = new URL(location.href);
let list: Copies = [], chosen = at.searchParams.get("copy") ?? "", held = new Map<string, bigint>(), copy: act.TokenPage | null = null, first: act.TokenPage | null = null, why = "";
let mode = at.searchParams.get("group") !== null ? "group" : "alone", text = "", gets: bigint | null = null, asking = false, groups: Group[] = [], person: Person | null = null, days = 1, slippage = 100, all = false;
let turn = 0, own = false; // `own`: the person typed the amount

const DOWN = html`<div class="arrow-d"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 4v12M5 11l5 5 5-5"/></svg></div>`;
const FIRST = html`<div class="card soft"><h3>Which token is the first</h3><p class="note" style="margin-top:6px;font-size:16px">The oldest live token of the idea on Solana, wherever it was launched. Copies can only come home to that one. A token on Onefold is never treated as the first if an older live one exists elsewhere.</p></div>`;
const amount = () => (copy ? typed(text, copy.decimals) : null);
const mine = () => held.get(chosen) ?? 0n;
const plain = (v: bigint, d: number) => exact(v, d, d).replaceAll(",", "");
const about = (x: Copies[number]["token"] | Copies[number]["first"]) => html`$${x.ticker}${x.holders === null ? "" : `, ${people(x.holders)}`}`;

function field(label: string): Markup {
  const v = amount(), short = me() && v !== null && v > mine();
  return html`<label class="amount"><small>${label}</small><input id="amount" inputmode="decimal" autocomplete="off" placeholder="0"><em>${copy!.ticker}</em></label>
<div class="under" style="margin-top:8px"><span>${me() ? html`You have ${coins(mine(), copy!.decimals)} ${copy!.ticker}` : "Type an amount to see the price"}</span>${me() && mine() > 0n ? html`<button data-all>Use all</button>` : ""}</div>${short ? html`<p class="win-bad">That is more than this wallet has.</p>` : ""}`;
}
const ready = () => { const v = amount(); return Boolean(v && v <= mine()); };
const button = (name: string, text: string, ok = ready()) => (me() ? html`<button class="btn btn-tang btn-wide" ${html`data-${name}`} ${ok ? "" : "disabled"}>${text}</button>` : html`<button class="btn btn-tang btn-wide" data-connect>Connect wallet</button>`);

function alone(): Markup {
  return html`<div style="margin-top:16px">${field("You give")}${DOWN}<div class="amount"><small>You get about</small><b class="num">${asking ? "..." : gets === null ? `0 ${first!.ticker}` : `${coins(gets, first!.decimals)} ${first!.ticker}`}</b></div>${why && html`<p class="win-bad">${why}</p>`}
<div class="kv" style="margin-top:14px"><div><span>Price limit</span><b class="num">${gets ? `At least ${coins(act.least(gets, slippage), first!.decimals)} ${first!.ticker}, or nothing happens` : "shown with the amount"}</b></div><div><span>Onefold's fee</span><b>None</b></div><div><span>Signatures</span><b>One</b></div></div><div style="margin-top:14px">${button("swap", "Swap home")}</div>
<p class="note" style="margin-top:10px">Your price, right now. The copy is sold and the first token is bought in the same transaction. The pools on the way have their own fees, which are already in the price.</p></div>`;
}
function together(): Markup {
  const g = groups[0], v = amount(), in_ = person?.groups.find((x) => x.address === g?.address);
  if (!g) {
    const cap = v ? v * 10n : null;
    return html`<div style="margin-top:16px"><p><b>No group is open for ${copy!.name}.</b> Start one: people put their copies together and are swapped at one price.</p><div style="margin-top:14px">${field("Your part")}</div>
<div class="field" style="margin-top:14px"><span>The group runs in</span>${choice("days", [["1", "1 day"], ["3", "3 days"], ["7", "7 days"]], String(days), "seg full")}</div>
<div class="kv" style="margin-top:12px"><div><span>Room for</span><b class="num">${cap ? `${coins(cap, copy!.decimals)} ${copy!.ticker}` : "ten times your part"}</b></div><div><span>Lowest price</span><b>Fixed when you start it, and you see it before you sign</b></div></div>${why && html`<p class="win-bad">${why}</p>`}<div style="margin-top:14px">${button("start", "Start the group")}</div><p class="note" style="margin-top:10px">Copies rest in the program until the group runs. Everybody can take theirs back at any time before that.</p></div>`;
  }
  const over = now() >= g.runsAt, joined = BigInt(g.joined), room = BigInt(g.cap) - joined, min = (x: bigint) => (BigInt(g.floor) * x) / BigInt(g.cap);
  return html`<div style="margin-top:16px"><div class="ch"><div><b>${g.people} ${g.people === 1 ? "holder is" : "holders are"} in</b><p class="num">${coins(joined, copy!.decimals)} ${copy!.ticker} together, room for ${coins(room, copy!.decimals)} more</p></div><span class="tag ${over ? "" : "sky"}">${over ? "Can run now" : `Runs in ${left(g.runsAt)}`}</span></div><div class="bar"><i style="width:${Number((joined * 1000n) / BigInt(g.cap)) / 10}%"></i></div>
${in_ ? html`<div class="fee" style="margin-top:14px"><span>Your part</span><b class="num">${coins(in_.mine, copy!.decimals)} ${copy!.ticker}</b></div>` : over ? "" : html`<div style="margin-top:14px">${field("Your part")}</div>`}
<div class="kv" style="margin-top:14px"><div><span>One price for everybody, at least</span><b class="num">${coins(min(in_ ? BigInt(in_.mine) : v || 10n ** BigInt(copy!.decimals)), first!.decimals)} ${first!.ticker} for ${in_ ? "your part" : v ? "this part" : `1 ${copy!.ticker}`}</b></div><div><span>Price limit</span><b>Below this the group does not run</b></div><div><span>Runs until</span><b>${day(g.endsAt)}, then everybody takes their copies back</b></div></div>${why && html`<p class="win-bad">${why}</p>`}
<div class="gap" style="gap:10px;margin-top:14px">${over && joined > 0n ? button("run", "Run the group now", true) : ""}${in_ ? html`<button class="btn btn-soft btn-wide" data-leave="${g.address}">Take my copies back</button>` : over ? "" : button("join", "Join the group", Boolean(ready() && v! <= room))}</div>
<p class="note" style="margin-top:10px">${over ? "The time has come. Anybody can start the swap for everybody, and pays only the network costs." : "Everybody in the group is swapped together at one price. You can take your copies back at any time before it runs."}</p></div>`;
}
function draw() {
  const active = document.activeElement?.id === "amount", spot = active ? $<HTMLInputElement>("#amount")!.selectionStart : null;
  if (!list.length && !copy)
    return page(message("No live copy right now.", "A copy shows up here as soon as the index finds a younger live token with the same picture, or the same name and ticker, as an older one.", html`<a class="btn btn-navy" href="/explore">Explore live tokens${ARROW}</a><button class="btn btn-soft" data-reload>Look again</button>`));
  const x = list.find((c) => c.token.mint === chosen), same = first ? list.filter((c) => c.first.mint === first!.mint) : [], rest = list.filter((c) => c.first.mint !== first?.mint).sort((a, b) => Number(held.has(b.token.mint)) - Number(held.has(a.token.mint)));
  const done = person?.groups.filter((g) => g.stage === "done") ?? [];
  const item = (c: Copies[number]) => html`<button class="copy ${c.token.mint === chosen ? "on" : ""}" data-copyof="${c.token.mint}">${picture(c.token)}<div class="tok"><div><b>${c.token.name}</b><span>${about(c.token)}, copy of ${c.first.name === c.token.name ? `the first $${c.first.ticker}` : c.first.name}</span></div></div>${held.has(c.token.mint) ? html`<span class="tag">You hold it</span>` : html`<span class="tag plain">${c.first.here ? "To Onefold" : "Copy"}</span>`}</button>`;
  const shown = all ? rest : rest.slice(0, 6);
  page(html`<div class="hm"><div class="gap"><div class="card big">${first && copy ? html`<div class="copy" style="background:var(--tang-soft);border-color:transparent">${picture(first)}<div class="tok"><div><b>${first.name}</b><span>${about(first)}, the first token of this idea</span></div></div><a class="tag sky" href="/t/${first.mint}">${first.here ? "On Onefold" : "Open"}</a></div>
${same.length || x ? html`<p style="margin:18px 0 10px;font-weight:700">${same.length} ${same.length === 1 ? "copy" : "copies"} of it found</p><div class="gap" style="gap:10px">${same.map(item)}</div>` : ""}` : html`<i class="sk h" style="width:50%"></i>`}</div>
${shown.length ? html`<div class="card"><div class="ch"><h2>${me() ? "Other copies" : "More copies"}</h2><p>${whole(rest.length)} live</p></div><div class="gap" style="gap:10px">${shown.map(item)}</div>${rest.length > shown.length ? html`<div class="more" style="border:0"><button class="btn btn-soft btn-sm" data-more>Show all</button></div>` : ""}</div>` : ""}${FIRST}</div>
<div class="gap"><div class="card big">${choice("mode", [["alone", "Alone"], ["group", "As a group"]], mode, "seg full")}${copy && first ? (mode === "alone" ? alone() : together()) : why ? html`<p class="win-bad">${why}</p>` : html`<i class="sk box" style="margin-top:16px"></i>`}</div>
${done.map((g) => html`<div class="card tang"><h2>Your group has been swapped</h2><p style="margin:8px 0 14px;font-size:16px">Your part of the ${g.first?.name ?? "first token"} is waiting for you in the program.</p><button class="btn btn-navy btn-wide" data-leave="${g.address}">Take my ${g.first?.ticker ?? "tokens"}</button></div>`)}</div></div>`);
  const input = $<HTMLInputElement>("#amount");
  if (input && input.value !== text) input.value = text;
  sized(input);
  if (active && input) input.focus(), input.setSelectionRange(spot, spot);
}

async function ask() {
  const v = amount(), id = ++turn;
  why = "";
  gets = null;
  asking = Boolean(v) && mode === "alone";
  draw();
  if (!asking) return;
  await new Promise((r) => setTimeout(r, 350));
  if (id !== turn) return;
  try {
    const q = await post<{ gets: string }>("home-quote", { copy: copy!.mint, first: first!.mint, amount: String(v) });
    if (id === turn) gets = BigInt(q.gets);
  } catch (e) {
    if (id === turn) why = wrong(e);
  }
  if (id !== turn) return;
  asking = false;
  draw();
}
async function choose(mint: string, keep = false) {
  chosen = mint;
  history.replaceState(null, "", `/copies?copy=${mint}`);
  if (!keep) (copy = first = null), (why = ""), (gets = null), (text = ""), (own = false), draw();
  try {
    const a = await get<act.TokenPage>(`token/${mint}`);
    if (!a.copyOf) throw new Error(`${a.name} is the oldest live token of its idea, so there is nothing to bring home.`);
    const [b, g] = await Promise.all([get<act.TokenPage>(`token/${a.copyOf.mint}`), get<{ groups: Group[] }>(`groups?copy=${mint}`)]);
    if (mint !== chosen) return;
    copy = a;
    first = b;
    groups = g.groups.filter((x) => x.first?.mint === b.mint);
    const old = text;
    if (!own && mine() > 0n) text = plain(mine(), a.decimals);
    if (text && (!keep || text !== old)) return void ask();
  } catch (e) {
    if (mint === chosen) why = wrong(e);
  }
  draw();
}
async function load() {
  const who = me();
  try {
    list = (await get<{ copies: Copies }>("copies")).copies;
    draw();
    held = new Map();
    person = null;
    if (who) {
      const [h, p] = await Promise.all([heldBy(who, [TOKEN_PROGRAM, TOKEN_2022]), get<Person>(`person/${who}`)]).catch(() => [[], null] as const);
      for (const x of h) held.set(x.mint, (held.get(x.mint) ?? 0n) + x.amount);
      person = p;
    }
    const has = list.find((c) => held.has(c.token.mint)), mint = chosen || has?.token.mint || list[0]?.token.mint;
    if (mint) await choose(mint, mint === copy?.mint);
    else draw();
  } catch (e) {
    page(failed("The copies could not be loaded.", e));
  }
}
on("input", "#amount", (e) => ((own = true), (text = (e as HTMLInputElement).value), void ask()));
on("click", "[data-all]", () => ((text = plain(mine(), copy!.decimals)), void ask()));
on("click", "[data-copyof]", (e) => void choose(e.dataset.copyof!));
on("click", "[data-mode]", (e) => ((mode = e.dataset.mode!), void ask()));
on("click", "[data-days]", (e) => ((days = Number(e.dataset.days)), draw()));
on("click", "[data-more]", () => ((all = true), draw()));
const then = async (p: Promise<string | null>) => { if (await p) text = "", (own = false), (gets = null), await load(); };
on("click", "[data-swap]", () => void then(signing((w) => act.swapHome(w, copy!, first!, amount()!, slippage))));
on("click", "[data-start]", () => void then(signing((w) => act.openGroup(w, copy!, first!, amount()! * 10n, Math.min(days, RULES.group.maxDays), amount()!))));
on("click", "[data-join]", () => void then(signing((w) => act.joinGroup(w, groups[0]!, copy!, first!, amount()!))));
on("click", "[data-run]", () => void then(signing((w) => act.runGroup(w, groups[0]!, copy!, first!))));
on("click", "[data-leave]", (e) => void then(signing(async (w) => {
  const g = person!.groups.find((x) => x.address === e.dataset.leave)!;
  const [a, b] = await Promise.all([get<act.TokenPage>(`token/${g.copy!.mint}`), get<act.TokenPage>(`token/${g.first!.mint}`)]);
  return act.leaveGroup(w, g, a, b);
})));
start(() => void load());
every(20, () => copy && document.activeElement?.id !== "amount" && load());
