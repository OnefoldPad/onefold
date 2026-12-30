// Reading accounts, building a transaction, trying it out before anybody signs, and sending it.
import {
  getBase58Decoder, getCompiledTransactionMessageDecoder, getTransactionDecoder, getTransactionEncoder, partiallySignTransaction, type Address, type Blockhash, type Instruction, type Transaction,
} from "@solana/kit";
import { Reader } from "../../lib/bytes.ts";
import { SYSTEM, TOKEN_PROGRAM, WSOL, wallet as walletOf } from "../../lib/addresses.ts";
import { compile, computeLimit, computePrice, sizeOf, SIZE_LIMIT, type Tables } from "../../lib/tx.ts";
import { NodeError, post, rpc } from "./api.ts";

export type Account = { data: Uint8Array; owner: Address; lamports: bigint };
type Raw = { data: [string, string]; owner: Address; lamports: number } | null;
export const from64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const to64 = (b: Uint8Array) => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};
export const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const open = (a: Raw): Account | null => a && { data: from64(a.data[0]), owner: a.owner, lamports: BigInt(a.lamports) };

export async function accounts(list: Address[]): Promise<(Account | null)[]> {
  if (!list.length) return [];
  const r = await rpc<{ value: Raw[] }>("getMultipleAccounts", [list, { encoding: "base64", commitment: "confirmed" }]);
  return r.value.map(open);
}
export const solOf = async (who: Address) => BigInt((await rpc<{ value: number }>("getBalance", [who, { commitment: "confirmed" }])).value);
export type Held = { mint: Address; amount: bigint; account: Address; program: Address };
/** Every token in a wallet. */
export async function heldBy(who: Address, programs: Address[]): Promise<Held[]> {
  const lists = await Promise.all(programs.map((programId) => rpc<{ value: { pubkey: Address; account: NonNullable<Raw> }[] }>("getTokenAccountsByOwner", [who, { programId }, { encoding: "base64", commitment: "confirmed" }])));
  return lists.flatMap((l, i) => l.value.map((a) => {
    const f = new Reader(from64(a.account.data[0]));
    const mint = f.address();
    f.address();
    return { mint, amount: f.u64(), account: a.pubkey, program: programs[i]! };
  })).filter((h) => h.amount > 0n);
}
export const amountIn = (a: Account | null | undefined): bigint => (a && a.data.length >= 72 ? new Reader(a.data, 64).u64() : 0n);

const kept = new Map<Address, Address[]>();
export async function loadTables(list: Address[]): Promise<Tables> {
  const missing = list.filter((t) => !kept.has(t));
  for (const [i, a] of (await accounts(missing)).entries()) {
    if (!a) continue;
    const out: Address[] = [];
    for (let at = 56; at + 32 <= a.data.length; at += 32) out.push(new Reader(a.data, at).address());
    kept.set(missing[i]!, out);
  }
  return Object.fromEntries(list.filter((t) => kept.has(t)).map((t) => [t, kept.get(t)!]));
}

/** Something a person can sign, with everything the page needs to explain it. */
export type Plan = {
  title: string;
  button: string;
  who: Address;
  instructions: Instruction[];
  /** Lookup tables that keep the transaction small. */
  tables?: Address[];
  given?: Tables;
  /** Keys made in this browser for this transaction only, such as the address of a new token. */
  signers?: CryptoKeyPair[];
  /** Coins whose balance in this wallet changes. */
  coins: { mint: Address; program?: Address; decimals: number; ticker: string }[];
  /** The whole trading fee in lamports. */
  fee?: bigint;
  feeNote?: string;
  /** The lamports that are meant to leave. Whatever leaves on top of it pays for new accounts. Not given when SOL comes in. */
  spends?: bigint;
  /** The trade fails when less than this comes. */
  least?: { amount: bigint; decimals: number; ticker: string };
  notes?: string[];
  /** The first instruction is a check result, and the last byte of this one says where it stands. */
  proven?: number;
  units: number;
  price?: bigint;
  done: string;
};
export type Review = {
  transaction: Transaction; leaves: { amount: bigint; decimals: number; ticker: string }[]; comes: { amount: bigint; decimals: number; ticker: string }[]; deposit: bigint; network: bigint;
  before: bigint; size: number;
};
export class NoGo extends Error {}

const RENT_PER_BYTE = 6_960n;
const PRICE = 60_000n;

