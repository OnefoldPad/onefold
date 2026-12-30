// The other things people do on the website, with the functions the pages use, through the engine: partner links, claiming, votes, and bringing copies home.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { Address } from "@solana/kit";
import { DAY, RULES } from "../lib/rules.ts";
import { Stage, drawing } from "./stage.ts";
import { SOL } from "./world.ts";
import { pushy } from "./pushy.ts";

const s = await Stage.open();
after(() => s.close());
const actions = await import("../web/src/actions.ts"), { get, post, Problem } = await import("../web/src/api.ts");
type Person = Awaited<ReturnType<import("../engine/market.ts").Market["person"]>>;
const person = (who: string) => get<Person>(`person/${who}`);
let picture = 900;
const pic = async () => s.upload(await drawing(picture++));
const [lead, partner, buyer, other] = await Promise.all([s.person(), s.person(), s.person(), s.person()]);

const boat = await s.launch(lead, { name: "Paper Boat", ticker: "BOAT", about: "A small boat folded from paper", picture: await pic() });
const held = (who: Address, mint: string) => s.world.held(who, mint as Address);

test("partner.whole-way: join, share a link, somebody else trades, claim; the page shows what was earned and never beside the size of a trade", async () => {
  await s.press(partner, await actions.becomePartner(partner.address, { mint: boat, name: "Paper Boat" }));
  await assert.rejects(actions.becomePartner(partner.address, { mint: boat, name: "Paper Boat" }).then((p) => s.press(partner, p)));
  const page = await s.page(boat);
  await s.press(buyer, await actions.trade(buyer.address, page, true, 10n * SOL, 100, partner.address));
  // the own link brings nothing
  await s.press(partner, await actions.trade(partner.address, page, true, 5n * SOL, 100, partner.address));
  const p = await person(partner.address), mine = p.partner[0]!;
  assert.deepEqual([p.partner.length, mine.trades, mine.traders, mine.rank], [1, 1, 1, 1]);
  assert.ok(BigInt(mine.poolDue) > 0n);
  assert.ok(p.feed.every((f) => !("sol" in f) && !("earned" in f)), "no amounts beside the trades");
  const before = await s.world.chain.lamports(partner.address);
  const r = await s.press(partner, await actions.claim(partner.address, { mint: boat, name: "Paper Boat", poolDue: mine.poolDue, linkDue: mine.linkDue, page: await s.page(boat) }));
  assert.equal(r.comes[0]?.ticker, "SOL");
  assert.ok((await s.world.chain.lamports(partner.address)) > before);
  const later = (await person(partner.address)).partner[0]!;
  assert.deepEqual([later.poolDue, later.taken], ["0", mine.poolDue]);
  const { partners } = await get<{ partners: { wallet: string; earned: string }[] }>("ranking");
  assert.deepEqual(partners.map((x) => [x.wallet, x.earned]), [[partner.address, mine.poolDue]]);
});

test("wallet.pushy: wallets that put instructions of their own into a transaction can launch, rename and trade", async () => {
  const { review, send, NoGo } = await import("../web/src/chain.ts"), long = "A long name with many letters 32";
  const press = async (plan: Parameters<typeof send>[0], count: number, place: "front" | "behind") => {
    const asked: number[] = [], sig = await send(plan, await review(plan), pushy(lead, count, place, asked)); await s.engine.home.follow(); return { sig, asked: asked.length };
  };
  const launch = async (name: string, ticker: string, buy: bigint) => actions.launch(lead.address, (await s.check({ name, ticker, about: "Something of its own", picture: await pic() })).id, buy);
  // behind the cost settings, where wallets put them today: one signature is enough
  for (const [n, name, ticker, buy] of [[0, "Copper Teapot", "TEAPOT", SOL], [1, "Marble Otter", "OTTER", SOL], [4, "Basalt Violin", "VIOLIN", 0n]] as const) {
    const plan = await launch(name, ticker, buy); assert.equal((await press(plan, n, "behind")).asked, 1);
    await s.engine.home.pool(plan.mint); assert.equal((await s.page(plan.mint)).name, name);
  }
  // at the very front: the result is moved, the site notices before anything is sent and asks once more
  for (const [n, name, ticker] of [[1, "Thistle Drum", "DRUM"], [2, long, "LONGTICKER"], [4, "Pewter Heron", "HERON"]] as const) {
    const plan = await launch(name, ticker, 0n); assert.equal((await press(plan, n, "front")).asked, 2);
    await s.engine.home.pool(plan.mint); assert.equal((await s.page(plan.mint)).name, name);
    assert.equal((await press(await actions.trade(lead.address, await s.page(plan.mint), true, SOL, 100, null), n, "front")).asked, 1, "a trade has no check result, so nothing can move");
    if (n !== 2) continue;
    const next = await s.check({ name: "Thistle Trumpet", ticker: "TRUMPET", picture: await pic(), own: plan.mint });
    assert.equal((await press(await actions.rename(lead.address, await s.page(plan.mint), next.id), n, "front")).asked, 2);
  }
  // a first buy fills the transaction: nothing is sent, and the person is told what to do
  await assert.rejects(press(await launch("Granite Kite", "GKITE", SOL), 1, "front"), (e: Error) => e instanceof NoGo && /without a first buy/.test(e.message));
});

