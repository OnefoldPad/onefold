// What the pages show about tokens: lists, one token, chart, trades, holders, people.
import type { Address } from "@solana/kit";
import site from "../config/site.json" with { type: "json" };
import { WSOL, at } from "../lib/addresses.ts";
import { DAY, RULES } from "../lib/rules.ts";
import type { Card, Checks } from "./check.ts";
import { Kept } from "./fair.ts";
import type { Home, HomeRow } from "./home.ts";
import * as node from "./node.ts";
import type { Shelf, TokenRow } from "./shelf.ts";
import * as sources from "./sources.ts";
import { now, type Store } from "./store.ts";
import { tight } from "./words.ts";
import { Wrong } from "./check.ts";

const QUIET = RULES.quiet.days * DAY;
/** Tokens we launched ourselves to test the program. Their pages work, the lists leave them out. */
const OURS = `mint not in (${site.tests.map((m) => `'${m}'`).join(", ")})`;
/** Tokens on the first page of a list, so that it ends about where the column beside it ends, and in every step after it. */
const FIRST = 10, STEP = 30;
export type Point = [at: number, open: number, high: number, low: number, close: number, volume: number];
const RANGES = {
  "1H": { unit: "minute", step: 1, count: 60, seconds: 60 }, "1D": { unit: "minute", step: 15, count: 96, seconds: 900 },
  "1W": { unit: "hour", step: 1, count: 168, seconds: 3600 }, ALL: { unit: "day", step: 1, count: 1000, seconds: 86_400 },
} as const;
export type Range = keyof typeof RANGES;
/** "All" of a token from yesterday needs finer steps than all of a token that is a year old. */
const whole = (age: number) => (age < 1.5 * DAY ? { unit: "minute", step: 15, count: 200 } : age < 12 * DAY ? { unit: "hour", step: 1, count: 320 } : age < 60 * DAY ? { unit: "hour", step: 4, count: 400 } : RANGES.ALL) as { unit: "minute" | "hour" | "day"; step: number; count: number };
type AppRow = {
  address: string; mint: Address; number: number; applicant: string; opened_at: number; vote_ends: number; hand_over_at: number; outside: string; yes: string; no: string; voters: number; stage: string; plan: string;
};

export class Market {
  store: Store;
  shelf: Shelf;
  home: Home;
  checks: Checks;
  private charts = new Kept<Point[]>(40);
  private pools = new Kept<string | null>(3600);
  private tapes = new Kept<sources.Seen[]>(45);
  private owners = new Kept<{ owner: Address; amount: bigint }[] | null>(180, 300);
  constructor(store: Store, shelf: Shelf, home: Home, checks: Checks) {
    this.store = store;
    this.shelf = shelf;
    this.home = home;
    this.checks = checks;
  }

  private stage(h: HomeRow) {
    const open = this.store.one<AppRow>("select * from application where mint = ? and stage in ('voting', 'waiting') and opened_at > ? order by stage = 'waiting' desc, cast(yes as real) desc limit 1", h.mint, h.last_seen);
    const live = open && (open.stage === "waiting" || open.vote_ends + RULES.vote.settleWithinDays * DAY > now()) ? open : null;
    return { quiet: now() - h.last_seen >= QUIET, open: live };
  }
  /** The short line under a token's name in lists. */
  private brief(t: TokenRow) {
    const h = t.here ? this.home.row(t.mint) : undefined;
    const copies = this.store.one<{ n: number }>("select count(*) as n from token where first = ? and mint <> ? and live = 1", t.mint, t.mint)!.n;
    const first = t.first && t.first !== t.mint ? this.shelf.row(t.first) : null;
    const past = h?.past ? this.store.one<{ name: string }>("select name from past where mint = ? order by number desc limit 1", t.mint)?.name : null;
    const similar = h?.similar ? this.shelf.row(h.similar)?.name : null;
    const s = h && this.stage(h);
    return {
      ...this.checks.card(t), ...(h ? { spark: this.day(t.mint) } : {}), place: h?.place ?? null, copies, copyOf: first ? { mint: first.mint, name: first.name } : null, was: past && past !== t.name ? past : null, similar: similar ?? null,
      quiet: s?.quiet ?? false, vote: s?.open ? { stage: s.open.stage, ends: s.open.stage === "voting" ? s.open.vote_ends : s.open.hand_over_at } : null,
    };
  }

