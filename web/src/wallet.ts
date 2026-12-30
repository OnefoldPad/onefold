// Wallets. Phantom, Solflare, Backpack and others announce themselves in the same standard way; this file listens for them and asks them to connect and to sign.
import type { Address } from "@solana/kit";

type Account = { address: string; publicKey: Uint8Array; chains: readonly string[]; features: readonly string[] };
type StandardWallet = {
  name: string; icon: string; chains: readonly string[]; accounts: readonly Account[];
  features: {
    "standard:connect"?: { connect(o?: { silent?: boolean }): Promise<{ accounts: readonly Account[] }> };
    "standard:disconnect"?: { disconnect(): Promise<void> };
    "standard:events"?: { on(event: "change", f: (p: { accounts?: readonly Account[] }) => void): () => void };
    "solana:signTransaction"?: { signTransaction(...i: { account: Account; transaction: Uint8Array; chain?: string }[]): Promise<{ signedTransaction: Uint8Array }[]> };
  };
};
const found = new Map<string, StandardWallet>(), listeners = new Set<() => void>();
const NAME = "onefold-wallet";
let current: { wallet: StandardWallet; account: Account } | null = null;
let off: (() => void) | undefined;

const usable = (w: StandardWallet) => Boolean(w.features["standard:connect"] && w.features["solana:signTransaction"]) && w.chains.some((c) => c.startsWith("solana:"));
const register = (...list: StandardWallet[]) => {
  for (const w of list) if (usable(w)) found.set(w.name, w);
  tell();
  return () => {};
};
const tell = () => listeners.forEach((f) => f());

export const wallets = () => [...found.values()].map((w) => ({ name: w.name, icon: /^data:image\//.test(w.icon) ? w.icon : "" }));
export const me = (): Address | null => (current?.account.address as Address | undefined) ?? null;
export const walletName = () => current?.wallet.name ?? "";
/** Called now and whenever another wallet connects, changes or leaves. */
export function watchWallet(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

function take(wallet: StandardWallet, accounts: readonly Account[]): boolean {
  const account = accounts.find((a) => a.chains.some((c) => c.startsWith("solana:")) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a.address));
  off?.();
  off = undefined;
  if (!account) {
    current = null;
    tell();
    return false;
  }
  current = { wallet, account };
  off = wallet.features["standard:events"]?.on("change", ({ accounts: next }) => {
    if (next) take(wallet, next);
  });
  tell();
  return true;
}
export async function connect(name: string, silent = false): Promise<boolean> {
  const w = found.get(name);
  if (!w) return false;
  const { accounts } = await w.features["standard:connect"]!.connect(silent ? { silent: true } : undefined);
  const ok = take(w, accounts.length ? accounts : w.accounts);
  try {
    if (ok) localStorage.setItem(NAME, name);
  } catch { /* a private window */ }
  return ok;
}
export async function disconnect() {
  const w = current?.wallet;
  off?.();
  off = undefined;
  current = null;
  try {
    localStorage.removeItem(NAME);
  } catch { /* a private window */ }
  tell();
  await w?.features["standard:disconnect"]?.disconnect().catch(() => {});
}
export async function sign(transaction: Uint8Array): Promise<Uint8Array> {
  if (!current) throw new Error("no wallet");
  const [r] = await current.wallet.features["solana:signTransaction"]!.signTransaction({ account: current.account, transaction, chain: "solana:mainnet" });
  return r!.signedTransaction;
}

/** Starts listening, and connects quietly to the wallet of the last visit. */
export function startWallets() {
  let last: string | null = null;
  try {
    last = localStorage.getItem(NAME);
  } catch { /* a private window */ }
  let tried = false;
  watchWallet(() => {
    if (last && !tried && !current && found.has(last)) {
      tried = true;
      void connect(last, true).catch(() => {});
    }
  });
  const api = Object.freeze({ register });
  addEventListener("wallet-standard:register-wallet", (e) => (e as CustomEvent<(a: typeof api) => void>).detail(api));
  dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
}

/** On a phone a wallet is an app with its own browser. These links open this very page in there. */
export const onPhone = () => /android|iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /macintosh/i.test(navigator.userAgent));
export const inWalletApp = () => {
  const here = encodeURIComponent(location.href), from = encodeURIComponent(location.origin);
  return [
    { name: "Phantom", link: `https://phantom.app/ul/browse/${here}?ref=${from}` }, { name: "Solflare", link: `https://solflare.com/ul/v1/browse/${here}?ref=${from}` },
  ];
};
