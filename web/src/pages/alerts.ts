import type { Alerts, Rule } from "../../../engine/alerts.ts";
import { get, post } from "../api.ts";
import { $, ago, fill, figure, html, on, picture, tokenLink, type Markup } from "../dom.ts";
import { onPhone } from "../wallet.ts";
import { chooseWallet, say, site, start, wrong } from "../ui.ts";
import { page, picker, type Brief } from "../views.ts";

type Mine = Rule & { name: string; ticker: string; off?: boolean };
type Lately = ReturnType<Alerts["lately"]>;
const KEPT = "onefold-alerts";
let mine: Mine[] = [], lately: Lately = [], chosen: Brief | null = null, kind: Rule["kind"] = "move", value = "5", working = false, sub: PushSubscription | null = null, popular: Brief[] = [];
try {
  mine = (JSON.parse(localStorage.getItem(KEPT) ?? "[]") as Mine[]).filter((r) => r && typeof r.mint === "string" && typeof r.name === "string");
} catch { /* nothing kept */ }

const KINDS: readonly (readonly [Rule["kind"], string, string, (r: Mine) => string])[] = [
  ["move", "The price moves", "Price", (r) => `${r.name} moves ${r.value}% in a day`], ["above", "It rises above", "Price", (r) => `${r.name} rises above $${figure(r.value ?? 0)}`], ["below", "It falls below", "Price", (r) => `${r.name} falls below $${figure(r.value ?? 0)}`],
  ["copy", "A copy appears", "Copies", (r) => `A new copy of ${r.name} appears`], ["earned", "Somebody trades through my link", "Partner", (r) => `Somebody trades through your ${r.name} link`],
  ["quiet", "It goes quiet", "Quiet token", (r) => `${r.name} goes quiet`], ["vote", "A vote opens", "New lead", (r) => `A vote opens for ${r.name}`], ["ends", "A vote ends", "New lead", (r) => `A vote for ${r.name} ends`], ["name", "Its name changes", "Name", (r) => `${r.name} changes its name or picture`],
];
const HOME = new Set(["quiet", "vote", "ends", "name"]), PRICE = new Set(["move", "above", "below"]);
const of = (k: string) => KINDS.find((x) => x[0] === k)!;
const can = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const LOOK: Record<string, string> = { Price: "ok", Partner: "", "New lead": "sky" };

