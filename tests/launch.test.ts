import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSigner } from "@solana/kit";
import { nameMessage } from "../lib/check.ts";
import { at, wallet, WSOL } from "../lib/addresses.ts";
import * as one from "../lib/onefold.ts";
import { launchSettings, readCurvePool } from "../lib/curve.ts";
import { SHARES } from "../lib/shares.ts";
import { Reader } from "../lib/bytes.ts";
import { computeLimit, openAccount } from "../lib/tx.ts";
import { SOL, World, refused } from "./world.ts";

const w = await World.fast();

test("launch: check result, token, pool and first buy in one signature", async () => {
  const lead = await w.person();
  const t = await w.launch(lead, w.words("One Kite", "KITE"), {}, 2n * SOL);
  const token = await w.token(t.mint);
  assert.equal(token.lead, lead.address);
  assert.equal(token.name, "One Kite");
  assert.equal(one.readIdea((await w.chain.data(await at.idea(t.checked.key)))!).mint, t.mint);
  assert.ok((await w.held(lead.address, t.mint)) > 0n);
  const supply = new Reader((await w.chain.data(t.mint))!, 36).u64();
  assert.equal(supply, 1_000_000_000_000_000n);
  assert.ok(t.done.size <= 1232);
});

test("launch.size: the longest allowed name, ticker and address still fit in one transaction", async () => {
  const words = { name: "N".repeat(32), ticker: "T".repeat(10), uri: "https://onefold.test/m/" + "a".repeat(22) };
  const t = await w.launch(undefined, words, {}, SOL);
  assert.ok(t.done.size <= 1232 - 40, `size ${t.done.size}`);
});

test("launch.no-check: without a signature, or signed by somebody else, nothing starts", async () => {
  const lead = await w.person(), mint = await generateKeyPairSigner();
  const words = w.words("No Check", "NOCHK"), checked = await w.checked(words);
  const go = { lead: lead.address, mint: mint.address, curve: w.curve, words, checked, sigAt: 0 };
  await refused(w.chain.send([computeLimit(400_000), await one.launch(go)], [lead, mint], w.tables), "NoCheck");
  const wrong = await generateKeyPairSigner();
  const sig = await w.sign(nameMessage("launch", lead.address, mint.address, 0, checked, words), wrong);
  await refused(w.chain.send([sig, await one.launch(go)], [lead, mint], w.tables), "NoCheck");
});

test("launch.stolen-check: a result works for one wallet and one mint only", async () => {
  const lead = await w.person(), thief = await w.person(), mint = await generateKeyPairSigner(), other = await generateKeyPairSigner();
  const words = w.words("Stolen", "STLN"), checked = await w.checked(words);
  const sig = await w.sign(nameMessage("launch", lead.address, mint.address, 0, checked, words));
  await refused(w.chain.send([sig, await one.launch({ lead: thief.address, mint: mint.address, curve: w.curve, words, checked, sigAt: 0 })], [thief, mint], w.tables), "NoCheck");
  await refused(w.chain.send([sig, await one.launch({ lead: lead.address, mint: other.address, curve: w.curve, words, checked, sigAt: 0 })], [lead, other], w.tables), "NoCheck");
});

test("launch.swapped-name: name, ticker, address, key and notes cannot be changed after the check", async () => {
  const lead = await w.person(), mint = await generateKeyPairSigner();
  const words = w.words("Honest", "HNST"), checked = await w.checked(words);
  const sig = await w.sign(nameMessage("launch", lead.address, mint.address, 0, checked, words));
  const changed = [
    { words: { ...words, name: "Famous" }, checked }, { words: { ...words, ticker: "FMS" }, checked }, { words: { ...words, uri: words.uri + "x" }, checked },
    { words, checked: { ...checked, key: new Uint8Array(16) } }, { words, checked: { ...checked, similar: lead.address } },
    { words, checked: { ...checked, replaces: lead.address } }, { words, checked: { ...checked, expires: checked.expires + 1n } },
  ];
  for (const c of changed)
    await refused(w.chain.send([sig, await one.launch({ lead: lead.address, mint: mint.address, curve: w.curve, sigAt: 0, ...c })], [lead, mint], w.tables), "NoCheck");
  // moving a letter from the name into the ticker must not give the same hash
  await refused(
    w.chain.send([sig, await one.launch({ lead: lead.address, mint: mint.address, curve: w.curve, sigAt: 0, checked, words: { ...words, name: "Hones", ticker: "tHNST" } })], [lead, mint], w.tables),
    "NoCheck",
  );
});

