import { test } from "node:test";
import assert from "node:assert/strict";
import type { KeyPairSigner } from "@solana/kit";
import { at, wallet, WSOL } from "../lib/addresses.ts";
import * as one from "../lib/onefold.ts";
import { quoteCurve, quoteFull } from "../lib/curve.ts";
import { RULES } from "../lib/rules.ts";
import { SHARES } from "../lib/shares.ts";
import { openAccount } from "../lib/tx.ts";
import { SOL, World, refused, type Launched } from "./world.ts";

const w = await World.fast();
const wealth = (p: KeyPairSigner) => w.chain.lamports(p.address);
const takePartner = async (p: KeyPairSigner, t: Launched) =>
  w.chain.send([await openAccount(p.address, p.address, WSOL), await one.takePartner(p.address, t.mint, await wallet(p.address, WSOL))], [p]);

test("partner: earns on trades of others, on the curve and in the full pool, and takes it out", async () => {
  const t = await w.launch(undefined, w.words("Partner A", "PA"));
  const p = await w.person(), buyer = await w.person(500n);
  await w.join(p, t.mint);
  await w.buy(buyer, t, 5n * SOL, p.address);
  const a = (await w.partner(t.mint, p.address))!;
  assert.equal(a.fees, (5n * SOL) / 100n);
  assert.equal(a.volume, 5n * SOL);
  assert.equal(a.trades, 1);
  await w.sell(buyer, t, (await w.held(buyer.address, t.mint)) / 2n, p.address);
  await w.fill(t, buyer, p.address);
  await w.buy(buyer, t, 3n * SOL, p.address);
  const b = (await w.partner(t.mint, p.address))!;
  assert.equal(b.trades, 4);
  await w.collect({ ...t, place: { on: "curve", pool: await at.curvePool(w.curve, t.mint), config: w.curve } });
  await w.collect(t);
  await takePartner(p, t);
  assert.equal(await w.held(p.address, WSOL), b.poolDue);
  assert.equal((await w.partner(t.mint, p.address))!.poolDue, 0n);
  await refused(takePartner(p, t), "Nothing");
});

test("partner.own-wallet: the partner's own trade earns nothing and counts for nothing", async () => {
  const t = await w.launch(undefined, w.words("Own Wallet", "OWN"));
  const p = await w.person();
  await w.join(p, t.mint);
  await w.buy(p, t, 5n * SOL, p.address);
  const a = (await w.partner(t.mint, p.address))!;
  assert.deepEqual([a.poolDue, a.fees, a.volume, a.trades], [0n, 0n, 0n, 0]);
});

test("partner.wash-many-wallets: a ring of twelve wallets always ends with less than it started", async () => {
  const t = await w.launch(undefined, w.words("Washing", "WASH"));
  const p = await w.person();
  await w.join(p, t.mint);
  const ring = await Promise.all(Array.from({ length: 12 }, () => w.person(20n)));
  const start = (await Promise.all([p, ...ring].map(wealth))).reduce((a, b) => a + b);
  let fees = 0n;
  for (let round = 0; round < 3; round++)
    for (const r of ring) {
      await w.buy(r, t, 2n * SOL, p.address);
      await w.sell(r, t, await w.held(r.address, t.mint), p.address);
    }
  fees = (await w.partner(t.mint, p.address))!.fees;
  await w.collect(t);
  await takePartner(p, t);
  const end = (await Promise.all([p, ...ring].map(wealth))).reduce((a, b) => a + b) + (await w.held(p.address, WSOL));
  assert.ok(start - end > (fees * 7n) / 10n, `lost ${start - end} of ${fees} fees`);
});

