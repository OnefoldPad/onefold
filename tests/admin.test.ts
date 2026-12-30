import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { at, wallet, WSOL } from "../lib/addresses.ts";
import * as one from "../lib/onefold.ts";
import { openAccount } from "../lib/tx.ts";
import { SOL, World, refused } from "./world.ts";

const w = await World.fast();

test("admin.setup: only once and only by the key that can update the program", async () => {
  const thief = await w.person();
  const { Reader } = await import("../lib/bytes.ts");
  const { ONEFOLD } = await import("../lib/addresses.ts");
  const program = new Reader((await w.chain.data(ONEFOLD))!, 4).address();
  await refused(w.chain.send([await one.setup(thief.address, program, thief.address, thief.address, w.curve)], [thief]), /already in use|NotAdmin/);
  await refused(w.chain.send([await one.changeSettings(thief.address, thief.address, thief.address, w.curve)], [thief]), "NotAdmin");
  await refused(w.chain.send([await one.acceptAdmin(thief.address)], [thief]), "NotAdmin");
});

test("admin.cannot-touch: with every setting in their hands the admin reaches no tokens and no earnings", async () => {
  const t = await w.launch(undefined, w.words("Untouched", "UNT"));
  const p = await w.person(), buyer = await w.person();
  await w.join(p, t.mint);
  await w.buy(buyer, t, 5n * SOL, p.address);
  await w.collect(t);
  const before = [await w.vault(t.mint), (await w.token(t.mint)).leadDue, (await w.partner(t.mint, p.address))!.poolDue];
  const admin = w.admin;
  await w.chain.send([await openAccount(admin.address, admin.address, WSOL)], [admin]);
  await w.chain.send([await one.changeSettings(admin.address, admin.address, admin.address, w.curve)], [admin]);
  const to = await wallet(admin.address, WSOL);
  await refused(w.chain.send([await one.takeLead(admin.address, t.mint, to)], [admin]), "NotLead");
  await refused(w.chain.send([await one.takePartner(admin.address, t.mint, to)], [admin]), /AccountNotInitialized|3012/);
  await refused(w.chain.send([await one.stillHere(admin.address, t.mint)], [admin]), "NotLead");
  // the project's own part is all that is left to take, and it leaves the others whole
  await w.chain.send([await one.takeProject(admin.address, t.mint, to)], [admin]);
  const token = await w.token(t.mint);
  assert.equal(await w.vault(t.mint), token.leadDue + token.partnersDue);
  assert.deepEqual([token.leadDue, (await w.partner(t.mint, p.address))!.poolDue], before.slice(1));
  await w.chain.send([await one.changeSettings(admin.address, w.treasury.address, w.checker.address, w.curve)], [admin]);
});

test("admin.hand-on: the next admin has to accept", async () => {
  const next = await w.person();
  await w.chain.send([await one.changeSettings(w.admin.address, w.treasury.address, w.checker.address, w.curve, next.address)], [w.admin]);
  assert.equal(one.readSettings((await w.chain.data(await at.settings()))!).admin, w.admin.address);
  await w.chain.send([await one.acceptAdmin(next.address)], [next]);
  assert.equal(one.readSettings((await w.chain.data(await at.settings()))!).admin, next.address);
  await refused(w.chain.send([await one.changeSettings(w.admin.address, w.treasury.address, w.checker.address, w.curve)], [w.admin]), "NotAdmin");
});

test("admin.real-days: the program that ships counts real days", async () => {
  assert.equal(one.readSettings((await w.chain.data(await at.settings()))!).day, 86_400n);
});

test("admin.few-calls: the program has no more instructions than the ones we know, and only two ask for the admin", () => {
  const source = readFileSync(new URL("../programs/onefold/src/lib.rs", import.meta.url), "utf8");
  const calls = [...source.matchAll(/pub fn (\w+)(?:<'info>)?\(\s*ctx/g)].map((m) => m[1]).sort();
  assert.deepEqual(calls, [
    "accept_admin", "apply", "burn_rest", "change_settings", "close_application", "close_group", "collect_curve", "collect_full", "collect_surplus", "count",
    "finish_run", "hand_over", "join", "join_group", "launch", "leave_group", "link_fee", "open_group", "rename", "setup", "start_run", "still_here", "sweep",
    "take_back", "take_lead", "take_link", "take_partner", "take_project", "trade", "vote",
  ].sort());
});
