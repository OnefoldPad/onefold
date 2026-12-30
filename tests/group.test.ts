import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSigner, type Address, type Instruction, type KeyPairSigner } from "@solana/kit";
import { getCreateAccountInstruction } from "@solana-program/system";
import {
  getInitializeMint2Instruction, getInitializePermanentDelegateInstruction, getInitializeTransferFeeConfigInstruction, getMintToInstruction,
  getInitializeTransferHookInstruction, getTransferInstruction,
} from "@solana-program/token-2022";
import { TOKEN_2022, TOKEN_PROGRAM, WSOL, at, wallet } from "../lib/addresses.ts";
import * as one from "../lib/onefold.ts";
import { DAY, RULES } from "../lib/rules.ts";
import { computeLimit, openAccount } from "../lib/tx.ts";
import { SOL, World, refused } from "./world.ts";

const w = await World.fast();
const HOUR = 3600;

/** A plain mint, or one with an odd extension. */
async function mint(program = TOKEN_PROGRAM, size = 82, odd?: (mint: Address) => Instruction): Promise<one.Coin> {
  const m = await generateKeyPairSigner();
  await w.chain.send(
    [
      getCreateAccountInstruction({ payer: w.admin, newAccount: m, lamports: 10_000_000n, space: size, programAddress: program }),
      ...(odd ? [odd(m.address)] : []),
      getInitializeMint2Instruction({ mint: m.address, decimals: 6, mintAuthority: w.admin.address }, { programAddress: program }),
    ],
    [w.admin, m],
  );
  return { mint: m.address, program };
}
async function give(coin: one.Coin, to: Address, amount: bigint) {
  const account = await wallet(to, coin.mint, coin.program);
  await w.chain.send(
    [
      await openAccount(w.admin.address, to, coin.mint, coin.program),
      ...(amount ? [getMintToInstruction({ mint: coin.mint, token: account, mintAuthority: w.admin, amount }, { programAddress: coin.program })] : []),
    ],
    [w.admin],
  );
}
let number = 0n;
async function group(p: { copy?: one.Coin; first?: one.Coin; floor?: bigint; cap?: bigint; seconds?: bigint; people?: bigint[] } = {}) {
  const starter = await w.person();
  const copy = p.copy ?? (await mint()), first = p.first ?? (await mint());
  const floor = p.floor ?? 500n, cap = p.cap ?? 1000n, seconds = p.seconds ?? BigInt(HOUR);
  const n = ++number, expires = (await w.chain.now()) + 600n;
  const sig = await w.pairSignature(starter.address, copy.mint, first.mint, floor, cap, expires);
  const ix = await one.openGroup({ starter: starter.address, number: n, copy, first, floor, cap, seconds, expires, sigAt: 0 });
  await w.chain.send([sig, ix], [starter]);
  const address = await at.group(starter.address, n);
  const people: KeyPairSigner[] = [];
  for (const amount of p.people ?? []) {
    const who = await w.person();
    await give(copy, who.address, amount);
    await give(first, who.address, 0n);
    await w.chain.send([await one.joinGroup(who.address, address, copy, amount)], [who]);
    people.push(who);
  }
  return { address, starter, copy, first, people, floor, cap };
}
type G = Awaited<ReturnType<typeof group>>;
const read = async (g: G) => one.readGroup((await w.chain.data(g.address))!);
const leave = async (g: G, who: KeyPairSigner, coin = g.copy) => w.chain.send([await one.leaveGroup(who.address, g.address, coin)], [who]);

/** Somebody runs the group and pays `brings` first tokens for the copies. */
async function run(g: G, runner: KeyPairSigner, brings: bigint, least: bigint, change?: (list: Instruction[]) => Instruction[]) {
  await give(g.copy, runner.address, 0n);
  await give(g.first, runner.address, brings);
  const joined = (await read(g)).joined, expires = (await w.chain.now()) + 90n;
  const pay = getTransferInstruction(
    { source: await wallet(runner.address, g.first.mint, g.first.program), destination: await wallet(g.address, g.first.mint, g.first.program), authority: runner, amount: brings },
    { programAddress: g.first.program },
  );
  const list = [
    await w.priceSignature(g.address, joined, least, expires), await one.startRun(runner.address, g.address, g.copy, g.first, least, expires, 0),
    pay, await one.finishRun(g.address, g.first),
  ];
  return w.chain.send(change ? change(list) : list, [runner]);
}

