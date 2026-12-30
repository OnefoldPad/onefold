// What Onefold itself earned: brings it in, buys $ONEFOLD with it and burns what it bought. Whoever runs their
// own copy can send a part to a wallet instead. It remembers nothing. Every round starts from what the chain says, so a crash at any point can lose or double nothing.
import {
  getBase64EncodedWireTransaction, getSignatureFromTransaction, partiallySignTransaction, type Address, type Instruction, type KeyPairSigner,
} from "@solana/kit";
import * as node from "../engine/node.ts";
import { Reader, bytesAddress, join, little as bytesOf } from "../lib/bytes.ts";
import { ATA_PROGRAM, CURVE, FULL, SYSTEM, TOKEN_2022, TOKEN_PROGRAM, WSOL, at, wallet } from "../lib/addresses.ts";
import { FULL_CONFIG, fetchRest, readCurvePool, readPosition } from "../lib/curve.ts";
import * as one from "../lib/onefold.ts";
import { NETWORK } from "../lib/rules.ts";
import { compile, computeLimit, computePrice, openAccount, sendSol, unwrap, wrap, type Life, type Tables } from "../lib/tx.ts";

export type Way = { list: Instruction[]; gets: bigint; least: bigint; tables: Tables };
export type Keeper = {
  key: KeyPairSigner;
  /** Where the part goes that buys nothing. Without it, everything buys $ONEFOLD. */
  home?: Address;
  /** $ONEFOLD. Empty until it exists; until then the earnings wait. */
  coin: Address | "";
  /** Hundredths of a percent of the earnings that buy $ONEFOLD, when there is a `home` for the others. */
  burnBps?: number;
  /** Asks for a way to swap wrapped SOL into the coin. */
  way: (coin: Address, lamports: bigint, who: Address) => Promise<Way>;
  say?: (line: string) => void;
  micro?: bigint;
};

/** Stays in the wallet for the network's own fees and the rent of its accounts. */
export const KEEP = 30_000_000n;
/** Less than this is not worth a transaction. */
export const WORTH = { collect: 2_000_000n, split: 100_000_000n };
/** The most that one buy may move the price, in hundredths of a percent. */
const PRICE_MOVE = 100n;
const SWAP = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4" as Address;
const COMPUTE = "ComputeBudget111111111111111111111111111111" as Address;
/** The programs a swap may use. Anything else is not signed. */
export const KNOWN = new Set<Address>([SWAP, COMPUTE, SYSTEM, TOKEN_PROGRAM, TOKEN_2022, ATA_PROGRAM]);

export class Stop extends Error {}
const isKind = (data: Uint8Array, name: string) => one.accountTag(name).every((b, i) => data[i] === b);
const amountIn = (a: node.Account | null | undefined) => (a && a.data.length >= 72 ? new Reader(a.data, 64).u64() : 0n);
const sol = (v: bigint) => `${(Number(v) / 1e9).toFixed(4)} SOL`;
type After = { lamports: bigint; amount: bigint };
type Answer = { value: { err: unknown; logs: string[] | null; accounts: ({ data: [string, string]; owner: Address; lamports: number } | null)[] | null } };

