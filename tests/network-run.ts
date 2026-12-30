// The whole of Onefold on a real network node: opens the network with scripts/open-network.ts, starts the engine beside it
// and presses the buttons of the website. PROGRAM=onefold scripts/proofs-on-validator.sh tests/network-run.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createKeyPairFromPrivateKeyBytes, createKeyPairSignerFromBytes, createSignerFromKeyPair, generateKeyPairSigner, getTransactionDecoder, getTransactionEncoder, partiallySignTransaction, type Address, type KeyPairSigner, type Transaction,
} from "@solana/kit";
import { at, wallet as account } from "../lib/addresses.ts";
import { NETWORK } from "../lib/rules.ts";
import { openNetwork } from "../scripts/open-network.ts";
import { RealChain } from "./chain.ts";
import { drawing } from "./stage.ts";
import { SOL } from "./world.ts";
import type { Plan } from "../web/src/chain.ts";

const node = process.env.RPC_URL ?? "http://127.0.0.1:8899", chain = new RealChain(node);
Object.assign(process.env, { RPC_URL: node, SOURCES: "off", DATA_DIR: ":memory:", CHECK_SIGNING_SECRET: "22".repeat(32) });
const checker = await createSignerFromKeyPair(await createKeyPairFromPrivateKeyBytes(new Uint8Array(32).fill(0x22)));
const admin = await createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(readFileSync(process.env.ADMIN!, "utf8")) as number[])), treasury = await generateKeyPairSigner();
const person = async (sol = 50n) => {
  const p = await generateKeyPairSigner();
  await chain.fund(p.address, sol * SOL);
  return p;
};
await chain.fund(admin.address, 100n * SOL);
// Meteora has SOL at this address on the main network; a fresh validator does not
await chain.fund(await at.curveAuthority(), SOL);

console.log("1. Opening the network");
const before = await chain.lamports(admin.address);
const made = await openNetwork({ node, admin, treasury: treasury.address, checker: checker.address, send: true, say: (s) => console.log("  ", s) });
console.log(`   all of it cost ${Number(before - (await chain.lamports(admin.address))) / 1e9} SOL, without the program itself`);
Object.assign(NETWORK, made);
// a new address table can be used once the block it came with is final
await new Promise((r) => setTimeout(r, 15_000));
const { Engine } = await import("../engine/server.ts"), engine = new Engine(), port = await engine.start(0, true);
const { api, get, post, upload } = await import("../web/src/api.ts"), actions = await import("../web/src/actions.ts"), { review, send } = await import("../web/src/chain.ts");
api.base = `http://127.0.0.1:${port}`;
Object.assign(actions.network, { curve: made.curve, treasury: made.treasury, table: made.table });

const press = async (who: KeyPairSigner, what: string, plan: Plan) => {
  const start = Date.now(), r = await review(plan);
  await send(plan, r, {
    address: who.address,
    sign: async (bytes: Uint8Array) => getTransactionEncoder().encode((await partiallySignTransaction([who.keyPair], getTransactionDecoder().decode(bytes) as unknown as Transaction)) as never) as Uint8Array,
  });
  console.log(`   ${what}: ${Date.now() - start} ms`);
  return r;
};
const page = (mint: string) => get<import("../web/src/actions.ts").TokenPage>(`token/${mint}`);
const held = async (who: Address, mint: Address) => (await chain.data(await account(who, mint)).then((d) => (d ? new DataView(d.buffer, d.byteOffset).getBigUint64(64, true) : 0n)));
const until = async (what: string, ok: () => Promise<boolean>) => {
  for (let i = 0; i < 60; i++) if (await ok().catch(() => false)) return;
    else await new Promise((r) => setTimeout(r, 250));
  throw new Error(`waited 15 seconds for ${what}`);
};
const launch = async (who: KeyPairSigner, name: string, ticker: string, seed: number, buy: bigint) => {
  const picture = (await upload(new Blob([new Uint8Array(await drawing(seed))]))).id, c = await post<{ id: string; can: string; level: string }>("check", { name, ticker, about: `${name}, drawn by hand`, picture });
  assert.equal(c.can, "launch", `${name}: ${c.level}`);
  const plan = await actions.launch(who.address, c.id, buy);
  await press(who, `launch ${name} with a first buy`, plan);
  await until("the launch in the index", async () => (await page(plan.mint)).here !== null);
  return plan.mint;
};

