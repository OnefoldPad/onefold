import { test } from "node:test";
import assert from "node:assert/strict";
import type { KeyPairSigner } from "@solana/kit";
import { nameMessage } from "../lib/check.ts";
import { at, wallet, WSOL } from "../lib/addresses.ts";
import * as one from "../lib/onefold.ts";
import { DAY, RULES } from "../lib/rules.ts";
import { computeLimit, openAccount } from "../lib/tx.ts";
import { SOL, World, refused, type Launched } from "./world.ts";

const w = await World.fast();
const QUIET = RULES.quiet.days * DAY, VOTE = RULES.vote.days * DAY, WAIT = RULES.vote.waitDays * DAY;

/** A token with holders whose lead has been silent for long enough. */
async function quiet(name: string, shares: bigint[] = [5n * SOL, 3n * SOL, 2n * SOL]) {
  const t = await w.launch(undefined, w.words(name, name.slice(0, 5).toUpperCase()));
  const holders: KeyPairSigner[] = [];
  for (const s of shares) {
    const p = await w.person();
    await w.buy(p, t, s);
    holders.push(p);
  }
  await w.chain.wait(QUIET + 1);
  return { t, holders };
}
const apply = async (t: Launched, who: KeyPairSigner, n = 0) =>
  w.chain.send([await one.applyToLead(who.address, t.mint, n, await w.pools(t), "I will answer every week")], [who]);
const vote = async (t: Launched, who: KeyPairSigner, yes = true, amount?: bigint, n = 0) =>
  w.chain.send([await one.castVote(who.address, t.mint, n, yes, amount ?? (await w.held(who.address, t.mint)))], [who]);
const back = async (t: Launched, who: KeyPairSigner, n = 0) => w.chain.send([await one.takeBack(who.address, t.mint, n)], [who]);
const count = async (t: Launched, n = 0) => w.chain.send([await one.countVotes(t.mint, n, await w.pools(t))], [w.admin]);
async function hand(t: Launched, n = 0, collectFirst = true) {
  const lead = (await w.token(t.mint)).lead;
  const over = await one.handOver(w.admin.address, t.mint, n, lead, await w.pools(t), t.place.on === "full" ? t.place.leadNft : null);
  const list = collectFirst ? await one.collectAll(t.mint, t.place, await w.spare()) : [];
  return w.chain.send([...list, over, computeLimit(600_000)], [w.admin]);
}

test("vote.full-path: quiet, apply, vote, wait, new lead; every step too early is refused", async () => {
  const t = await w.launch(undefined, w.words("Full Path", "PATH"));
  const holder = await w.person(), next = await w.person();
  await w.buy(holder, t, 5n * SOL);
  await w.chain.wait(QUIET - 5);
  await refused(apply(t, next), "NotQuiet");
  await w.chain.wait(6);
  await refused(apply(t, t.lead), "AlreadyLead");
  await apply(t, next);
  const tokens = await w.held(holder.address, t.mint);
  await vote(t, holder);
  assert.equal(await w.held(holder.address, t.mint), 0n, "voting tokens rest in the program");
  await refused(count(t), "VoteOpen");
  await w.chain.wait(VOTE);
  await refused(vote(t, holder, true, 1n), "VoteOver");
  await count(t);
  await refused(count(t), "VoteOver");
  await refused(hand(t), "TooEarly");
  await w.chain.wait(WAIT);
  await hand(t);
  const token = await w.token(t.mint);
  assert.equal(token.lead, next.address);
  await refused(hand(t), /TooEarly|LeadIsBack/);
  await back(t, holder);
  assert.equal(await w.held(holder.address, t.mint), tokens, "every token comes back");
  assert.equal((await w.application(t.mint, 0)).stage, "done");
});

test("vote.account-made-before: nobody can block an application by making its token account first", async () => {
  const { t } = await quiet("Blocked"), stranger = await w.person(), next = await w.person();
  const application = await at.application(t.mint, 0);
  await w.chain.send([await openAccount(stranger.address, application, t.mint)], [stranger]);
  await apply(t, next);
  assert.equal((await w.application(t.mint, 0))!.applicant, next.address);
});

