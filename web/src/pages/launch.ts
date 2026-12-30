import type { Answer, Card, Match, Result } from "../../../engine/check.ts";
import * as act from "../actions.ts";
import { get, post, upload } from "../api.ts";
import { $, $$, ARROW, coins, fill, html, on, people, picture, sol, tokenLink, typed, whole, type Markup } from "../dom.ts";
import { act as signing, linkBar, say, site, start, windowed, wrong } from "../ui.ts";
import { me } from "../wallet.ts";

const form = $<HTMLFormElement>("#form")!, input = (n: string) => form.elements.namedItem(n) as HTMLInputElement;
const at = new URL(location.href), change = at.searchParams.get("change");
let own: act.TokenPage | null = null;
let image = { id: "", url: "", busy: false, why: "" };
let result: Result | null = null, answer: Answer | null = null, running = false, why = "", appealing = false, appealText = "", asking = false, turn = 0, timer = 0, open = true;
let first: { gets: bigint; fee: bigint } | null = null, last = "";

const what = () => ({ name: input("name").value.trim(), ticker: input("ticker").value.trim().replace(/^\$/, "").toUpperCase(), about: input("about").value.trim(), x: input("x").value.trim(), website: input("website").value.trim(), picture: image.id });
const lamports = () => (change ? 0n : typed(input("buy").value.trim() || "0", 9));

// ---------------------------------------------------------------- what the check says

const WAIT = html`<span class="tag plain">Waiting</span>`;
const row = (name: string, text: Markup | string, tag: Markup) => html`<div class="ck-row"><span>${name}</span><div>${text}</div>${tag}</div>`;
const ok = (s: string) => html`<span class="tag ok">${s}</span>`, hit = (s: string) => html`<span class="tag">${s}</span>`;
const strongest = (list: Match[], k: "name" | "ticker" | "picture" | "meaning") => list.find((m) => m[k] === "same") ?? list.find((m) => m[k] === "near");
function rows(r: Result): Markup {
  const w = what(), lead = r.first ? r.matches.filter((m) => m.token.mint === r.first!.mint) : r.matches;
  const n = strongest(lead, "name"), t = lead.find((m) => m.ticker === "same") ?? lead.find((m) => m.ticker === "near"), p = strongest(lead, "picture"), m = strongest(lead, "meaning");
  return html`${row("Name", n ? html`${w.name} and ${n.token.name}` : "Nothing alike", n ? hit(n.name === "same" ? (n.ordinary ? "Ordinary word" : "Same name") : "Near name") : ok("Clear"))}
${row("Ticker", t ? html`$${w.ticker} and $${t.token.ticker}` : "Nothing alike", t ? hit(t.ticker === "same" ? "Same ticker" : "Near ticker") : ok("Clear"))}
${row("Picture", !r.complete ? "Add a picture to compare it" : p ? (p.picture === "same" ? html`The same picture as ${p.token.name}` : html`Close to the one of ${p.token.name}`) : "Nothing alike", !r.complete ? html`<span class="tag plain">Missing</span>` : p ? hit(p.picture === "same" ? "Same" : "Close") : ok("Clear"))}
${row("Meaning", m ? html`Reads like ${m.token.name}` : "Nothing alike", m ? hit(m.meaning === "same" ? "Same idea" : "Close") : ok("Clear"))}`;
}
const both = (first: Card) => html`<div class="versus"><div><small>${change ? "Your change" : "Your launch"}</small><div class="tok">${image.url ? html`<img class="tp" src="${image.url}" alt="">` : html`<i class="tp"></i>`}<div><b>${what().name}</b><span>$${what().ticker}</span></div></div></div><div><small>Already live</small><a class="tok" href="${tokenLink(first.mint)}">${picture(first)}<div><b>${first.name}</b><span>$${first.ticker}${first.holders === null ? "" : `, ${people(first.holders)}`}</span></div></a></div></div>`;
const small = (r: Result) => html`<p class="note" style="margin-top:12px">Compared with ${whole(r.compared.tokens)} live tokens${r.compared.age >= 0 ? `, data ${r.compared.age < 90 ? `${r.compared.age} s` : `${Math.round(r.compared.age / 60)} min`} old` : ""}.${r.compared.asked.length ? ` Also asked ${r.compared.asked.join(" and ")} about this name and ticker.` : ""}${r.compared.missed.length ? ` ${r.compared.missed.join(" and ")} did not answer.` : ""}</p>`;
/** Why the two are alike, in one sentence. */
function because(m: Match): string {
  const same = [m.name === "same" && "name", m.ticker === "same" && "ticker", m.picture === "same" && "picture"].filter(Boolean) as string[];
  const near = [m.name === "near" && "a near name", m.ticker === "near" && "a near ticker", m.picture === "near" && "a close picture", m.meaning !== "no" && m.meaning !== "unknown" && "a close meaning"].filter(Boolean) as string[];
  const list = [...(same.length ? [`the same ${same.length === 3 ? "name, ticker and picture" : same.join(" and ")}`] : []), ...near.slice(0, same.length ? 1 : 2)];
  return list.length ? `It has ${list.join(" and ")}.` : "It is the same idea.";
}
const join = (f: Card) => html`<button class="btn btn-navy btn-sm" data-join="${f.mint}">Join as partner</button>`;