test("partner.lead-and-partner: even the lead with a second wallet as partner loses", async () => {
  const lead = await w.person(50n), second = await w.person(50n), third = await w.person(50n);
  const t = await w.launch(lead, w.words("Both Sides", "BOTH"));
  await w.join(second, t.mint);
  const start = (await wealth(lead)) + (await wealth(second)) + (await wealth(third));
  for (let i = 0; i < 6; i++) {
    await w.buy(third, t, 10n * SOL, second.address);
    await w.sell(third, t, await w.held(third.address, t.mint), second.address);
  }
  const fees = (await w.partner(t.mint, second.address))!.fees;
  await w.collect(t);
  await takePartner(second, t);
  await w.chain.send([await openAccount(lead.address, lead.address, WSOL), await one.takeLead(lead.address, t.mint, await wallet(lead.address, WSOL))], [lead]);
  const back = (await w.held(lead.address, WSOL)) + (await w.held(second.address, WSOL));
  const end = (await wealth(lead)) + (await wealth(second)) + (await wealth(third)) + back;
  assert.ok(back < fees, `got back ${back} of ${fees}`);
  assert.ok(end < start - (fees * 3n) / 10n);
});

test("trade.wrong-accounts: another token's pool, fee account or partner, a strange program and impossible amounts are refused", async () => {
  const [t, o] = [await w.launch(undefined, w.words("Right One", "RIGHT")), await w.launch(undefined, w.words("Other One", "OTHER"))], p = await w.person(), who = await w.person();
  await w.join(p, t.mint);
  await w.join(p, o.mint);
  await w.buy(who, t, 2n * SOL);
  const amount = (await w.held(who.address, t.mint)) / 2n;
  await w.chain.send([await openAccount(who.address, who.address, WSOL)], [who]);
  const good = await one.trade({ trader: who.address, mint: t.mint, place: t.place, partner: p.address, buy: false, amount, least: 0n });
  const other = await one.trade({ trader: who.address, mint: o.mint, place: o.place, partner: p.address, buy: false, amount, least: 0n });
  const mixed = (...from: number[]) => ({ ...good, accounts: good.accounts!.map((x, i) => (from.includes(i) ? other.accounts![i]! : x)) });
  await refused(w.chain.send([mixed(2)], [who]), /ConstraintSeeds|2006/); // partner of the other token
  await refused(w.chain.send([mixed(3)], [who]), "WrongAccount"); // its fee account
  await refused(w.chain.send([mixed(4)], [who]), "WrongAccount"); // its pool
  await refused(w.chain.send([mixed(4, 7, 8)], [who]), "WrongAccount"); // its pool with all its money accounts
  const strange = { ...good, accounts: good.accounts!.map((x, i) => (i === 14 ? { ...x, address: "11111111111111111111111111111111" } : x)) } as typeof good;
  await refused(w.chain.send([strange], [who]), /WrongAccount/);
  for (const huge of [2n ** 64n - 1n, 0n]) await refused(w.chain.send([await one.trade({ trader: who.address, mint: t.mint, place: t.place, partner: p.address, buy: false, amount: huge, least: 0n })], [who]), /Zero|insufficient|0x1\b|overflow|MathOverflow|Custom/i);
  assert.equal((await w.partner(t.mint, p.address))!.fees, 0n);
  await w.chain.send([good], [who]);
  assert.ok((await w.partner(t.mint, p.address))!.fees > 0n);
});

test("partner.sale-into-vault: a sale paid straight into the token's fee account cannot pass as a fee", async () => {
  const t = await w.launch(undefined, w.words("Into Vault", "INTO")), p = await w.person(), seller = await w.person();
  await w.join(p, t.mint);
  await w.buy(seller, t, 5n * SOL);
  const amount = await w.held(seller.address, t.mint), vault = await wallet(await at.token(t.mint), WSOL);
  await refused(w.chain.send([await one.trade({ trader: seller.address, mint: t.mint, place: t.place, partner: p.address, buy: false, amount, least: 0n, sol: vault })], [seller]), /WrongAccount|Duplicate/);
  assert.equal((await w.partner(t.mint, p.address))!.fees, 0n);
});

