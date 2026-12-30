import type { Market } from "../../../engine/market.ts";
import type { Address } from "@solana/kit";
import { TOKEN_PROGRAM, wallet } from "../../../lib/addresses.ts";
import { RULES } from "../../../lib/rules.ts";
import * as act from "../actions.ts";
import { get } from "../api.ts";
import { accounts, amountIn } from "../chain.ts";
import { sized, $, ARROW, ago, coins, day, exact, html, left, now, on, people, picture, short, typed, type Markup } from "../dom.ts";
import { act as signing, every, start, wrong } from "../ui.ts";
import { failed, page, type Person } from "../views.ts";
import { me } from "../wallet.ts";

type Quiet = ReturnType<Market["quiet"]>;
const at = new URL(location.href);
let list: Quiet = [], chosen = at.searchParams.get("t") ?? "", t: act.TokenPage | null = null, why = "", held: bigint | null = null, person: Person | null = null, plan = "", weight = "", number = Number(at.searchParams.get("n") ?? NaN);

const RULE = html`<div class="card soft"><h3>How a handover works</h3><div class="kv" style="margin-top:8px"><div><span>Quiet</span><b>14 days without a sign of life from the lead</b></div><div><span>The vote</span><b>Open for 3 days</b></div><div><span>It passes with</span><b>At least 10% of the tokens outside the pool taking part, more than half yes</b></div><div><span>Open waiting time</span><b>2 days, visible to everybody</b></div><div><span>If the old lead comes back</span><b>The vote or the wait stops</b></div></div></div>`;
const STEPS = html`<div class="points"><div><i>1</i><div><b>A token goes quiet</b><span>Its lead has done nothing for it in 14 days. One tap on "I am still here" would have been enough.</span></div></div><div><i>2</i><div><b>Somebody applies with a plan</b><span>Anybody can. The plan is on the page for every holder to read.</span></div></div><div><i>3</i><div><b>The holders vote for 3 days</b><span>While they vote, their tokens rest in the program, so that they cannot vote twice. They can take them out at any time.</span></div></div><div><i>4</i><div><b>After 2 open days the program hands over</b><span>Same token, same holders, new lead. If the old lead comes back before that, it stops.</span></div></div></div>`;
const share = (a: bigint, b: bigint) => (b > 0n ? Number((a * 10_000n) / b) / 100 : 0);
type App = NonNullable<act.TokenPage["home"]>["applications"][number];

/** Enough holders took part, and more than half of what they put in said yes. */
const passed = (a: App) => (BigInt(a.yes) + BigInt(a.no)) * 10_000n >= BigInt(a.outside) * BigInt(RULES.vote.turnoutBps) && BigInt(a.yes) > BigInt(a.no);

