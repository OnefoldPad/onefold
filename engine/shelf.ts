// The live tokens in memory, ready to be compared in a few milliseconds, and the work that keeps them fresh.
import type { Address } from "@solana/kit";
import { RULES } from "../lib/rules.ts";
import type { Brain } from "./brain.ts";
import { Store, blob, now, vector } from "./store.ts";
import { asHttps, download } from "./net.ts";
import { MOST_BYTES } from "./picture.ts";
import { compare, known, LIMITS, lookScore, pictures, type Finding, type Idea, type Known } from "./compare.ts";
import * as sources from "./sources.ts";
import type { Market } from "./sources.ts";
import { tight, tightTicker } from "./words.ts";

const DAY = 86_400;
/** From this score on a picture counts as nude and is not shown or launched. */
export const NUDE = 0.8;
export type TokenRow = {
  mint: Address; name: string; ticker: string; icon: string; decimals: number; program: Address; holders: number | null; liquidity: number; trades: number; volume: number;
  price_usd: number; change: number; worth: number; born_at: number; traded_at: number; seen_at: number; x: string; website: string; verified: number; tags: string; pool: string; supply: number;
  live: number; here: number; about: string | null; first: string | null; look: Uint8Array | null; picture_state: number; picture_at: number; sense: Uint8Array | null; spark: string | null; grey: Uint8Array | null;
};

/** Rule 1. Without a holder count, many trades have to speak for it. */
export function isLive(t: { holders: number | null; liquidity: number; trades: number; tradedAt: number }, at = now()): boolean {
  if (t.liquidity < RULES.live.minLiquidityUsd || at - t.tradedAt > RULES.live.tradedWithinDays * DAY) return false;
  return t.holders === null ? t.trades >= 100 : t.holders >= RULES.live.minHolders;
}

export class Shelf {
  store: Store;
  brain: Brain;
  tokens = new Map<Address, Known>();
  private byName = new Map<string, Set<Address>>();
  private byTicker = new Map<string, Set<Address>>();
  private stopped = false;
  private timers = new Set<NodeJS.Timeout>();
  /** Set by the program reader: tokens launched here within their first days. */
  constructor(store: Store, brain: Brain) {
    this.store = store;
    this.brain = brain;
    for (const t of store.all<TokenRow>("select * from token where live = 1")) this.add(known(t, vector(t.look), vector(t.sense)));
  }

  get size() {
    return this.tokens.size;
  }
  row = (mint: string) => this.store.one<TokenRow>("select * from token where mint = ?", mint);

  private add(k: Known) {
    this.drop(k.mint);
    this.tokens.set(k.mint, k);
    for (const [map, word] of [[this.byName, k.tight], [this.byTicker, k.tightTicker]] as const) (map.get(word) ?? map.set(word, new Set()).get(word)!).add(k.mint);
  }
  private drop(mint: Address) {
    const old = this.tokens.get(mint);
    if (!old) return;
    this.tokens.delete(mint);
    for (const [map, word] of [[this.byName, old.tight], [this.byTicker, old.tightTicker]] as const) {
      const set = map.get(word);
      set?.delete(mint);
      if (!set?.size) map.delete(word);
    }
  }

  /** Writes down what a source said. Returns how many live tokens were new. */
  learn(list: Market[], at = now()): number {
    let fresh = 0;
    this.store.together(() => {
      for (const m of list) {
        const old = this.row(m.mint);
        const tradedAt = m.trades > 0 ? at : (old?.traded_at ?? 0);
        const holders = m.holders ?? old?.holders ?? null;
        const grace = Boolean(old?.here) && at - (old?.born_at ?? 0) < RULES.live.graceDays * DAY;
        const live = grace || isLive({ holders, liquidity: m.liquidity, trades: m.trades, tradedAt }, at);
        if (!live && !old) continue; // nobody needs to remember a dead stranger
        const row = {
          mint: m.mint, name: old?.here ? old.name : m.name, ticker: old?.here ? old.ticker : m.ticker, icon: old?.here ? old.icon : m.icon || old?.icon || "",
          decimals: m.decimals >= 0 ? m.decimals : (old?.decimals ?? 6), program: m.from === "Jupiter" ? m.program : (old?.program ?? m.program),
          holders, liquidity: m.liquidity, trades: m.trades, volume: m.volume, price_usd: m.priceUsd, change: m.change, worth: m.worth,
          born_at: old?.here ? old.born_at : Math.min(...[m.bornAt, old?.born_at].filter((x): x is number => Boolean(x)), at), traded_at: tradedAt, seen_at: at,
          x: m.x || old?.x || "", website: m.website || old?.website || "", verified: m.verified || old?.verified ? 1 : 0, tags: m.tags.join(" ") || old?.tags || "",
          pool: m.pool || old?.pool || "", supply: m.supply || old?.supply || 0, live: live ? 1 : 0, spark: line(old?.spark ?? null, m, at),
        };
        this.store.put("token", ["mint"], row);
        if (old && (old.name !== row.name || old.ticker !== row.ticker || old.icon !== row.icon))
          this.store.run("update token set sense = null, look = null, grey = null, picture_state = 0, first = null where mint = ?", m.mint);
        this.refresh(m.mint);
        if (live && !old?.live) fresh++;
      }
    });
    return fresh;
  }
  /** Brings the copy in memory in line with the database. */
  refresh(mint: Address) {
    const t = this.row(mint);
    if (t?.live) this.add(known(t, vector(t.look), vector(t.sense)));
    else this.drop(mint);
  }

