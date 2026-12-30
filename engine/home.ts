// Everything that happens in Onefold's own program: tokens, partners, votes, groups and trades, read from finished transactions.
import type { Address } from "@solana/kit";
import { CURVE, FULL, ONEFOLD, TOKEN_2022, TOKEN_PROGRAM, WSOL, at } from "../lib/addresses.ts";
import { FULL_CONFIG, priceOf, readCurvePool, readFullPool } from "../lib/curve.ts";
import * as one from "../lib/onefold.ts";
import { NETWORK, RULES } from "../lib/rules.ts";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8 } from "../lib/bytes.ts";
import * as node from "./node.ts";
import { now, type Store } from "./store.ts";
import type { Shelf } from "./shelf.ts";

const tagOf = (data: Uint8Array) => Buffer.from(data.slice(0, 8)).toString("hex");
const KINDS = new Map(["Token", "Idea", "PastName", "Partner", "Application", "Vote", "Group", "Ticket", "Settings"].map((k) => [tagOf(one.accountTag(k)), k] as const));
const CALLS = new Map(
  ["launch", "rename", "join", "trade", "link_fee", "take_lead", "take_partner", "take_link", "still_here", "apply", "vote", "take_back", "count", "hand_over", "open_group", "join_group",
    "leave_group", "start_run", "close_group", "close_application"].map((n) => [tagOf(sha256(utf8(`global:${n}`))), n] as const),
);
const from58 = (s: string): Uint8Array => {
  let v = 0n;
  for (const c of s) v = v * 58n + BigInt("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(c));
  const zeros = /^1*/.exec(s)![0].length;
  let hex = v ? v.toString(16) : "";
  if (hex.length % 2) hex = "0" + hex;
  return new Uint8Array([...new Uint8Array(zeros), ...Buffer.from(hex, "hex")]);
};
export type HomeRow = {
  mint: Address; lead: Address; last_seen: number; launched_at: number; named_at: number; past: number; applications: number; lead_due: string; lead_total: string; partners_due: string;
  similar: Address | null; key: string; name: string; ticker: string; uri: string; pool: Address; place: "curve" | "full"; progress: number; reserve: string; price: string; threshold: string;
  lead_nft: Address | null; project_nft: Address | null; cursor: string | null; checked_at: number; lead_since: number;
};

export class Home {
  store: Store;
  shelf: Shelf;
  /** SOL in dollars, from the index. */
  solUsd = 0;
  freshAt = 0;
  private stopped = false;
  private timers = new Set<NodeJS.Timeout>();
  private watched = new Map<string, number>();
  private tokenOf = new Map<Address, Address>();
  private listeners = new Set<(mint: string, what: object) => void>();
  constructor(store: Store, shelf: Shelf) {
    this.store = store;
    this.shelf = shelf;
  }
  row = (mint: string) => this.store.one<HomeRow>("select * from home where mint = ?", mint);
  /** Told about every new trade and change. */
  listen(f: (mint: string, what: object) => void) {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  }
  private tell(mint: string, what: object) {
    for (const f of this.listeners) f(mint, what);
  }
  /** Somebody is looking at this token, so it is read more often. */
  watch = (mint: string) => void this.watched.set(mint, Date.now());

  // ---------------------------------------------------------------- accounts

  /** Writes one account of the program into the database. */
  private async keep(address: Address, data: Uint8Array) {
    const kind = KINDS.get(tagOf(data)), s = this.store, t = (v: bigint) => String(v), n = Number;
    if (kind === "Token") {
      const a = one.readToken(data), old = this.row(a.mint);
      this.tokenOf.set(address, a.mint);
      s.put("home", ["mint"], {
        mint: a.mint, lead: a.lead, last_seen: n(a.lastSeen), launched_at: n(a.launchedAt), named_at: n(a.namedAt), past: a.past, applications: a.applications, lead_due: t(a.leadDue), lead_total: t(a.leadTotal),
        partners_due: t(a.partnersDue), similar: a.similar, key: Buffer.from(a.key).toString("hex"), name: a.name, ticker: a.ticker, uri: a.uri,
        pool: old?.pool ?? (await at.curvePool(NETWORK.curve as Address, a.mint)), place: old?.place ?? "curve",
        lead_since: !old ? n(a.launchedAt) : old.lead === a.lead ? old.lead_since || n(a.launchedAt) : now(),
      });
      if (!old || old.uri !== a.uri) await this.named(a.mint);
    } else if (kind === "PastName") {
      const a = one.readPast(data);
      s.put("past", ["mint", "number"], { mint: a.mint, number: a.number, from_at: n(a.from), until_at: n(a.until), lead: a.lead, name: a.name, ticker: a.ticker, uri: a.uri });
    } else if (kind === "Partner") {
      const a = one.readPartner(data);
      s.put("partner", ["mint", "wallet"], {
        mint: a.mint, wallet: a.wallet, pool_due: t(a.poolDue), link_due: t(a.linkDue), taken: t(a.taken), fees: t(a.fees), volume: t(a.volume), trades: a.trades, since: n(a.since),
      });
    } else if (kind === "Application") {
      const a = one.readApplication(data);
      s.put("application", ["address"], {
        address, mint: a.mint, number: a.number, applicant: a.applicant, opened_at: n(a.openedAt), vote_ends: n(a.voteEnds), hand_over_at: n(a.handOverAt), outside: t(a.outside), yes: t(a.yes), no: t(a.no),
        voters: a.voters, stage: a.stage, plan: a.plan,
      });
    } else if (kind === "Vote") {
      const a = one.readVote(data);
      s.put("vote", ["application", "voter"], { application: a.application, voter: a.voter, amount: t(a.amount), yes: a.yes ? 1 : 0 });
    } else if (kind === "Group") {
      const a = one.readGroup(data);
      s.put("party", ["address"], {
        address, copy: a.copy, first: a.first, starter: a.starter, number: t(a.number), floor: t(a.floor), cap: t(a.cap), joined: t(a.joined), received: t(a.received), runs_at: n(a.runsAt), ends_at: n(a.endsAt),
        people: a.people, stage: a.stage,
      });
    } else if (kind === "Ticket") {
      const a = one.readTicket(data);
      s.put("ticket", ["party", "owner"], { party: a.group, owner: a.owner, amount: t(a.amount) });
    }
  }

  /** Reads the whole program. Entries that are gone on chain are removed here too. */
  async sync() {
    const all = await node.programAccounts();
    for (const a of all) await this.keep(a.address, a.data);
    const alive = new Set(all.map((a) => a.address));
    const s = this.store;
    for (const { address } of s.all<{ address: Address }>("select address from application")) if (!alive.has(address)) s.run("delete from application where address = ?", address);
    for (const { address } of s.all<{ address: Address }>("select address from party")) if (!alive.has(address)) s.run("delete from party where address = ?", address);
    for (const v of s.all<{ application: Address; voter: Address }>("select application, voter from vote"))
      if (!alive.has(await at.vote(v.application, v.voter))) s.run("delete from vote where application = ? and voter = ?", v.application, v.voter);
    for (const v of s.all<{ party: Address; owner: Address }>("select party, owner from ticket"))
      if (!alive.has(await at.ticket(v.party, v.owner))) s.run("delete from ticket where party = ? and owner = ?", v.party, v.owner);
    this.freshAt = now();
  }

  /** A token got its name, or a new one: put it on the shelf with the picture and the words that belong to it. */
  private async named(mint: Address) {
    const h = this.row(mint)!;
    const words = this.words(h.uri);
    this.store.run(
      `insert into token (mint, name, ticker, icon, program, about, x, website, here, born_at, traded_at, seen_at, live, supply) values (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 1, ?)
       on conflict (mint) do update set name = excluded.name, ticker = excluded.ticker, icon = excluded.icon, about = excluded.about, x = excluded.x, website = excluded.website, here = 1,
       born_at = excluded.born_at, look = null, grey = null, sense = null, picture_state = 0, first = null`,
      mint, h.name, h.ticker, words.image, TOKEN_PROGRAM, words.about, words.x, words.website, h.launched_at, h.launched_at, now(), RULES.launch.supply,
    );
    this.shelf.refresh(mint);
    void this.shelf.understand([mint], false).then(() => this.shelf.see(mint, false)).then(() => this.shelf.settle(mint)).catch(() => {});
  }
  /** What belongs to a name: only files that Onefold itself keeps are believed. */
  words(uri: string): { image: string; about: string; x: string; website: string } {
    const id = /\/m\/([\w-]{20,30})$/.exec(uri)?.[1];
    const file = id && this.store.one<{ data: Uint8Array; type: string }>("select data, type from file where id = ?", id);
    if (!file || file.type !== "application/json") return { image: "", about: "", x: "", website: "" };
    const j = JSON.parse(Buffer.from(file.data).toString()) as { image?: string; description?: string; extensions?: { twitter?: string; website?: string } };
    const image = /\/m\/([\w-]{20,30})$/.exec(j.image ?? "")?.[1];
    return { image: image ? `/m/${image}` : "", about: j.description ?? "", x: j.extensions?.twitter ?? "", website: j.extensions?.website ?? "" };
  }

  // ---------------------------------------------------------------- transactions

  /** Takes in one finished transaction. Taking in the same one twice changes nothing. */
  async absorb(signature: string, tx: node.Tx): Promise<void> {
    if (!tx.meta || tx.meta.err || /^1+$/.test(signature)) return;
    const keys = [...tx.transaction.message.accountKeys, ...(tx.meta.loadedAddresses?.writable ?? []), ...(tx.meta.loadedAddresses?.readonly ?? [])];
    const when = tx.blockTime ?? now(), payer = keys[0]!;
    const events = one.readEvents(tx.meta.logMessages ?? []);
    const balance = (list: node.Tx["meta"] extends infer M ? NonNullable<NonNullable<M>["preTokenBalances" & keyof M]> : never, i: number) =>
      BigInt((list as { accountIndex: number; uiTokenAmount: { amount: string } }[]).find((b) => b.accountIndex === i)?.uiTokenAmount.amount ?? 0);
    const pre = tx.meta.preTokenBalances ?? [], post = tx.meta.postTokenBalances ?? [];
    const change = (address: Address) => {
      const i = keys.indexOf(address);
      return i < 0 ? 0n : balance(post as never, i) - balance(pre as never, i);
    };
    let n = 0;
    const touched = new Set<string>();
    const add = (t: { mint: string; who: string; buy: boolean; sol: bigint; tokens: bigint; fee: bigint; partner: string | null; earned: bigint }) => {
      const r = this.store.run(
        "insert into trade (mint, signature, n, slot, at, who, buy, sol, tokens, fee, partner, earned) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing",
        t.mint, signature, n++, tx.slot, when, t.who, t.buy ? 1 : 0, String(t.sol), String(t.tokens), String(t.fee), t.partner, String(t.earned),
      );
      if (r.changes) touched.add(t.mint), this.tell(t.mint, { trade: { signature, at: when, who: t.who, buy: t.buy, sol: String(t.sol), tokens: String(t.tokens) } });
    };
    const ours = new Set<string>();
    for (const e of events) {
      if (e.kind === "traded") {
        ours.add(e.mint);
        add({ mint: e.mint, who: e.trader, buy: e.buy, sol: e.lamports, tokens: e.tokens, fee: e.fee, partner: e.partner, earned: e.earned });
      } else if (e.kind === "linkFee") {
        // the swap itself happened elsewhere; the trader's own balance shows what was traded
        const mine = (list: typeof pre) => list.filter((b) => b.mint === e.mint && b.owner === e.trader).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
        const moved = mine(post) - mine(pre);
        add({
          mint: e.mint, who: e.trader, buy: moved >= 0n, sol: (e.fee * 10_000n) / BigInt(RULES.fees.linkFeeBps), tokens: moved < 0n ? -moved : moved, fee: e.fee, partner: e.partner, earned: e.earned,
        });
      }
    }
    // Trades that went straight to the pool, without our program.
    for (const h of this.store.all<HomeRow>(`select * from home where pool in (${keys.map(() => "?").join(", ")})`, ...keys)) {
      if (ours.has(h.mint)) continue;
      const vault = h.place === "curve" ? at.curveVault : at.fullVault;
      const tokens = change(await vault(h.mint, h.pool)), sol = change(await vault(WSOL, h.pool));
      if ((tokens < 0n && sol > 0n) || (tokens > 0n && sol < 0n)) {
        const buy = tokens < 0n;
        add({ mint: h.mint, who: payer, buy, sol: buy ? sol : -sol, tokens: buy ? -tokens : tokens, fee: 0n, partner: null, earned: 0n });
      }
    }
    // What people did, for their activity list.
    tx.transaction.message.instructions.forEach((ix, i) => {
      if (keys[ix.programIdIndex] !== ONEFOLD) return;
      const data = from58(ix.data), name = CALLS.get(tagOf(data));
      if (!name || name === "trade" || name === "link_fee") return;
      const list = ix.accounts.map((a) => keys[a]!);
      const mint = list.map((a) => this.tokenOf.get(a)).find(Boolean) ?? (name === "join" ? list[1] : name === "launch" ? list[4] : null) ?? null;
      const party = ["open_group", "join_group", "leave_group", "start_run", "close_group"].includes(name) ? list.find((a) => this.store.one("select 1 as x from party where address = ?", a)) : undefined;
      const who = name === "hand_over" ? payer : list[0]!;
      this.store.put("moment", ["signature", "n"], { signature, n: i, at: when, kind: name, mint, who, data: JSON.stringify(party ? { party } : {}) });
    });
    for (const e of events)
      if (e.kind === "leadChanged") {
        this.store.put("moment", ["signature", "n"], { signature, n: 100, at: when, kind: "lead", mint: e.mint, who: e.to, data: JSON.stringify({ from: e.from }) });
        this.store.run("update home set lead_since = ? where mint = ?", when, e.mint);
      }
    for (const mint of touched) this.tell(mint, { changed: true });
  }

  /** Fetches transactions, oldest first, and then reads every account of ours that they touched. */
  private async take(list: node.Signature[]) {
    const mine = new Set<Address>();
    for (const { signature } of list.filter((s) => !s.err).reverse()) {
      const tx = await node.transaction(signature);
      if (!tx) continue;
      const m = tx.transaction.message;
      if (m.accountKeys.includes(ONEFOLD) || tx.meta?.loadedAddresses?.readonly.includes(ONEFOLD))
        for (const a of [...m.accountKeys, ...(tx.meta?.loadedAddresses?.writable ?? [])]) mine.add(a);
      await this.update([...mine]);
      mine.clear();
      await this.absorb(signature, tx);
    }
  }
  private async update(list: Address[]) {
    if (!list.length) return;
    const found = await node.accounts(list, true);
    for (const [i, a] of found.entries()) if (a?.owner === ONEFOLD) await this.keep(list[i]!, a.data);
    // votes and tickets that were taken out disappear on chain
    for (const [i, a] of found.entries())
      if (!a) {
        const address = list[i]!;
        this.store.run("delete from application where address = ?", address);
        this.store.run("delete from party where address = ?", address);
        for (const v of this.store.all<{ application: Address; voter: Address }>("select application, voter from vote where voter in (select value from json_each(?))", JSON.stringify(list)))
          if ((await at.vote(v.application, v.voter)) === address) this.store.run("delete from vote where application = ? and voter = ?", v.application, v.voter);
        for (const v of this.store.all<{ party: Address; owner: Address }>("select party, owner from ticket where owner in (select value from json_each(?))", JSON.stringify(list)))
          if ((await at.ticket(v.party, v.owner)) === address) this.store.run("delete from ticket where party = ? and owner = ?", v.party, v.owner);
      }
  }
  /** Everything new in our program since the last look. */
  async follow() {
    const list = await node.signatures(ONEFOLD, this.store.note("cursor") ?? null);
    await this.take(list);
    if (list[0]) this.store.setNote("cursor", list[0].signature);
    this.freshAt = now();
  }
  /** Somebody just sent this transaction from the website. */
  async seen(signature: string) {
    for (let i = 0; i < 12; i++) {
      const [s] = (await node.call<{ value: ({ confirmationStatus: string; err: unknown } | null)[] }>("getSignatureStatuses", [[signature]], { urgent: true })).value;
      if (s && s.confirmationStatus !== "processed") {
        if (!s.err) await this.take([{ signature, slot: 0, err: null, blockTime: null }]);
        return !s.err;
      }
      await new Promise((r) => setTimeout(r, 700));
    }
    return false;
  }

  /** Reads the pool of a token: price, place, how full the curve is, and trades that went around our program. */
  async pool(mint: Address) {
    const h = this.row(mint)!;
    const curveAddress = await at.curvePool(NETWORK.curve as Address, mint);
    const fullAddress = await at.fullPool(FULL_CONFIG, mint);
    const [c, f, config] = await node.accounts([curveAddress, fullAddress, NETWORK.curve as Address]);
    if (!c || c.owner !== CURVE) return;
    const curve = readCurvePool(c.data);
    const full = f?.owner === FULL && curve.progress === 3 ? readFullPool(f.data) : null;
    const { readCurveConfig } = await import("../lib/curve.ts");
    const threshold = config ? BigInt(readCurveConfig(config.data).migrationQuoteThreshold) : 0n;
    const { reserve, price } = full ? { reserve: (full.liquidity * (full.sqrtPrice - full.sqrtMin)) >> 128n, price: priceOf(full.sqrtPrice) } : { reserve: curve.quoteReserve, price: priceOf(curve.sqrtPrice) };
    this.store.run("update home set place = ?, pool = ?, progress = ?, reserve = ?, price = ?, threshold = ?, checked_at = ? where mint = ?",
      full ? "full" : "curve", full ? fullAddress : curveAddress, curve.progress, String(reserve), String(price), String(threshold), now(), mint);
    if (full && !h.lead_nft) await this.positions(mint);
    const list = await node.signatures(full ? fullAddress : curveAddress, h.place === (full ? "full" : "curve") ? h.cursor : null, 3000);
    const known = new Set(this.store.all<{ signature: string }>("select distinct signature from trade where mint = ? order by at desc limit 3000", mint).map((r) => r.signature));
    await this.take(list.filter((s) => !known.has(s.signature)));
    if (list[0]) this.store.run("update home set cursor = ? where mint = ?", list[0].signature, mint);
    this.market(mint);
  }
  /** Finds the two positions in the full pool: the lead's and the project's. */
  private async positions(mint: Address) {
    const [token, fees] = [await at.token(mint), await at.fees()];
    const find = async (owner: Address) => {
      const r = await node.call<{ value: { account: { data: [string, string] } }[] }>("getTokenAccountsByOwner", [owner, { programId: TOKEN_2022 }, { encoding: "base64", commitment: "confirmed" }], { urgent: true });
      const { bytesAddress } = await import("../lib/bytes.ts");
      return r.value.map((a) => bytesAddress(new Uint8Array(Buffer.from(a.account.data[0], "base64")).slice(0, 32)));
    };
    const pool = await at.fullPool(FULL_CONFIG, mint);
    const right = async (nfts: Address[]) => {
      const places = await Promise.all(nfts.map((n) => at.position(n)));
      const found = await node.accounts(places, true);
      const { readPosition } = await import("../lib/curve.ts");
      let best: { nft: Address; locked: bigint } | null = null;
      found.forEach((a, i) => {
        if (a?.owner !== FULL) return;
        const p = readPosition(a.data);
        if (p.pool === pool && (!best || p.locked > best.locked)) best = { nft: nfts[i]!, locked: p.locked };
      });
      return (best as { nft: Address } | null)?.nft ?? null;
    };
    this.store.run("update home set lead_nft = ?, project_nft = ? where mint = ?", await right(await find(token)), await right(await find(fees)), mint);
  }
  /** The numbers of a home token come from its own trades until the public sources know it. */
  market(mint: Address) {
    const h = this.row(mint);
    if (!h) return;
    const day = now() - 86_400, usd = this.solUsd;
    const s = this.store.one<{ n: number; sol: number; last: number }>("select count(*) as n, sum(cast(sol as real)) as sol, max(at) as last from trade where mint = ? and at > ?", mint, day)!;
    const price = Number(h.price);
    // lamports for one whole token, a day ago or at the first trade
    const then = (sql: string, ...v: (string | number)[]) =>
      this.store.one<{ p: number }>(`select cast(sol as real) / cast(tokens as real) * 1000000.0 as p from trade where mint = ? and tokens <> '0' ${sql} limit 1`, mint, ...v)?.p;
    const before = then("and at <= ? order by at desc, slot desc, n desc", day) ?? then("order by at, slot, n") ?? price;
    this.store.run(
      "update token set price_usd = ?, liquidity = ?, trades = ?, volume = ?, change = ?, worth = ?, traded_at = max(traded_at, ?), pool = ? where mint = ?",
      (price / 1e9) * usd, (Number(h.reserve) / 1e9) * 2 * usd, s.n, ((s.sol ?? 0) / 1e9) * usd, before ? (price / before - 1) * 100 : 0, (price / 1e9) * usd * RULES.launch.supply, s.last ?? 0, h.pool, mint,
    );
    this.shelf.refresh(mint);
  }

  // ---------------------------------------------------------------- running

  private every(seconds: number, work: () => Promise<unknown>) {
    let last: NodeJS.Timeout;
    const go = async () => {
      this.timers.delete(last);
      try { await work(); } catch { /* the node writes down what is wrong; the next round tries again */ }
      if (!this.stopped) this.timers.add((last = setTimeout(go, seconds * 1000)));
    };
    this.timers.add((last = setTimeout(go, 10)));
  }
  start() {
    let synced = 0;
    this.every(2, async () => {
      if (Date.now() - synced > 600_000) {
        await this.sync();
        synced = Date.now();
      }
      await this.follow();
    });
    // Pools: those that somebody looks at first, then the ones we have not read for the longest time.
    this.every(1, async () => {
      for (const [m, t] of this.watched) if (Date.now() - t > 60_000) this.watched.delete(m);
      const hot = [...this.watched.keys()].map((m) => this.row(m)).filter((h): h is HomeRow => Boolean(h && now() - h.checked_at >= 4)).sort((a, b) => a.checked_at - b.checked_at)[0];
      const next = hot ?? this.store.one<HomeRow>("select * from home where checked_at < ? order by checked_at limit 1", now() - 30);
      if (next) await this.pool(next.mint);
    });
    this.every(60, async () => {
      this.solUsd = this.shelf.row(WSOL)?.price_usd || this.solUsd;
    });
  }
  stop() {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}
