// The Onefold program: one function per instruction, one reader per account.
import { AccountRole, type AccountMeta, type Address, type Instruction } from "@solana/kit";
import { sha256 } from "@noble/hashes/sha2.js";
import { NOBODY, Reader, addressBytes, join, little, utf8 } from "./bytes.ts";
import {
  ATA_PROGRAM, CURVE, FULL, INSTRUCTIONS, METADATA, ONEFOLD, SYSTEM, TOKEN_PROGRAM, WSOL, at, wallet,
} from "./addresses.ts";
import type { Checked, Words } from "./check.ts";

const { READONLY, WRITABLE, READONLY_SIGNER, WRITABLE_SIGNER } = AccountRole;
const r = (address: Address): AccountMeta => ({ address, role: READONLY });
const w = (address: Address): AccountMeta => ({ address, role: WRITABLE });
const rs = (address: Address): AccountMeta => ({ address, role: READONLY_SIGNER });
const ws = (address: Address): AccountMeta => ({ address, role: WRITABLE_SIGNER });
/** An account that is allowed to be missing is written as the program itself. */
const maybe = (address: Address | null | undefined, writable = false) => (address ? (writable ? w(address) : r(address)) : r(ONEFOLD));

const names = new Map<string, Uint8Array>();
const tag = (space: "global" | "account" | "event", name: string): Uint8Array => {
  const full = `${space}:${name}`;
  let t = names.get(full);
  if (!t) names.set(full, (t = sha256(utf8(full)).slice(0, 8)));
  return t;
};
const make = (name: string, accounts: AccountMeta[], ...data: Uint8Array[]): Instruction => ({
  programAddress: ONEFOLD,
  accounts,
  data: join(tag("global", name), ...data),
});
const u64 = (v: bigint) => little(v, 8);
const bool = (v: boolean) => Uint8Array.of(v ? 1 : 0);
const text = (s: string) => join(little(utf8(s).length, 4), utf8(s));
const option = (a: Address | null) => (a ? join(Uint8Array.of(1), addressBytes(a)) : Uint8Array.of(0));
const checked = (c: Checked, sigAt: number) =>
  join(c.key, option(c.similar), option(c.replaces), little(c.expires, 8), Uint8Array.of(sigAt));

// ---------------------------------------------------------------- settings

export const setup = async (admin: Address, programData: Address, treasury: Address, checker: Address, curve: Address) =>
  make(
    "setup",
    [ws(admin), w(await at.settings()), r(ONEFOLD), r(programData), r(SYSTEM)],
    ...[treasury, checker, curve].map(addressBytes),
  );

export const changeSettings = async (admin: Address, treasury: Address, checker: Address, curve: Address, next: Address = NOBODY) =>
  make("change_settings", [w(await at.settings()), rs(admin)], ...[treasury, checker, curve, next].map(addressBytes));

export const acceptAdmin = async (next: Address) => make("accept_admin", [w(await at.settings()), rs(next)]);

// ---------------------------------------------------------------- launch

export async function launch(p: { lead: Address; mint: Address; curve: Address; words: Words; checked: Checked; sigAt: number }) {
  const token = await at.token(p.mint);
  const pool = await at.curvePool(p.curve, p.mint);
  return make(
    "launch",
    [
      ws(p.lead), r(await at.settings()), w(token), w(await at.idea(p.checked.key)), ws(p.mint), r(p.curve),
      r(await at.curveAuthority()), r(WSOL), w(pool), w(await at.curveVault(p.mint, pool)), w(await at.curveVault(WSOL, pool)),
      w(await at.metadata(p.mint)), r(METADATA), w(await wallet(token, WSOL)), r(TOKEN_PROGRAM), r(ATA_PROGRAM), r(SYSTEM),
      r(await at.curveEvents()), r(CURVE), r(INSTRUCTIONS),
    ],
    text(p.words.name), text(p.words.ticker), text(p.words.uri), checked(p.checked, p.sigAt),
  );
}