test("launch.old-check: a result is only good for ten minutes", async () => {
  const words = w.words("Old News", "OLD");
  await refused(w.launch(undefined, words, { expires: (await w.chain.now()) - 1n }), "OldCheck");
});

test("launch.race: the second launch of the same idea fails", async () => {
  const words = w.words("Race", "RACE");
  await w.launch(undefined, words);
  await refused(w.launch(undefined, words), "IdeaTaken");
});

test("launch.replace-dead: a dead token gives its idea free only when the engine names it", async () => {
  const words = w.words("Second Life", "LIFE");
  const dead = await w.launch(undefined, words);
  await refused(w.launch(undefined, words, { replaces: (await w.person()).address }), "IdeaTaken");
  const fresh = await w.launch(undefined, words, { replaces: dead.mint });
  assert.equal(one.readIdea((await w.chain.data(await at.idea(fresh.checked.key)))!).mint, fresh.mint);
  // and naming a token where none is registered fails too
  await refused(w.launch(undefined, w.words("Never Seen", "NVR"), { replaces: dead.mint }), "IdeaTaken");
});

test("launch.appeal: the page can show the similar token, because the program keeps it", async () => {
  const first = await w.launch(undefined, w.words("Tall Tree", "TREE"));
  const second = await w.launch(undefined, w.words("Tall Trees", "TREES"), { similar: first.mint });
  assert.equal((await w.token(second.mint)).similar, first.mint);
});

test("launch.bad-text: empty, too long and control characters are refused", async () => {
  for (const words of [
    { name: "", ticker: "A", uri: "https://a" }, { name: "x".repeat(33), ticker: "A", uri: "https://a" }, { name: "a", ticker: "A".repeat(11), uri: "https://a" },
    { name: "a\nb", ticker: "A", uri: "https://a" }, { name: "a", ticker: "A", uri: "" }, { name: "a\u0000b", ticker: "A", uri: "https://a" },
  ])
    await refused(w.launch(undefined, words), "BadText");
});

test("launch.signature-shape: a signature instruction that points elsewhere is refused", async () => {
  const lead = await w.person(), mint = await generateKeyPairSigner();
  const words = w.words("Pointer", "PTR"), checked = await w.checked(words);
  const good = await w.sign(nameMessage("launch", lead.address, mint.address, 0, checked, words));
  const ix = await one.launch({ lead: lead.address, mint: mint.address, curve: w.curve, words, checked, sigAt: 1 });
  // position 1 is the launch itself, not a signature
  await refused(w.chain.send([good, ix], [lead, mint], w.tables), "NoCheck");
  // the same signature, but its message is read from instruction 0 by number instead of from itself
  const data = Uint8Array.from(good.data!);
  data[14] = 0; data[15] = 0;
  const ix0 = await one.launch({ lead: lead.address, mint: mint.address, curve: w.curve, words, checked, sigAt: 0 });
  await refused(w.chain.send([{ ...good, data }, ix0], [lead, mint], w.tables), "NoCheck");
});

