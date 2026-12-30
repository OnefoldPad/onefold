// The four promises everything else stands on, shown from start to end. Runs on LiteSVM or on a real local validator:
//   node tests/proofs.ts            in memory
//   scripts/proofs-on-validator.sh  on solana-test-validator, with a program whose days last four seconds
import assert from "node:assert/strict";
import { at, wallet, WSOL } from "../lib/addresses.ts";
import * as one from "../lib/onefold.ts";
import { quoteCurve, quoteFull } from "../lib/curve.ts";
import { nameMessage } from "../lib/check.ts";
import { computeLimit, openAccount } from "../lib/tx.ts";
import { Reader } from "../lib/bytes.ts";
import { RealChain } from "./chain.ts";
import { SOL, World } from "./world.ts";

const real = process.argv.includes("--validator");
const say = (s: string) => console.log(s);

async function world(): Promise<{ w: World; day: number }> {
  if (!real) return { w: await World.fast(), day: 86_400 };
  const w = new World(new RealChain());
  const { createKeyPairSignerFromBytes } = await import("@solana/kit");
  const { readFileSync } = await import("node:fs");
  const admin = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(process.env.ADMIN!, "utf8"))));
  await w.chain.fund(admin.address, 2000n * SOL);
  await w.start(admin);
  return { w, day: 4 };
}

const { w, day } = await world();
const { chain } = w;

say("1. A pool whose creator is an address of our program");
const lead = await w.person(), partner = await w.person(), trader = await w.person(400n);
const t = await w.launch(lead, w.words(), {}, SOL);
const tokenAddress = await at.token(t.mint);
assert.equal((await w.curvePool(t.mint)).creator, tokenAddress);
assert.equal((await w.token(t.mint)).lead, lead.address);
assert.ok((await w.held(lead.address, t.mint)) > 0n);
const mintData = (await chain.data(t.mint))!;
assert.equal(new Reader(mintData, 0).u32(), 0, "nobody can make more tokens");
assert.equal(new Reader(mintData, 46).u32(), 0, "nobody can freeze tokens");
say(`   launch + first buy in one signature: ${t.done.size} of 1232 bytes, ${t.done.units} compute units`);

say("2. A swap in which a partner earns");
await w.join(partner, t.mint);
const q = quoteCurve(await w.curvePool(t.mint), w.config, true, 10n * SOL, await chain.now());
const before = await w.held(trader.address, t.mint);
const done = await w.buy(trader, t, 10n * SOL, partner.address);
const [event] = one.readEvents(done.logs);
assert.equal(event?.kind, "traded");
assert.equal((await w.held(trader.address, t.mint)) - before, q.gets, "our price is exact on the curve");
const p1 = (await w.partner(t.mint, partner.address))!;
assert.equal(p1.fees, q.fee);
assert.ok(p1.poolDue > 0n && p1.poolDue < p1.fees);
say(`   traded 10 SOL, fee ${q.fee} lamports, partner ${p1.poolDue}`);

say("3. Moving to the full pool keeps the lead, the partners and the right to change the name");
await w.fill(t, trader, partner.address);
const f = await w.fullPool(t.mint);
const sellAmount = (await w.held(trader.address, t.mint)) / 10n;
const qs = quoteFull(f, false, sellAmount);
const p2 = (await w.partner(t.mint, partner.address))!;
const sold = await w.sell(trader, t, sellAmount, partner.address);
const [ev2] = one.readEvents(sold.logs);
assert.ok(ev2?.kind === "traded" && ev2.lamports === qs.gets, `our price is exact in the full pool: ${qs.gets} ${ev2?.kind === "traded" && ev2.lamports}`);
const p3 = (await w.partner(t.mint, partner.address))!;
assert.ok(p3.poolDue > p2.poolDue && p3.poolDue - p2.poolDue < p3.fees - p2.fees);
say(`   partner earned ${p3.poolDue - p2.poolDue} of a ${p3.fees - p2.fees} fee in the full pool`);
await w.collect({ ...t, place: { on: "curve", pool: await at.curvePool(w.curve, t.mint), config: w.curve } });
await w.collect(t);
await chain.send([await one.collectSurplus(t.mint, { on: "curve", pool: await at.curvePool(w.curve, t.mint), config: w.curve }, await w.spare())], [w.admin]);
const booked = await w.token(t.mint);
const vault = await w.vault(t.mint);
assert.ok(booked.leadDue > 0n && vault >= booked.leadDue + booked.partnersDue, "the vault covers everybody");
await chain.send([await openAccount(partner.address, partner.address, WSOL), await one.takePartner(partner.address, t.mint, await wallet(partner.address, WSOL))], [partner]);
assert.equal(await w.held(partner.address, WSOL), p3.poolDue);
const words2 = { name: "Paper Ship", ticker: "SHIP", uri: "https://onefold.test/m/ship" };
const c2 = await w.checked(words2);
await chain.send(
  [await w.sign(nameMessage("rename", lead.address, t.mint, 0, c2, words2)), await one.rename({ lead: lead.address, mint: t.mint, past: 0, words: words2, checked: c2, sigAt: 0 })],
  [lead],
);
const meta = Buffer.from((await chain.data(await at.metadata(t.mint)))!).toString("latin1");
assert.ok(meta.includes("Paper Ship") && !meta.includes("Paper Boat"));
assert.equal(one.readPast((await chain.data(await at.past(t.mint, 0)))!).name, "Paper Boat");
say("   earnings collected and paid, name changed, the old name is on record");

say("4. A handover changes who earns and who edits");
const next = await w.person();
await chain.wait(14 * day + 1);
await chain.send([await one.applyToLead(next.address, t.mint, 0, await w.pools(t), "I will keep it alive")], [next]);
await chain.send([await one.castVote(trader.address, t.mint, 0, true, await w.held(trader.address, t.mint))], [trader]);
await chain.wait(3 * day + 1);
await chain.send([await one.countVotes(t.mint, 0, await w.pools(t))], [next]);
await chain.wait(2 * day + 1);
const handOver = async () => one.handOver(next.address, t.mint, 0, lead.address, await w.pools(t), t.place.on === "full" ? t.place.leadNft : null);
await chain.send([...(await one.collectAll(t.mint, t.place, await w.spare())), await handOver(), computeLimit(600_000)], [next]);
const after = await w.token(t.mint);
assert.equal(after.lead, next.address);
assert.ok((await w.partner(t.mint, lead.address))!.poolDue >= booked.leadDue, "the old lead keeps what they earned");
await chain.send([await one.takeBack(trader.address, t.mint, 0)], [trader]);
await w.sell(trader, t, 1_000_000_000_000n);
await w.collect(t);
assert.ok((await w.token(t.mint)).leadDue > 0n, "new fees belong to the new lead");
const words3 = { name: "Paper Fleet", ticker: "FLEET", uri: "https://onefold.test/m/fleet" };
const c3 = await w.checked(words3);
const ren = async (who: typeof next) => [
  await w.sign(nameMessage("rename", who.address, t.mint, 1, c3, words3)),
  await one.rename({ lead: who.address, mint: t.mint, past: 1, words: words3, checked: c3, sigAt: 0 }),
];
await assert.rejects(chain.send(await ren(lead), [lead]), "the old lead can no longer edit");
await chain.send(await ren(next), [next]);
say("   new lead earns and edits, old lead keeps the past earnings");
say("ALL FOUR HOLD");