export async function rename(p: { lead: Address; mint: Address; past: number; words: Words; checked: Checked; sigAt: number }) {
  return make(
    "rename",
    [
      ws(p.lead), r(await at.settings()), w(await at.token(p.mint)), w(await at.idea(p.checked.key)), w(await at.past(p.mint, p.past)),
      w(await at.metadata(p.mint)), r(METADATA), r(SYSTEM), r(INSTRUCTIONS),
    ],
    text(p.words.name), text(p.words.ticker), text(p.words.uri), checked(p.checked, p.sigAt),
  );
}

// ---------------------------------------------------------------- partners and trades

export const joinToken = async (who: Address, mint: Address) =>
  make("join", [ws(who), r(mint), w(await at.partner(mint, who)), r(SYSTEM)]);

/** Where a token trades right now. */
export type Place =
  | { on: "curve"; pool: Address; config: Address }
  | { on: "full"; pool: Address; projectNft: Address; leadNft: Address };

async function poolAccounts(mint: Address, place: Place) {
  const curve = place.on === "curve";
  return {
    base: curve ? await at.curveVault(mint, place.pool) : await at.fullVault(mint, place.pool),
    quote: curve ? await at.curveVault(WSOL, place.pool) : await at.fullVault(WSOL, place.pool),
    authority: curve ? await at.curveAuthority() : await at.fullAuthority(),
    events: curve ? await at.curveEvents() : await at.fullEvents(),
    program: curve ? CURVE : FULL,
  };
}

export async function trade(p: {
  trader: Address; mint: Address; place: Place; partner?: Address | null; buy: boolean; amount: bigint; least: bigint;
  /** Take less than `amount` when the curve ends before it is used up. */
  part?: boolean;
  tokens?: Address; sol?: Address;
}) {
  const a = await poolAccounts(p.mint, p.place);
  const token = await at.token(p.mint);
  return make(
    "trade",
    [
      rs(p.trader), w(token), maybe(p.partner && (await at.partner(p.mint, p.partner)), true), w(await wallet(token, WSOL)), w(p.place.pool),
      w(p.tokens ?? (await wallet(p.trader, p.mint))), w(p.sol ?? (await wallet(p.trader, WSOL))), w(a.base), w(a.quote), r(p.mint), r(WSOL),
      r(TOKEN_PROGRAM), r(a.authority), r(a.events), r(a.program),
      r(p.place.on === "curve" ? p.place.config : await at.position(p.place.projectNft)),
      maybe(p.place.on === "full" ? await at.positionNft(p.place.projectNft) : null),
    ],
    bool(p.buy), u64(p.amount), u64(p.least), bool(p.part ?? false),
  );
}

export const linkFee = async (trader: Address, mint: Address, partner: Address | null, traded: bigint) =>
  make(
    "link_fee",
    [ws(trader), w(await at.settings()), maybe(partner && (await at.partner(mint, partner)), true), r(SYSTEM)],
    addressBytes(mint), u64(traded),
  );

export const sweep = async (treasury: Address) => make("sweep", [w(await at.settings()), w(treasury)]);

// ---------------------------------------------------------------- earnings

async function collect(name: string, mint: Address, place: Place, spare: Address, extra: Address, nft: Address | null) {
  const a = await poolAccounts(mint, place);
  const token = await at.token(mint);
  return make(name, [
    w(token), r(await at.fees()), w(await wallet(token, WSOL)), w(spare), w(place.pool), w(a.base), w(a.quote), r(mint), r(WSOL), r(TOKEN_PROGRAM),
    r(a.authority), r(a.events), r(a.program), w(extra), maybe(nft),
  ]);
}

/** `spare` is any token account that exists; the pool's program wants to see one and never uses it. */
export async function collectAll(mint: Address, place: Place, spare: Address): Promise<Instruction[]> {
  if (place.on === "curve") return [await collect("collect_curve", mint, place, spare, place.config, null)];
  return Promise.all(
    [place.leadNft, place.projectNft].map(async (nft) =>
      collect("collect_full", mint, place, spare, await at.position(nft), await at.positionNft(nft)),
    ),
  );
}
export const collectSurplus = (mint: Address, place: Place & { on: "curve" }, spare: Address) =>
  collect("collect_surplus", mint, place, spare, place.config, null);