function check(): Markup {
  const w = what();
  if (why) return html`<div class="ch"><h2>The check</h2><span class="tag bad">Not possible</span></div><div class="verdict mid"><b>${why}</b><p>Nothing was launched and nothing was signed. What you typed is still here.</p><div class="acts"><button class="btn btn-navy btn-sm" data-check>Run the check again</button></div></div>`;
  if (running) return html`<div class="ch"><h2>The check</h2><span class="tag sky"><span class="live-dot"></span>&nbsp; Running</span></div><p class="note">Comparing with every live token Onefold knows on Solana.</p><div style="margin-top:8px">${["Name", "Ticker", "Picture", "Meaning"].map((n, i) => row(n, i === 2 && !w.picture ? "Add a picture to compare it" : html`<div class="bar run"><i style="animation-delay:${i * 160}ms"></i></div>`, html`<span class="tag plain">${i === 2 && !w.picture ? "Missing" : "Comparing"}</span>`))}</div><p class="note" style="margin-top:12px">You can keep typing. The check starts again when something changes.</p>`;
  if (!result) return html`<div class="ch"><h2>The check</h2><span class="tag plain">Not started</span></div><div>${["Name", "Ticker", "Picture", "Meaning"].map((n, i) => row(n, html`<i class="sk" style="animation:none;width:${[60, 40, 50, 70][i]!}%"></i>`, WAIT))}</div><p class="note" style="margin-top:12px">${change ? "Change the name, the ticker or the picture and the check starts on its own. A new name follows the same rules as a launch." : "Type a name and a ticker, and the check starts on its own. It looks for the same idea among live tokens: by name, ticker, picture and meaning."}</p>`;
  const r = result, f = r.first, took = Math.max(1, Math.round(r.took / 1000));
  if (answer) {
    const s = answer.similar ?? f!;
    return html`<div class="ch"><h2>The check</h2><span class="tag ${answer.pass ? "ok" : ""}">Appeal answered</span></div>${both(s)}<div class="answer"><span class="note">You wrote</span><p style="margin-top:4px;overflow-wrap:anywhere">"${appealText}"</p></div>
<div class="verdict ${answer.pass ? "ok" : "mid"}"><b>${answer.pass ? `Different idea. You can ${change ? "change it" : "launch"}.` : `This still looks like ${s.name}.`}</b><p>${answer.text}</p>${answer.pass ? "" : html`<div class="acts">${join(s)}<button class="btn btn-white btn-sm" data-appeal>Write it again</button></div>`}</div>`;
  }
  if (r.level === "strong") return html`<div class="ch"><h2>The check</h2><span class="tag">This already exists</span></div>${both(f!)}<div>${rows(r)}</div><div class="verdict no"><b>This idea is ${f!.name}.</b><p>${because(r.matches[0]!)} A second token cannot be launched, and an appeal cannot change that. You can join the first one and earn on the trades you bring.</p><div class="acts">${join(f!)}<a class="btn btn-white btn-sm" href="${tokenLink(f!.mint)}">Open ${f!.name}</a></div></div>${small(r)}`;
  if (r.level === "medium") return html`<div class="ch"><h2>The check</h2><span class="tag">This may already exist</span></div>${both(f!)}<div>${rows(r)}</div>
${appealing ? html`<label class="field" style="margin-top:14px"><span>Appeal <em>answered at once</em></span><div class="inp area"><textarea id="appeal" maxlength="600" placeholder="Say in your own words why yours is a different idea."></textarea></div></label><div class="win-a" style="margin-top:12px"><button class="btn btn-navy btn-sm" data-send ${asking ? "disabled" : ""}>${asking ? "Comparing again" : "Send the appeal"}</button><button class="btn btn-soft btn-sm" data-noappeal>Back</button></div>`
    : html`<div class="verdict mid"><b>This looks like ${f!.name}.</b><p>${because(r.matches[0]!)} Join the first token, or appeal if yours is a different idea.</p><div class="acts">${join(f!)}<button class="btn btn-white btn-sm" data-appeal>Appeal</button></div></div>`}${small(r)}`;
  const similar = r.level === "similar" ? r.matches.slice(0, 3) : [];
  return html`<div class="ch"><h2>The check</h2><span class="tag ok">Done in ${took} s</span></div><div>${rows(r)}</div>
${similar.length ? html`<p class="note" style="margin:14px 0 4px">Similar tokens. They do not stop you.</p>${similar.map((m) => html`<div class="quiet-row">${picture(m.token)}<div class="tok"><div><b>${m.token.name}</b><span>$${m.token.ticker}${m.token.holders === null ? "" : `, ${people(m.token.holders)}`}</span></div></div><a class="btn btn-soft btn-sm" href="${tokenLink(m.token.mint)}">Open</a></div>`)}` : ""}
<div class="verdict ok"><b>${r.complete ? (change ? "Clear. You can change it." : "New idea. You can launch.") : "Clear so far."}</b><p>${r.complete ? `No live token stands in the way. The result is signed and goes into your ${change ? "change" : "launch"}.` : "Add the picture, and it is compared too."}</p></div>${small(r)}`;
}

