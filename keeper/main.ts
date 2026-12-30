// The keeper: node keeper/main.ts
// A program of its own, apart from the website, because it holds a key. The key belongs to the address that receives Onefold's
// own earnings. It cannot touch a token, a pool, a vote or anybody else's money, and the admin can name another address at any time.
import { createKeyPairSignerFromBytes, getBase58Encoder, isAddress, type Address } from "@solana/kit";
import site from "../config/site.json" with { type: "json" };
import * as node from "../engine/node.ts";
import { at } from "../lib/addresses.ts";
import { NETWORK } from "../lib/rules.ts";
import * as one from "../lib/onefold.ts";
import { swapRoute } from "./swap.ts";
import { round, type Keeper } from "./round.ts";

const stop = (why: string): never => (console.error(why), process.exit(1));
const need = (name: string) => process.env[name] || stop(`${name} is missing`);
const secret = need("EARNINGS_KEY").trim(), key = await createKeyPairSignerFromBytes(new Uint8Array(secret.startsWith("[") ? JSON.parse(secret) : getBase58Encoder().encode(secret))).catch(() => stop("EARNINGS_KEY cannot be read"));
// both are left out when everything buys $ONEFOLD
const home = process.env.HOME_WALLET, burnBps = Number(home ? need("BURN_BPS") : process.env.BURN_BPS || 10_000), minutes = Number(process.env.EVERY_MINUTES ?? 60);
if (home && (!isAddress(home) || home === key.address)) stop("HOME_WALLET has to be another wallet's address");
if (!Number.isInteger(burnBps) || burnBps < 1 || burnBps > 10_000) stop("BURN_BPS has to be between 1 and 10000");
if (!home && burnBps !== 10_000) stop("BURN_BPS is less than everything, so HOME_WALLET is missing");
if (!NETWORK.curve) stop("Onefold is not on this network yet");
const k: Keeper = { key, home: home as Address | undefined, coin: site.token as Address | "", burnBps, way: swapRoute, say: (l) => console.log(new Date().toISOString().slice(0, 16), l) };

let leaving = false, wake = () => {};
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => ((leaving = true), wake()));
console.log(`The keeper looks after ${key.address}, every ${minutes} minutes${k.coin ? "" : ". There is no $ONEFOLD address yet, so earnings wait"}`);
while (!leaving) {
  try {
    const settings = one.readSettings((await node.accounts([await at.settings()]))[0]!.data);
    if (settings.treasury !== key.address) throw new Error(`Onefold's earnings go to ${settings.treasury}, not to the wallet of this key`);
    await round(k);
  } catch (e) {
    k.say!(`this round stopped: ${(e as Error).message.slice(0, 400)}`);
  }
  if (!leaving) await new Promise<void>((r) => { const t = setTimeout(r, minutes * 60_000); wake = () => (clearTimeout(t), r()); });
}