async function take(name: string, signer: Address, mint: Address, to: Address, partner: boolean, project: boolean) {
  const token = await at.token(mint);
  return make(name, [
    rs(signer), w(token), w(await wallet(token, WSOL)), w(to), maybe(partner ? await at.partner(mint, signer) : null, true),
    maybe(project ? await at.settings() : null), r(TOKEN_PROGRAM),
  ]);
}
export const takeLead = (lead: Address, mint: Address, to: Address) => take("take_lead", lead, mint, to, false, false);
export const takePartner = (who: Address, mint: Address, to: Address) => take("take_partner", who, mint, to, true, false);
export const takeProject = (who: Address, mint: Address, to: Address) => take("take_project", who, mint, to, false, true);
export const takeLink = async (who: Address, mint: Address) => make("take_link", [ws(who), w(await at.partner(mint, who))]);
export const burnRest = async (mint: Address) =>
  make("burn_rest", [r(await at.fees()), w(mint), w(await wallet(await at.fees(), mint)), r(TOKEN_PROGRAM)]);

// ---------------------------------------------------------------- a new lead

export const stillHere = async (lead: Address, mint: Address) => make("still_here", [rs(lead), w(await at.token(mint))]);

/** `curvePool` always exists. `fullPool` once the token has moved. */
export type Pools = { curvePool: Address; fullPool?: Address | null };
const poolList = async (mint: Address, p: Pools) => [
  r(p.curvePool), r(await at.curveVault(mint, p.curvePool)), maybe(p.fullPool), maybe(p.fullPool && (await at.fullVault(mint, p.fullPool))),
];

export async function applyToLead(who: Address, mint: Address, number: number, pools: Pools, plan: string) {
  const application = await at.application(mint, number);
  return make(
    "apply",
    [
      ws(who), w(await at.token(mint)), w(application), r(mint), w(await wallet(application, mint)), ...(await poolList(mint, pools)),
      r(TOKEN_PROGRAM), r(ATA_PROGRAM), r(SYSTEM),
    ],
    text(plan),
  );
}

export async function castVote(voter: Address, mint: Address, number: number, yes: boolean, amount: bigint) {
  const application = await at.application(mint, number);
  return make(
    "vote",
    [
      ws(voter), r(await at.token(mint)), w(application), w(await at.vote(application, voter)), w(await wallet(application, mint)),
      w(await wallet(voter, mint)), r(TOKEN_PROGRAM), r(SYSTEM),
    ],
    bool(yes), u64(amount),
  );
}

export async function takeBack(voter: Address, mint: Address, number: number) {
  const application = await at.application(mint, number);
  return make("take_back", [
    ws(voter), w(application), w(await at.vote(application, voter)), w(await wallet(application, mint)), w(await wallet(voter, mint)), r(TOKEN_PROGRAM),
  ]);
}

export async function countVotes(mint: Address, number: number, pools: Pools) {
  return make("count", [r(await at.token(mint)), w(await at.application(mint, number)), r(mint), ...(await poolList(mint, pools))]);
}

export async function handOver(payer: Address, mint: Address, number: number, oldLead: Address, pools: Pools, leadNft?: Address | null) {
  return make("hand_over", [
    ws(payer), w(await at.token(mint)), w(await at.application(mint, number)), w(await at.partner(mint, oldLead)), r(pools.curvePool),
    maybe(pools.fullPool), maybe(leadNft && (await at.position(leadNft))), maybe(leadNft && (await at.positionNft(leadNft))), r(SYSTEM),
  ]);
}

export async function closeApplication(applicant: Address, mint: Address, number: number, rest?: Address | null) {
  const application = await at.application(mint, number);
  return make("close_application", [
    w(applicant), r(await at.token(mint)), w(application), w(await wallet(application, mint)), maybe(rest, true), r(TOKEN_PROGRAM),
  ]);
}

// ---------------------------------------------------------------- groups

export type Coin = { mint: Address; program: Address };