/** Signs, tries it out, and only sends when `right` agrees with what would be left behind. Comes back when it is final or can never land. */
async function send(k: Keeper, what: string, list: Instruction[], units: number, tables: Tables, look: Address[], right: (after: After[]) => boolean): Promise<string | null> {
  const life = (await node.call<{ value: Life & { lastValidBlockHeight: number } }>("getLatestBlockhash", [{ commitment: "confirmed" }])).value;
  const t = await partiallySignTransaction([k.key.keyPair], compile(k.key.address, [...list, computeLimit(units), computePrice(k.micro ?? 50_000n)], life, tables) as never);
  const wire = getBase64EncodedWireTransaction(t as never), signature = getSignatureFromTransaction(t as never);
  const sim = (await node.call<Answer>("simulateTransaction", [wire, { encoding: "base64", commitment: "confirmed", accounts: { encoding: "base64", addresses: look } }])).value;
  if (sim.err) throw new Stop(`${what}: the network would refuse it, ${JSON.stringify(sim.err)} ${(sim.logs ?? []).slice(-4).join(" | ")}`);
  const after = look.map((_, i) => {
    const a = sim.accounts?.[i];
    return a ? { lamports: BigInt(a.lamports), amount: amountIn({ data: new Uint8Array(Buffer.from(a.data[0], "base64")), owner: a.owner, lamports: 0n }) } : { lamports: 0n, amount: 0n };
  });
  if (!right(after)) return null;
  await node.call("sendTransaction", [wire, { encoding: "base64", preflightCommitment: "confirmed" }]).catch(() => {}); // whether it landed is asked below
  for (let i = 0; ; i++) {
    const [s] = (await node.call<{ value: ({ confirmationStatus: string; err: unknown } | null)[] }>("getSignatureStatuses", [[signature]])).value;
    if (s?.err) throw new Stop(`${what}: failed, ${signature}`);
    if (s && s.confirmationStatus !== "processed") return signature;
    if (i % 8 === 7) {
      if ((await node.call<number>("getBlockHeight", [{ commitment: "confirmed" }])) > Number(life.lastValidBlockHeight)) throw new Stop(`${what}: it never landed`);
      await node.call("sendTransaction", [wire, { encoding: "base64", skipPreflight: true }]).catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** The project's position in a token's full pool, found through the account that holds its key. */
async function placeOf(mint: Address, keys: { fees: Address[]; token: Address[] }): Promise<one.Place | null> {
  const pool = await at.fullPool(FULL_CONFIG, mint);
  const find = async (nfts: Address[]) => {
    const found = await node.accounts(await Promise.all(nfts.map((n) => at.position(n))));
    const mine = found.flatMap((a, i) => (a?.owner === FULL ? [{ ...readPosition(a.data), nft: nfts[i]! }] : [])).filter((p) => p.pool === pool);
    return mine.sort((a, b) => (a.locked < b.locked ? 1 : -1))[0]?.nft;
  };
  const [projectNft, leadNft] = [await find(keys.fees), await find(keys.token)];
  return projectNft && leadNft ? { on: "full", pool, leadNft, projectNft } : null;
}
const nftsOf = async (owner: Address): Promise<Address[]> =>
  (await node.call<{ value: { account: { data: [string, string] } }[] }>("getTokenAccountsByOwner", [owner, { programId: TOKEN_2022 }, { encoding: "base64", commitment: "confirmed" }]))
    .value.map((a) => bytesAddress(new Uint8Array(Buffer.from(a.account.data[0], "base64")).slice(0, 32)));

/** Two things that are left once, when a token has moved to its full pool: a little SOL that the last buy brought too much, and
 *  the tokens that the curve did not sell. The first is collected, the second is burned. Anybody could do this, nobody has to. */
async function tidy(k: Keeper, mint: Address, place: one.Place & { on: "curve" }, c: { leadSurplusTaken: boolean; restTaken: boolean }, tables: Tables): Promise<void> {
  const me = k.key.address, fees = await at.fees();
  if (!c.leadSurplusTaken) await send(k, "surplus", [await one.collectSurplus(mint, place, await wallet(me, WSOL))], 300_000, tables, [], () => true);
  const rest = await wallet(fees, mint);
  if (!c.restTaken) await send(k, "unsold tokens", [await openAccount(me, fees, mint), await fetchRest(mint, place.config)], 200_000, tables, [], () => true);
  if (amountIn((await node.accounts([rest]))[0])) await send(k, "unsold tokens burned", [await one.burnRest(mint)], 60_000, tables, [rest], ([a]) => a!.amount === 0n);
}

/** Moves everything that belongs to the project out of the pools and into this wallet. */
export async function bringIn(k: Keeper): Promise<number> {
  const me = k.key.address, mine = await wallet(me, WSOL), curve = NETWORK.curve as Address, say = k.say ?? (() => {});
  const tables: Tables = NETWORK.table ? { [NETWORK.table]: await readTable(NETWORK.table) } : {};
  const all = (await node.programAccounts()).filter((a) => isKind(a.data, "Token")).map((a) => one.readToken(a.data));
  let done = 0, projectKeys: Address[] | null = null;
  for (const t of all) {
    try {
      const pool = await at.curvePool(curve, t.mint), account = await at.token(t.mint);
      const [p, vault, now] = await node.accounts([pool, await wallet(account, WSOL), mine]);
      if (p?.owner !== CURVE) continue;
      const c = readCurvePool(p.data), onCurve: one.Place & { on: "curve" } = { on: "curve", pool, config: curve }, before = amountIn(now), list: Instruction[] = [];
      const ready = amountIn(vault) + c.projectFee - t.leadDue - t.partnersDue;
      if (c.projectFee > 0n) list.push(...(await one.collectAll(t.mint, onCurve, mine)));
      if (c.progress === 3) {
        await tidy(k, t.mint, onCurve, c, tables).catch((e: Error) => say(`${t.ticker}, tidying up: ${e.message.slice(0, 300)}`));
        const place = await placeOf(t.mint, { fees: (projectKeys ??= await nftsOf(await at.fees())), token: await nftsOf(account) });
        if (place) list.push(...(await one.collectAll(t.mint, place, mine)));
      } else if (ready < WORTH.collect) continue;
      const got = { v: 0n };
      const s = await send(k, `earnings of ${t.ticker}`, [...list, await one.takeProject(me, t.mint, mine)], 700_000, tables, [mine], ([w]) => (got.v = w!.amount - before) >= WORTH.collect);
      if (s) done++, say(`${t.ticker}: ${sol(got.v)} came in, ${s}`);
    } catch (e) {
      // one token with a problem must not keep the others waiting. "Nothing" to take is the ordinary case
      if (!/Nothing/.test((e as Error).message)) say(`${t.ticker}: ${(e as Error).message.slice(0, 300)}`);
    }
  }
  // what came in through links to tokens from elsewhere
  const [settings, now] = await node.accounts([await at.settings(), me]), rent = BigInt(await node.call<number>("getMinimumBalanceForRentExemption", [settings!.data.length]));
  if (settings!.lamports - rent >= WORTH.collect) {
    const s = await send(k, "fees of links", [await one.sweep(me)], 60_000, tables, [me], ([a]) => a!.lamports > now!.lamports);
    if (s) done++, say(`links: ${sol(settings!.lamports - rent)} came in, ${s}`);
  }
  // wrapped SOL becomes SOL. The account is opened again in the same breath, because everybody's claims need it to exist
  if (amountIn((await node.accounts([mine]))[0]) >= WORTH.collect) await send(k, "unwrap", [await unwrap(me), await openAccount(me, me, WSOL)], 60_000, {}, [mine], () => true);
  return done;
}

async function readTable(address: Address): Promise<Address[]> {
  const [a] = await node.accounts([address]), out: Address[] = [];
  for (let i = 56; a && i + 32 <= a.data.length; i += 32) out.push(new Reader(a.data, i).address());
  return out;
}

const burnAll = (account: Address, coin: Address, owner: Address, program: Address, amount: bigint): Instruction => ({
  programAddress: program, accounts: [{ address: account, role: 1 }, { address: coin, role: 1 }, { address: owner, role: 2 }], data: join(Uint8Array.of(8), bytesOf(amount, 8)),
});

/** Burns every $ONEFOLD in this wallet. */
export async function burn(k: Keeper): Promise<bigint> {
  if (!k.coin) return 0n;
  const [mint] = await node.accounts([k.coin]);
  if (mint?.owner !== TOKEN_PROGRAM && mint?.owner !== TOKEN_2022) throw new Stop("$ONEFOLD: there is no token at this address");
  const account = await wallet(k.key.address, k.coin, mint.owner), amount = amountIn((await node.accounts([account]))[0]);
  if (!amount) return 0n;
  const s = await send(k, "burn", [burnAll(account, k.coin, k.key.address, mint.owner, amount)], 60_000, {}, [account], ([a]) => a!.amount === 0n);
  k.say?.(`burned ${Number(amount) / 1e6} $ONEFOLD, ${s}`);
  return amount;
}

/** Buys $ONEFOLD with what is here. With a `home`, its part goes there in the same transaction or not at all. */
export async function split(k: Keeper): Promise<{ bought: bigint; home: bigint } | null> {
  if (!k.coin) return null;
  const me = k.key.address, home = k.home ?? me, bps = BigInt(k.home ? k.burnBps ?? 10_000 : 10_000), [own, mint, house] = await node.accounts([me, k.coin, home]), free = (own?.lamports ?? 0n) - KEEP;
  if (free < WORTH.split) return null;
  if (mint?.owner !== TOKEN_PROGRAM && mint?.owner !== TOKEN_2022) throw new Stop("$ONEFOLD: there is no token at this address");
  let spend = (free * bps) / 10_000n;
  const little = spend / 20n, small = await k.way(k.coin, little, me);
  let way = await k.way(k.coin, spend, me);
  // a price that moves too much means the amount is too large for the pool: take a smaller step and leave the rest for the next round
  const moves = () => way.gets * little * 10_000n < small.gets * spend * (10_000n - PRICE_MOVE);
  while (moves()) {
    if ((spend /= 2n) <= little) throw new Stop("$ONEFOLD: the pool is too small to buy from right now");
    way = await k.way(k.coin, spend, me);
  }
  const away = (spend * (10_000n - bps)) / bps;
  for (const i of way.list) {
    if (!KNOWN.has(i.programAddress)) throw new Stop(`the swap wants to use a program that is not known: ${i.programAddress}`);
    if (i.accounts?.some((a) => a.role >= 2 && a.address !== me)) throw new Stop("the swap wants a signature of somebody else");
  }
  const account = await wallet(me, k.coin, mint.owner), wrapped = await wallet(me, WSOL), [had, hadWrapped] = await node.accounts([account, wrapped]);
  const list = [...(await wrap(me, spend)), await openAccount(me, me, k.coin, mint.owner), ...way.list.filter((i) => i.programAddress !== COMPUTE), ...(away ? [sendSol(me, home, away)] : [])];
  const least = own!.lamports - spend - away - 6_000_000n; // network fees and the rent of a new token account
  const s = await send(k, "buy", list, 900_000, way.tables, [me, account, home, wrapped], ([a, b, c, d]) =>
    a!.lamports >= least && b!.amount - amountIn(had) >= way.least && (!away || c!.lamports - (house?.lamports ?? 0n) === away) && d!.amount >= amountIn(hadWrapped));
  if (!s) throw new Stop("the swap would not do what it promised, so nothing was signed");
  k.say?.(`bought $ONEFOLD for ${sol(spend)}${away ? `, ${sol(away)} went home` : ""}, ${s}`);
  return { bought: spend, home: away };
}

export async function round(k: Keeper): Promise<void> {
  await bringIn(k);
  await burn(k); // what an interrupted round may have left
  if (await split(k)) await burn(k);
}