// ---------------------------------------------------------------- the form

const clear = () => Boolean(result && !running && !why && result.complete && (result.can === "launch" || answer?.pass));
function draw() {
  const box = $<HTMLTextAreaElement>("#appeal"), typing = document.activeElement === box, spot = box?.selectionStart ?? 0;
  if (box) appealText = box.value;
  fill("#check", check());
  const again = $<HTMLTextAreaElement>("#appeal");
  if (again && again !== box) (again.value = appealText), again.focus();
  else if (again && typing) again.setSelectionRange(spot, spot);
  fill("#shown", image.url ? html`<img class="tp l" src="${image.url}" alt="">` : html`<span class="none"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></span>`);
  fill("#droptext", image.why ? html`<b style="color:var(--bad)">${image.why}</b><p class="note">Choose another picture.</p>` : image.busy ? html`<b>Reading the picture</b><p class="note">This takes a moment.</p>` : image.url ? html`<b>Picture added</b><p class="note">Kept as a square. Mirrored, cropped or recoloured pictures still count as the same picture.</p>` : html`<b>Drop a picture here</b><p class="note">or choose a file. Square, at least 256 x 256.</p>`);
  const v = lamports();
  if (!change) {
    fill("#gets", first ? html`SOL, about ${coins(first.gets, 6)} ${what().ticker || "tokens"}` : html`SOL`);
    fill("#fee", html`${sol(first?.fee ?? 0n, 6)}`);
  }
  const ready = clear(), text = change ? "Sign the change" : v ? "Launch with first buy" : "Launch";
  fill("#go", !open ? html`<button class="btn btn-soft btn-wide" type="button" disabled>Launching is not open yet</button>` : ready && !me() ? html`<button class="btn btn-tang btn-wide" type="button" data-connect>Connect wallet to ${change ? "sign" : "launch"}</button>` : html`<button class="btn btn-tang btn-wide" type="button" data-launch ${ready && v !== null ? "" : "disabled"}>${v === null ? "The first buy is not a number" : text}</button>${result && !ready && !running ? html`<p class="below"><a class="link" href="#check">${!result.complete ? "Add a picture to finish the check" : result.first ? `It looks like ${result.first.name}. See the check below` : "See the check below"}</a></p>` : ""}`);
  $$("#steps span").forEach((e, i) => e.classList.toggle("on", i === (ready ? 2 : result || running ? 1 : 0)));
}
function changed() {
  const w = what(), now = JSON.stringify([w.name, w.ticker, w.about, w.picture, w.x, w.website]);
  if (now === last) return;
  last = now;
  result = answer = null;
  why = "";
  appealing = false;
  clearTimeout(timer);
  turn++;
  running = Boolean(w.name && w.ticker) && !(own && w.name === own.name && w.ticker === own.ticker && !w.picture);
  if (running) timer = window.setTimeout(() => void run(), 700);
  draw();
}
async function run() {
  const mine = ++turn;
  running = true;
  why = "";
  draw();
  try {
    const r = await post<Result>("check", { ...what(), ...(change ? { own: change } : {}) });
    if (mine !== turn) return;
    result = r;
  } catch (e) {
    if (mine !== turn) return;
    why = wrong(e);
  }
  running = false;
  draw();
}
async function take(file: File | undefined) {
  if (!file) return;
  image = { id: "", url: "", busy: true, why: "" };
  draw();
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error("The picture is too large. It can have 5 MB.");
    const p = await upload(file);
    image = { ...p, busy: false, why: "" };
  } catch (e) {
    image = { id: "", url: "", busy: false, why: wrong(e) };
  }
  changed();
  draw();
}
let buyTurn = 0;
async function buys() {
  const v = lamports(), mine = ++buyTurn;
  first = null;
  draw();
  if (!v) return;
  try {
    await site();
    const q = await act.firstBuy(v);
    if (mine === buyTurn && q) first = q;
  } catch { /* shown before signing in any case */ }
  draw();
}