test("chart.steps: trades of one minute are one candle", async () => {
  for (const [range, step] of [["1H", 60], ["1D", 900], ["1W", 3600]] as const) {
    const { points } = await get<{ points: number[][] }>(`token/${boat}/chart?range=${range}`);
    assert.ok(points.length && points.every((p) => p[0]! % step === 0), JSON.stringify(points)); assert.equal(new Set(points.map((p) => p[0])).size, points.length);
  }
});

test("lead.whole-way: the lead claims, goes quiet, somebody applies, holders vote, the role moves, everybody takes their tokens back", async () => {
  await s.press(lead, await actions.claimLead(lead.address, await s.page(boat)));
  await assert.rejects(actions.applyToLead(other.address, await s.page(boat), "I will bring the boat to the sea").then((p) => s.press(other, p)), /quiet|active/i);
  s.pass((RULES.quiet.days + 1) * DAY);
  await s.look(boat);
  await s.press(other, await actions.trade(other.address, await s.page(boat), true, 2n * SOL, 100, null));
  const quiet = await get<{ tokens: { token: { mint: string } }[] }>("quiet");
  assert.ok(quiet.tokens.some((t) => t.token.mint === boat));
  await s.press(other, await actions.applyToLead(other.address, await s.page(boat), "I will bring the boat to the sea"));
  const a = (await s.page(boat)).home!.applications[0]!;
  assert.deepEqual([a.applicant, a.plan], [other.address, "I will bring the boat to the sea"]);
  const has = await held(buyer.address, boat);
  await s.press(buyer, await actions.vote(buyer.address, await s.page(boat), a.number, true, has));
  assert.equal(await held(buyer.address, boat), 0n);
  assert.deepEqual((await person(buyer.address)).votes.map((v) => [v.amount, v.yes]), [[String(has), true]]);
  s.pass(RULES.vote.days * DAY + 60);
  await s.press(buyer, await actions.countVote(buyer.address, await s.page(boat), a.number));
  s.pass(RULES.vote.waitDays * DAY + 60);
  await s.press(other, await actions.handOver(other.address, await s.page(boat), a.number));
  const page = await s.page(boat);
  assert.equal(page.home!.lead, other.address);
  await s.press(buyer, await actions.takeBack(buyer.address, page, a.number));
  assert.equal(await held(buyer.address, boat), has);
});

test("home.whole-way: a copy is swapped alone and as a group, both into the first token", async () => {
  const [ann, ben, runner] = await Promise.all([s.person(), s.person(), s.person()]);
  const copy = await s.launch(ann, { name: "Lamplight", ticker: "LAMP", about: "A light at the end of the street", picture: await pic() });
  await s.press(ann, await actions.trade(ann.address, await s.page(copy), true, 6n * SOL, 100, null));
  await s.press(ben, await actions.trade(ben.address, await s.page(copy), true, 6n * SOL, 100, null));
  await assert.rejects(post("home-quote", { copy, first: boat, amount: "1000000" }), (e: unknown) => e instanceof Problem && e.status === 409, "not a copy, so no way home");
  await s.pretend(copy, boat);
  const load = async () => [await s.page(copy), await s.page(boat)] as const;
  const [c, f] = await load();
  assert.equal(c.copyOf?.mint, boat);
  const has = await held(ann.address, copy), part = has / 4n;
  const q = await post<{ gets: string }>("home-quote", { copy, first: boat, amount: String(part) });
  const alone = await s.press(ann, await actions.swapHome(ann.address, c, f, part, 100));
  assert.deepEqual(alone.leaves.map((x) => x.ticker), ["LAMP"]);
  const came = await held(ann.address, boat);
  assert.ok(came * 100n >= BigInt(q.gets) * 99n, "never below the limit that the page shows");
  assert.equal(came, alone.comes.find((x) => x.ticker === "BOAT")!.amount, "what the window said is what came");

  const open = await actions.openGroup(ann.address, c, f, has, 1, part);
  await s.press(ann, open);
  const g = () => get<{ address: string; floor: string; cap: string; stage: string; people: number; joined: string }>(`group/${open.group}`);
  await s.press(ben, await actions.joinGroup(ben.address, await g(), c, f, part));
  assert.deepEqual([(await g()).people, (await g()).joined], [2, String(part * 2n)]);
  await assert.rejects(actions.runGroup(runner.address, await g(), c, f).then((p) => s.press(runner, p)), "too early");
  s.pass(DAY + 60);
  await s.press(runner, await actions.runGroup(runner.address, await g(), ...(await load())));
  assert.equal((await g()).stage, "done");
  const before = await held(ann.address, boat);
  await s.press(ann, await actions.leaveGroup(ann.address, await g(), c, f));
  await s.press(ben, await actions.leaveGroup(ben.address, await g(), c, f));
  assert.equal((await held(ann.address, boat)) - before, await held(ben.address, boat), "one price for everybody");
  assert.deepEqual([await held(runner.address, copy), await held(runner.address, boat)], [0n, 0n]);
});