function where(): Markup {
  if (!can()) return html`<div class="card soft"><h3>Where alerts show</h3><p class="note" style="margin-top:6px;font-size:16px">${onPhone() ? "Your phone shows alerts once Onefold is on its home screen: open the share menu, choose Add to Home Screen, and open Onefold from there." : "This browser cannot show alerts while the page is closed. They show on this page whenever you open it."} No email and no messenger, so there is nothing to sign up for.</p></div>`;
  const no = Notification.permission === "denied";
  return html`<div class="card ${sub ? "soft" : "tang"}"><h3>${sub ? "This browser shows your alerts" : no ? "Alerts are blocked in this browser" : "Let this browser show them"}</h3><p class="note" style="margin-top:6px;font-size:16px">${sub ? "Also when Onefold is closed. No email and no messenger." : no ? "Allow notifications for this page in your browser's settings, then reload. Until then your alerts show on this page." : "Then your alerts also reach you when Onefold is closed. Your browser asks once. No email and no messenger, so there is nothing to sign up for."}</p>${sub ? html`<div style="margin-top:12px"><button class="btn btn-soft btn-sm" data-off>Stop showing them</button></div>` : no ? "" : html`<div style="margin-top:12px"><button class="btn btn-navy btn-sm" data-allow ${working ? "disabled" : ""}>Allow alerts</button></div>`}</div>`;
}
function form(): Markup {
  const fits = KINDS.filter(([k]) => !HOME.has(k) || !chosen || chosen.here), price = PRICE.has(kind);
  return html`<div class="card big"><div class="ch"><h2>New alert</h2></div><div class="gap" style="gap:16px"><div class="field"><span>Token</span>${chosen ? html`<button class="inp" style="width:100%" data-other>${picture(chosen, "s")}<b>${chosen.name}</b><small>$${chosen.ticker}, change</small></button>` : html`<label class="inp" id="token"><input type="search" autocomplete="off" spellcheck="false" placeholder="Search a name or ticker" aria-label="Search a token"></label>`}</div>
<div class="field"><span>Tell me when</span><div class="chips">${fits.map(([k, n]) => html`<button class="chip ${k === kind ? "on" : ""}" aria-pressed="${String(k === kind)}" data-kind="${k}">${n}</button>`)}</div></div>
${price ? html`<label class="field"><span>${kind === "move" ? "By how much" : "Which price"}</span><div class="inp"><input id="value" inputmode="decimal" autocomplete="off"><small>${kind === "move" ? "% in a day, up or down" : chosen ? `dollars, now ${figure(chosen.price)}` : "dollars"}</small></div></label>` : ""}<button class="btn btn-navy btn-wide" data-add ${chosen && (!price || Number(value) > 0) ? "" : "disabled"}>Add alert</button></div></div>`;
}
function draw() {
  const active = document.activeElement?.id === "value", on_ = mine.filter((r) => !r.off).length;
  if (!$("#left")) page(html`<div class="al"><div class="gap" id="left"></div><div class="gap"><div id="form"></div><div id="where"></div></div></div>`);
  fill("#left", html`<div class="card big"><div class="ch"><h2>Your alerts</h2>${mine.length ? html`<p class="num">${on_} on${mine.length > on_ ? `, ${mine.length - on_} off` : ""}</p>` : ""}</div>${mine.length ? mine.map((r) => html`<div class="al-rule"><a href="${tokenLink(r.mint)}"><img class="tp s" src="/p/${r.mint}" alt=""></a><div><b>${of(r.kind)[3](r)}</b><p class="note">${of(r.kind)[2]} <button class="link" data-drop="${r.id}">Remove</button></p></div><button class="sw ${r.off ? "" : "on"}" role="switch" aria-checked="${String(!r.off)}" aria-label="On or off" data-switch="${r.id}"></button></div>`)
    : html`<p style="font-size:17px">No alerts yet. Choose a token and what you want to hear about. You need no wallet and no account for it.</p><div class="points" style="margin-top:20px"><div><i>1</i><div><b>Prices</b><span>A move in a day, or a price you name.</span></div></div><div><i>2</i><div><b>Copies</b><span>Somebody launches the same idea again, here or elsewhere.</span></div></div><div><i>3</i><div><b>Leads and names</b><span>A token goes quiet, a vote opens or ends, a name changes.</span></div></div></div>`}</div>
${mine.length ? html`<div class="card"><div class="ch"><h2>Lately</h2></div>${lately.length ? html`<div class="rows act-list">${lately.slice(0, 12).map((l) => html`<div><span class="muted">${ago(l.at)}</span><a href="${l.url}">${l.title}</a><span class="c3"><span class="tag ${LOOK[of(l.kind)[2]] ?? "plain"}">${of(l.kind)[2]}</span></span></div>`)}</div>` : html`<p class="note" style="font-size:16px">Nothing has happened yet that you asked about.</p>`}</div>` : ""}`);
  fill("#form", form());
  fill("#where", where());
  const v = $<HTMLInputElement>("#value"), box = $("#token");
  if (v && v.value !== value) v.value = value;
  if (active) v?.focus();
  if (box && !box.dataset.on) {
    box.dataset.on = "1";
    picker(box, async (w) => (w ? (await get<{ tokens: Brief[] }>(`tokens?find=${encodeURIComponent(w)}`)).tokens : popular), (t) => {
      chosen = t;
      if (HOME.has(kind) && !t.here) kind = "move";
      draw();
    });
  }
}
/** Keeps the list here, and tells the engine when this browser may show alerts. */
async function keep() {
  localStorage.setItem(KEPT, JSON.stringify(mine));
  draw();
  try {
    if (sub) await post("alerts", { ...(sub.toJSON() as object), rules: mine.filter((r) => !r.off).map(({ id, mint, kind, value, wallet }) => ({ id, mint, kind, ...(value ? { value } : {}), ...(wallet ? { wallet } : {}) })) });
    await look();
  } catch (e) {
    say(wrong(e));
  }
}
async function look() {
  const rules = mine.filter((r) => !r.off).map(({ id, mint, kind, value, wallet }) => ({ id, mint, kind, ...(value ? { value } : {}), ...(wallet ? { wallet } : {}) }));
  lately = rules.length ? (await post<{ lately: Lately }>("lately", { rules })).lately : [];
  draw();
}
const bytes = (s: string) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
on("click", "[data-allow]", async () => {
  working = true;
  draw();
  try {
    if ((await Notification.requestPermission()) === "granted") {
      const reg = await navigator.serviceWorker.ready;
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes((await site()).push) });
      await keep();
    }
  } catch (e) {
    say(wrong(e));
  }
  working = false;
  draw();
});
on("click", "[data-off]", async () => {
  const end = sub?.endpoint;
  await sub?.unsubscribe().catch(() => {});
  sub = null;
  if (end) await post("alerts", { off: true, endpoint: end }).catch(() => {});
  draw();
});
on("click", "[data-kind]", (e) => {
  kind = e.dataset.kind as Rule["kind"];
  value = kind === "move" ? "5" : chosen ? String(Number(chosen.price.toPrecision(3))) : "";
  draw();
});
on("click", "[data-other]", () => ((chosen = null), draw()));
on("input", "#value", (e) => ((value = (e as HTMLInputElement).value.replace(",", ".")), draw()));
on("click", "[data-add]", async () => {
  if (!chosen) return;
  if (mine.length >= 50) return say("A browser can have 50 alerts. Remove one first.");
  const wallet = kind === "earned" ? await chooseWallet() : null;
  if (kind === "earned" && !wallet) return;
  mine = [{ id: crypto.randomUUID(), mint: chosen.mint, name: chosen.name, ticker: chosen.ticker, kind, ...(PRICE.has(kind) ? { value: Number(value) } : {}), ...(wallet ? { wallet } : {}) }, ...mine];
  chosen = null;
  say("Your alert is on.");
  await keep();
});
on("click", "[data-switch]", (e) => ((mine = mine.map((r) => (r.id === e.dataset.switch ? { ...r, off: !r.off } : r))), void keep()));
on("click", "[data-drop]", (e) => ((mine = mine.filter((r) => r.id !== e.dataset.drop)), void keep()));
start();
draw();
void get<{ tokens: Brief[] }>("tokens").then((r) => (popular = r.tokens)).catch(() => {});
void look().catch(() => {});
if (can()) void navigator.serviceWorker.ready.then(async (r) => ((sub = await r.pushManager.getSubscription()), draw())).catch(() => {});