test("partner.full-pool-wash: the same ring loses in the full pool as well", async () => {
  const lead = await w.person(50n), second = await w.person(50n);
  const t = await w.launch(lead, w.words("Full Wash", "FWSH"));
  await w.join(second, t.mint);
  await w.fill(t);
  const third = await w.person(200n);
  await w.collect(t);
  const dueBefore = (await w.token(t.mint)).leadDue;
  for (let i = 0; i < 5; i++) {
    await w.buy(third, t, 50n * SOL, second.address);
    await w.sell(third, t, await w.held(third.address, t.mint), second.address);
  }
  await w.collect(t);
  const p = (await w.partner(t.mint, second.address))!;
  const lead2 = (await w.token(t.mint)).leadDue - dueBefore;
  assert.ok(p.poolDue + lead2 < (p.fees * 7n) / 10n, `${p.poolDue} + ${lead2} of ${p.fees}`);
});

test("vault: always covers what is written down, whatever the order of trades and payouts", async () => {
  const t = await w.launch(undefined, w.words("Vault", "VLT"));
  const partners = await Promise.all([w.person(), w.person(), w.person()]);
  for (const p of partners) await w.join(p, t.mint);
  const traders = await Promise.all([w.person(300n), w.person(300n)]);
  let seed = 7;
  const dice = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const check = async () => {
    const token = await w.token(t.mint), pool = await w.curvePool(t.mint);
    const list = await Promise.all(partners.map(async (p) => (await w.partner(t.mint, p.address))!.poolDue));
    assert.equal(token.partnersDue, list.reduce((a, b) => a + b), "the sum in the token equals the partners' own numbers");
    const waiting = t.place.on === "curve" || pool.progress === 3 ? pool.projectFee + pool.leadFee : 0n;
    if (t.place.on === "curve") assert.ok((await w.vault(t.mint)) + waiting >= token.leadDue + token.partnersDue + pool.leadFee);
  };
  for (let i = 0; i < 60; i++) {
    const who = traders[dice(2)]!, p = partners[dice(3)]!;
    const what = dice(10);
    try {
      if (what < 5) await w.buy(who, t, BigInt(dice(900_000_000) + 1), p.address);
      else if (what < 8) await w.sell(who, t, (await w.held(who.address, t.mint)) / BigInt(dice(5) + 2) + 1n, p.address);
      else if (what === 8) await w.collect(t);
      else await takePartner(p, t);
    } catch { /* nothing to take, or too small to trade */ }
    await check();
  }
  await w.fill(t, await w.person(500n));
  for (let i = 0; i < 25; i++) {
    const who = traders[dice(2)]!, p = partners[dice(3)]!;
    try {
      if (dice(2)) await w.buy(who, t, BigInt(dice(900_000_000) + 1), p.address);
      else await w.sell(who, t, (await w.held(who.address, t.mint)) / 3n + 1n, p.address);
    } catch { /* too small */ }
    await check();
  }
  const curvePlace = { on: "curve" as const, pool: await at.curvePool(w.curve, t.mint), config: w.curve };
  await w.collect({ ...t, place: curvePlace });
  await w.collect(t);
  const token = await w.token(t.mint);
  assert.ok((await w.vault(t.mint)) >= token.leadDue + token.partnersDue);
  // the project takes its part first, and everybody else is still paid in full
  await w.chain.send([await one.takeProject(w.admin.address, t.mint, await wallet(w.treasury.address, WSOL))], [w.admin]);
  assert.equal(await w.vault(t.mint), token.leadDue + token.partnersDue);
  for (const p of partners) if ((await w.partner(t.mint, p.address))!.poolDue) await takePartner(p, t);
  await w.chain.send([await openAccount(t.lead.address, t.lead.address, WSOL), await one.takeLead(t.lead.address, t.mint, await wallet(t.lead.address, WSOL))], [t.lead]);
  assert.equal(await w.vault(t.mint), 0n);
});