test("vote.rules: no quorum, a tie or a no leave the lead where they are", async () => {
  const { t, holders: [a, b, c] } = await quiet("Quorum", [20n * SOL, 30n * SOL, SOL / 100n]);
  const next = await w.person();
  await apply(t, next);
  await vote(t, c!);
  await w.chain.wait(VOTE + 1);
  await refused(count(t), "TooFewVotes");
  // a new try: exactly as much no as yes
  await w.chain.wait(DAY);
  await refused(count(t), "TooLate");
  await apply(t, next, 1);
  const same = await w.held(b!.address, t.mint);
  await vote(t, a!, true, same, 1);
  await vote(t, b!, false, same, 1);
  await w.chain.wait(VOTE + 1);
  await refused(count(t, 1), "VotedNo");
  await refused(hand(t, 1), "TooEarly");
  assert.equal((await w.token(t.mint)).lead, t.lead.address);
});

test("vote.same-tokens-twice: moved tokens cannot vote again, and nobody votes both ways", async () => {
  const { t, holders: [a] } = await quiet("Twice");
  await apply(t, await w.person());
  const mine = await w.held(a!.address, t.mint);
  await vote(t, a!);
  await refused(vote(t, a!, true, 1n), /insufficient funds|0x1\b/);
  const other = await w.person();
  await w.chain.send([await openAccount(other.address, other.address, t.mint)], [other]);
  // take the tokens out, give them to somebody else, vote again: still counted once
  await back(t, a!);
  assert.equal((await w.application(t.mint, 0)).yes, 0n);
  const move = { programAddress: (await import("../lib/addresses.ts")).TOKEN_PROGRAM, accounts: [
    { address: await wallet(a!.address, t.mint), role: 1 }, { address: await wallet(other.address, t.mint), role: 1 }, { address: a!.address, role: 2 },
  ], data: (await import("../lib/bytes.ts")).join(Uint8Array.of(3), (await import("../lib/bytes.ts")).little(mine, 8)) };
  await w.chain.send([move as never], [a!]);
  await vote(t, other);
  const p = await w.application(t.mint, 0);
  assert.deepEqual([p.yes, p.no, p.voters], [mine, 0n, 1]);
  await refused(vote(t, other, false, 1n), /OtherSide|insufficient/);
});

test("vote.flash: tokens borrowed for one transaction leave no votes behind", async () => {
  const { t, holders: [a] } = await quiet("Flash");
  await apply(t, await w.person());
  const all = await w.held(a!.address, t.mint);
  await w.chain.send([await one.castVote(a!.address, t.mint, 0, true, all), await one.takeBack(a!.address, t.mint, 0)], [a!]);
  const p = await w.application(t.mint, 0);
  assert.deepEqual([p.yes, p.no, p.voters], [0n, 0n, 0]);
  assert.equal(await w.held(a!.address, t.mint), all);
});

test("vote.withdraw-after-end: tokens come out before the count and the result stays", async () => {
  const { t, holders: [a] } = await quiet("After End");
  await apply(t, await w.person());
  await vote(t, a!);
  await w.chain.wait(VOTE + 1);
  const yes = (await w.application(t.mint, 0)).yes;
  await back(t, a!);
  assert.equal((await w.application(t.mint, 0)).yes, yes);
  await count(t);
});