test("group.one-price: everybody gets the same price, exact to the last unit", async () => {
  const g = await group({ people: [100n, 233n, 1n] });
  const runner = await w.person();
  await refused(run(g, runner, 200n, 200n), "TooEarly");
  await w.chain.wait(HOUR);
  await run(g, runner, 200n, 200n);
  assert.deepEqual([(await read(g)).joined, (await read(g)).received], [334n, 200n]);
  for (const [i, amount] of [100n, 233n, 1n].entries()) {
    await leave(g, g.people[i]!, g.first);
    assert.equal(await w.held(g.people[i]!.address, g.first.mint), (amount * 200n) / 334n);
  }
  assert.equal(await w.held(runner.address, g.copy.mint), 334n);
  // cleaning up: rounding dust goes to the starter, the rent as well
  await give(g.first, g.starter.address, 0n);
  await w.chain.send([await one.closeGroup(g.starter.address, g.address, g.copy, g.first, { first: await wallet(g.starter.address, g.first.mint) })], [w.admin]);
  assert.equal(await w.held(g.starter.address, g.first.mint), 200n - 59n - 139n - 0n);
  assert.equal(await w.chain.data(g.address), null);
});

test("group.leave: tokens come back in full at any time before the run, also after its date", async () => {
  const g = await group({ people: [400n, 300n, 200n] });
  await leave(g, g.people[0]!);
  assert.equal(await w.held(g.people[0]!.address, g.copy.mint), 400n);
  await w.chain.wait(HOUR + 5);
  await leave(g, g.people[1]!);
  await w.chain.wait(30 * DAY);
  await refused(run(g, await w.person(), 100n, 100n), "GroupClosed");
  await leave(g, g.people[2]!);
  assert.equal(await w.held(g.people[2]!.address, g.copy.mint), 200n);
  assert.deepEqual([(await read(g)).joined, (await read(g)).people], [0n, 0]);
});

test("group.leave-twice: nobody leaves twice or with the tokens of somebody else", async () => {
  const g = await group({ people: [400n, 300n] });
  const [a, b] = g.people;
  await leave(g, a!);
  await refused(leave(g, a!), /AccountNotInitialized|3012/);
  const ix = await one.leaveGroup(b!.address, g.address, g.copy);
  await refused(w.chain.send([{ ...ix, accounts: ix.accounts!.map((x, i) => (i === 0 ? { ...x, address: a!.address } : x)) }], [a!]), /ConstraintSeeds|2006/);
  const to = { ...ix, accounts: ix.accounts!.slice() };
  to.accounts[5] = { ...to.accounts[5]!, address: await wallet(a!.address, g.copy.mint) };
  await refused(w.chain.send([to], [b!]), /ConstraintTokenOwner|2015/);
  // before the run nobody can ask for first tokens, after it nobody can ask for copies
  await refused(leave(g, b!, g.first), "WrongAccount");
  await w.chain.wait(HOUR);
  await run(g, await w.person(), 200n, 150n);
  await refused(leave(g, b!, g.copy), "WrongAccount");
  await leave(g, b!, g.first);
});

test("group.trap: a pair that Onefold did not sign cannot open, and a signature fits one starter and one pair", async () => {
  const starter = await w.person(), copy = await mint(), first = await mint(), trap = await mint();
  const expires = (await w.chain.now()) + 600n;
  const open = async (coin: one.Coin, floor = 500n, by = starter) =>
    one.openGroup({ starter: by.address, number: 1n, copy, first: coin, floor, cap: 1000n, seconds: 60n, expires, sigAt: 0 });
  const sig = await w.pairSignature(starter.address, copy.mint, first.mint, 500n, 1000n, expires);
  await refused(w.chain.send([computeLimit(300_000), await open(first)], [starter]), "NoCheck");
  await refused(w.chain.send([sig, await open(trap)], [starter]), "NoCheck");
  await refused(w.chain.send([sig, await open(first, 1n)], [starter]), "NoCheck");
  const thief = await w.person();
  await refused(w.chain.send([sig, await open(first, 500n, thief)], [thief]), "NoCheck");
});