test("price: our quote equals the real trade, 40 trades of every size, both pools, both ways", async () => {
  const t = await w.launch(undefined, w.words("Exact", "EXCT"));
  const who = await w.person(900n);
  const compare = async (buy: boolean, amount: bigint) => {
    const q = t.place.on === "curve" ? quoteCurve(await w.curvePool(t.mint), w.config, buy, amount, await w.chain.now()) : quoteFull(await w.fullPool(t.mint), buy, amount);
    const done = buy ? await w.buy(who, t, amount) : await w.sell(who, t, amount);
    const [e] = one.readEvents(done.logs);
    assert.ok(e?.kind === "traded");
    assert.deepEqual([buy ? e.tokens : e.lamports, buy ? e.lamports : e.tokens, e.fee], [q.gets, q.pays, q.fee], `${t.place.on} ${buy} ${amount}`);
  };
  for (const n of [1_000n, 12_345n, 1_000_000n, 77_777_777n, SOL, 3n * SOL + 1n, 20n * SOL]) await compare(true, n);
  for (const n of [1_000_000n, 123_456_789n, 9_999_999_999_999n, 50_000_000_000_000n]) await compare(false, n);
  await compare(true, 300n * SOL); // ends the curve: takes only a part
  await w.fill(t, who).catch(() => {});
  if (t.place.on === "curve") {
    const { moveToFullPool } = await import("../lib/curve.ts");
    const { computeLimit } = await import("../lib/tx.ts");
    const move = await moveToFullPool(who, t.mint, w.curve);
    await w.chain.send([...move.instructions, computeLimit(600_000)], [who, ...move.nfts], w.tables);
    t.place = await w.fullPlace(t.mint, move);
  }
  for (const n of [1_000n, 54_321n, 10_000_000n, SOL, 7n * SOL + 3n, 60n * SOL]) await compare(true, n);
  for (const n of [1_000_000n, 987_654_321n, 7_777_777_777_777n, 40_000_000_000_000n]) await compare(false, n);
});

test("trade.least: a worse price than the shown one is refused", async () => {
  const t = await w.launch(undefined, w.words("Least", "LEAST"));
  const who = await w.person();
  const q = quoteCurve(await w.curvePool(t.mint), w.config, true, SOL, await w.chain.now());
  await w.buy(await w.person(), t, 20n * SOL); // somebody is faster
  const { wrap } = await import("../lib/tx.ts");
  await refused(
    w.chain.send([...(await wrap(who.address, SOL)), await openAccount(who.address, who.address, t.mint), await one.trade({ trader: who.address, mint: t.mint, place: t.place, buy: true, amount: SOL, least: q.gets })], [who], w.tables),
    /ExceededSlippage|slippage/i,
  );
});

// ---------------------------------------------------------------- links to tokens from elsewhere

async function foreign(): Promise<Launched> {
  // any mint works; a token of another launch stands in for one from elsewhere
  return w.launch(undefined, w.words("Foreign " + Math.random().toString(36).slice(2, 8), "F" + Math.random().toString(36).slice(2, 7)));
}

test("link: the fee is split in the trade itself and the partner takes it out", async () => {
  const t = await foreign();
  const p = await w.person(), trader = await w.person();
  await w.join(p, t.mint);
  const pot = await at.settings(), before0 = await w.chain.lamports(pot), traderBefore = await wealth(trader);
  await w.chain.send([await one.linkFee(trader.address, t.mint, p.address, 10n * SOL)], [trader]);
  const a = (await w.partner(t.mint, p.address))!;
  const fee = (10n * SOL * BigInt(RULES.fees.linkFeeBps)) / 10_000n;
  assert.equal(a.fees, fee);
  assert.equal(a.linkDue, (fee * BigInt(SHARES.partnerShareOfLinkFeeBps)) / 10_000n);
  assert.equal((await w.chain.lamports(pot)) - before0, fee - a.linkDue);
  // the project's part can only go to the treasury, whoever asks, and only what is above the rent
  const treasury = await wealth(w.treasury);
  await refused(w.chain.send([await one.sweep(trader.address)], [p]), "WrongAccount");
  await w.chain.send([await one.sweep(w.treasury.address)], [w.admin]);
  assert.equal((await wealth(w.treasury)) - treasury, fee - a.linkDue);
  await refused(w.chain.send([await one.sweep(w.treasury.address)], [w.admin]), "Nothing");
  assert.equal(traderBefore - (await wealth(trader)), fee + 5000n);
  const before = await wealth(p);
  await w.chain.send([await one.takeLink(p.address, t.mint)], [p]);
  assert.equal((await wealth(p)) - before, a.linkDue - 5000n);
  assert.equal((await w.partner(t.mint, p.address))!.linkDue, 0n);
  await refused(w.chain.send([await one.takeLink(p.address, t.mint)], [p]), "Nothing");
});

