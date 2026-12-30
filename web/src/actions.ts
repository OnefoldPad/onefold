// Everything a person can sign on Onefold. Each function prepares one plan; nothing here signs or sends.
import { generateKeyPair, getAddressFromPublicKey, type Address, type Instruction } from "@solana/kit";
import { addressBytes } from "../../lib/bytes.ts";
import { CURVE, FULL, SYSTEM, TOKEN_2022, TOKEN_PROGRAM, WSOL, at, wallet } from "../../lib/addresses.ts";
import { signatureInstruction, type Checked, type Words } from "../../lib/check.ts";
import { FULL_CONFIG, quoteCurve, quoteFull, readCurveConfig, readCurvePool, readFullPool, type CurveConfig, type CurvePool, type Quote } from "../../lib/curve.ts";
import * as one from "../../lib/onefold.ts";
import { DAY, RULES } from "../../lib/rules.ts";
import { openAccount, unwrap, wrap, type Tables } from "../../lib/tx.ts";
import type { Market } from "../../engine/market.ts";
import { post } from "./api.ts";
import { NoGo, accounts, amountIn, from64, fromHex, type Plan } from "./chain.ts";

export type TokenPage = Awaited<ReturnType<Market["token"]>>;
export type Coin = { mint: Address; program: Address; decimals: number; ticker: string; name: string };
export type Network = { curve: Address; treasury: Address; table: Address | "" };
export const network: Network = { curve: "" as Address, treasury: "" as Address, table: "" };
const tables = () => (network.table ? [network.table] : []);
const SOL: Coin = { mint: WSOL, program: TOKEN_PROGRAM, decimals: 9, ticker: "SOL", name: "SOL" };
const need = () => {
  if (!network.curve) throw new NoGo("Onefold's program is not live yet, so this cannot be signed.");
};
type Signed = { signer: Address; signature: string; message: string };
const proof = (s: Signed): Instruction => signatureInstruction(addressBytes(s.signer), fromHex(s.signature), fromHex(s.message));
/** The lowest amount that a person accepts. */
export const least = (amount: bigint, bps: number) => (amount * BigInt(10_000 - bps)) / 10_000n;

// ---------------------------------------------------------------- where a token trades, read fresh from the chain

export type Spot = { place: one.Place; quote(buy: boolean, amount: bigint): Quote; curve: CurvePool | null; config: CurveConfig | null; room: bigint | null };
let settings: CurveConfig | null = null;
export async function spot(t: Pick<TokenPage, "mint" | "home">): Promise<Spot> {
  need();
  const curveAt = await at.curvePool(network.curve, t.mint as Address), fullAt = await at.fullPool(FULL_CONFIG, t.mint as Address);
  const [c, f, g] = await accounts([curveAt, fullAt, network.curve]);
  if (!c || c.owner !== CURVE || !g) throw new NoGo("The pool of this token cannot be read right now.");
  const config = (settings = readCurveConfig(g.data)), pool = readCurvePool(c.data), now = BigInt(Math.floor(Date.now() / 1000));
  if (pool.progress === 3 && f?.owner === FULL) {
    const full = readFullPool(f.data);
    if (!t.home?.leadNft || !t.home.projectNft) throw new NoGo("This token is moving to its full pool right now. Please try again in a minute.");
    return { place: { on: "full", pool: fullAt, leadNft: t.home.leadNft, projectNft: t.home.projectNft }, quote: (buy, amount) => quoteFull(full, buy, amount), curve: null, config, room: null };
  }
  if (pool.progress > 0) throw new NoGo("The curve is full and the token is moving to its full pool. This usually takes a minute.");
  return { place: { on: "curve", pool: curveAt, config: network.curve }, quote: (buy, amount) => quoteCurve(pool, config, buy, amount, now), curve: pool, config, room: BigInt(config.migrationQuoteThreshold) - pool.quoteReserve };
}

/** A partner counts only when that wallet really joined this token and is not the trader. */
async function partnerOf(mint: Address, who: Address, partner: string | null): Promise<Address | null> {
  if (!partner || partner === who) return null;
  const [a] = await accounts([await at.partner(mint, partner as Address)]);
  return a ? (partner as Address) : null;
}