test("group.skim: whoever runs it has to bring the fresh price, not only the lowest one", async () => {
  const g = await group({ people: [800n] });
  await w.chain.wait(HOUR);
  const runner = await w.person();
  await refused(run(g, runner, 399n, 0n), "BadPrice"); // below the group's own lowest price
  await refused(run(g, runner, 700n, 701n), "BadPrice"); // below what the engine saw a moment ago
  // the signed price cannot be lowered or left out
  await refused(
    run(g, runner, 500n, 700n, (l) => l.map((x, i) => (i === 1 ? { ...x, data: x.data!.map((b, j) => (j === 8 ? 1 : b)) } : x))),
    "NoCheck",
  );
  await run(g, runner, 702n, 701n);
  assert.equal((await read(g)).received, 702n);
});

test("group.no-finish: the copies cannot leave without the finish in the same transaction", async () => {
  const g = await group({ people: [800n] }), other = await group({ people: [10n], copy: g.copy, first: g.first });
  await w.chain.wait(HOUR);
  const runner = await w.person();
  await refused(run(g, runner, 700n, 700n, (l) => l.slice(0, 3)), "NoFinish");
  await refused(run(g, runner, 700n, 700n, (l) => [l[0]!, l[3]!, l[1]!, l[2]!]), /GroupClosed|NoFinish/);
  const wrong = await one.finishRun(other.address, g.first);
  await refused(run(g, runner, 700n, 700n, (l) => [...l.slice(0, 3), wrong]), "NoFinish");
  await refused(run(g, runner, 0n, 700n, (l) => [l[0]!, l[1]!, l[3]!]), "BadPrice");
  // nobody can join or leave in the middle of a run
  const inside = await one.leaveGroup(g.people[0]!.address, g.address, g.copy);
  await give(g.copy, runner.address, 5n);
  await assert.rejects(w.chain.send([inside], [runner]));
  assert.equal((await read(g)).stage, "open");
  assert.equal(await w.held(g.address, g.copy.mint), 800n);
});

test("group.end-date: one person cannot hold up the others; late joiners stay out", async () => {
  const g = await group({ people: [500n, 100n] });
  await w.chain.wait(HOUR);
  const late = await w.person();
  await give(g.copy, late.address, 5n);
  await refused(w.chain.send([await one.joinGroup(late.address, g.address, g.copy, 5n)], [late]), "GroupClosed");
  await leave(g, g.people[1]!); // changing your mind does not stop the rest
  await run(g, await w.person(), 300n, 250n);
  await leave(g, g.people[0]!, g.first);
  assert.equal(await w.held(g.people[0]!.address, g.first.mint), 300n);
});

test("group.limits: full, too long, closed too early", async () => {
  const g = await group({ people: [900n], cap: 1000n });
  const more = await w.person();
  await give(g.copy, more.address, 200n);
  await refused(w.chain.send([await one.joinGroup(more.address, g.address, g.copy, 101n)], [more]), "GroupFull");
  await refused(w.chain.send([await one.joinGroup(more.address, g.address, g.copy, 0n)], [more]), "Zero");
  await refused(w.chain.send([await one.closeGroup(g.starter.address, g.address, g.copy, g.first)], [w.admin]), "StillPeople");
  await w.chain.send([await one.joinGroup(more.address, g.address, g.copy, 100n)], [more]);
  await run(g, await w.person(), 600n, 500n); // full, so it may run before its date
  await refused(group({ seconds: BigInt(RULES.group.maxDays * DAY + 1) }), "TooLarge");
});

