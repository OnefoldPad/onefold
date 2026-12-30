import type { Address } from "@solana/kit";
import { TOKEN_2022, TOKEN_PROGRAM } from "../../../lib/addresses.ts";
import * as act from "../actions.ts";
import { get, post } from "../api.ts";
import { heldBy, solOf } from "../chain.ts";
import { ARROW, ago, coins, exact, figure, fill, html, left, now, on, people, percent, picture, short, sol, way, whole, type Markup } from "../dom.ts";
import { act as signing, every, site, start, wrong } from "../ui.ts";
import { brief, connectButton, line, message, page, token, type Brief, type Person } from "../views.ts";
import { me } from "../wallet.ts";

type Held = Brief & { decimals: number; amount: bigint; worthSol: number };
let person: Person | null = null, held: Held[] = [], others = 0, lamports = 0n, dollar = 0, loaded = "", why = "", all = false;

const DID: Record<string, [string, string, string]> = {
  buy: ["Bought", "Trade", "plain"], sell: ["Sold", "Trade", "plain"], launch: ["Launched", "Launch", ""], rename: ["Changed the name or picture of", "Change", ""], join: ["Became a partner in", "Partner", "ok"],
  take_lead: ["Took out what you earned as lead of", "Earned", "ok"], take_partner: ["Took out what you earned as partner in", "Earned", "ok"], take_link: ["Took out what you earned as partner in", "Earned", "ok"],
  still_here: ["Showed that you still lead", "Lead", ""], apply: ["Applied to lead", "New lead", "sky"], vote: ["Voted on a new lead for", "Vote", ""], take_back: ["Took your tokens back from the vote on", "Vote", ""],
  count: ["Had the vote counted for", "Vote", ""], hand_over: ["Signed the handover of", "New lead", "sky"], open_group: ["Started a group for", "Group", "sky"], join_group: ["Joined the group for", "Group", "sky"],
  leave_group: ["Took your tokens out of the group for", "Group", "sky"], start_run: ["Ran the group for", "Group", "sky"],
};
function did(a: Person["acts"][number]): Markup {
  const [text, tag, look] = DID[a.kind] ?? ["Signed something for", "Onefold", "plain"];
  return html`<div><span class="muted">${ago(a.at)}</span><span><a href="https://solscan.io/tx/${a.signature}" target="_blank" rel="noopener noreferrer">${text} ${a.name ?? "a token"}${a.sol ? ` for ${sol(a.sol)}` : ""}</a></span><span class="c3"><span class="tag ${look}">${tag}</span></span></div>`;
}
function draw() {
  const who = me();
  fill("#who", who ? html`<div class="wallet" style="height:52px;font-size:17px;margin:0"><i></i><span class="mono" style="display:inline">${short(who)}</span></div>` : html``);
  if (!who) return page(message("Connect a wallet to see it here.", "You will see what you hold, what you earned as a partner or lead, your votes and your groups. Onefold sees your address and what is public on Solana. It cannot move anything.", html`${connectButton("Connect wallet", "btn-navy")}<a class="btn btn-soft" href="/explore">Explore first</a>`));
  if (why && loaded !== who) return page(message("Your wallet could not be read.", `${why} Your tokens are not affected.`, html`<button class="btn btn-navy" data-reload>Try again</button>`, { bad: true }));
  if (loaded !== who || !person) return;
  const p = person, price = (t: Held) => t.worthSol, total = Number(lamports) / 1e9 + held.reduce((s, t) => s + price(t), 0), before = Number(lamports) / 1e9 + held.reduce((s, t) => s + price(t) / (1 + Math.max(-99.9, t.change) / 100), 0), change = before ? (total / before - 1) * 100 : 0;
  const due = p.partner.reduce((s, x) => s + BigInt(x.poolDue) + BigInt(x.linkDue), 0n), earned = p.partner.reduce((s, x) => s + BigInt(x.poolDue) + BigInt(x.linkDue) + BigInt(x.taken), 0n), shown = all ? held : held.slice(0, 12);
  page(html`<div class="pf"><div class="gap"><div class="card big"><div class="ch"><div><p>All together</p><div class="price num">${figure(total)} <small>SOL</small></div>${dollar ? html`<p class="num">$${figure(total * dollar, 3)}</p>` : ""}</div>${held.length ? html`<span class="tag ${change >= 0 ? "ok" : ""}">${percent(change)} today</span>` : ""}</div>
<div class="rows pf-list"><div class="hd"><div>Token</div><div class="c3">You hold</div><div class="c4">24 hours</div><div class="r">Worth</div><div class="r">Change</div></div><div><div class="tok"><img class="tp" src="/sol.svg" alt=""><div><b>SOL</b><span>For trades and fees</span></div></div><span class="num c3 muted">${sol(lamports)}</span><span class="c4"></span><b class="num r">${figure(Number(lamports) / 1e9)} SOL</b><span></span></div>
${shown.map((t) => html`<div>${token(t, brief(t))}<span class="num c3 muted">${coins(t.amount, t.decimals)} ${t.ticker}</span><span class="c4">${line(t)}</span><b class="num r">${figure(t.worthSol, 3)} SOL</b><span class="num r ${way(t.change)}">${percent(t.change)}</span></div>`)}</div>
${held.length > shown.length ? html`<div class="more"><button class="btn btn-soft btn-sm" data-more>Show all ${held.length}</button></div>` : ""}
<p class="note" style="margin-top:12px">Read from your wallet a moment ago. Onefold never holds your tokens.${others ? ` ${whole(others)} more ${others === 1 ? "token in it is" : "tokens in it are"} not live, so ${others === 1 ? "it has" : "they have"} no price here.` : ""}</p></div>
<div class="card"><div class="ch"><h2>What you did</h2></div>${p.acts.length ? html`<div class="rows act-list">${p.acts.slice(0, 12).map(did)}</div>` : html`<p class="note" style="font-size:16px">Nothing on Onefold yet. Your trades, launches, votes and swaps show up here as soon as you sign the first one.</p><div style="margin-top:14px"><a class="btn btn-navy btn-sm" href="/explore">Explore live tokens${ARROW}</a></div>`}</div></div>
<div class="gap"><div class="card tang"><div class="ch"><h2>You as partner</h2>${p.partner.length ? html`<span class="num"><b>${p.partner.length}</b> ${p.partner.length === 1 ? "token" : "tokens"}</span>` : ""}</div>${p.partner.length ? html`<div class="kv"><div><span>Earned in all</span><b class="num">${sol(earned)}</b></div><div><span>To take out</span><b class="num">${sol(due)}</b></div></div><div style="margin-top:12px"><a class="btn btn-navy btn-sm" href="/partner">Open your partner page${ARROW}</a></div>` : html`<p style="font-size:16px">Join a token you like, share your link, and earn when others trade through it.</p><div style="margin-top:12px"><a class="btn btn-navy btn-sm" href="/partner">Become a partner${ARROW}</a></div>`}</div>
<div class="card"><div class="ch"><h2>Led by you</h2></div>${p.leads.length ? p.leads.map((l) => html`<div style="margin-bottom:14px">${token(l.token, html`$${l.token.ticker}${l.token.holders === null ? "" : `, ${people(l.token.holders)}`}`)}<div class="fee" style="margin-top:10px"><span>Last active ${ago(l.lastSeen)}</span><button class="link" data-here="${l.token.mint}">I am still here</button></div><div class="fee" style="margin-top:8px"><span>To take out <b class="num">${sol(l.leadDue)}</b></span>${BigInt(l.leadDue) > 0n ? html`<button class="link" data-lead="${l.token.mint}">Take it out</button>` : ""}</div></div>`) : html`<p class="note" style="font-size:16px">You lead no token yet.</p><div style="margin-top:12px"><a class="btn btn-soft btn-sm" href="/launch">Launch one</a></div>`}</div>
${p.votes.length ? html`<div class="card"><div class="ch"><h2>Your votes</h2></div>${p.votes.map((v) => html`<div style="margin-bottom:14px">${token(v.token, html`Voted ${v.yes ? "yes" : "no"}${v.stage === "voting" && v.voteEnds > now() ? `, ${left(v.voteEnds)} left` : v.stage === "voting" ? ", vote over" : `, ${v.stage}`}`)}<div class="fee" style="margin-top:10px"><span>Resting in the program</span><b class="num">${coins(v.amount, 6)} ${v.token.ticker}</b></div><div style="margin-top:10px"><button class="btn btn-soft btn-sm" data-vote="${v.token.mint}" data-n="${v.number}">Take them out</button></div></div>`)}</div>` : ""}
${p.groups.length ? html`<div class="card"><div class="ch"><h2>Your groups</h2></div>${p.groups.filter((g) => g.copy && g.first).map((g) => html`<div style="margin-bottom:14px">${token(g.copy!, html`${g.stage === "done" ? "Swapped into" : "Going to"} ${g.first!.name}`)}<div class="fee" style="margin-top:10px"><span>${g.stage === "done" ? "Your first tokens are ready" : g.runsAt > now() ? `Runs in ${left(g.runsAt)}` : "Can run now"}</span></div><div style="margin-top:10px"><a class="btn btn-soft btn-sm" href="/copies?copy=${g.copy!.mint}&group">${g.stage === "done" ? "Take them" : "Open the group"}</a></div></div>`)}</div>` : ""}
<div class="card soft"><h3>Done here?</h3><p class="note" style="margin:6px 0 12px">Onefold forgets this wallet until you connect it again.</p><button class="btn btn-soft btn-sm" data-disconnect>Disconnect</button></div></div></div>`);
}
async function load() {
  const who = me();
  draw();
  if (!who) return;
  try {
    const [h, l, p, s] = await Promise.all([heldBy(who, [TOKEN_PROGRAM, TOKEN_2022]), solOf(who), get<Person>(`person/${who}`), site()]);
    const amounts = new Map<string, bigint>();
    for (const x of h) amounts.set(x.mint, (amounts.get(x.mint) ?? 0n) + x.amount);
    const mints = [...amounts.keys()].slice(0, 500), { tokens } = mints.length ? await post<{ tokens: (Brief & { decimals: number; program: Address })[] }>("cards", { mints }) : { tokens: [] };
    if (who !== me()) return;
    dollar = s.solUsd;
    held = tokens.map((t) => ({ ...t, amount: amounts.get(t.mint)!, worthSol: dollar ? (Number(exact(amounts.get(t.mint)!, t.decimals, t.decimals).replaceAll(",", "")) * t.price) / dollar : 0 })).sort((a, b) => b.worthSol - a.worthSol);
    others = amounts.size - tokens.length;
    lamports = l;
    person = p;
    loaded = who;
    why = "";
  } catch (e) {
    why = wrong(e);
  }
  draw();
}
const page_ = (mint: string) => get<act.TokenPage>(`token/${mint}`);
const then = async (p: Promise<string | null>) => void ((await p) && load());
on("click", "[data-more]", () => ((all = true), draw()));
on("click", "[data-here]", (e) => void then(signing(async (w) => act.stillHere(w, await page_(e.dataset.here!)))));
on("click", "[data-lead]", (e) => void then(signing(async (w) => act.claimLead(w, await page_(e.dataset.lead!)))));
on("click", "[data-vote]", (e) => void then(signing(async (w) => act.takeBack(w, await page_(e.dataset.vote!), Number(e.dataset.n)))));
start(() => void load());
every(30, () => me() && load());