// ---------------------------------------------------------------- buying and selling

export async function trade(who: Address, t: TokenPage, buy: boolean, amount: bigint, slippage: number, partner: string | null): Promise<Plan> {
  if (amount <= 0n) throw new NoGo("Please type an amount.");
  const coin = coinOf(t);
  if (!t.here) return elsewhere(who, coin, buy, amount, slippage, partner);
  const s = await spot(t), q = s.quote(buy, amount), by = await partnerOf(coin.mint, who, partner);
  if (q.gets <= 0n) throw new NoGo("This amount is too small.");
  const floor = least(q.gets, slippage), mint = coin.mint;
  const instructions = buy
    ? [...(await wrap(who, amount)), await openAccount(who, who, mint), await one.trade({ trader: who, mint, place: s.place, partner: by, buy, amount, least: floor, part: s.place.on === "curve" }), await unwrap(who)]
    : [await openAccount(who, who, WSOL), await one.trade({ trader: who, mint, place: s.place, partner: by, buy, amount, least: floor }), await unwrap(who)];
  return {
    title: `${buy ? "Buy" : "Sell"} ${t.name}`, button: `Sign and ${buy ? "buy" : "sell"}`, who, instructions, tables: tables(), coins: [coin], fee: q.fee, units: 320_000, ...(buy ? { spends: q.pays } : {}),
    least: { amount: floor, decimals: buy ? coin.decimals : 9, ticker: buy ? coin.ticker : "SOL" }, done: buy ? `You bought ${t.name}.` : `You sold ${t.name}.`,
    ...(q.pays < amount ? { notes: ["The curve ends with this trade, so a part of your SOL stays in your wallet."] } : {}),
  };
}
export const coinOf = (t: { mint: string; program?: string; decimals: number; ticker: string; name: string }): Coin =>
  ({ mint: t.mint as Address, program: (t.program ?? TOKEN_PROGRAM) as Address, decimals: t.decimals, ticker: t.ticker, name: t.name });

type ApiInstruction = { programId: Address; accounts: { pubkey: Address; isSigner: boolean; isWritable: boolean }[]; data: string };
type Route = {
  inAmount: string; outAmount: string; otherAmountThreshold: string; setupInstructions: ApiInstruction[]; swapInstruction: ApiInstruction; cleanupInstruction: ApiInstruction | null; otherInstructions: ApiInstruction[];
  addressesByLookupTableAddress: Record<Address, Address[]> | null;
};
const open = (i: ApiInstruction): Instruction => ({ programAddress: i.programId, accounts: i.accounts.map((a) => ({ address: a.pubkey, role: (a.isSigner ? 2 : 0) + (a.isWritable ? 1 : 0) })), data: from64(i.data) });

const SAME = "Both sides of this trade are the same token.";
export const swapService = { url: "https://api.jup.ag" };
/** Asks the public swap service for a route. The question goes from the visitor's browser straight to it. */
export async function route(p: { from: Address; to: Address; amount: bigint; who: Address; slippage: number; into?: Address; bytes?: number; wrapped?: boolean }): Promise<{ list: Instruction[]; gets: bigint; least: bigint; tables: Tables }> {
  if (p.from === p.to) throw new NoGo(SAME);
  const q = new URLSearchParams({
    inputMint: p.from, outputMint: p.to, amount: String(p.amount), taker: p.who, slippageBps: String(p.slippage), transactionVersion: "0", maxAccounts: "48", ...(p.wrapped ? { wrapAndUnwrapSol: "false" } : {}),
    ...(p.into ? { destinationTokenAccount: p.into } : {}), ...(p.bytes ? { maxBytes: String(p.bytes) } : {}),
  });
  for (let round = 0; ; round++) {
    const a = await fetch(`${swapService.url}/swap/v2/build?${q}`, { signal: AbortSignal.timeout(12_000) }).catch(() => null);
    if (a?.status === 429 && round < 3) {
      await new Promise((r) => setTimeout(r, 1_500 * (round + 1)));
      continue;
    }
    if (!a || a.status >= 500 || a.status === 429) throw new NoGo("The swap service is busy right now. Please try again in a moment.");
    const r = (await a.json().catch(() => null)) as Route | null;
    if (!a.ok || !r?.swapInstruction) throw new NoGo("There is no way to trade this amount right now. Please try a smaller amount.");
    return {
      list: [...r.setupInstructions, r.swapInstruction, ...(r.cleanupInstruction ? [r.cleanupInstruction] : []), ...(r.otherInstructions ?? [])].map(open),
      gets: BigInt(r.outAmount), least: BigInt(r.otherAmountThreshold), tables: r.addressesByLookupTableAddress ?? {},
    };
  }
}