form.addEventListener("input", (e) => {
  const n = (e.target as HTMLInputElement).name;
  if (n === "buy") void buys();
  else if (n && n !== "picture") changed();
});
form.addEventListener("submit", (e) => e.preventDefault());
input("picture").addEventListener("change", (e) => void take((e.target as HTMLInputElement).files?.[0]));
const drop = $("#drop")!;
for (const n of ["dragover", "dragleave", "drop"] as const)
  drop.addEventListener(n, (e) => {
    e.preventDefault();
    drop.classList.toggle("over", n === "dragover");
    if (n === "drop") void take(e.dataTransfer?.files[0]);
  });
on("click", "[data-check]", () => void run());
on("click", "[data-appeal]", () => ((appealing = true), (answer = null), draw()));
on("click", "[data-noappeal]", () => ((appealing = false), draw()));
on("click", "[data-send]", async () => {
  appealText = $<HTMLTextAreaElement>("#appeal")!.value.trim();
  if (!appealText || !result) return say("Please write a few words first.");
  asking = true;
  draw();
  try {
    answer = await post<Answer>("appeal", { id: result.id, text: appealText });
    appealing = false;
  } catch (e) {
    say(wrong(e));
  }
  asking = false;
  draw();
});
on("click", "[data-join]", async (e) => {
  const mint = e.dataset.join!, f = [result?.first, answer?.similar].find((c) => c?.mint === mint);
  if (f && (await signing((who) => act.becomePartner(who, f), true))) joined(f);
});
const joined = (f: Card) => windowed(`Your link for ${f.name}`, html`<p>Share it anywhere. When other wallets trade through it, the program writes down what you earned.</p><div style="margin-top:14px">${linkBar(f.mint, me()!)}</div><div class="win-a"><a class="btn btn-soft btn-wide" href="/partner">Open your partner page${ARROW}</a></div>`);
on("click", "[data-launch]", async () => {
  const v = lamports();
  if (!clear() || v === null) return;
  if (change) {
    if (await signing((who) => act.rename(who, own!, result!.id), true)) location.href = tokenLink(change);
    return;
  }
  let mint = "";
  const name = what().name;
  if (!(await signing(async (who) => { const p = await act.launch(who, result!.id, v); mint = p.mint; return p; }, true))) return;
  windowed(`${name} is live`, html`<div class="tok" style="margin-bottom:14px"><img class="tp l" src="${image.url}" alt=""><div><b>${name}</b><span>$${what().ticker}, on the curve</span></div></div><p>You are its lead. Do something for it at least every 14 days, or tap "I am still here", so that it does not go quiet.</p><div class="win-a"><a class="btn btn-tang btn-wide" href="${tokenLink(mint)}">Open the token page${ARROW}</a></div>`, () => (location.href = tokenLink(mint)));
});

const given = at.searchParams.get("name");
if (given) input("name").value = given.slice(0, 40);
start(draw);
void site().then((s) => ((open = s.open), draw())).catch(() => {});
if (change) {
  $("#title h1")!.textContent = "Change your token";
  $("#title p")!.textContent = "A new name, picture or links. The check runs again, and everything old stays on the token page with its dates.";
  $("#formtitle")!.textContent = "What should change";
  $("#formsub")!.textContent = "Only the lead can sign this.";
  $("#buypart")!.remove();
  $("#under")!.textContent = "One signature. The old name and picture stay visible on the token page.";
  $$("#steps span")[2]!.lastChild!.textContent = "Sign";
  void get<act.TokenPage>(`token/${encodeURIComponent(change)}`).then(async (t) => {
    if (!t.home) throw new Error("This token was not launched on Onefold.");
    own = t;
    for (const [k, v] of Object.entries({ name: t.name, ticker: t.ticker, about: t.about, x: t.x, website: t.website })) input(k).value = v;
    // the picture of now is taken along, unless a new one is chosen
    const file = await fetch(t.home.picture).then((r) => r.blob());
    image = { id: "", url: t.home.picture, busy: false, why: "" };
    void take(new File([file], "now.webp"));
    draw();
  }).catch((e) => ((why = wrong(e)), draw()));
}
