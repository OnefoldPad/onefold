// The whole of Onefold on one stage: the in-memory chain behind a node address, the engine with its models, and wallets that sign what the website prepares.
import { getTransactionDecoder, getTransactionEncoder, partiallySignTransaction, type Address, type KeyPairSigner, type Transaction } from "@solana/kit";
import sharp from "sharp";
import { FastChain } from "./chain.ts";
import { LocalNode } from "./node.ts";
import { World } from "./world.ts";
import { NETWORK } from "../lib/rules.ts";
import type { Plan, Review } from "../web/src/chain.ts";
import type { Result, Answer } from "../engine/check.ts";

process.env.SOURCES ??= "off";
process.env.DATA_DIR ??= ":memory:";
process.env.CHECK_SIGNING_SECRET = "11".repeat(32);

export class Stage {
  world!: World;
  node!: LocalNode;
  engine!: import("../engine/server.ts").Engine;
  port = 0;
  private clock!: { ahead: number };

  static async open(o: { background?: boolean; port?: number; fair?: boolean } = {}): Promise<Stage> {
    const s = new Stage();
    s.world = await World.fast();
    const chain = s.world.chain as FastChain;
    s.node = new LocalNode(chain);
    process.env.RPC_URL = await s.node.start();
    // the engine reads its settings when it is loaded, so it is loaded only now
    const [{ Engine }, { clock }, { createKeyPairFromPrivateKeyBytes, createSignerFromKeyPair }, one] = await Promise.all([
      import("../engine/server.ts"), import("../engine/store.ts"), import("@solana/kit"), import("../lib/onefold.ts"),
    ]);
    const checker = await createSignerFromKeyPair(await createKeyPairFromPrivateKeyBytes(new Uint8Array(32).fill(0x11)));
    s.world.checker = checker;
    await chain.send([await one.changeSettings(s.world.admin.address, s.world.treasury.address, checker.address, s.world.curve)], [s.world.admin]);
    Object.assign(NETWORK, { curve: s.world.curve, treasury: s.world.treasury.address, table: Object.keys(s.world.tables)[0] });
    s.clock = clock;
    s.setTime();
    s.engine = new Engine();
    // one machine plays all visitors here, so it may ask as often as it likes, unless a test is about exactly that
    if (!o.fair) (s.engine as unknown as { pace: object }).pace = new Proxy({}, { get: () => ({ take: () => 0 }) });
    // tests move the clock and the shelf by hand, so answers are made anew each time
    if (!o.fair) (s.engine as unknown as { once: object }).once = (_: string, __: number, make: () => unknown) => make();
    // the in-memory chain forgets a block as soon as the next one is there, so the engine must not keep one for the next visitor
    let block: { value: unknown; at: number } | null = null;
    Object.defineProperty(s.engine, "block", { get: () => block && { ...block, at: 0 }, set: (b) => (block = b) });
    s.port = await s.engine.start(o.port ?? 0, o.background ?? false);
    const { api } = await import("../web/src/api.ts"), { network } = await import("../web/src/actions.ts");
    api.base = `http://127.0.0.1:${s.port}`;
    Object.assign(network, { curve: NETWORK.curve, treasury: NETWORK.treasury, table: NETWORK.table });
    return s;
  }
  private setTime() {
    const { svm } = this.world.chain as FastChain, c = svm.getClock();
    c.unixTimestamp = BigInt(Math.floor(Date.now() / 1000) + this.clock.ahead);
    svm.setClock(c);
  }
  /** Lets days pass on the chain and in the engine. */
  pass(seconds: number) {
    this.clock.ahead += seconds;
    this.setTime();
    const { svm } = this.world.chain as FastChain, c = svm.getClock();
    c.slot += BigInt(Math.round(seconds * 2.5));
    svm.setClock(c);
  }
  person = (sol = 100n) => this.world.person(sol);
  wallet = (who: KeyPairSigner) => ({
    address: who.address,
    sign: async (bytes: Uint8Array) => getTransactionEncoder().encode((await partiallySignTransaction([who.keyPair], getTransactionDecoder().decode(bytes) as unknown as Transaction)) as never) as Uint8Array,
  });
  /** What the website does when somebody presses a button and confirms: try it out, sign, send, and wait until the engine knows. */
  async press(who: KeyPairSigner, plan: Plan): Promise<Review & { signature: string }> {
    this.setTime();
    const { review, send } = await import("../web/src/chain.ts");
    const r = await review(plan), signature = await send(plan, r, this.wallet(who));
    await this.engine.home.follow();
    return { ...r, signature };
  }
  async upload(data: Buffer): Promise<string> {
    const { upload } = await import("../web/src/api.ts");
    return (await upload(new Blob([new Uint8Array(data)]))).id;
  }
  async check(input: { name: string; ticker: string; about?: string; picture?: string; x?: string; website?: string; own?: string }): Promise<Result> {
    return (await import("../web/src/api.ts")).post<Result>("check", input);
  }
  async appeal(id: string, text: string): Promise<Answer> {
    return (await import("../web/src/api.ts")).post<Answer>("appeal", { id, text });
  }
  /** Check, launch, and the engine has read everything. */
  async launch(who: KeyPairSigner, input: { name: string; ticker: string; about?: string; picture: string }, buy = 0n): Promise<Address> {
    const actions = await import("../web/src/actions.ts");
    const c = await this.check(input);
    if (c.can !== "launch") throw new Error(`${input.name}: ${c.level} with ${c.first?.name}`);
    const plan = await actions.launch(who.address, c.id, buy);
    await this.press(who, plan);
    await this.engine.home.pool(plan.mint);
    return plan.mint;
  }
  page = (mint: string) => import("../web/src/api.ts").then((a) => a.get<import("../web/src/actions.ts").TokenPage>(`token/${mint}`));
  /** Reads the pool again, as the engine does every few seconds. */
  look = (mint: Address) => this.engine.home.pool(mint);
  /** Puts a live token from elsewhere on the shelf. */
  stranger(t: { mint: string; name: string; ticker: string; bornAt?: number; holders?: number; liquidity?: number; trades?: number; verified?: boolean; icon?: string }) {
    const at = Math.floor(Date.now() / 1000) + this.clock.ahead;
    this.engine.shelf.learn([{
      mint: t.mint as Address, name: t.name, ticker: t.ticker, icon: t.icon ?? "", decimals: 6, program: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address, holders: t.holders ?? 900, liquidity: t.liquidity ?? 40_000,
      trades: t.trades ?? 300, volume: 9_000, priceUsd: 0.001, change: 3, worth: 1_000_000, bornAt: t.bornAt ?? at - 90 * 86_400, x: "", website: "", verified: t.verified ?? false, tags: [], pool: "", supply: 1e9, from: "Jupiter",
    }], at);
  }
  /** Makes a token look like a younger copy of another one, as if both had come from other launchpads with the same picture. */
  async pretend(copy: Address, first: Address) {
    const { shelf } = this.engine;
    this.engine.store.run("update token set look = (select look from token where mint = ?), grey = (select grey from token where mint = ?), picture_state = 1 where mint = ?", first, first, copy);
    this.engine.store.run("update token set born_at = born_at - 5000 where mint = ?", first);
    shelf.refresh(copy);
    shelf.refresh(first);
    await shelf.settle(copy);
  }
  async close() {
    await this.engine.stop();
    await this.node.stop();
  }
}

/** A picture of coloured shapes that is different for every number. */
export function drawing(seed: number, edit = ""): Promise<Buffer> {
  let n = seed * 7919 + 17;
  const r = (most: number) => (n = (n * 48271) % 2147483647) % most;
  const colour = () => `hsl(${r(360)} ${50 + r(50)}% ${25 + r(50)}%)`;
  const shapes = Array.from({ length: 7 }, () => {
    const x = r(400), y = r(400), a = 60 + r(200), b = 60 + r(200);
    return [`<rect x="${x}" y="${y}" width="${a}" height="${b}" fill="${colour()}" transform="rotate(${r(90)} 256 256)"/>`, `<ellipse cx="${x}" cy="${y}" rx="${a / 2}" ry="${b / 2}" fill="${colour()}"/>`,
      `<path d="M${x} ${y}L${r(512)} ${r(512)}L${r(512)} ${r(512)}Z" fill="${colour()}"/>`][r(3)];
  }).join("");
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="${colour()}"/>${shapes}${edit}</svg>`)).png().toBuffer();
}