function track(app: App | undefined): Markup {
  const h = t!.home!, over = app && now() >= app.voteEnds, waiting = app?.stage === "waiting", n = !app ? (t!.quiet ? 1 : 0) : waiting ? 3 : 2;
  const step = (i: number, name: string, text: string) => html`<li class="${i < n ? "done" : i === n ? "now" : ""}"><i></i><b>${name}</b>${text}</li>`;
  return html`<ul class="track" style="--p:${n / 4}">${step(0, "Gone quiet", `Lead silent since ${day(h.lastSeen)}`)}${step(1, "Somebody applies", app ? `Applied ${day(app.openedAt)}` : "Open to anybody")}${step(2, "Holders vote", app && n === 2 ? (over ? "Over, to be counted" : `${left(app.voteEnds)} left`) : "3 days")}${step(3, "Open waiting time", waiting ? (now() >= app.handOverAt ? "Over" : `${left(app.handOverAt)} left`) : "2 days, in the open")}${step(4, "New lead takes over", "Done by the program")}</ul>`;
}
function voteCard(app: App): Markup {
  const yes = BigInt(app.yes), no = BigInt(app.no), all = yes + no, part = share(all, BigInt(app.outside)), good = share(yes, all), who = me(), over = now() >= app.voteEnds;
  const passes = passed(app), mine = person?.votes.find((v) => v.token.mint === t!.mint && v.number === app.number);
  const amount = typed(weight, t!.decimals), short_ = held !== null && amount !== null && amount > held;
  let acts: Markup;
  if (app.stage === "waiting") acts = now() >= app.handOverAt ? html`<button class="btn btn-tang btn-wide" style="margin-top:16px" data-handover="${app.number}">Hand over now</button><p class="note" style="margin-top:10px">The waiting time is over. Anybody can sign this, and it costs only the network fee.</p>` : html`<p class="note" style="margin-top:14px">The vote passed. ${short(app.applicant)} takes over in ${left(app.handOverAt)}, unless the old lead signs in before.</p>`;
  else if (over) acts = passes ? html`<button class="btn btn-tang btn-wide" style="margin-top:16px" data-count="${app.number}">Count the vote</button><p class="note" style="margin-top:10px">The vote has ended. Anybody can have it counted until ${day(app.countUntil)}. Then the waiting time starts.</p>` : html`<p class="note" style="margin-top:14px">The vote has ended and did not pass. Anybody can apply again.</p>`;
  else if (mine) acts = html``;
  else acts = html`<label class="amount" style="margin-top:16px"><small>Vote with</small><input id="weight" inputmode="decimal" autocomplete="off" placeholder="0"><em>${t!.ticker}</em></label>${held === null ? "" : html`<div class="under" style="margin-top:8px"><span>You have ${coins(held, t!.decimals)} ${t!.ticker}</span>${held > 0n ? html`<button data-all>Use all</button>` : ""}</div>`}
<div class="grid2" style="gap:10px;margin-top:12px">${who ? html`<button class="btn btn-navy" data-vote="yes" data-n="${app.number}" ${amount && !short_ ? "" : "disabled"}>Vote yes</button><button class="btn btn-soft" data-vote="no" data-n="${app.number}" ${amount && !short_ ? "" : "disabled"}>Vote no</button>` : html`<button class="btn btn-navy" style="grid-column:1/-1" data-connect>Connect wallet to vote</button>`}</div><p class="note" style="margin-top:10px">While you vote, your tokens rest in the program so they cannot vote twice. Take them out at any time and your vote goes with them.</p>`;
  return html`<div class="card"><div class="ch"><h2>The vote</h2><span class="tag ${passes ? "ok" : "plain"}">${app.stage === "waiting" ? "Passed" : over ? (passes ? "Passed" : "Did not pass") : passes ? "Passing so far" : "Not enough yet"}</span></div>
<div class="gap" style="gap:16px"><div><div class="ch" style="margin-bottom:8px"><b>Taking part</b><span class="num"><b>${part.toFixed(1)}%</b> <span class="muted">needs 10%</span></span></div><div class="bar"><i class="g" style="width:${Math.min(100, part)}%"></i><u style="left:10%"></u></div></div><div><div class="ch" style="margin-bottom:8px"><b>Yes</b><span class="num"><b>${good.toFixed(0)}%</b> <span class="muted">needs more than half</span></span></div><div class="bar"><i style="width:${good}%"></i><u style="left:50%"></u></div></div></div>
<p class="note" style="margin-top:12px">${app.voters} ${app.voters === 1 ? "wallet" : "wallets"} voted. Taking part is counted against the tokens outside the pool when the application came in.</p>
${mine ? html`<div class="fee" style="margin-top:14px"><span>You voted ${mine.yes ? "yes" : "no"} with</span><b class="num">${coins(mine.amount, t!.decimals)} ${t!.ticker}</b></div><button class="btn btn-soft btn-wide" style="margin-top:10px" data-takeback="${app.number}">Take my tokens back</button>${over ? "" : html`<p class="note" style="margin-top:10px">Before the vote ends this takes your vote back too.</p>`}` : ""}${acts}</div>`;
}
const applyCard = (again: boolean): Markup => html`<div class="card"><div class="ch"><h2>${again ? "Another plan" : `Apply to lead ${t!.name}`}</h2></div><p class="note" style="margin:0 0 12px;font-size:16px">Say in a few lines what you will do with it. Holders read this before they vote.</p><label class="inp area"><span class="sr">Your plan</span><textarea id="plan" maxlength="${RULES.plan.maxBytes}" placeholder="What will you do, and how often will people hear from you?"></textarea></label><div class="win-a" style="margin-top:12px">${me() ? html`<button class="btn btn-navy" data-apply ${plan.trim().length < 20 ? "disabled" : ""}>Send the application</button>` : html`<button class="btn btn-navy" data-connect>Connect wallet to apply</button>`}</div><p class="note" style="margin-top:12px">Solana takes a small deposit for it, which comes back when the vote is over.</p></div>`;