export async function openGroup(p: {
  starter: Address; number: bigint; copy: Coin; first: Coin; floor: bigint; cap: bigint; seconds: bigint; expires: bigint; sigAt: number;
}) {
  const group = await at.group(p.starter, p.number);
  return make(
    "open_group",
    [
      ws(p.starter), r(await at.settings()), w(group), r(p.copy.mint), r(p.first.mint), w(await wallet(group, p.copy.mint, p.copy.program)),
      w(await wallet(group, p.first.mint, p.first.program)), r(p.copy.program), r(p.first.program), r(ATA_PROGRAM), r(SYSTEM), r(INSTRUCTIONS),
    ],
    u64(p.number), u64(p.floor), u64(p.cap), little(p.seconds, 8), little(p.expires, 8), Uint8Array.of(p.sigAt),
  );
}

export async function joinGroup(owner: Address, group: Address, copy: Coin, amount: bigint) {
  return make(
    "join_group",
    [
      ws(owner), w(group), w(await at.ticket(group, owner)), r(copy.mint), w(await wallet(group, copy.mint, copy.program)),
      w(await wallet(owner, copy.mint, copy.program)), r(copy.program), r(SYSTEM),
    ],
    u64(amount),
  );
}

/** `coin` is the copy before the swap and the first token after it. */
export async function leaveGroup(owner: Address, group: Address, coin: Coin) {
  return make("leave_group", [
    ws(owner), w(group), w(await at.ticket(group, owner)), r(coin.mint), w(await wallet(group, coin.mint, coin.program)),
    w(await wallet(owner, coin.mint, coin.program)), r(coin.program),
  ]);
}

export async function startRun(runner: Address, group: Address, copy: Coin, first: Coin, least: bigint, expires: bigint, sigAt: number) {
  return make(
    "start_run",
    [
      rs(runner), r(await at.settings()), w(group), r(copy.mint), w(await wallet(group, copy.mint, copy.program)),
      r(await wallet(group, first.mint, first.program)), w(await wallet(runner, copy.mint, copy.program)), r(copy.program), r(first.program), r(INSTRUCTIONS),
    ],
    u64(least), little(expires, 8), Uint8Array.of(sigAt),
  );
}

export const finishRun = async (group: Address, first: Coin) =>
  make("finish_run", [w(group), r(await wallet(group, first.mint, first.program)), r(first.program)]);

export async function closeGroup(starter: Address, group: Address, copy: Coin, first: Coin, rest?: { copy?: Address; first?: Address }) {
  return make("close_group", [
    w(starter), w(group), r(copy.mint), r(first.mint), w(await wallet(group, copy.mint, copy.program)), w(await wallet(group, first.mint, first.program)),
    maybe(rest?.copy, true), maybe(rest?.first, true), r(copy.program), r(first.program),
  ]);
}

// ---------------------------------------------------------------- reading accounts

function open(name: string, data: Uint8Array): Reader {
  const want = tag("account", name);
  if (data.length < 8 || want.some((b, i) => data[i] !== b)) throw new Error(`this is not a ${name} account`);
  return new Reader(data, 8);
}
export const accountTag = (name: string) => tag("account", name);

export function readSettings(data: Uint8Array) {
  const f = open("Settings", data);
  return { admin: f.address(), nextAdmin: f.address(), treasury: f.address(), checker: f.address(), curve: f.address(), day: f.i64() };
}

export type TokenAccount = ReturnType<typeof readToken>;
export function readToken(data: Uint8Array) {
  const f = open("Token", data);
  return {
    mint: f.address(), lead: f.address(), lastSeen: f.i64(), launchedAt: f.i64(), namedAt: f.i64(), past: f.u32(), applications: f.u32(),
    leadDue: f.u64(), leadTotal: f.u64(), partnersDue: f.u64(), similar: none(f.address()), key: f.bytes(16),
    bump: f.u8(), name: f.text(), ticker: f.text(), uri: f.text(),
  };
}
const none = (a: Address) => (a === NOBODY ? null : a);

