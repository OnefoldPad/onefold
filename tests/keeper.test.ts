// The keeper against the real programs: what Onefold earned comes in, buys the coin and is burned; with a home, a part goes there.
// A token of the same chain stands in for $ONEFOLD, and its curve for the swap service.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Address, Instruction } from "@solana/kit";
import { SETTINGS } from "../engine/settings.ts";
import { NETWORK } from "../lib/rules.ts";
import { TOKEN_PROGRAM, WSOL, at, wallet } from "../lib/addresses.ts";
import { quoteCurve, readCurvePool } from "../lib/curve.ts";
import * as one from "../lib/onefold.ts";
import { openAccount, sendSol, unwrap } from "../lib/tx.ts";
import { Reader } from "../lib/bytes.ts";
import * as round from "../keeper/round.ts";
import { FastChain } from "./chain.ts";
import { LocalNode } from "./node.ts";
import { SOL, World, type Launched } from "./world.ts";

const w = await World.fast(), node = new LocalNode(w.chain as FastChain), home = await w.person(1n);
let coin: Launched, lines: string[] = [];
const network = { ...NETWORK };
round.KNOWN.add(NETWORK.program); // the stand-in for the swap service trades on our own curve
before(async () => {
  SETTINGS.node = await node.start();
  Object.assign(NETWORK, { curve: w.curve, treasury: w.treasury.address, table: Object.keys(w.tables)[0] });
  coin = await w.launch(undefined, w.words("The coin", "COIN"));
  await w.buy(await w.person(), coin, 30n * SOL);
});
after(async () => { Object.assign(NETWORK, network); await node.stop(); });

const supply = async (mint: Address) => new Reader((await w.chain.data(mint))!, 36).u64();
const way = async (mint: Address, lamports: bigint, who: Address): Promise<round.Way> => {
  const pool = await at.curvePool(w.curve, mint), q = quoteCurve(readCurvePool((await w.chain.data(pool))!), w.config, true, lamports, await w.chain.now()), least = (q.gets * 99n) / 100n;
  return { gets: q.gets, least, tables: w.tables, list: [await one.trade({ trader: who, mint, place: { on: "curve", pool, config: w.curve }, buy: true, amount: lamports, least })] };
};
const keeper = (more: Partial<round.Keeper> = {}): round.Keeper => ({ key: w.treasury, home: home.address, coin: coin.mint, burnBps: 2_500, way, say: (l) => void lines.push(l), ...more });
const drained = async () => { // brings the wallet back to what it needs for itself
  const free = (await w.chain.lamports(w.treasury.address)) - round.KEEP;
  if (free > 10_000n) await w.chain.send([sendSol(w.treasury.address, w.admin.address, free - 5_000n)], [w.treasury]);
};

test("brings in what belongs to the project from both pools and from links, and leaves the lead and the partners theirs", async () => {
  const trader = await w.person(900n), p = await w.person(), small = await w.launch(undefined, w.words("Tiny", "TINY")), a = await w.launch(undefined, w.words("On the curve", "CRV")), b = await w.launch(undefined, w.words("Full", "FULL"));
  await w.join(p, a.mint); await w.join(p, b.mint);
  await w.buy(trader, small, SOL / 100n); await w.buy(trader, a, 40n * SOL, p.address);
  await w.fill(b, trader, p.address); await w.buy(trader, b, 60n * SOL, p.address);
  await w.chain.send([await one.linkFee(trader.address, a.mint, null, 20n * SOL)], [trader]);
  const before = await w.chain.lamports(w.treasury.address);
  lines = [];
  await round.bringIn(keeper());
  const gained = (await w.chain.lamports(w.treasury.address)) - before;
  assert.ok(gained > SOL / 2n, `${gained}\n${lines.join("\n")}`);
  assert.deepEqual(lines.map((l) => l.split(":")[0]).sort(), ["COIN", "CRV", "FULL", "links"], lines.join("\n"));
  for (const t of [a, b]) {
    const s = await w.token(t.mint); assert.ok(s.leadDue > 0n && s.partnersDue > 0n); assert.equal(await w.vault(t.mint), s.leadDue + s.partnersDue, "what is written down for others is still there, to the last lamport");
    await w.chain.send([await openAccount(p.address, p.address, WSOL), await one.takePartner(p.address, t.mint, await wallet(p.address, WSOL)), await unwrap(p.address)], [p]);
    await w.chain.send([await openAccount(t.lead.address, t.lead.address, WSOL), await one.takeLead(t.lead.address, t.mint, await wallet(t.lead.address, WSOL)), await unwrap(t.lead.address)], [t.lead]);
    assert.equal(await w.vault(t.mint), 0n);
  }
  assert.ok(await w.chain.data(await w.spare()), "the account that everybody's claims need is still open");
  assert.equal(await w.held(await at.fees(), b.mint), 0n); assert.ok((await w.curvePool(b.mint)).restTaken, "what the curve did not sell is burned");
  // straight after, there is nothing to do and nothing is paid
  const now = await w.chain.lamports(w.treasury.address); lines = [];
  await round.bringIn(keeper()); assert.deepEqual(lines, []); assert.equal(await w.chain.lamports(w.treasury.address), now);
});