test("link.own-wallet and link.fee-without-swap: paying the fee to yourself always costs more than it brings", async () => {
  const t = await foreign();
  const p = await w.person(), second = await w.person();
  await w.join(p, t.mint);
  await w.chain.send([await one.linkFee(p.address, t.mint, p.address, 10n * SOL)], [p]);
  assert.equal((await w.partner(t.mint, p.address))!.fees, 0n);
  const start = (await wealth(p)) + (await wealth(second));
  for (let i = 0; i < 10; i++) await w.chain.send([await one.linkFee(second.address, t.mint, p.address, 40n * SOL)], [second]);
  await w.chain.send([await one.takeLink(p.address, t.mint)], [p]);
  const fees = (await w.partner(t.mint, p.address))!.fees;
  assert.ok(start - (await wealth(p)) - (await wealth(second)) >= (fees * 4n) / 10n);
});

test("link.fixed-fee: the fee follows from the rules; another token's partner is refused", async () => {
  const t = await foreign(), other = await foreign();
  const p = await w.person(), trader = await w.person();
  await w.join(p, other.mint);
  const ix = await one.linkFee(trader.address, other.mint, p.address, SOL);
  const { addressBytes, join } = await import("../lib/bytes.ts");
  const mixed = { ...ix, data: join(ix.data!.slice(0, 8) as Uint8Array, addressBytes(t.mint), ix.data!.slice(40) as Uint8Array) };
  await refused(w.chain.send([mixed], [trader]), "WrongAccount");
});

test("take: only the person themself can take earnings, and only to an own account", async () => {
  const t = await w.launch(undefined, w.words("Takers", "TAKE"));
  const p = await w.person(), thief = await w.person(), buyer = await w.person();
  await w.join(p, t.mint);
  await w.buy(buyer, t, 5n * SOL, p.address);
  await w.collect(t);
  for (const x of [thief, t.lead, p]) await w.chain.send([await openAccount(x.address, x.address, WSOL)], [x]);
  const mine = await wallet(thief.address, WSOL);
  await refused(w.chain.send([await one.takeLead(thief.address, t.mint, mine)], [thief]), "NotLead");
  await refused(w.chain.send([await one.takePartner(thief.address, t.mint, mine)], [thief]), /AccountNotInitialized|3012/);
  // the partner's own account, signed by the thief
  const ix = await one.takePartner(p.address, t.mint, mine);
  const forged = { ...ix, accounts: ix.accounts!.map((a, i) => (i === 0 ? { ...a, address: thief.address } : a)) };
  await refused(w.chain.send([forged], [thief]), /ConstraintSeeds|2006/);
  await refused(w.chain.send([ix], [p]), "WrongAccount");
  await refused(w.chain.send([await one.takeProject(thief.address, t.mint, mine)], [thief]), "WrongAccount");
});

test("link.empty-treasury: a trade works while the treasury has never held any SOL, also for the smallest fee", async () => {
  const { generateKeyPairSigner } = await import("@solana/kit");
  const empty = await generateKeyPairSigner(), t = await foreign(), trader = await w.person();
  await w.chain.send([await one.changeSettings(w.admin.address, empty.address, w.checker.address, w.curve)], [w.admin]);
  await w.chain.send([await one.linkFee(trader.address, t.mint, null, 200n)], [trader]);
  await w.chain.send([await one.linkFee(trader.address, t.mint, null, SOL)], [trader]);
  await w.chain.send([await one.changeSettings(w.admin.address, w.treasury.address, w.checker.address, w.curve)], [w.admin]);
});