function detail(): Markup {
  if (why) return html`<div class="card big"><h2>This token cannot be shown</h2><p class="note" style="margin-top:10px">${why}</p></div>${RULE}`;
  if (!t) return html`<div class="card big"><i class="sk h" style="width:40%"></i><i class="sk box" style="margin-top:16px;height:120px"></i></div>`;
  const h = t.home;
  if (!h) return html`<div class="card big"><div class="tok">${picture(t)}<div><b>${t.name}</b><span>$${t.ticker}, elsewhere on Solana</span></div></div><p style="margin-top:14px">A new lead is only possible for tokens launched on Onefold, because only there the program holds the role. You can still become a partner in ${t.name}.</p><div style="margin-top:16px"><a class="btn btn-navy btn-sm" href="/t/${t.mint}">Open ${t.name}${ARROW}</a></div></div>${RULE}`;
  const open = h.applications.filter((a) => a.stage === "waiting" || (a.stage === "voting" && (now() < a.voteEnds || (passed(a) && now() < a.countUntil)))), app = open.find((a) => a.stage === "waiting") ?? open.find((a) => a.number === number) ?? open[0], old = person?.votes.filter((v) => v.token.mint === t!.mint && v.number !== app?.number) ?? [];
  const tag = app ? (app.stage === "waiting" ? "New lead waits" : now() >= app.voteEnds ? "Vote ended" : `Vote open, ${left(app.voteEnds)} left`) : t.quiet ? "Open for applications" : "Active";
  return html`<div class="card big"><div class="ch"><a class="tok" href="/t/${t.mint}">${picture(t)}<div><b>${t.name}</b><span>$${t.ticker}${t.holders === null ? "" : `, ${people(t.holders)}`}, same token and same holders</span></div></a><span class="tag ${!app && !t.quiet ? "ok" : ""}">${tag}</span></div>${t.quiet || app ? track(app) : html`<p>The lead signed ${ago(h.lastSeen)}, so this token is not quiet. It would be on ${day(h.lastSeen + RULES.quiet.days * 86_400)}, if the lead signs nothing until then.</p>`}
${h.lead === me() ? html`<div class="fee" style="margin-top:16px;align-items:center"><span>You are the lead of this token.</span><button class="btn btn-navy btn-sm" data-here>I am still here</button></div>` : ""}</div>
${app ? html`<div class="grid2"><div class="card"><div class="ch"><h2>The plan</h2><span class="mono">${short(app.applicant)}${app.applicant === me() ? " (you)" : ""}</span></div><div class="plan">${app.plan}</div>${open.filter((a) => a !== app).map((a) => html`<p style="margin:16px 0 8px"><b>Another plan</b> <span class="mono muted">${short(a.applicant)}</span></p><div class="plan">${a.plan}</div><div style="margin-top:8px"><button class="link" data-other="${a.number}">Look at this vote</button></div>`)}<p class="note" style="margin-top:12px">Applied ${day(app.openedAt)}. The name, picture and links can change after a handover, and every old one stays on the token page.</p></div>${voteCard(app)}</div>` : ""}
${old.map((v) => html`<div class="fee"><span>Your tokens still rest from an earlier vote: <b class="num">${coins(v.amount, t!.decimals)} ${t!.ticker}</b></span><button class="link" data-takeback="${v.number}">Take them back</button></div>`)}
${!app && t.quiet ? html`<div class="grid2">${applyCard(false)}${RULE}</div>` : RULE}`;
}
function draw() {
  const active = document.activeElement?.id, spot = (document.activeElement as HTMLTextAreaElement | null)?.selectionStart ?? null;
  if (!list.length && !chosen)
    page(html`<div class="ld two"><div class="card big"><div class="ch"><h2>No token is quiet right now</h2><span class="tag ok">All leads active</span></div><p style="margin-bottom:18px">When a token launched on Onefold loses its lead, it shows up here, open to anybody with a plan.</p><div class="win-a" style="margin-top:0"><a class="btn btn-navy" href="/explore">Explore live tokens${ARROW}</a><a class="btn btn-soft" href="/alerts">Get an alert</a></div><div style="margin-top:26px">${RULE}</div></div><div class="card big" style="display:flex;flex-direction:column"><div class="ch"><h2>What happens to a quiet token</h2></div>${STEPS}<div style="flex:1;min-height:18px"></div><div class="copy" style="grid-template-columns:minmax(0,1fr) auto"><div><b>Do you lead a token?</b><p class="note">One tap every 14 days keeps it yours.</p></div><a class="btn btn-soft btn-sm" href="/wallet">Your wallet</a></div></div></div>`);
  else
    page(html`<div class="ld"><div class="gap"><div class="card"><div class="ch"><h2>Quiet tokens</h2><p class="num">${list.length} open</p></div>${list.map((q) => html`<button class="q-item ${q.token.mint === chosen ? "on" : ""}" data-open="${q.token.mint}">${picture(q.token)}<div class="tok"><div><b>${q.token.name}</b><span>${q.token.vote ? (q.token.vote.stage === "voting" ? html`${left(q.token.vote.ends)} left to vote` : html`Handover in ${left(q.token.vote.ends)}`) : html`Lead silent since ${day(q.lastSeen)}`}</span></div></div><span class="tag ${q.token.vote?.stage === "voting" ? "" : "plain"}">${q.token.vote ? (q.token.vote.stage === "voting" ? "Vote open" : "Waiting") : "Apply"}</span></button>`)}${list.length ? "" : html`<p class="note">No token is quiet right now.</p>`}<p class="note" style="margin-top:12px">A token is quiet when its lead has done nothing for it in 14 days. One tap on "I am still here" is enough.</p></div></div><div class="gap">${detail()}</div></div>`);
  const p = $<HTMLTextAreaElement>("#plan"), w = $<HTMLInputElement>("#weight");
  if (p) p.value = plan;
  if (w) w.value = weight, sized(w);
  const back = active === "plan" ? p : active === "weight" ? w : null;
  if (back) back.focus(), back.setSelectionRange(spot, spot);
}
async function choose(mint: string) {
  chosen = mint;
  history.replaceState(null, "", `/lead?t=${mint}`);
  try {
    const got = await get<act.TokenPage>(`token/${mint}`), who = me();
    if (mint !== chosen) return;
    t = got;
    why = "";
    if (who && got.home) {
      const [[a], p] = await Promise.all([accounts([await wallet(who, mint as Address, (got.program || TOKEN_PROGRAM) as Address)]), get<Person>(`person/${who}`)]);
      held = amountIn(a);
      person = p;
      if (!weight && held > 0n) weight = exact(held, got.decimals, got.decimals).replaceAll(",", "");
    } else (held = null), (person = null);
  } catch (e) {
    if (!t) why = wrong(e);
  }
  draw();
}
async function load() {
  try {
    list = (await get<{ tokens: Quiet }>("quiet")).tokens;
    const mint = chosen || list[0]?.token.mint;
    if (mint) await choose(mint);
    else draw();
  } catch (e) {
    page(failed("The quiet tokens could not be loaded.", e));
  }
}
on("click", "[data-open]", (e) => ((t = null), (why = ""), (weight = ""), (chosen = e.dataset.open!), draw(), void choose(chosen)));
on("click", "[data-other]", (e) => ((number = Number(e.dataset.other)), draw()));
on("input", "#plan", (e) => ((plan = (e as HTMLTextAreaElement).value), ($("[data-apply]") as HTMLButtonElement | null)?.toggleAttribute("disabled", plan.trim().length < 20)));
on("input", "#weight", (e) => ((weight = (e as HTMLInputElement).value), draw()));
on("click", "[data-all]", () => ((weight = exact(held!, t!.decimals, t!.decimals).replaceAll(",", "")), draw()));
const then = async (p: Promise<string | null>) => { if (await p) weight = "", await load(); };
on("click", "[data-apply]", () => void then(signing((w) => act.applyToLead(w, t!, plan)).then((s) => (s && (plan = ""), s))));
on("click", "[data-vote]", (e) => void then(signing((w) => act.vote(w, t!, Number(e.dataset.n), e.dataset.vote === "yes", typed(weight, t!.decimals) ?? 0n))));
on("click", "[data-takeback]", (e) => void then(signing((w) => act.takeBack(w, t!, Number(e.dataset.takeback)))));
on("click", "[data-count]", (e) => void then(signing((w) => act.countVote(w, t!, Number(e.dataset.count)))));
on("click", "[data-handover]", (e) => void then(signing((w) => act.handOver(w, t!, Number(e.dataset.handover)))));
on("click", "[data-here]", () => void then(signing((w) => act.stillHere(w, t!))));
start(() => void load());
every(20, () => chosen && !["plan", "weight"].includes(document.activeElement?.id ?? "") && choose(chosen));