  usedBy = (name: string, ticker: string) => ({ name: this.byName.get(tight(name))?.size ?? 0, ticker: this.byTicker.get(tightTicker(ticker))?.size ?? 0 });

  /** Compares an idea with everything on the shelf. Best first. */
  async find(idea: Idea, except?: string, later = false): Promise<Finding[]> {
    const used = this.usedBy(idea.name, idea.ticker), out: Finding[] = [];
    const fits = await this.fits(idea, except, later);
    for (const k of this.tokens.values()) {
      if (k.mint === except) continue;
      const f = compare(idea, k, used, fits.get(k.mint));
      if (f.level !== "none") out.push(f);
    }
    return out.sort((a, b) => b.score - a.score);
  }
  /** Lays the pictures that look most alike over each other. */
  private async fits(idea: Pick<Idea, "look" | "mirror" | "prints">, except?: string, later = false): Promise<Map<Address, number>> {
    if (!idea.look || !idea.prints) return new Map();
    const near: { k: Known; score: number }[] = [];
    for (const k of this.tokens.values()) {
      if (k.mint === except || !k.grey) continue;
      const score = lookScore(idea, k);
      if (score >= LIMITS.look) near.push({ k, score });
    }
    const best = near.sort((a, b) => b.score - a.score).slice(0, 24);
    const values = await this.brain.overlay(idea.prints.grey, best.map((n) => n.k.grey!), later);
    return new Map(best.map((n, i) => [n.k.mint, values[i]!]));
  }

  // ---------------------------------------------------------------- background work

  /** Reads the picture of a token once and keeps only its prints. */
  async see(mint: Address, later = true): Promise<boolean> {
    const t = this.row(mint);
    if (!t?.icon || t.picture_state === 1) return t?.picture_state === 1;
    try {
      const data = t.icon.startsWith("/m/") ? (this.store.one<{ data: Uint8Array }>("select data from file where id = ?", t.icon.slice(3))?.data ?? null) : await download(asHttps(t.icon), MOST_BYTES);
      if (!data) throw new Error("no picture");
      const s = await this.brain.picture(data, { later, nude: true });
      this.store.run("update token set look = ?, grey = ?, picture_state = 1, picture_at = ? where mint = ? and icon = ?", blob(s.seen), s.prints.grey, now(), mint, t.icon);
      if (s.nude < NUDE) this.store.put("thumb", ["mint"], { mint, data: s.small });
      else this.store.run("delete from thumb where mint = ?", mint);
      this.refresh(mint);
      return true;
    } catch {
      this.store.run("update token set picture_state = 2, picture_at = ? where mint = ?", now(), mint);
      return false;
    }
  }
  async understand(mints: Address[], later = true) {
    const rows = mints.map((m) => this.row(m)).filter((t): t is TokenRow => Boolean(t && !t.sense));
    const senses = await this.brain.texts(rows.map((t) => sentence(t.name, t.about)), later);
    this.store.together(() => rows.forEach((t, i) => this.store.run("update token set sense = ? where mint = ?", blob(senses[i]!), t.mint)));
    for (const t of rows) this.refresh(t.mint);
  }

  /** Finds the first token of the same idea, for the "copies" lists. Only strong matches count, and tokens that others have verified are never called a copy. */
  async settle(mint: Address, later = true): Promise<Address> {
    const k = this.tokens.get(mint);
    if (!k) return mint;
    let first = k;
    if (!k.verified && !/stock|rwa|lst|stable/.test(this.row(mint)?.tags ?? "")) {
      const same = new Set([...(this.byName.get(k.tight) ?? [])].filter((m) => this.tokens.get(m)?.tightTicker === k.tightTicker));
      if (k.look && k.grey)
        for (const [m, fit] of await this.fits({ look: k.look, mirror: null, prints: { grey: k.grey } }, mint, later))
          if (this.tokens.has(m) && pictures(lookScore(k as never, this.tokens.get(m)!), fit, true) === "same") same.add(m);
      for (const m of same) {
        const o = this.tokens.get(m);
        if (o?.bornAt && o.bornAt < first.bornAt) first = o;
      }
    }
    this.store.run("update token set first = ? where mint = ?", first.mint, mint);
    return first.mint;
  }
  copiesOf = (mint: string) => this.store.all<TokenRow>("select * from token where first = ? and mint <> ? and live = 1 order by holders desc limit 50", mint, mint);