test("vote.flash-count and vote.shrink: moving the pool cannot fail or force a vote", async () => {
  const { t, holders: [a] } = await quiet("Pool Moves", [8n * SOL]);
  const whale = await w.person(1000n);
  // a whale holds nearly everything when the vote starts, and sells it all before the count: the larger number counts
  await w.buy(whale, t, 60n * SOL);
  await apply(t, await w.person());
  await vote(t, a!);
  await w.sell(whale, t, await w.held(whale.address, t.mint));
  await w.chain.wait(VOTE + 1);
  const p = await w.application(t.mint, 0);
  const enough = p.yes * 10_000n >= p.outside * BigInt(RULES.vote.turnoutBps);
  assert.ok(enough);
  // somebody buys for a moment so that the count fails; the next count, without them, passes
  const small = await quiet("Small One", [SOL]);
  await apply(small.t, await w.person());
  await vote(small.t, small.holders[0]!);
  await w.chain.wait(VOTE + 1);
  await w.buy(whale, small.t, 80n * SOL);
  await refused(count(small.t), "TooFewVotes");
  await w.sell(whale, small.t, await w.held(whale.address, small.t.mint));
  await count(small.t);
});

test("vote.side-by-side: junk applications do not stop a real one", async () => {
  const { t, holders: [a, b] } = await quiet("Junk");
  for (let i = 0; i < 5; i++) await apply(t, await w.person(), i);
  const real = await w.person();
  await apply(t, real, 5);
  await vote(t, a!, true, undefined, 5);
  await vote(t, b!, true, undefined, 0);
  await w.chain.wait(VOTE + 1);
  await count(t, 5);
  await w.chain.wait(WAIT);
  await hand(t, 5);
  assert.equal((await w.token(t.mint)).lead, real.address);
  await refused(count(t, 0), /LeadIsBack|TooLate/);
  await back(t, b!, 0); // tokens in a stopped application come out as well
});

test("lead.still-here-stops: one tap stops the vote and the waiting time", async () => {
  const { t, holders: [a] } = await quiet("Back Again");
  await apply(t, await w.person());
  await vote(t, a!);
  await w.chain.send([await one.stillHere(t.lead.address, t.mint)], [t.lead]);
  await refused(vote(t, a!, true, 1n), "LeadIsBack");
  await w.chain.wait(VOTE + 1);
  await refused(count(t), "LeadIsBack");
  await back(t, a!);
  // again, and this time the lead comes back in the last minute of the waiting time
  await w.chain.wait(QUIET);
  await apply(t, await w.person(), 1);
  await vote(t, a!, true, undefined, 1);
  await w.chain.wait(VOTE + 1);
  await count(t, 1);
  await w.chain.wait(WAIT - 60);
  await w.chain.send([await one.stillHere(t.lead.address, t.mint)], [t.lead]);
  await w.chain.wait(61);
  await refused(hand(t, 1), "LeadIsBack");
  assert.equal((await w.token(t.mint)).lead, t.lead.address);
  await refused(w.chain.send([await one.stillHere(a!.address, t.mint)], [a!]), "NotLead");
});