const ED25519 = "Ed25519SigVerify111111111111111111111111111";
const nothing = (who: Address): Instruction => ({ programAddress: SYSTEM, accounts: [{ address: who, role: 3 }, { address: who, role: 1 }], data: Uint8Array.of(2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0) });
/**
 * The program looks for the check result at a fixed place. Phantom and others put instructions of their own into a transaction before
 * they sign it, to protect their users. Behind the check result and the cost settings they do no harm. If a wallet does put them in
 * front, `at` is how far it moved the result: then it stands at the start and at that place, and one of the two is always right.
 */
function order(p: Plan, at: number, costs: Instruction[]): Instruction[] {
  if (p.proven === undefined) return [...costs, ...p.instructions];
  const [proof, ...rest] = p.instructions;
  const front = at ? [proof!, ...Array.from({ length: at - 1 }, () => nothing(p.who)), proof!] : [proof!];
  return [...front, ...costs, ...rest.map((i, n) => (n + 1 === p.proven ? { ...i, data: Uint8Array.from([...i.data!.slice(0, -1), at]) } : i))];
}
/** Where the check results stand in what the wallet gave back. */
function found(t: Transaction): number[] {
  const m = getCompiledTransactionMessageDecoder().decode(t.messageBytes) as unknown as { staticAccounts: Address[]; instructions: { programAddressIndex: number }[] };
  return m.instructions.flatMap((i, n) => (m.staticAccounts[i.programAddressIndex] === ED25519 ? [n] : []));
}

export async function review(p: Plan, at = 0): Promise<Review> {
  const price = p.price ?? PRICE;
  const [tables, { value: life }] = await Promise.all([
    loadTables(p.tables ?? []), rpc<{ value: { blockhash: Blockhash; lastValidBlockHeight: number } }>("getLatestBlockhash", [{ commitment: "confirmed" }]),
  ]);
  const transaction = compile(p.who, order(p, at, [computeLimit(p.units), computePrice(price)]), { blockhash: life.blockhash, lastValidBlockHeight: BigInt(life.lastValidBlockHeight) }, { ...tables, ...p.given });
  const size = sizeOf(transaction);
  if (size > SIZE_LIMIT) throw new NoGo("This does not fit into one Solana transaction. Please try a smaller step.");
  const mine = await Promise.all(p.coins.map((c) => walletOf(p.who, c.mint, c.program ?? TOKEN_PROGRAM)));
  const writable = new Set<Address>([p.who, ...mine]);
  for (const i of p.instructions) for (const a of i.accounts ?? []) if (a.role === 1 || a.role === 3) writable.add(a.address);
  const watch = [...writable].slice(0, 60);
  const [before, sim] = await Promise.all([
    accounts(watch),
    rpc<{ value: { err: unknown; logs: string[] | null; accounts: Raw[] | null } }>("simulateTransaction", [
      to64(getTransactionEncoder().encode(transaction) as Uint8Array), { encoding: "base64", commitment: "confirmed", sigVerify: false, replaceRecentBlockhash: false, accounts: { encoding: "base64", addresses: watch } },
    ]),
  ]);
  if (sim.value.err) throw new NoGo(reason(sim.value.err, sim.value.logs ?? [], before[0]?.lamports ?? 0n));
  const after = (sim.value.accounts ?? []).map(open);
  let deposit = 0n;
  after.forEach((a, i) => {
    if (a && !before[i] && a.lamports > 0n && watch[i] !== p.who) deposit += (BigInt(a.data.length) + 128n) * RENT_PER_BYTE;
    if (!a && before[i] && before[i]!.lamports > 0n && watch[i] !== p.who) deposit -= (BigInt(before[i]!.data.length) + 128n) * RENT_PER_BYTE;
  });
  const signatures = 1 + (p.signers?.length ?? 0) + (p.proven === undefined ? 0 : at ? 2 : 1);
  const network = BigInt(signatures) * 5_000n + (price * BigInt(p.units) + 999_999n) / 1_000_000n;
  const leaves: Review["leaves"] = [], comes: Review["comes"] = [];
  const change = (after[0]?.lamports ?? 0n) - (before[0]?.lamports ?? 0n) + network;
  if (p.spends !== undefined) deposit = -change - p.spends;
  const sol = change + deposit;
  // a few lamports of rounding are not worth a line
  if (sol < -1_000n) leaves.push({ amount: -sol, decimals: 9, ticker: "SOL" });
  if (sol > 1_000n) comes.push({ amount: sol, decimals: 9, ticker: "SOL" });
  p.coins.forEach((c, i) => {
    if (c.mint === WSOL) return;
    const at = watch.indexOf(mine[i]!), change = amountIn(after[at]) - amountIn(before[at]);
    if (change < 0n) leaves.push({ amount: -change, decimals: c.decimals, ticker: c.ticker });
    if (change > 0n) comes.push({ amount: change, decimals: c.decimals, ticker: c.ticker });
  });
  return { transaction, leaves, comes, deposit, network, before: before[0]?.lamports ?? 0n, size };
}