test("group.odd-tokens: transfer fees, permanent delegates and hooks are refused; plain newer tokens work", async () => {
  const p = { programAddress: TOKEN_2022 } as const;
  const fee = await mint(TOKEN_2022, 278, (m) =>
    getInitializeTransferFeeConfigInstruction({ mint: m, transferFeeConfigAuthority: null, withdrawWithheldAuthority: null, transferFeeBasisPoints: 100, maximumFee: 1000n }, p));
  const delegate = await mint(TOKEN_2022, 202, (m) => getInitializePermanentDelegateInstruction({ mint: m, delegate: w.admin.address }, p));
  const hook = await mint(TOKEN_2022, 234, (m) => getInitializeTransferHookInstruction({ mint: m, authority: w.admin.address, programId: w.admin.address }, p));
  for (const odd of [fee, delegate, hook]) {
    await refused(group({ copy: odd }), "OddToken");
    await refused(group({ first: odd }), "OddToken");
  }
  const g = await group({ copy: await mint(TOKEN_2022), people: [700n] });
  await w.chain.wait(HOUR);
  await run(g, await w.person(), 400n, 400n);
  await leave(g, g.people[0]!, g.first);
  assert.equal(await w.held(g.people[0]!.address, g.first.mint), 400n);
});

test("group.real-swap and home.one: copy to first token through both real pools, alone and as a group, with a price limit", async () => {
  const copy = await w.launch(undefined, w.words("Copy Kite", "KITEC")), first = await w.launch(undefined, w.words("First Kite", "KITEF"));
  const coin = { mint: copy.mint, program: TOKEN_PROGRAM }, goal = { mint: first.mint, program: TOKEN_PROGRAM };
  const a = await w.person(), b = await w.person();
  await w.buy(a, copy, 4n * SOL);
  await w.buy(b, copy, 2n * SOL);
  // alone: sell and buy in one transaction. The second half can only spend what the first half brought.
  const home = async (who: KeyPairSigner, amount: bigint, least: bigint) => [
    await openAccount(who.address, who.address, WSOL), await openAccount(who.address, who.address, first.mint),
    await one.trade({ trader: who.address, mint: copy.mint, place: copy.place, buy: false, amount, least: SOL }),
    await one.trade({ trader: who.address, mint: first.mint, place: first.place, buy: true, amount: SOL, least }), computeLimit(600_000),
  ];
  const some = (await w.held(a.address, copy.mint)) / 2n;
  await refused(w.chain.send(await home(a, some, 10n ** 15n), [a], w.tables), /slippage|ExceededSlippage/i);
  const done = await w.chain.send(await home(a, some, 1n), [a], w.tables);
  assert.ok(done.size <= 1232);
  assert.ok((await w.held(a.address, first.mint)) > 0n);

  // together
  const starter = await w.person(), n = ++number, expires = (await w.chain.now()) + 600n;
  const cap = 10n ** 15n, floor = 10n ** 12n;
  await w.chain.send(
    [
      await w.pairSignature(starter.address, copy.mint, first.mint, floor, cap, expires),
      await one.openGroup({ starter: starter.address, number: n, copy: coin, first: goal, floor, cap, seconds: 60n, expires, sigAt: 0 }),
    ],
    [starter],
  );
  const g = await at.group(starter.address, n);
  for (const p of [a, b]) await w.chain.send([await one.joinGroup(p.address, g, coin, await w.held(p.address, copy.mint))], [p]);
  await w.chain.wait(61);
  const joined = one.readGroup((await w.chain.data(g))!).joined, until = (await w.chain.now()) + 90n;
  const runner = await w.person();
  await w.chain.send([await openAccount(runner.address, runner.address, WSOL), await openAccount(runner.address, runner.address, copy.mint)], [runner]);
  const least = joined / 1000n;
  const spend = 2n * SOL;
  const go = await w.chain.send(
    [
      await w.priceSignature(g, joined, least, until), await one.startRun(runner.address, g, coin, goal, least, until, 0),
      await one.trade({ trader: runner.address, mint: copy.mint, place: copy.place, buy: false, amount: joined, least: spend }),
      // bought straight into the group's own account
      await one.trade({ trader: runner.address, mint: first.mint, place: first.place, buy: true, amount: spend, least: 1n, tokens: await wallet(g, first.mint) }),
      await one.finishRun(g, goal), computeLimit(800_000),
    ],
    [runner], w.tables,
  );
  assert.ok(go.size <= 1232, `group run ${go.size}`);
  for (const p of [a, b]) {
    await w.chain.send([await openAccount(p.address, p.address, first.mint), await one.leaveGroup(p.address, g, goal)], [p]);
    assert.ok((await w.held(p.address, first.mint)) > 0n);
  }
});