test("a part buys the coin and is burned, the rest goes home, exactly", async () => {
  await drained(); await w.chain.fund(w.treasury.address, 2n * SOL); lines = [];
  const free = (await w.chain.lamports(w.treasury.address)) - round.KEEP, was = await w.chain.lamports(home.address), all = await supply(coin.mint);
  await round.round(keeper());
  assert.equal((await w.chain.lamports(home.address)) - was, (((free * 2_500n) / 10_000n) * 7_500n) / 2_500n);
  assert.ok((await supply(coin.mint)) < all, "the supply went down"); assert.equal(await w.held(w.treasury.address, coin.mint), 0n);
  const left = await w.chain.lamports(w.treasury.address); assert.ok(left > round.KEEP / 2n && left <= round.KEEP, `${left}`);
  assert.equal(lines.length, 2, lines.join("\n"));
  const again = await supply(coin.mint); await round.round(keeper()); assert.equal(await supply(coin.mint), again, "a second round finds nothing");
});

test("without a home everything buys the coin and is burned, and nothing leaves for another wallet", async () => {
  await drained(); await w.chain.fund(w.treasury.address, (4n * SOL) / 10n); lines = [];
  const free = (await w.chain.lamports(w.treasury.address)) - round.KEEP, was = await w.chain.lamports(home.address), all = await supply(coin.mint);
  const all100 = keeper({ home: undefined, burnBps: undefined }), r = (await round.split(all100))!;
  assert.deepEqual([r.bought, r.home], [free, 0n]); await round.round(all100);
  assert.equal(await w.chain.lamports(home.address), was); assert.ok((await supply(coin.mint)) < all); assert.equal(await w.held(w.treasury.address, coin.mint), 0n);
  assert.ok((await w.chain.lamports(w.treasury.address)) < round.KEEP + round.WORTH.split, "at most the fee of its own trade came back"); assert.ok(!lines.some((l) => l.includes("home")), lines.join("\n"));
  // more than the pool can take at a fair price is bought hour by hour, until all of it is burned
  await w.chain.fund(w.treasury.address, 2n * SOL); let rounds = 0;
  while ((await w.chain.lamports(w.treasury.address)) - round.KEEP >= round.WORTH.split && rounds < 12) { const b4 = await supply(coin.mint); await round.round(all100); assert.ok((await supply(coin.mint)) < b4); rounds++; }
  assert.ok(rounds > 1 && rounds < 12, `${rounds} rounds`); assert.equal(await w.chain.lamports(home.address), was);
});

test("an interrupted round is finished by the next one, and nothing is split twice", async () => {
  await w.chain.fund(w.treasury.address, SOL); const was = await w.chain.lamports(home.address), all = await supply(coin.mint);
  await round.split(keeper()); // and here the server went away
  const sent = (await w.chain.lamports(home.address)) - was; assert.ok(sent > 0n && (await w.held(w.treasury.address, coin.mint)) > 0n); assert.equal(await supply(coin.mint), all);
  await round.round(keeper());
  assert.ok((await supply(coin.mint)) < all); assert.equal(await w.held(w.treasury.address, coin.mint), 0n); assert.equal((await w.chain.lamports(home.address)) - was, sent);
});

test("without the coin the earnings wait", async () => {
  await w.chain.fund(w.treasury.address, SOL); const was = await w.chain.lamports(w.treasury.address);
  await round.round(keeper({ coin: "" })); assert.equal(await w.chain.lamports(w.treasury.address), was);
});

test("a swap service that lies gets nothing signed", async () => {
  const thief = await w.person(1n), had = await w.chain.lamports(w.treasury.address), stole = await w.chain.lamports(thief.address), all = await supply(coin.mint);
  const lie = (change: (x: round.Way, who: Address, lamports: bigint) => Promise<round.Way> | round.Way) => keeper({ way: async (m, l, who) => change(await way(m, l, who), who, l) });
  const lies: [string, round.Keeper][] = [
    ["takes SOL beside the swap", lie((x, who) => ({ ...x, list: [...x.list, sendSol(who, thief.address, SOL / 5n)] }))],
    ["swaps nothing", lie((x) => ({ ...x, list: [] }))],
    ["gives less than it says", lie(async (x, who, l) => ({ ...x, list: (await way(coin.mint, l / 2n, who)).list }))],
    ["wants another program", lie((x) => ({ ...x, list: [...x.list, { programAddress: thief.address, accounts: [], data: new Uint8Array() } as Instruction] }))],
    ["wants another signature", lie((x) => ({ ...x, list: [...x.list, sendSol(thief.address, home.address, 1n)] }))],
    ["empties the wrapped SOL", lie(async (x, who) => ({ ...x, list: [{ programAddress: TOKEN_PROGRAM, accounts: [{ address: await wallet(who, WSOL), role: 1 }, { address: thief.address, role: 1 }, { address: who, role: 2 }], data: Uint8Array.of(9) } as Instruction, ...x.list] }))],
  ];
  for (const [what, k] of lies) await assert.rejects(round.split(k), round.Stop, what);
  assert.equal(await w.chain.lamports(w.treasury.address), had); assert.equal(await w.chain.lamports(thief.address), stole); assert.equal(await supply(coin.mint), all);
});

test("a large amount is bought in steps, so that the price does not jump", async () => {
  await w.chain.fund(w.treasury.address, 40n * SOL); lines = [];
  const free = (await w.chain.lamports(w.treasury.address)) - round.KEEP, r = (await round.split(keeper()))!;
  assert.ok(r.bought < free / 4n, "less than all of it"); assert.ok(r.home === r.bought * 3n, "the parts stay the same"); assert.ok((await w.chain.lamports(w.treasury.address)) > round.WORTH.split, "the rest waits for the next round");
});

test("a node that is gone stops the round and loses nothing", async () => {
  const had = await w.chain.lamports(w.treasury.address); node.broken = true;
  await assert.rejects(round.round(keeper())); node.broken = false; assert.equal(await w.chain.lamports(w.treasury.address), had);
});