  /** The last 24 hours of a token from here, from its own trades. */
  private day(mint: string): [number, number][] {
    return this.store.all<{ ago: number; price: number }>(
      "select ? - max(at) as ago, cast(sol as real) / cast(tokens as real) as price from trade where mint = ? and at > ? and cast(tokens as integer) >= 1000 group by at / 2400 order by at", now(), mint, now() - DAY).map((r) => [r.ago, r.price]);
  }

  list(q: { show?: string; sort?: string; find?: string; from?: number }) {
    const find = (q.find ?? "").trim().slice(0, 60), from = Math.max(0, Math.min(10_000, Number(q.from) || 0)), size = from ? STEP : FIRST;
    const where = ["live = 1", OURS], values: (string | number)[] = [];
    if (find) {
      if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(find)) where.splice(1, 1, "mint = ?"), values.push(find);
      else {
        const like = `%${find.replace(/^\$/, "").replace(/[%_\\]/g, "\\$&")}%`;
        where.push("(name like ? escape '\\' or ticker like ? escape '\\' or mint in (select mint from past where name like ? escape '\\' or ticker like ? escape '\\'))");
        values.push(like, like, like, like);
      }
    }
    // money itself is not an idea: SOL and stable coins are found by a search, but do not fill the list
    else where.push(`mint <> '${WSOL}' and ' ' || tags || ' ' not like '% stable %'`);
    const old = now() - QUIET;
    // well known and easy to trade, so that a token of one hour never stands among the top ones
    const show = { top: "verified = 1 and liquidity >= 1000000", here: "here = 1", elsewhere: "here = 0", curve: "mint in (select mint from home where place = 'curve')", quiet: `mint in (select mint from home where last_seen < ${old})` }[q.show ?? ""];
    if (show) where.push(show);
    const order = { new: "born_at desc", holders: "holders desc", worth: "worth desc" }[q.sort ?? ""] ?? "trades desc";
    const exact = find ? "lower(ticker) = lower(?) desc, lower(name) = lower(?) desc, " : "";
    const rows = this.store.all<{ mint: Address }>(`select mint from token where ${where.join(" and ")} order by ${exact}${order}, mint limit ${size + 1} offset ?`, ...values, ...(find ? [find.replace(/^\$/, ""), find] : []), from);
    return { tokens: rows.slice(0, size).map((t) => this.brief(this.shelf.row(t.mint)!)), more: rows.length > size, from };
  }
  /** The live ones among the tokens of a wallet. */
  cards = (mints: string[]) => mints.map((m) => this.shelf.row(m)).filter((t): t is TokenRow => Boolean(t?.live)).map((t) => ({ ...this.brief(t), decimals: t.decimals, program: t.program }));
  counts = () => ({
    ...this.store.one<{ all: number; here: number; elsewhere: number }>("select count(*) as \"all\", coalesce(sum(here), 0) as here, coalesce(sum(here = 0), 0) as elsewhere from token where live = 1 and " + OURS)!,
    curve: this.store.one<{ n: number }>(`select count(*) as n from home where place = 'curve' and ${OURS}`)!.n, quiet: this.store.one<{ n: number }>(`select count(*) as n from home where last_seen < ? and ${OURS}`, now() - QUIET)!.n,
    age: now() - (this.store.one<{ at: number }>("select coalesce(max(seen_at), 0) as at from token where live = 1")!.at || now()),
  });

  /** Tokens without an active lead, and votes that are open. */
  quiet() {
    const rows = this.store.all<HomeRow>(`select * from home where ${OURS} and (last_seen < ? or mint in (select mint from application where stage in ('voting', 'waiting'))) order by last_seen limit 100`, now() - QUIET);
    return rows.map((h) => ({ token: this.brief(this.shelf.row(h.mint)!), lead: h.lead, lastSeen: h.last_seen, applications: this.applications(h.mint) })).filter((r) => r.token.quiet || r.token.vote);
  }
  applications = (mint: string) => {
    const h = this.home.row(mint);
    return this.store.all<AppRow>("select * from application where mint = ? order by number desc limit 20", mint).map((a) => ({
      number: a.number, applicant: a.applicant, plan: a.plan, openedAt: a.opened_at, voteEnds: a.vote_ends, countUntil: a.vote_ends + RULES.vote.settleWithinDays * DAY, handOverAt: a.hand_over_at, outside: a.outside,
      yes: a.yes, no: a.no, voters: a.voters, stage: h && h.last_seen >= a.opened_at && a.stage !== "done" ? "stopped" : a.stage,
    }));
  };
  /** Copies whose first token is somewhere else on the list. */
  copies(limit = 60) {
    return this.store.all<TokenRow>("select t.* from token t join token f on f.mint = t.first where t.first is not null and t.first <> t.mint and t.live = 1 and f.live = 1 order by f.here desc, t.holders desc limit ?", limit)
      .map((t) => ({ token: this.brief(t), first: this.checks.card(this.shelf.row(t.first!)!) }));
  }

  /** Learns a token that is not in the index yet, when somebody opens its page. */
  async ensure(mint: string): Promise<TokenRow> {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) throw new Wrong("This is not a token address.", 404);
    let t = this.shelf.row(mint);
    if (!t) {
      const list = await sources.byMints([mint], true, 5_000).catch(() => sources.dexByMints([mint], true)).catch(() => []);
      const found = list.find((m) => m.mint === mint);
      if (!found) throw new Wrong("No public source knows this token.", 404);
      this.shelf.learn([found]);
      t = this.shelf.row(mint);
      if (!t) throw new Wrong(`${found.name} is not live: a live token has at least ${RULES.live.minHolders} holders, liquidity, and trades in the last ${RULES.live.tradedWithinDays} days.`, 410);
      void this.shelf.understand([t.mint], false).then(() => this.shelf.see(t!.mint, false)).then(() => this.shelf.settle(t!.mint)).catch(() => {});
    }
    return t;
  }

  async token(mint: string) {
    const t = await this.ensure(mint), h = this.home.row(t.mint);
    if (h) this.home.watch(t.mint);
    const copies = this.shelf.copiesOf(t.first ?? t.mint).filter((c) => c.mint !== t.mint).map((c) => this.brief(c));
    return {
      ...this.brief(t), live: Boolean(t.live), decimals: t.decimals, program: t.program, about: t.about ?? "", x: t.x, website: t.website, volume: t.volume, seenAt: t.seen_at, pool: t.pool, supply: t.supply, copyList: copies,
      partners: this.partners(t.mint), partnerCount: this.store.one<{ n: number }>("select count(*) as n from partner where mint = ?", t.mint)!.n,
      home: h && {
        lead: h.lead, lastSeen: h.last_seen, launchedAt: h.launched_at, leadSince: h.lead_since, leadBefore: this.store.one<{ data: string }>("select data from moment where mint = ? and kind = 'lead' order by at desc limit 1", t.mint) ? true : false,
        place: h.place, pool: h.pool, progress: h.progress, reserve: h.reserve, threshold: h.threshold, price: h.price, leadNft: h.lead_nft, projectNft: h.project_nft, leadDue: h.lead_due, leadTotal: h.lead_total,
        applicationCount: h.applications, past: h.past, uri: h.uri, picture: this.home.words(h.uri).image, similar: h.similar ? (this.shelf.row(h.similar) ? this.checks.card(this.shelf.row(h.similar)!) : null) : null,
        names: this.store.all<{ number: number; from_at: number; until_at: number; name: string; ticker: string; uri: string }>("select * from past where mint = ? order by number desc", t.mint)
          .map((p) => ({ name: p.name, ticker: p.ticker, picture: this.home.words(p.uri).image, from: p.from_at, until: p.until_at })),
        namedAt: h.named_at, applications: this.applications(t.mint),
      },
    };
  }
  /** Rule 5: ranked by the fees that others paid. The page shows what the partner earned, not the fee. */
  partners(mint: string, limit = 10) {
    return this.store.all<{ wallet: string; earned: string; traders: number }>(
      `select p.wallet, cast(cast(p.pool_due as integer) + cast(p.link_due as integer) + cast(p.taken as integer) as text) as earned,
       (select count(distinct who) from trade where partner = p.wallet and mint = p.mint) as traders from partner p where p.mint = ? order by cast(p.fees as integer) desc, p.since limit ?`, mint, limit);
  }

  private async deepest(t: TokenRow): Promise<string> {
    // the chart's source allows few questions, so another one says which pool is the deepest
    const { value } = await this.pools.get(t.mint, async () => (await sources.dexByMints([t.mint], true).catch(() => [])).find((m) => m.mint === t.mint)?.pool || sources.geckoPool(t.mint));
    if (!value) throw new Wrong("There is no chart for this token yet.", 404);
    return value;
  }
  /** Two sources know old prices. When the first has nothing or does not answer, the second is asked. */
  private async candles(t: TokenRow, r: { unit: "minute" | "hour" | "day"; step: number; count: number }): Promise<Point[]> {
    const first = await sources.jupiterCandles(t.mint, r.unit, r.step, r.count).catch(() => []);
    return first.length > 1 ? first : sources.geckoCandles(await this.deepest(t), t.mint, r.unit, r.step, r.count);
  }
  async chart(mint: string, range: Range): Promise<{ points: Point[]; unit: "SOL" | "USD"; at: number; from: string }> {
    const r = RANGES[range] ?? RANGES["1D"], t = await this.ensure(mint);
    if (t.here) {
      const start = range === "ALL" ? 0 : now() - r.seconds * r.count;
      // one row per step, straight from our own trades
      const step = range === "ALL" ? Math.max(3600, Math.ceil((now() - t.born_at) / 200 / 3600) * 3600) : r.seconds;
      const rows = this.store.all<{ slot: number; price: number; sol: number }>(
        "select at / cast(? as integer) as slot, cast(sol as real) / cast(tokens as real) / 1000.0 as price, cast(sol as real) / 1e9 as sol from trade where mint = ? and at >= ? and cast(tokens as integer) >= 1000 order by at, trade.slot, signature, n", step, mint, start);
      const points: Point[] = [];
      for (const x of rows) {
        const last = points.at(-1), time = x.slot * step;
        if (last?.[0] === time) (last[2] = Math.max(last[2], x.price)), (last[3] = Math.min(last[3], x.price)), (last[4] = x.price), (last[5] += x.sol);
        else points.push([time, last?.[4] ?? x.price, Math.max(last?.[4] ?? x.price, x.price), Math.min(last?.[4] ?? x.price, x.price), x.price, x.sol]);
      }
      return { points, unit: "SOL", at: now(), from: "Onefold" };
    }
    try {
      const { value, at: when } = await this.charts.get(`${mint}${range}`, () => this.candles(t, range === "ALL" ? whole(now() - t.born_at) : r), range === "1H" ? 60 : 180);
      return { points: value, unit: "USD", at: Math.floor(when / 1000), from: "public sources" };
    } catch (e) {
      // for one day there are the prices that the index has seen itself
      const own = range === "1D" && t.spark ? (JSON.parse(t.spark) as [number, number][]) : [];
      if (own.length < 3) throw e;
      return { points: own.map(([when, p]) => [when, p, p, p, p, 0] as Point), unit: "USD", at: own.at(-1)![0], from: "Onefold" };
    }
  }
  async trades(mint: string) {
    const t = await this.ensure(mint);
    if (t.here)
      return this.store.all<{ signature: string; at: number; who: string; buy: number; sol: string; tokens: string }>("select signature, at, who, buy, sol, tokens from trade where mint = ? order by at desc, slot desc, signature limit 60", mint)
        .map((r) => ({ signature: r.signature, at: r.at, who: r.who, buy: Boolean(r.buy), sol: Number(r.sol) / 1e9, tokens: Number(r.tokens) / 10 ** t.decimals }));
    return (await this.tapes.get(mint, async () => sources.geckoTrades(await this.deepest(t), mint, WSOL))).value;
  }
  async holders(mint: string) {
    const t = await this.ensure(mint);
    // a list of a hundred thousand wallets is too much to ask a free node for
    if ((t.holders ?? 0) > 25_000) return { count: t.holders, list: null };
    const { value } = await this.owners.get(mint, () => node.holders(t.mint, t.program), t.here ? 30 : 300);
    if (!value) return { count: t.holders, list: null };
    const h = this.home.row(mint);
    const pool = new Set<string>([t.pool, ...(h ? [await at.curveAuthority(), await at.fullAuthority()] : [])]);
    const apps = new Set(this.store.all<{ address: string }>("select address from application where mint = ?", mint).map((a) => a.address));
    const people = value.filter((o) => !pool.has(o.owner) && !apps.has(o.owner)), supply = value.reduce((s, o) => s + o.amount, 0n);
    if (h && people.length !== t.holders) this.store.run("update token set holders = ? where mint = ?", people.length, mint);
    const partner = new Set(this.store.all<{ wallet: string }>("select wallet from partner where mint = ?", mint).map((p) => p.wallet));
    const early = this.store.one<{ who: string }>("select who from trade where mint = ? and buy = 1 order by at, slot limit 1", mint)?.who;
    const parties = new Set(this.store.all<{ address: string }>("select address from party where copy = ? or first = ?", mint, mint).map((g) => g.address));
    const what = (o: string) => (parties.has(o) ? "a group" : o === h?.lead ? "the lead" : partner.has(o) ? "partner" : o === early ? "first buyer" : "");
    return {
      count: t.here ? people.length : (t.holders ?? people.length), list: people.slice(0, 10).map((o) => ({ owner: o.owner, share: supply ? Number((o.amount * 100_000n) / supply) / 1000 : 0, what: what(o.owner) })),
    };
  }

  /** Everything about one wallet that the pages need, except its balances, which the browser reads itself. */
  person(wallet: string) {
    const s = this.store;
    const partner = s.all<{ mint: string; pool_due: string; link_due: string; taken: string; since: number; trades: number; traders: number; fees: string }>(
      "select p.*, (select count(distinct who) from trade where partner = p.wallet and mint = p.mint) as traders from partner p where wallet = ? order by cast(fees as integer) desc, since desc", wallet)
      .flatMap((p) => {
        const t = this.shelf.row(p.mint);
        const above = s.one<{ n: number }>("select count(*) as n from partner where mint = ? and cast(fees as integer) > ?", p.mint, BigInt(p.fees))!.n;
        return [{ mint: p.mint, token: t ? this.brief(t) : null, poolDue: p.pool_due, linkDue: p.link_due, taken: p.taken, since: p.since, trades: p.trades, traders: p.traders, rank: p.trades ? above + 1 : null, of: s.one<{ n: number }>("select count(*) as n from partner where mint = ?", p.mint)!.n }];
      });
    const leads = s.all<HomeRow>("select * from home where lead = ? order by launched_at desc", wallet).map((h) => ({ token: this.brief(this.shelf.row(h.mint)!), leadDue: h.lead_due, leadTotal: h.lead_total, lastSeen: h.last_seen, place: h.place }));
    const votes = s.all<{ application: string; amount: string; yes: number }>("select * from vote where voter = ?", wallet).flatMap((v) => {
      const a = s.one<AppRow>("select * from application where address = ?", v.application);
      return a ? [{ token: this.brief(this.shelf.row(a.mint)!), number: a.number, amount: v.amount, yes: Boolean(v.yes), stage: this.applications(a.mint).find((x) => x.number === a.number)?.stage ?? a.stage, voteEnds: a.vote_ends, handOverAt: a.hand_over_at }] : [];
    });
    const groups = s.all<{ party: string; amount: string }>("select * from ticket where owner = ?", wallet).flatMap((g) => {
      const p = this.group(g.party);
      return p ? [{ ...p, mine: g.amount }] : [];
    });
    const acts = [
      ...s.all<{ signature: string; at: number; mint: string; buy: number; sol: string }>("select signature, at, mint, buy, sol from trade where who = ? order by at desc limit 30", wallet).map((r) => ({ kind: r.buy ? "buy" : "sell", signature: r.signature, at: r.at, mint: r.mint as string | null, sol: r.sol as string | null })),
      ...s.all<{ signature: string; at: number; kind: string; mint: string | null; data: string }>("select * from moment where who = ? and kind <> 'lead' order by at desc limit 30", wallet).map((r) => {
        const party = (JSON.parse(r.data) as { party?: string }).party;
        return { kind: r.kind, signature: r.signature, at: r.at, mint: r.mint ?? (party ? (s.one<{ copy: string }>("select copy from party where address = ?", party)?.copy ?? null) : null), sol: null };
      }),
    ].sort((a, b) => b.at - a.at).slice(0, 30).map((a) => ({ ...a, name: a.mint ? (this.shelf.row(a.mint)?.name ?? null) : null }));
    // The newest trades that came through this wallet's links. No amounts beside them, so nobody can work out a share.
    const feed = s.all<{ at: number; mint: string; who: string; buy: number }>("select at, mint, who, buy from trade where partner = ? order by at desc limit 20", wallet).map((r) => ({ ...r, buy: Boolean(r.buy), name: this.shelf.row(r.mint)?.name ?? "" }));
    const days = s.all<{ day: number; earned: number }>("select at / 86400 as day, sum(cast(earned as integer)) as earned from trade where partner = ? and at > ? group by day order by day", wallet, now() - 30 * DAY).map((d) => [d.day * DAY, String(d.earned)]);
    return { partner, leads, votes, groups, acts, feed, days, traders: s.one<{ n: number }>("select count(distinct who) as n from trade where partner = ?", wallet)!.n };
  }
  /** All partners, by the fees other wallets paid through their links. */
  ranking(limit = 20) {
    return this.store.all<{ wallet: string; earned: string; tokens: number; traders: number }>(
      `select wallet, cast(sum(cast(pool_due as integer) + cast(link_due as integer) + cast(taken as integer)) as text) as earned, count(*) as tokens,
       (select count(distinct who) from trade t where t.partner = p.wallet) as traders from partner p where ${OURS} group by wallet having sum(cast(fees as integer)) > 0 order by sum(cast(fees as integer)) desc limit ?`, limit);
  }

  group(address: string) {
    const p = this.store.one<{ address: string; copy: string; first: string; starter: string; number: string; floor: string; cap: string; joined: string; received: string; runs_at: number; ends_at: number; people: number; stage: string }>(
      "select * from party where address = ?", address);
    if (!p) return null;
    const card = (m: string): Card | null => { const t = this.shelf.row(m); return t ? this.checks.card(t) : null; };
    return { address: p.address, copy: card(p.copy), first: card(p.first), starter: p.starter, floor: p.floor, cap: p.cap, joined: p.joined, received: p.received, runsAt: p.runs_at, endsAt: p.ends_at, people: p.people, stage: p.stage };
  }
  groups(copy?: string) {
    const rows = this.store.all<{ address: string }>(`select address from party where stage <> 'done' and ends_at > ? ${copy ? "and copy = ?" : ""} order by runs_at limit 50`, now(), ...(copy ? [copy] : []));
    return rows.map((r) => this.group(r.address)!).filter((g) => g.copy && g.first);
  }
  search = (word: string) => this.store.all<TokenRow>("select * from token where live = 1").filter((t) => tight(t.name) === tight(word)).map((t) => this.checks.card(t));
}