export function readIdea(data: Uint8Array) {
  const f = open("Idea", data);
  return { mint: f.address(), at: f.i64() };
}
export function readPast(data: Uint8Array) {
  const f = open("PastName", data);
  return {
    mint: f.address(), number: f.u32(), from: f.i64(), until: f.i64(), lead: f.address(),
    name: f.text(), ticker: f.text(), uri: f.text(),
  };
}
export type PartnerAccount = ReturnType<typeof readPartner>;
export function readPartner(data: Uint8Array) {
  const f = open("Partner", data);
  return {
    mint: f.address(), wallet: f.address(), poolDue: f.u64(), linkDue: f.u64(), taken: f.u64(), fees: f.u64(), volume: f.u64(),
    trades: f.u32(), since: f.i64(),
  };
}
export type ApplicationAccount = ReturnType<typeof readApplication>;
export function readApplication(data: Uint8Array) {
  const f = open("Application", data);
  return {
    mint: f.address(), number: f.u32(), applicant: f.address(), openedAt: f.i64(), voteEnds: f.i64(), handOverAt: f.i64(),
    outside: f.u64(), yes: f.u64(), no: f.u64(), voters: f.u32(), stage: (["voting", "waiting", "done"] as const)[f.u8()]!, bump: f.u8(), plan: f.text(),
  };
}
export function readVote(data: Uint8Array) {
  const f = open("Vote", data);
  return { application: f.address(), voter: f.address(), amount: f.u64(), yes: f.bool() };
}
export type GroupAccount = ReturnType<typeof readGroup>;
export function readGroup(data: Uint8Array) {
  const f = open("Group", data);
  return {
    copy: f.address(), first: f.address(), starter: f.address(), number: f.u64(), floor: f.u64(), cap: f.u64(), joined: f.u64(),
    received: f.u64(), runsAt: f.i64(), endsAt: f.i64(), people: f.u32(), stage: (["open", "running", "done"] as const)[f.u8()]!,
  };
}
export function readTicket(data: Uint8Array) {
  const f = open("Ticket", data);
  return { group: f.address(), owner: f.address(), amount: f.u64() };
}

// ---------------------------------------------------------------- reading events from a finished transaction

export type Event =
  | { kind: "launched"; mint: Address; lead: Address; similar: Address | null }
  | { kind: "traded"; mint: Address; trader: Address; partner: Address | null; buy: boolean; lamports: bigint; tokens: bigint; fee: bigint; earned: bigint }
  | { kind: "linkFee"; mint: Address; trader: Address; partner: Address | null; fee: bigint; earned: bigint }
  | { kind: "renamed"; mint: Address; number: number }
  | { kind: "leadChanged"; mint: Address; from: Address; to: Address }
  | { kind: "groupMoved"; group: Address; joined: bigint; received: bigint };

/** Only believes a line when our own program wrote it, not another program that prints the same text. */
export function readEvents(logs: readonly string[]): Event[] {
  const out: Event[] = [];
  const stack: string[] = [];
  for (const line of logs) {
    const start = /^Program (\w+) invoke \[\d+\]$/.exec(line);
    if (start) stack.push(start[1]!);
    else if (/^Program \w+ (success|failed)/.test(line)) stack.pop();
    else if (line.startsWith("Program data: ") && stack.at(-1) === ONEFOLD) {
      const event = readEvent(Uint8Array.from(atob(line.slice(14)), (c) => c.charCodeAt(0)));
      if (event) out.push(event);
    }
  }
  return out;
}

function readEvent(data: Uint8Array): Event | null {
  const f = new Reader(data, 8);
  const is = (name: string) => tag("event", name).every((b, i) => data[i] === b);
  if (is("Launched")) return { kind: "launched", mint: f.address(), lead: f.address(), similar: none(f.address()) };
  if (is("Traded"))
    return {
      kind: "traded", mint: f.address(), trader: f.address(), partner: none(f.address()), buy: f.bool(),
      lamports: f.u64(), tokens: f.u64(), fee: f.u64(), earned: f.u64(),
    };
  if (is("LinkFeePaid"))
    return { kind: "linkFee", mint: f.address(), trader: f.address(), partner: none(f.address()), fee: f.u64(), earned: f.u64() };
  if (is("Renamed")) return { kind: "renamed", mint: f.address(), number: f.u32() };
  if (is("LeadChanged")) return { kind: "leadChanged", mint: f.address(), from: f.address(), to: f.address() };
  if (is("GroupMoved")) return { kind: "groupMoved", group: f.address(), joined: f.u64(), received: f.u64() };
  return null;
}
