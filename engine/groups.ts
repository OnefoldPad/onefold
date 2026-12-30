// Prices for bringing copies home. The engine signs a price; the program makes sure that a group never gets less.
import type { Address } from "@solana/kit";
import { WSOL } from "../lib/addresses.ts";
import { at } from "../lib/addresses.ts";
import { FULL_CONFIG, quoteCurve, quoteFull, readCurveConfig, readCurvePool, readFullPool } from "../lib/curve.ts";
import { NETWORK, RULES } from "../lib/rules.ts";
import { Wrong, type Checks } from "./check.ts";
import type { Home } from "./home.ts";
import { Down, Refusal } from "./net.ts";
import * as node from "./node.ts";
import { SETTINGS } from "./settings.ts";
import type { Shelf } from "./shelf.ts";
import { jupiter, jupiterOld } from "./sources.ts";
import { now } from "./store.ts";

export class Groups {
  shelf: Shelf;
  home: Home;
  checks: Checks;
  constructor(shelf: Shelf, home: Home, checks: Checks) {
    this.shelf = shelf;
    this.home = home;
    this.checks = checks;
  }

  private async routed(from: string, to: string, amount: bigint): Promise<bigint> {
    const path = `/swap/v1/quote?inputMint=${from}&outputMint=${to}&amount=${amount}&slippageBps=50&restrictIntermediateTokens=true`;
    const ask = async (source: typeof jupiter, host: string) => {
      const r = await source.json<{ outAmount?: string }>(host + path, { urgent: true, timeout: 6_000, ...(SETTINGS.jupiterKey ? { headers: { "x-api-key": SETTINGS.jupiterKey } } : {}) });
      return BigInt(r.outAmount ?? 0);
    };
    try {
      return await ask(jupiter, "https://api.jup.ag").catch((e) => {
        if (e instanceof Down) return ask(jupiterOld, "https://lite-api.jup.ag");
        throw e;
      });
    } catch (e) {
      if (e instanceof Refusal) return 0n;
      throw new Wrong("The price could not be read right now. Please try again in a moment.", 503);
    }
  }
  /** One side of the way in a token's own pool here. */
  private async own(mint: Address, buy: boolean, amount: bigint): Promise<bigint> {
    const curve = NETWORK.curve as Address;
    const [c, f, config] = await node.accounts([await at.curvePool(curve, mint), await at.fullPool(FULL_CONFIG, mint), curve], true);
    if (!c || !config) return 0n;
    const pool = readCurvePool(c.data);
    if (pool.progress === 3 && f) return quoteFull(readFullPool(f.data), buy, amount).gets;
    return quoteCurve(pool, readCurveConfig(config.data), buy, amount, BigInt(now())).gets;
  }

  /** What `amount` of a copy brings in the first token right now, after all fees. */
  async quote(copy: Address, first: Address, amount: bigint): Promise<bigint> {
    if (amount <= 0n) return 0n;
    const [a, b] = [this.home.row(copy), this.home.row(first)];
    if (!a && !b) return this.routed(copy, first, amount);
    const sol = a ? await this.own(copy, false, amount) : await this.routed(copy, WSOL, amount);
    if (sol <= 0n) return 0n;
    return b ? this.own(first, true, sol) : this.routed(WSOL, first, sol);
  }

  /** Rule 9: only from a copy to the first token of the same idea. */
  private async pair(copy: string, first: string) {
    const c = this.shelf.row(copy), f = this.shelf.row(first);
    if (!c || !f) throw new Wrong("One of these tokens is not known.", 404);
    if (!f.live || (await this.shelf.settle(c.mint, false)) !== f.mint) throw new Wrong(`${c.name} is not a copy of ${f.name}, so it cannot be brought home to it.`, 409);
    return { c, f };
  }
  async swap(copy: string, first: string, amount: bigint) {
    const { c, f } = await this.pair(copy, first);
    const gets = await this.quote(c.mint, f.mint, amount);
    if (!gets) throw new Wrong("There is not enough trading in one of these tokens for this amount.", 409);
    return { gets: String(gets) };
  }
  async open(starter: Address, copy: string, first: string, cap: bigint, days: number) {
    const { c, f } = await this.pair(copy, first);
    if (cap <= 0n) throw new Wrong("Please say how many copies the group can take.");
    const gets = await this.quote(c.mint, f.mint, cap);
    const floor = (gets * BigInt(10_000 - RULES.group.toleranceBps)) / 10_000n;
    if (!floor) throw new Wrong("There is not enough trading in one of these tokens for a group of this size.", 409);
    if (!(days >= 0 && days <= RULES.group.maxDays)) throw new Wrong(`A group can stay open for up to ${RULES.group.maxDays} days.`);
    const expires = BigInt(now() + RULES.check.validSeconds);
    return { ...(await this.checks.pair(starter, c.mint, f.mint, floor, cap, expires)), floor: String(floor), cap: String(cap), expires: String(expires), programs: { copy: c.program, first: f.program } };
  }
  /** The lowest price for a group that runs now. */
  async run(address: string) {
    const [a] = await node.accounts([address as Address], true);
    if (!a) throw new Wrong("This group is not open any more.", 404);
    const g = (await import("../lib/onefold.ts")).readGroup(a.data);
    if (g.stage !== "open" || g.joined === 0n) throw new Wrong("This group cannot be swapped now.", 409);
    const gets = await this.quote(g.copy, g.first, g.joined);
    const least = (gets * BigInt(10_000 - RULES.group.runToleranceBps)) / 10_000n, floor = (g.floor * g.joined + g.cap - 1n) / g.cap;
    if (least < floor) throw new Wrong("The price is below the group's lowest price right now, so the group waits. Everybody can take their tokens back at any time.", 409);
    const expires = BigInt(now() + RULES.group.freshPriceSeconds);
    return { ...(await this.checks.price(address as Address, g.joined, least, expires)), joined: String(g.joined), gets: String(gets), least: String(least), expires: String(expires) };
  }
}
