// What every page shares: theme, wallet button, choosing a wallet, and the window that explains a transaction before it is signed.
import { fly } from "./birds.ts";
import type { Engine } from "../../engine/server.ts";
import { get } from "./api.ts";
import { network } from "./actions.ts";
import { NoGo, review, send, type Plan, type Review } from "./chain.ts";
import { $, $$, ARROW, coins, exact, fill, html, on, setClock, short, sol, type Markup } from "./dom.ts";
import { connect, disconnect, inWalletApp, me, onPhone, sign, startWallets, walletName, wallets, watchWallet } from "./wallet.ts";

export type State = Awaited<ReturnType<Engine["state"]>>;
let loading: Promise<State> | null = null;
/** Addresses, counts and health from the engine. Asked for once per page. */
export function site(): Promise<State> {
  return (loading ??= get<State>("state").then((s) => {
    setClock(s.now);
    Object.assign(network, { curve: s.network.curve, treasury: s.network.treasury, table: s.network.table });
    return s;
  }).catch((e) => {
    loading = null;
    throw e;
  }));
}

// ---------------------------------------------------------------- one window for everything

let box: HTMLDialogElement;
let closing: (() => void) | null = null;
function show(content: Markup, wide = false) {
  if (!box) {
    box = document.createElement("dialog");
    box.className = "win";
    document.body.append(box);
    box.addEventListener("click", (e) => e.target === box && box.dataset.busy !== "1" && box.close());
    box.addEventListener("cancel", (e) => box.dataset.busy === "1" && e.preventDefault());
    box.addEventListener("close", () => {
      const f = closing;
      closing = null;
      f?.();
    });
  }
  box.classList.toggle("wide", wide);
  box.dataset.busy = "";
  fill(box, content);
  if (!box.open) box.showModal();
}
export const shut = () => box?.open && box.close();
const X = html`<button class="win-x" data-shut aria-label="Close"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg></button>`;
export function windowed(title: string, body: Markup, onClose?: () => void) {
  show(html`<div class="win-h"><h2>${title}</h2>${X}</div>${body}`);
  closing = onClose ?? null;
}

let note: HTMLElement | undefined, noteTimer = 0;
/** A short line at the bottom that goes away on its own. */
export function say(text: string) {
  if (!note) {
    note = document.createElement("div");
    note.className = "say";
    note.setAttribute("role", "status");
    document.body.append(note);
  }
  note.textContent = text;
  note.classList.add("on");
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => note!.classList.remove("on"), 4_000);
}
export const wrong = (e: unknown): string => (e instanceof Error && e.message ? e.message : "Something went wrong. Nothing was signed or changed.");

// ---------------------------------------------------------------- the wallet

/** Lets a person choose a wallet. Resolves when one is connected, or with null when the window is closed. */
export function chooseWallet(): Promise<string | null> {
  if (me()) return Promise.resolve(me());
  return new Promise((done) => {
    const draw = (problem = "") => {
      const list = wallets(), phone = onPhone() && !list.length;
      show(html`<div class="win-h"><h2>Connect a wallet</h2>${X}</div>
        ${list.length
          ? html`<div class="wl">${list.map((w) => html`<button data-wallet="${w.name}">${w.icon ? html`<img src="${w.icon}" alt="">` : html`<i class="tp s"></i>`}<b>${w.name}</b>${ARROW}</button>`)}</div>
              <p class="note">Onefold sees your address and what is public on Solana. It cannot move anything. You sign every transaction yourself.</p>`
          : phone
            ? html`<p>Your wallet has its own browser. This opens this very page in there, ready to connect.</p>
              <div class="wl">${inWalletApp().map((w) => html`<a href="${w.link}"><b>Open in ${w.name}</b>${ARROW}</a>`)}</div>
              <p class="note">Another wallet works too: open its browser and type ${location.host}.</p>`
            : html`<p>This browser has no Solana wallet yet. Install Phantom, Solflare, Backpack or another Solana wallet, then come back to this page.</p>
              <div class="wl"><a href="https://phantom.com/download" target="_blank" rel="noopener noreferrer"><b>Get Phantom</b>${ARROW}</a><a href="https://solflare.com/download" target="_blank" rel="noopener noreferrer"><b>Get Solflare</b>${ARROW}</a></div>
              <p class="note">You can look at everything on Onefold without a wallet. You only need one to sign something.</p>`}
        ${problem && html`<p class="win-bad">${problem}</p>`}`);
    };
    draw();
    const off = watchWallet(() => (me() ? shut() : draw()));
    pick = async (name) => {
      try {
        if (!(await connect(name))) draw(`${name} did not share an address.`);
      } catch {
        draw(`${name} did not connect. Open it, then try again.`);
      }
    };
    closing = () => {
      off();
      done(me());
    };
  });
}
let pick: (name: string) => void = () => {};