/** What a trade would bring, for somebody who has not connected a wallet. */
export async function ask(from: string, to: string, amount: bigint, slippage: number): Promise<{ gets: bigint; least: bigint }> {
  if (from === to) throw new NoGo(SAME);
  const q = new URLSearchParams({ inputMint: from, outputMint: to, amount: String(amount), slippageBps: String(slippage), restrictIntermediateTokens: "true" });
  const a = await fetch(`${swapService.url}/swap/v1/quote?${q}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!a || a.status === 429 || a.status >= 500) throw new NoGo("The swap service is busy right now. Please try again in a moment.");
  const r = (await a.json().catch(() => null)) as { outAmount?: string; otherAmountThreshold?: string } | null;
  if (!a.ok || !r?.outAmount) throw new NoGo("There is no way to trade this amount right now. Please try a smaller amount.");
  return { gets: BigInt(r.outAmount), least: BigInt(r.otherAmountThreshold ?? 0) };
}
/** The numbers beside the button. The real ones are read again when somebody presses it. */
export async function estimate(t: TokenPage, buy: boolean, amount: bigint, slippage: number): Promise<{ gets: bigint; least: bigint; fee: bigint }> {
  if (t.here) {
    const q = (await spot(t)).quote(buy, amount);
    return { gets: q.gets, least: least(q.gets, slippage), fee: q.fee };
  }
  const q = await ask(buy ? WSOL : t.mint, buy ? t.mint : WSOL, amount, slippage), traded = buy ? amount : q.least;
  return { ...q, fee: network.curve ? (traded * BigInt(RULES.fees.linkFeeBps)) / 10_000n : 0n };
}

/** A live token from somewhere else: the swap service finds the way, and our own fee instruction rides along in the same transaction. */
async function elsewhere(who: Address, coin: Coin, buy: boolean, amount: bigint, slippage: number, partner: string | null): Promise<Plan> {
  const by = network.curve ? await partnerOf(coin.mint, who, partner) : null;
  const r = await route({ from: buy ? WSOL : coin.mint, to: buy ? coin.mint : WSOL, amount, who, slippage, bytes: 1_020 });
  const traded = buy ? amount : r.least, fee = network.curve ? (traded * BigInt(RULES.fees.linkFeeBps)) / 10_000n : 0n;
  return {
    title: `${buy ? "Buy" : "Sell"} ${coin.name}`, button: `Sign and ${buy ? "buy" : "sell"}`, who, instructions: [...r.list, ...(network.curve ? [await one.linkFee(who, coin.mint, by, traded)] : [])], given: r.tables, coins: [coin], fee, ...(buy ? { spends: amount + fee } : {}),
    feeNote: "The pools on the way have their own fees. They are already inside the price you see.", least: { amount: r.least, decimals: buy ? coin.decimals : 9, ticker: buy ? coin.ticker : "SOL" }, units: 900_000,
    done: buy ? `You bought ${coin.name}.` : `You sold ${coin.name}.`,
  };
}

// ---------------------------------------------------------------- launching

type Ticket = Signed & { words: Words; number: number; checked: { key: string; similar: Address | null; replaces: Address | null; expires: string } };
const opened = (t: Ticket): Checked => ({ key: fromHex(t.checked.key), similar: t.checked.similar, replaces: t.checked.replaces, expires: BigInt(t.checked.expires) });

/** What the very first buy brings: the pool is new, so nobody can be faster. */
export async function firstBuy(lamports: bigint): Promise<Quote | null> {
  if (!lamports) return null;
  need();
  if (!settings) {
    const [g] = await accounts([network.curve]);
    if (!g) throw new NoGo("The launch settings cannot be read right now.");
    settings = readCurveConfig(g.data);
  }
  const start = { baseReserve: 1n << 63n, quoteReserve: 0n, sqrtPrice: BigInt(settings.sqrtStartPrice), activation: 0n, hasSwap: 0 } as unknown as CurvePool;
  return quoteCurve(start, settings, true, lamports, BigInt(Math.floor(Date.now() / 1000)));
}

export async function launch(who: Address, checkId: string, lamports: bigint): Promise<Plan & { mint: Address }> {
  need();
  const key = await generateKeyPair(), mint = await getAddressFromPublicKey(key.publicKey);
  const t = await post<Ticket>("ticket", { id: checkId, wallet: who, mint });
  const place: one.Place = { on: "curve", pool: await at.curvePool(network.curve, mint), config: network.curve }, q = await firstBuy(lamports);
  const instructions = [proof(t), await one.launch({ lead: who, mint, curve: network.curve, words: t.words, checked: opened(t), sigAt: 0 })];
  if (q) instructions.push(...(await wrap(who, lamports)), await openAccount(who, who, mint), await one.trade({ trader: who, mint, place, buy: true, amount: lamports, least: least(q.gets, 10), part: true }), await unwrap(who));
  return {
    mint, title: `Launch ${t.words.name}`, button: q ? "Launch with first buy" : "Launch", who, instructions, tables: tables(), signers: [key], proven: 1, units: 520_000,
    coins: [{ mint, program: TOKEN_PROGRAM, decimals: RULES.launch.decimals, ticker: t.words.ticker }], ...(q ? { fee: q.fee } : {}), spends: q?.pays ?? 0n,
    notes: ["You become the lead of this token.", "Name, ticker and picture were checked just now. This check is good for ten minutes."], done: `${t.words.name} is live.`,
  };
}

export async function rename(who: Address, t: TokenPage, checkId: string): Promise<Plan> {
  need();
  const s = await post<Ticket>("ticket", { id: checkId, wallet: who, mint: t.mint });
  return {
    title: `Change ${t.name}`, button: "Sign the change", who, tables: tables(), coins: [], spends: 0n, units: 220_000, proven: 1,
    instructions: [proof(s), await one.rename({ lead: who, mint: t.mint as Address, past: s.number, words: s.words, checked: opened(s), sigAt: 0 })],
    notes: [`New: ${s.words.name}, $${s.words.ticker}.`, `The old name and picture stay on the token page with their dates.`], done: "The change is live.",
  };
}

// ---------------------------------------------------------------- partners

export async function becomePartner(who: Address, t: { mint: string; name: string }): Promise<Plan> {
  need();
  return {
    title: `Become a partner in ${t.name}`, button: "Sign and join", who, instructions: [await one.joinToken(who, t.mint as Address)], coins: [], spends: 0n, units: 60_000,
    notes: ["This writes your wallet down as a partner of this token.", "You earn when other wallets trade through your link."], done: `You are a partner in ${t.name}.`,
  };
}

export type Due = { mint: string; poolDue: string; linkDue: string; name: string; page?: TokenPage | null };
/** Collects the earnings of one role. Fees from the pool are fetched first, in the same transaction. */
async function collected(who: Address, page: TokenPage, take: (mint: Address, to: Address) => Promise<Instruction>): Promise<Instruction[]> {
  const mint = page.mint as Address, { place } = await spot(page).catch(async (e) => {
    // while a token moves to its full pool the curve can still be collected
    if (!(e instanceof NoGo)) throw e;
    return { place: { on: "curve", pool: await at.curvePool(network.curve, mint), config: network.curve } as one.Place };
  });
  return [...(await one.collectAll(mint, place, await wallet(network.treasury, WSOL))), await openAccount(who, who, WSOL), await take(mint, await wallet(who, WSOL)), await unwrap(who)];
}
export async function claim(who: Address, d: Due): Promise<Plan> {
  need();
  const instructions: Instruction[] = [];
  if (BigInt(d.poolDue) > 0n && d.page) instructions.push(...(await collected(who, d.page, (mint, to) => one.takePartner(who, mint, to))));
  if (BigInt(d.linkDue) > 0n) instructions.push(await one.takeLink(who, d.mint as Address));
  if (!instructions.length) throw new NoGo("There is nothing to take out yet.");
  return { title: `Take out your earnings from ${d.name}`, button: "Sign and take out", who, instructions, tables: tables(), coins: [], units: 420_000, notes: ["The SOL comes straight from the program to this wallet."], done: "Your earnings are in your wallet." };
}
export async function claimLead(who: Address, page: TokenPage): Promise<Plan> {
  need();
  return {
    title: `Take out what you earned as lead of ${page.name}`, button: "Sign and take out", who, instructions: await collected(who, page, (mint, to) => one.takeLead(who, mint, to)), tables: tables(), coins: [], units: 420_000,
    notes: ["The SOL comes straight from the program to this wallet."], done: "Your earnings are in your wallet.",
  };
}

// ---------------------------------------------------------------- the lead

const pools = async (t: TokenPage): Promise<one.Pools> => ({ curvePool: await at.curvePool(network.curve, t.mint as Address), fullPool: t.home?.place === "full" ? (t.home.pool as Address) : null });

export async function stillHere(who: Address, t: TokenPage): Promise<Plan> {
  need();
  return { title: `I am still here: ${t.name}`, button: "Sign", who, instructions: [await one.stillHere(who, t.mint as Address)], coins: [], spends: 0n, units: 40_000, notes: ["This shows that you still lead this token. It also stops a vote or a waiting time that is running."], done: "Everybody can see that you are here." };
}
export async function applyToLead(who: Address, t: TokenPage, plan: string): Promise<Plan> {
  need();
  const text = plan.trim();
  if (new TextEncoder().encode(text).length > RULES.plan.maxBytes) throw new NoGo(`The plan is too long. It can have ${RULES.plan.maxBytes} letters.`);
  if (text.length < 20) throw new NoGo("Please say in a few words what you will do with the token.");
  return {
    title: `Apply to lead ${t.name}`, button: "Sign and apply", who, instructions: [await one.applyToLead(who, t.mint as Address, t.home!.applicationCount, await pools(t), text)], tables: tables(), coins: [], spends: 0n, units: 120_000,
    notes: [`Holders can vote for ${RULES.vote.days} days from now.`, "The deposit comes back to you when the vote is over and everybody has their tokens back."], done: "Your application is open. Holders can vote now.",
  };
}
export async function vote(who: Address, t: TokenPage, number: number, yes: boolean, amount: bigint): Promise<Plan> {
  need();
  if (amount <= 0n) throw new NoGo("Please type an amount.");
  return {
    title: `Vote ${yes ? "yes" : "no"} for ${t.name}`, button: "Sign and vote", who, instructions: [await one.castVote(who, t.mint as Address, number, yes, amount)], coins: [coinOf(t)], spends: 0n, units: 100_000,
    notes: ["Your tokens rest in the program while they vote, so that they cannot vote twice.", "Only this wallet can take them back, at any time. Taking them back before the vote ends takes the vote back too."], done: "Your vote counts.",
  };
}
export async function takeBack(who: Address, t: Pick<TokenPage, "mint" | "name" | "ticker"> & { decimals?: number }, number: number): Promise<Plan> {
  need();
  const mint = t.mint as Address;
  return {
    title: `Take your ${t.ticker} back`, button: "Sign and take back", who, instructions: [await openAccount(who, who, mint), await one.takeBack(who, mint, number)], spends: 0n, units: 100_000,
    coins: [{ mint, program: TOKEN_PROGRAM, decimals: t.decimals ?? RULES.launch.decimals, ticker: t.ticker }], done: "Your tokens are back in your wallet.",
  };
}
export async function countVote(who: Address, t: TokenPage, number: number): Promise<Plan> {
  need();
  return { title: `Count the vote for ${t.name}`, button: "Sign and count", who, instructions: [await one.countVotes(t.mint as Address, number, await pools(t))], coins: [], spends: 0n, units: 60_000, notes: [`If it passed, ${RULES.vote.waitDays} open days of waiting begin.`], done: "The vote passed. The waiting time has started." };
}
export async function handOver(who: Address, t: TokenPage, number: number): Promise<Plan> {
  need();
  const { place } = await spot(t), mint = t.mint as Address;
  return {
    title: `Hand over the lead of ${t.name}`, button: "Sign the handover", who, tables: tables(), coins: [], spends: 0n, units: 420_000,
    instructions: [...(await one.collectAll(mint, place, await wallet(network.treasury, WSOL))), await one.handOver(who, mint, number, t.home!.lead as Address, await pools(t), place.on === "full" ? place.leadNft : null)],
    notes: ["What the old lead earned until now stays with the old lead."], done: "The token has its new lead.",
  };
}

// ---------------------------------------------------------------- bringing copies home

/** From a copy straight to the first token, in one transaction. */
export async function swapHome(who: Address, copy: TokenPage, first: TokenPage, amount: bigint, slippage: number): Promise<Plan> {
  const list = await way(who, copy, first, amount, slippage);
  return {
    title: `Bring ${copy.name} home`, button: "Sign and swap", who, instructions: [...list.instructions], tables: tables(), given: list.given, coins: [coinOf(copy), coinOf(first)], fee: list.fee, units: 1_000_000,
    feeNote: "The pools on the way have their own fees. They are already inside the price you see. Onefold takes nothing for bringing a copy home.",
    least: { amount: list.least, decimals: first.decimals, ticker: first.ticker }, done: `Welcome to ${first.name}.`,
  };
}
/** `fee`: what the pools of Onefold tokens take on the way. */
type Way = { instructions: Instruction[]; given: Tables; gets: bigint; least: bigint; fee: bigint };
/** The swap itself. `into` sends the first tokens somewhere else than the wallet, for a group. */
export async function way(who: Address, copy: TokenPage, first: TokenPage, amount: bigint, slippage: number, into?: Address): Promise<Way> {
  if (amount <= 0n) throw new NoGo("Please type an amount.");
  const from = coinOf(copy), to = coinOf(first), target = into ?? (await wallet(who, to.mint, to.program));
  if (!copy.here && !first.here) {
    const r = await route({ from: from.mint, to: to.mint, amount, who, slippage, ...(into ? { into, bytes: 760 } : {}) });
    return { instructions: r.list, given: r.tables, gets: r.gets, least: r.least, fee: 0n };
  }
  // Two trades in one transaction share the limit that the person chose.
  slippage = Math.max(1, Math.floor(slippage / 2));
  const list: Instruction[] = [await openAccount(who, who, WSOL)];
  if (!into) list.push(await openAccount(who, who, to.mint, to.program));
  let sol: bigint, fee = 0n, given: Tables = {};
  if (copy.here) {
    const s = await spot(copy), q = s.quote(false, amount);
    sol = least(q.gets, slippage);
    fee += q.fee;
    list.push(await one.trade({ trader: who, mint: from.mint, place: s.place, buy: false, amount, least: sol }));
  } else {
    // the SOL stays wrapped, because the next step needs it
    const r = await route({ from: from.mint, to: WSOL, amount, who, slippage, wrapped: true, bytes: into ? 520 : 700 });
    sol = r.least;
    given = r.tables;
    list.push(...r.list);
  }
  if (first.here) {
    const s = await spot(first), q = s.quote(true, sol);
    list.push(await one.trade({ trader: who, mint: to.mint, place: s.place, buy: true, amount: sol, least: least(q.gets, slippage), tokens: target }), await unwrap(who));
    return { instructions: list, given, gets: q.gets, least: least(q.gets, slippage), fee: fee + q.fee };
  }
  const r = await route({ from: WSOL, to: to.mint, amount: sol, who, slippage, wrapped: true, ...(into ? { into } : {}), bytes: into ? 520 : 700 });
  return { instructions: [...list, ...r.list, await unwrap(who)], given: { ...given, ...r.tables }, gets: r.gets, least: r.least, fee };
}

export async function openGroup(who: Address, copy: TokenPage, first: TokenPage, cap: bigint, days: number, mine: bigint): Promise<Plan & { group: Address }> {
  need();
  const s = await post<Signed & { floor: string; cap: string; expires: string; programs: { copy: Address; first: Address } }>("group-open", { wallet: who, copy: copy.mint, first: first.mint, cap: String(cap), days });
  const number = BigInt(Date.now()), group = await at.group(who, number);
  const a = { mint: copy.mint as Address, program: s.programs.copy }, b = { mint: first.mint as Address, program: s.programs.first };
  const instructions = [proof(s), await one.openGroup({ starter: who, number, copy: a, first: b, floor: BigInt(s.floor), cap, seconds: BigInt(Math.round(days * DAY)), expires: BigInt(s.expires), sigAt: 0 })];
  if (mine > 0n) instructions.push(await one.joinGroup(who, group, a, mine));
  return {
    group, title: `Start a group for ${copy.name}`, button: mine > 0n ? "Sign, start and join" : "Sign and start", who, instructions, tables: tables(), coins: [coinOf(copy)], spends: 0n, units: 320_000, proven: 1,
    least: { amount: (BigInt(s.floor) * (mine || cap)) / cap, decimals: first.decimals, ticker: first.ticker },
    notes: ["The lowest price is fixed now. If the market is worse when the group runs, it does not run.", "Your copies rest in the program until then. You can take them back at any time before the run."], done: "The group is open.",
  };
}
export async function joinGroup(who: Address, g: { address: string; floor: string; cap: string }, copy: TokenPage, first: TokenPage, amount: bigint): Promise<Plan> {
  need();
  if (amount <= 0n) throw new NoGo("Please type an amount.");
  return {
    title: `Join the group for ${copy.name}`, button: "Sign and join", who, instructions: [await one.joinGroup(who, g.address as Address, { mint: copy.mint as Address, program: copy.program as Address }, amount)], coins: [coinOf(copy)], spends: 0n, units: 120_000,
    least: { amount: (BigInt(g.floor) * amount) / BigInt(g.cap), decimals: first.decimals, ticker: first.ticker },
    notes: ["Your copies rest in the program until the group runs. You can take them back at any time before that."], done: "You are in the group.",
  };
}
/** Before the run this gives the copies back, after it the first tokens. */
export async function leaveGroup(who: Address, g: { address: string; stage: string }, copy: TokenPage, first: TokenPage): Promise<Plan> {
  need();
  const coin = coinOf(g.stage === "done" ? first : copy);
  return {
    title: g.stage === "done" ? `Take your ${coin.ticker}` : `Take your ${coin.ticker} back`, button: "Sign", who, coins: [coin], spends: 0n, units: 140_000,
    instructions: [await openAccount(who, who, coin.mint, coin.program), await one.leaveGroup(who, g.address as Address, coin)], done: `Your ${coin.ticker} is in your wallet.`,
  };
}
export async function runGroup(who: Address, g: { address: string }, copy: TokenPage, first: TokenPage): Promise<Plan> {
  need();
  const s = await post<Signed & { joined: string; gets: string; least: string; expires: string }>("group-run", { group: g.address });
  const a = { mint: copy.mint as Address, program: copy.program as Address }, b = { mint: first.mint as Address, program: first.program as Address }, group = g.address as Address;
  const into = await wallet(group, b.mint, b.program), w = await way(who, copy, first, BigInt(s.joined), RULES.group.runToleranceBps, into);
  return {
    title: `Swap the group into ${first.name}`, button: "Sign and run", who, tables: tables(), given: w.given, coins: [coinOf(copy), coinOf(first)], spends: 0n, units: 1_200_000, proven: 2,
    instructions: [
      proof(s), await openAccount(who, who, a.mint, a.program), await one.startRun(who, group, a, b, BigInt(s.least), BigInt(s.expires), 0),
      ...w.instructions, await one.finishRun(group, b),
    ],
    notes: ["You start the swap for everybody and pay only the network costs. The copies and the first tokens never stay in your wallet."], done: "The group has been swapped. Everybody can take their tokens now.",
  };
}
export { SOL, TOKEN_2022, SYSTEM, amountIn };