  private every(seconds: number, work: () => Promise<unknown>) {
    let last: NodeJS.Timeout;
    const go = async () => {
      this.timers.delete(last);
      const t = Date.now();
      try { await work(); } catch { /* the source writes down what is wrong; the next round tries again */ }
      if (!this.stopped) this.timers.add((last = setTimeout(go, Math.max(50, seconds * 1000 - (Date.now() - t)))));
    };
    this.timers.add((last = setTimeout(go, 50)));
  }

  /** Keeps the shelf fresh for as long as the engine runs. */
  start() {
    let n = 0;
    this.every(20, async () => this.learn(await sources.list(sources.LISTS[n++ % sources.LISTS.length]!)));
    this.every(6 * 3600, async () => {
      const all = await sources.verified();
      for (let i = 0; i < all.length; i += 500) {
        this.learn(all.slice(i, i + 500));
        await new Promise((r) => setTimeout(r, 20));
      }
    });
    this.every(600, async () => {
      const mints = await sources.geckoTrending(1 + (Math.floor(Date.now() / 600_000) % 5));
      if (mints.length) this.learn(await sources.byMints(mints));
    });
    this.every(5, () => this.again());
    this.every(1, () => this.look());
  }
  /** Asks again about the tokens we have not looked at for the longest time. Jupiter first, DexScreener when Jupiter is gone. */
  async again() {
    const old = this.store.all<{ mint: Address }>("select mint from token where live = 1 and seen_at < ? order by seen_at limit 100", now() - 120).map((r) => r.mint);
    if (!old.length) return;
    let list: Market[], asked = old;
    try {
      list = await sources.byMints(old);
    } catch {
      list = await sources.dexByMints((asked = old.slice(0, 30)));
    }
    this.learn(list);
    const got = new Set(list.map((m) => m.mint));
    // a token that no source knows any more is not live
    this.store.together(() => {
      for (const mint of asked)
        if (!got.has(mint)) {
          this.store.run("update token set seen_at = ?, live = case when here = 1 and born_at > ? then 1 when traded_at < ? then 0 else live end where mint = ?",
            now(), now() - RULES.live.graceDays * DAY, now() - RULES.live.tradedWithinDays * DAY, mint);
          this.refresh(mint);
        }
    });
  }
  /** Reads names and pictures that are new, a few at a time. */
  async look() {
    const words = this.store.all<{ mint: Address }>("select mint from token where live = 1 and sense is null limit 32").map((r) => r.mint);
    if (words.length) await this.understand(words);
    const views = this.store.all<{ mint: Address }>(
      "select mint from token where live = 1 and icon <> '' and (picture_state = 0 or (picture_state = 2 and picture_at < ?)) order by picture_state, holders desc limit 4", now() - 6 * 3600);
    await Promise.all(views.map((r) => this.see(r.mint)));
    for (const { mint } of this.store.all<{ mint: Address }>("select mint from token where live = 1 and first is null and (picture_state > 0 or icon = '') limit 40")) await this.settle(mint);
  }
  stop() {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}
/** The last 24 hours of a price as [second, dollars]: what we saw ourselves, at most every 20 minutes, and before that what the source says about the past. */
export function line(old: string | null, m: Pick<Market, "priceUsd" | "past">, at: number): string | null {
  if (!(m.priceUsd > 0)) return old;
  const seen = ((old ? JSON.parse(old) : []) as [number, number][]).filter(([t]) => t > at - DAY - 1200 && t < at);
  const from = seen[0]?.[0] ?? at;
  const early = (m.past ?? []).map(([ago, p]) => [at - ago, Number(p.toPrecision(5))] as [number, number]).filter(([t]) => t < from - 600);
  const last = seen.at(-1);
  if (last && last[0] > at - 1200 && seen.length > 1 && last[0] - seen.at(-2)![0] < 1200) seen.pop();
  return JSON.stringify([...early, ...seen, [at, Number(m.priceUsd.toPrecision(5))]]);
}
/** What the meaning model reads. */
export const sentence = (name: string, about?: string | null) => (about ? `${name}. ${about}`.slice(0, 400) : name);