function drawWallet() {
  const who = me();
  document.documentElement.classList.toggle("has-wallet", Boolean(who));
  for (const e of $$("[data-connect-button]")) fill(e, who ? html`<i></i><span class="mono">${short(who)}</span>` : html`<span>Connect wallet</span>`);
}

// ---------------------------------------------------------------- explaining, signing, sending

const amounts = (list: Review["leaves"], none: string) => (list.length ? list.map((a) => html`<b class="num">${a.ticker === "SOL" ? sol(a.amount, 6) : `${coins(a.amount, a.decimals)} ${a.ticker}`}</b>`) : html`<b>${none}</b>`);

/**
 * Prepares a transaction, tries it out, explains it, and lets the person sign. Resolves with the signature, or null when nothing was signed.
 * `prepare` runs after a wallet is connected. With `more` the page shows its own last window instead of "Done".
 */
export async function act(prepare: (who: NonNullable<ReturnType<typeof me>>) => Promise<Plan>, more = false): Promise<string | null> {
  if (!me() && !(await chooseWallet())) return null;
  const who = me()!;
  let open = true, result: string | null = null;
  return new Promise((done) => {
    const over = () => {
      open = false;
      done(result);
    };
    const failed = (e: unknown, again: () => void) => {
      if (!open) return;
      show(html`<div class="win-h"><h2>This did not work</h2>${X}</div><p>${wrong(e)}</p><p class="note">${signed ? "" : "Nothing was signed and nothing was changed."}</p><div class="win-a"><button class="btn btn-navy" data-again>Try again</button><button class="btn btn-soft" data-shut>Close</button></div>`);
      closing = over;
      next = again;
    };
    let signed = false;
    const start = async () => {
      signed = false;
      show(html`<div class="win-h"><h2>Preparing</h2>${X}</div><p>Reading the latest prices and trying the transaction out on Solana before you sign.</p><i class="sk" style="width:80%"></i><i class="sk" style="width:62%"></i><i class="sk" style="width:70%"></i>`);
      closing = over;
      let plan: Plan, r: Review;
      try {
        await site();
        plan = await prepare(who);
        r = await review(plan);
      } catch (e) {
        return failed(e, start);
      }
      if (!open) return;
      show(html`<div class="win-h"><h2>${plan.title}</h2>${X}</div>
        <div class="kv big-kv"><div><span>Leaves your wallet</span><div>${amounts(r.leaves, "Nothing")}</div></div><div><span>Comes to your wallet</span><div>${amounts(r.comes, "Nothing")}</div></div></div>
        <div class="kv">
          ${plan.least && html`<div><span>At least</span><b class="num">${plan.least.ticker === "SOL" ? sol(plan.least.amount, 6) : `${coins(plan.least.amount, plan.least.decimals)} ${plan.least.ticker}`}, or nothing happens</b></div>`}
          ${plan.fee !== undefined && html`<div><span>Total fee</span><b class="num">${sol(plan.fee, 6)}</b></div>`}
          ${r.deposit > 1000n && html`<div><span>Solana's deposit for new accounts</span><b class="num">${sol(r.deposit, 6)}</b></div>`}
          ${r.deposit < -1000n && html`<div><span>Deposit that comes back</span><b class="num">${sol(-r.deposit, 6)}</b></div>`}
          <div><span>Network cost</span><b class="num">${exact(r.network, 9, 6)} SOL</b></div>
        </div>
        ${[...(plan.notes ?? []), ...(plan.feeNote ? [plan.feeNote] : [])].map((n) => html`<p class="note">${n}</p>`)}
        <div class="win-a"><button class="btn btn-tang btn-wide" data-sign>${plan.button}</button></div>
        <p class="note">Tried out on Solana a moment ago, and it works. ${walletName()} asks you once more.</p>`);
      closing = over;
      next = async () => {
        show(html`<div class="win-h"><h2>${plan.title}</h2></div><p>Please look at your wallet and sign there. After that it takes Solana a few seconds.</p><i class="sk" style="width:80%"></i>`);
        closing = over;
        box.dataset.busy = "1";
        try {
          result = await send(plan, r, { address: who, sign: async (b) => {
            if (signed) show(html`<div class="win-h"><h2>${plan.title}</h2></div><p>${walletName()} added its own protection to this, so it has to be put in order. Nothing was sent yet. Please sign once more.</p><i class="sk" style="width:80%"></i>`);
            signed = false;
            const s = await sign(b);
            signed = true;
            return s;
          } });
        } catch (e) {
          if (!signed) return failed(new NoGo("The wallet did not sign."), start);
          return failed(e, start);
        }
        if (more) return (box.dataset.busy = ""), (closing = null), over();
        show(html`<div class="win-h"><h2>Done</h2>${X}</div><p>${plan.done}</p><div class="kv"><div><span>Transaction</span><b class="mono"><a href="https://solscan.io/tx/${result}" target="_blank" rel="noopener noreferrer">${short(result)}</a></b></div></div><div class="win-a"><button class="btn btn-navy btn-wide" data-shut>Close</button></div>`);
        closing = over;
      };
    };
    void start();
  });
}
let next: () => void = () => {};

// ---------------------------------------------------------------- partner links

const LINKS = "onefold-links";
/** `?p=` in the address says who sent this visitor to this token. It is kept in this browser for this token, and the newest link counts. */
export function partnerFor(mint: string): string | null {
  let all: Record<string, string> = {};
  try {
    all = JSON.parse(localStorage.getItem(LINKS) ?? "{}") as Record<string, string>;
  } catch { /* nothing kept */ }
  const p = new URLSearchParams(location.search).get("p");
  if (p && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p)) {
    all[mint] = p;
    try {
      localStorage.setItem(LINKS, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-200))));
    } catch { /* a private window */ }
  }
  return all[mint] ?? null;
}
export const partnerLink = (mint: string, wallet: string) => `${location.origin}/t/${mint}?p=${wallet}`;
export const linkBar = (mint: string, wallet: string, look = "btn-navy") => html`<div class="linkbar"><span title="${partnerLink(mint, wallet)}">${location.host}/t/${short(mint)}<wbr>?p=${short(wallet)}</span><button class="btn ${look} btn-sm" data-copy="${partnerLink(mint, wallet)}">Copy link</button></div>`;

// ---------------------------------------------------------------- start

export function theme() {
  const root = document.documentElement;
  on("click", "#theme", () => {
    const n = root.dataset.theme === "dark" ? "light" : "dark";
    root.classList.add("theming");
    root.dataset.theme = n;
    try {
      localStorage.setItem("onefold-theme", n);
    } catch { /* a private window */ }
    dispatchEvent(new CustomEvent("onefold-theme", { detail: n }));
    setTimeout(() => root.classList.remove("theming"), 850);
  });
}
/** The menu for screens where the links do not fit beside the logo. */
export function menu() {
  const list = $("#menu"), button = $(".burger");
  if (!list || !button) return;
  const show = (open: boolean) => { list.hidden = !open; button.setAttribute("aria-expanded", String(open)); };
  button.addEventListener("click", () => show(Boolean(list.hidden)));
  document.addEventListener("click", (e) => { const t = e.target as Element; if (!list.hidden && !button.contains(t) && (!list.contains(t) || t.closest("a,button"))) show(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !list.hidden) show(false), button.focus(); });
  addEventListener("pageshow", () => show(false)); // back from another page
}
/** `draw` runs now and again whenever the wallet changes. */
export function start(draw?: () => unknown) {
  theme();
  menu();
  fly(document.querySelector(".phead .bg"), document.querySelector(".phead"), ".ptitle>*", { most: 13, big: 50, gap: 26_000, low: 84 });
  fly(document.querySelector(".nf .bg"), document.querySelector(".nf"), ".mid>*", { most: 40, big: 80, gap: 26_000 });
  on("click", "[data-shut]", shut);
  on("click", "[data-wallet]", (e) => pick(e.dataset.wallet!));
  on("click", "[data-again], [data-sign]", () => next());
  on("click", "[data-reload]", () => location.reload());
  on("click", "[data-copy]", async (e) => {
    const old = e.textContent;
    try {
      await navigator.clipboard.writeText(e.dataset.copy!);
      e.textContent = "Copied";
    } catch {
      e.textContent = "Not copied";
    }
    setTimeout(() => (e.textContent = old), 1_400);
  });
  on("click", "[data-connect]", () => {
    if (me()) location.href = "/wallet";
    else void chooseWallet();
  });
  on("click", "[data-disconnect]", () => void disconnect());
  watchWallet(() => {
    drawWallet();
    draw?.();
  });
  drawWallet();
  startWallets();
  void site().catch(() => {});
  draw?.();
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) void navigator.serviceWorker.register("/worker.js").catch(() => {});
}
/** Runs again and again while the page is visible. */
export function every(seconds: number, work: () => unknown) {
  setInterval(() => document.visibilityState === "visible" && work(), seconds * 1000);
}
export { $ };