try {
  console.log("2. Launching");
  const [ann, ben, cat] = await Promise.all([person(), person(), person()]);
  const boat = await launch(ann, "Paper Boat", "BOAT", 1, SOL);
  assert.ok((await held(ann.address, boat)) > 0n);
  const again = await post<{ can: string; first: { mint: string } }>("check", { name: "paper  b0at", ticker: "BOAT" });
  assert.deepEqual([again.can, again.first.mint], ["join", boat], "the second one is told that it exists");

  console.log("3. A partner earns and takes it out");
  await press(ben, "join", await actions.becomePartner(ben.address, { mint: boat, name: "Paper Boat" }));
  await press(cat, "buy through the link", await actions.trade(cat.address, await page(boat), true, 5n * SOL, 300, ben.address));
  await press(cat, "sell half of it", await actions.trade(cat.address, await page(boat), false, (await held(cat.address, boat)) / 2n, 300, ben.address));
  await until("the partner's page", async () => (await get<{ partner: { trades: number }[] }>(`person/${ben.address}`)).partner[0]?.trades === 2);
  const mine = (await get<{ partner: { poolDue: string; linkDue: string }[] }>(`person/${ben.address}`)).partner[0]!, had = await chain.lamports(ben.address);
  await press(ben, "take the earnings out", await actions.claim(ben.address, { mint: boat, name: "Paper Boat", poolDue: mine.poolDue, linkDue: mine.linkDue, page: await page(boat) }));
  assert.ok((await chain.lamports(ben.address)) > had);

  console.log("4. A copy comes home, as a group that is full at once");
  const copy = await launch(ben, "Origami Vessel", "ORIG", 2, 2n * SOL);
  await until("both pictures", async () => engine.store.one<{ n: number }>("select count(*) as n from token where grey is not null and first is not null")!.n === 2);
  // as if it had come from another launchpad with the same picture
  engine.store.run("update token set look = (select look from token where mint = ?), grey = (select grey from token where mint = ?) where mint = ?", boat, boat, copy);
  engine.store.run("update token set born_at = born_at - 5000 where mint = ?", boat);
  engine.shelf.refresh(copy);
  engine.shelf.refresh(boat);
  assert.equal(await engine.shelf.settle(copy), boat);
  const part = (await held(ben.address, copy)) / 2n, first = await held(ben.address, boat);
  const open = await actions.openGroup(ben.address, await page(copy), await page(boat), part, 1, part);
  await press(ben, "start a group and join it", open);
  await until("the group", async () => (await get<{ stage: string }>(`group/${open.group}`)).stage === "open");
  await press(cat, "run it, by somebody else", await actions.runGroup(cat.address, await get(`group/${open.group}`), await page(copy), await page(boat)));
  await until("the end of the run", async () => (await get<{ stage: string }>(`group/${open.group}`)).stage === "done");
  await press(ben, "take the first token out", await actions.leaveGroup(ben.address, await get(`group/${open.group}`), await page(copy), await page(boat)));
  assert.ok((await held(ben.address, boat)) > first);
  await press(ben, "swap the rest alone", await actions.swapHome(ben.address, await page(copy), await page(boat), await held(ben.address, copy), 300));
  assert.equal(await held(ben.address, copy), 0n);

  console.log("5. The page knows it all");
  const p = await page(boat), { trades } = await get<{ trades: unknown[] }>(`token/${boat}/trades`);
  assert.ok(trades.length >= 5 && p.copyList.length === 1);
  console.log(`   ${trades.length} trades, 1 copy, ${engine.shelf.size} tokens in the index`);
  console.log("The whole way works on a real network node.");
} finally {
  await engine.stop();
}
process.exit(0);