export type Signer = { address: Address; sign(transaction: Uint8Array): Promise<Uint8Array> };
export async function send(p: Plan, r: Review, wallet: Signer): Promise<string> {
  const ask = async (t: Transaction) => getTransactionDecoder().decode(await wallet.sign(getTransactionEncoder().encode(t) as Uint8Array)) as unknown as Transaction;
  let signed = await ask(r.transaction);
  if (p.proven !== undefined && !found(signed).includes(0)) {
    const at = found(signed)[0], no = "Your wallet added so much of its own to this transaction that there is no room left. Nothing was sent. ";
    if (at === undefined) throw new NoGo("Your wallet changed this transaction. Nothing was sent. Please try again, or use another wallet.");
    r = await review(p, at).catch((e: unknown) => { throw e instanceof NoGo ? new NoGo(no + (p.spends ? "Please launch without a first buy, and buy right after." : "Please try another wallet.")) : e; });
    signed = await ask(r.transaction);
    if (!found(signed).includes(at)) throw new NoGo(no + "Please try another wallet.");
  }
  if (p.signers?.length) signed = (await partiallySignTransaction(p.signers, signed)) as unknown as Transaction;
  const first = Object.values(signed.signatures)[0];
  if (!first) throw new NoGo("The wallet did not sign.");
  const signature = getBase58Decoder().decode(first), wire = to64(getTransactionEncoder().encode(signed) as Uint8Array);
  const push = () => rpc("sendTransaction", [wire, { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3 }]);
  try {
    await push();
  } catch (e) {
    if (e instanceof NodeError) throw new NoGo(reason(e.data?.err ?? e.message, e.data?.logs ?? [], r.before));
    throw e;
  }
  for (let i = 0; i < 75; i++) {
    await new Promise((x) => setTimeout(x, i < 4 ? 500 : 1_200));
    const { value } = await rpc<{ value: ({ confirmationStatus: string; err: unknown } | null)[] }>("getSignatureStatuses", [[signature]]).catch(() => ({ value: [null] }));
    const s = value[0];
    if (s?.err) throw new NoGo(reason(s.err, [], r.before));
    if (s && s.confirmationStatus !== "processed") {
      // the page that shows next should know about it already
      await Promise.race([post("seen", { signature }).catch(() => {}), new Promise((x) => setTimeout(x, 5_000))]);
      return signature;
    }
    if (i % 5 === 4) await push().catch(() => {});
  }
  throw new NoGo("Solana did not confirm this in time. Look in your wallet before you try again: it may still have gone through.");
}

/** Our program's own words for what can go wrong come first; the rest is put into plain English here. */
export function reason(err: unknown, logs: readonly string[], lamports: bigint): string {
  const own = logs.map((l) => /AnchorError .*Error Message: (.+?)\.?$/.exec(l)?.[1]).find(Boolean);
  const text = JSON.stringify(err) + logs.join("\n");
  if (/BlockhashNotFound|block height exceeded/i.test(text)) return "This took too long, so the transaction is not valid any more. Please try again.";
  if (/insufficient lamports|InsufficientFundsForRent|insufficient funds for/i.test(text) || (/"Custom":1\b/.test(text) && lamports < 20_000_000n)) return "There is not enough SOL in this wallet for the amount and the network costs.";
  if (/AccountNotFound|InsufficientFundsForFee/.test(text)) return "This wallet has no SOL yet. A little SOL is needed for every transaction.";
  if (/insufficient funds/i.test(text)) return "There are not enough tokens in this wallet.";
  if (/exceeded slippage/i.test(own ?? "") || (/slippage|ExceededSlippage|0x1771|"Custom":6001/i.test(text) && !own)) return "The price moved more than your limit while this was prepared. Please try again.";
  if (own) return `${own}.`;
  if (/ProgramFailedToComplete|exceeded CUs/i.test(text)) return "This transaction is too large for Solana right now. Please try a smaller amount.";
  return "Solana would refuse this transaction, so nothing was signed. Please try again in a moment.";
}