for (const place of ["curve", "full"] as const)
  test(`lead.handover-keeps-earnings: ${place} pool`, async () => {
    const { t, holders: [a, b] } = await quiet("Keeps " + place);
    if (place === "full") {
      await w.fill(t);
      await w.collect({ ...t, place: { on: "curve", pool: await at.curvePool(w.curve, t.mint), config: w.curve } });
      await w.chain.send([await one.collectSurplus(t.mint, { on: "curve", pool: await at.curvePool(w.curve, t.mint), config: w.curve }, await w.spare())], [w.admin]);
      await w.buy(a!, t, 20n * SOL);
      await w.buy(b!, t, 20n * SOL);
    }
    const next = await w.person(), old = t.lead;
    await apply(t, next);
    await vote(t, a!);
    if (place === "full") {
      const whale = await w.person(1000n);
      await w.buy(whale, t, 150n * SOL);
      await vote(t, whale);
    }
    await w.chain.wait(VOTE + 1);
    await count(t);
    await w.chain.wait(WAIT);
    await w.buy(b!, t, 5n * SOL);
    await refused(hand(t, 0, false), "CollectFirst");
    await hand(t);
    const due = (await w.partner(t.mint, old.address))!.poolDue;
    assert.ok(due > 0n);
    assert.equal((await w.token(t.mint)).leadDue, 0n);
    await w.buy(b!, t, 5n * SOL);
    await w.collect(t);
    const now = (await w.token(t.mint)).leadDue;
    assert.ok(now > 0n);
    for (const p of [old, next]) await w.chain.send([await openAccount(p.address, p.address, WSOL)], [p]);
    await refused(w.chain.send([await one.takeLead(old.address, t.mint, await wallet(old.address, WSOL))], [old]), "NotLead");
    await w.chain.send([await one.takePartner(old.address, t.mint, await wallet(old.address, WSOL))], [old]);
    await w.chain.send([await one.takeLead(next.address, t.mint, await wallet(next.address, WSOL))], [next]);
    assert.equal(await w.held(old.address, WSOL), due);
    assert.equal(await w.held(next.address, WSOL), now);
    // edit rights moved as well
    const words = w.words("New Start " + place, "NEW"), checked = await w.checked(words);
    const edit = async (who: KeyPairSigner) =>
      w.chain.send([await w.sign(nameMessage("rename", who.address, t.mint, 0, checked, words)), await one.rename({ lead: who.address, mint: t.mint, past: 0, words, checked, sigAt: 0 })], [who]);
    await refused(edit(old), "NotLead");
    await edit(next);
    // the old lead can come back, but only the same way
    await refused(apply(t, old, 1), "NotQuiet");
    await w.chain.wait(QUIET + 1);
    await apply(t, old, 1);
  });

test("vote.wrong-accounts: another token's pool, or another person's votes, are refused", async () => {
  const { t, holders: [a, b] } = await quiet("Accounts");
  const other = await quiet("Others");
  const who = await w.person();
  const [right, wrongPool] = [await one.applyToLead(who.address, t.mint, 0, await w.pools(t), "x"), await one.applyToLead(who.address, other.t.mint, 0, await w.pools(other.t), "x")];
  await refused(w.chain.send([{ ...right, accounts: right.accounts!.map((x, i) => (i === 5 || i === 6 ? wrongPool.accounts![i]! : x)) }], [who]), "WrongAccount");
  await refused(w.chain.send([{ ...right, accounts: right.accounts!.map((x, i) => (i === 6 ? wrongPool.accounts![i]! : x)) }], [who]), "WrongAccount");
  await apply(t, who);
  await vote(t, a!);
  // b tries to take a's tokens
  const ix = await one.takeBack(a!.address, t.mint, 0);
  const forged = { ...ix, accounts: ix.accounts!.map((x, i) => (i === 0 ? { ...x, address: b!.address } : x)) };
  await refused(w.chain.send([forged], [b!]), /ConstraintSeeds|2006/);
  const p = await one.takeBack(a!.address, t.mint, 0);
  const elsewhere = { ...p, accounts: p.accounts!.slice() };
  elsewhere.accounts[4] = { ...elsewhere.accounts[4]!, address: await wallet(b!.address, t.mint) };
  await refused(w.chain.send([elsewhere], [a!]), /ConstraintTokenOwner|2015/);
  await refused(w.chain.send([await one.applyToLead(who.address, t.mint, 1, await w.pools(t), "")], [who]), "BadText");
  await refused(w.chain.send([await one.applyToLead(who.address, t.mint, 1, await w.pools(t), "x".repeat(281))], [who]), "BadText");
});

test("vote.close: cleaning up needs an ended vote and an empty box, and returns the rent", async () => {
  const { t, holders: [a] } = await quiet("Close");
  const who = await w.person();
  await apply(t, who);
  await vote(t, a!);
  const close = async () => w.chain.send([await one.closeApplication(who.address, t.mint, 0, null)], [w.admin]);
  await refused(close(), "TooEarly");
  await w.chain.wait(VOTE + DAY + 1);
  await refused(close(), "StillVotes");
  await back(t, a!);
  const before = await w.chain.lamports(who.address);
  await close();
  assert.ok((await w.chain.lamports(who.address)) > before);
  assert.equal(await w.chain.data(await at.application(t.mint, 0)), null);
});