test("rename.path: new name, old name on record, the check is needed again", async () => {
  const t = await w.launch(undefined, w.words("First Name", "FIRST"));
  const words = w.words("Second Name", "SECOND"), checked = await w.checked(words);
  const sig = await w.sign(nameMessage("rename", t.lead.address, t.mint, 0, checked, words));
  const go = await one.rename({ lead: t.lead.address, mint: t.mint, past: 0, words, checked, sigAt: 0 });
  await refused(w.chain.send([computeLimit(300_000), go], [t.lead]), "NoCheck");
  // a result for a launch is not a result for a rename
  await refused(w.chain.send([await w.sign(nameMessage("launch", t.lead.address, t.mint, 0, checked, words)), go], [t.lead]), "NoCheck");
  await w.chain.send([sig, go], [t.lead]);
  const old = one.readPast((await w.chain.data(await at.past(t.mint, 0)))!);
  assert.deepEqual([old.name, old.ticker, old.lead], ["First Name", "FIRST", t.lead.address]);
  assert.equal((await w.token(t.mint)).name, "Second Name");
  assert.ok(Buffer.from((await w.chain.data(await at.metadata(t.mint)))!).includes("Second Name"));
  // the same result cannot be used a second time
  await refused(w.chain.send([sig, await one.rename({ lead: t.lead.address, mint: t.mint, past: 1, words, checked, sigAt: 0 })], [t.lead]), "NoCheck");
  // both ideas stay taken: nobody can pick up the old name of a living token
  await refused(w.launch(undefined, w.words("First Name", "FIRST")), "IdeaTaken");
  await refused(w.launch(undefined, w.words("Second Name", "SECOND")), "IdeaTaken");
});

test("rename.only-lead: nobody else can change a name", async () => {
  const t = await w.launch(undefined, w.words("Mine", "MINE"));
  const thief = await w.person();
  const words = w.words("Yours", "YOURS"), checked = await w.checked(words);
  const sig = await w.sign(nameMessage("rename", thief.address, t.mint, 0, checked, words));
  await refused(w.chain.send([sig, await one.rename({ lead: thief.address, mint: t.mint, past: 0, words, checked, sigAt: 0 })], [thief]), "NotLead");
});

test("rename.same-idea: new links for the same name and ticker", async () => {
  const t = await w.launch(undefined, w.words("Same", "SAME"));
  const words = { ...t.words, uri: "https://onefold.test/m/new" }, checked = await w.checked(words);
  const sig = await w.sign(nameMessage("rename", t.lead.address, t.mint, 0, checked, words));
  await w.chain.send([sig, await one.rename({ lead: t.lead.address, mint: t.mint, past: 0, words, checked, sigAt: 0 })], [t.lead]);
  assert.equal((await w.token(t.mint)).uri, words.uri);
});

test("curve.settings: everything is locked, nothing is held back, the fee is the one in the rules", () => {
  const s = launchSettings(SHARES.leadShareOfPoolSidePct);
  assert.equal(s.creatorPermanentLockedLiquidityPercentage + s.partnerPermanentLockedLiquidityPercentage, 100);
  assert.equal(Number(s.lockedVesting.cliffUnlockAmount) + Number(s.lockedVesting.amountPerPeriod), 0);
  assert.equal(Number(s.poolFees.baseFee.cliffFeeNumerator), 10_000_000);
  assert.ok(Number(s.migrationQuoteThreshold) > 10e9, "Meteora's service only moves pools with more than 10 SOL");
});

test("curve.rest: what the curve did not sell is burned, and nobody can take it", async () => {
  const { fetchRest } = await import("../lib/curve.ts");
  const t = await w.launch(undefined, w.words("Ashes", "ASH"));
  await w.fill(t);
  const fees = await at.fees();
  const supply = async () => new Reader((await w.chain.data(t.mint))!, 36).u64();
  const before = await supply();
  await w.chain.send([await openAccount(w.admin.address, fees, t.mint), await fetchRest(t.mint, w.curve)], [w.admin]);
  const rest = await w.held(fees, t.mint);
  if (rest > 0n) await w.chain.send([await one.burnRest(t.mint)], [w.admin]);
  assert.equal(await w.held(fees, t.mint), 0n);
  assert.equal(await supply(), before - rest);
  assert.equal(readCurvePool((await w.chain.data(await at.curvePool(w.curve, t.mint)))!).progress, 3);
});
void wallet; void WSOL;
