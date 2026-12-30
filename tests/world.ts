// Everything a test needs: people, a signing engine, a launch in one call, trades, checks of the whole balance.
import { SHARES } from "../lib/shares.ts";
import { generateKeyPairSigner, signBytes, type Address, type Instruction, type KeyPairSigner } from "@solana/kit";
import { sha256 } from "@noble/hashes/sha2.js";
import { Reader, addressBytes, utf8 } from "../lib/bytes.ts";
import { ONEFOLD, TOKEN_PROGRAM, WSOL, at, tableAddresses, wallet } from "../lib/addresses.ts";
import { nameMessage, pairMessage, priceMessage, signatureInstruction, type Checked, type Words } from "../lib/check.ts";
import * as one from "../lib/onefold.ts";
import {
  FULL_CONFIG, createCurve, moveToFullPool, readCurveConfig, readCurvePool, readFullPool, type CurveConfig,
} from "../lib/curve.ts";
import { computeLimit, openAccount, unwrap, wrap, type Tables } from "../lib/tx.ts";
import { FastChain, LOADER, Refused, type Chain, type Done } from "./chain.ts";

export const SOL = 1_000_000_000n;
export const COIN = 1_000_000n;

export type Launched = { mint: Address; lead: KeyPairSigner; words: Words; checked: Checked; place: one.Place };

export class World {
  chain: Chain;
  admin!: KeyPairSigner;
  checker!: KeyPairSigner;
  treasury!: KeyPairSigner;
  curve!: Address;
  config!: CurveConfig;
  tables: Tables = {};
  constructor(chain: Chain) {
    this.chain = chain;
  }

  static async fast(): Promise<World> {
    const chain = new FastChain();
    const world = new World(chain);
    const admin = await world.person(1000n);
    await world.start(admin, async (program) => {
      const data = new Uint8Array(chain.svm.getAccount(program).exists ? (chain.svm.getAccount(program) as { data: Uint8Array }).data : new Uint8Array(200));
      data.set([3, 0, 0, 0], 0);
      data[12] = 1;
      data.set(addressBytes(admin.address), 13);
      chain.put(program, LOADER, data);
    });
    return world;
  }

  /** `prove` makes the admin the key that may update the program, where the chain has not done that itself. */
  async start(admin: KeyPairSigner, prove?: (programData: Address) => Promise<void>) {
    this.admin = admin;
    this.checker = await generateKeyPairSigner();
    this.treasury = await this.person(1n);
    const config = await generateKeyPairSigner();
    this.curve = config.address;
    const program = new Reader((await this.chain.data(ONEFOLD))!, 4).address();
    await prove?.(program);
    await this.chain.send([await createCurve(config, admin, SHARES.leadShareOfPoolSidePct)], [admin, config]);
    await this.chain.send(
      [
        await one.setup(admin.address, program, this.treasury.address, this.checker.address, this.curve),
        await openAccount(admin.address, this.treasury.address, WSOL),
      ],
      [admin],
    );
    // Meteora keeps SOL at this address on mainnet, to lend the rent for new pools
    await this.chain.fund(await at.curveAuthority(), SOL);
    const list = await tableAddresses(this.curve, this.treasury.address);
    this.tables = { [await this.chain.table(list, admin)]: list };
    this.config = readCurveConfig((await this.chain.data(this.curve))!);
  }

  async person(sol = 100n): Promise<KeyPairSigner> {
    const p = await generateKeyPairSigner();
    await this.chain.fund(p.address, sol * SOL);
    return p;
  }

  async sign(message: Uint8Array, by = this.checker): Promise<Instruction> {
    return signatureInstruction(addressBytes(by.address), await signBytes(by.keyPair.privateKey, message), message);
  }

  async checked(words: Words, more: Partial<Checked> = {}): Promise<Checked> {
    return {
      key: sha256(utf8(`${words.name}|${words.ticker}`.toLowerCase())).slice(0, 16), similar: null, replaces: null, expires: (await this.chain.now()) + 600n, ...more,
    };
  }

  words(name = "Paper Boat", ticker = "BOAT"): Words {
    return { name, ticker, uri: `https://onefold.test/m/${name.length}${ticker}` };
  }

  async launch(lead?: KeyPairSigner, words = this.words(), more: Partial<Checked> = {}, firstBuy = 0n): Promise<Launched & { done: Done }> {
    lead ??= await this.person();
    const mint = await generateKeyPairSigner();
    const checked = await this.checked(words, more);
    const sig = await this.sign(nameMessage("launch", lead.address, mint.address, 0, checked, words));
    const pool = await at.curvePool(this.curve, mint.address);
    const place: one.Place = { on: "curve", pool, config: this.curve };
    const list = [sig, await one.launch({ lead: lead.address, mint: mint.address, curve: this.curve, words, checked, sigAt: 0 })];
    if (firstBuy) list.push(...(await this.buyList(lead.address, mint.address, place, firstBuy)));
    const done = await this.chain.send([...list, computeLimit(600_000)], [lead, mint], this.tables);
    return { mint: mint.address, lead, words, checked, place, done };
  }

  async buyList(who: Address, mint: Address, place: one.Place, amount: bigint, partner?: Address | null, part = true) {
    return [
      ...(await wrap(who, amount)), await openAccount(who, who, mint),
      await one.trade({ trader: who, mint, place, partner, buy: true, amount, least: 0n, part: part && place.on === "curve" }), await unwrap(who),
    ];
  }
  async buy(who: KeyPairSigner, t: Launched, amount: bigint, partner?: Address | null) {
    return this.chain.send([...(await this.buyList(who.address, t.mint, t.place, amount, partner)), computeLimit(500_000)], [who], this.tables);
  }
  async sell(who: KeyPairSigner, t: Launched, amount: bigint, partner?: Address | null) {
    return this.chain.send(
      [
        await openAccount(who.address, who.address, WSOL),
        await one.trade({ trader: who.address, mint: t.mint, place: t.place, partner, buy: false, amount, least: 0n }), await unwrap(who.address),
        computeLimit(500_000),
      ],
      [who], this.tables,
    );
  }
  async join(who: KeyPairSigner, mint: Address) {
    return this.chain.send([await one.joinToken(who.address, mint)], [who]);
  }

  // reading
  async token(mint: Address) {
    return one.readToken((await this.chain.data(await at.token(mint)))!);
  }
  async partner(mint: Address, who: Address) {
    const d = await this.chain.data(await at.partner(mint, who));
    return d && one.readPartner(d);
  }
  async application(mint: Address, n: number) {
    return one.readApplication((await this.chain.data(await at.application(mint, n)))!);
  }
  async curvePool(mint: Address) {
    return readCurvePool((await this.chain.data(await at.curvePool(this.curve, mint)))!);
  }
  async fullPool(mint: Address) {
    return readFullPool((await this.chain.data(await at.fullPool(FULL_CONFIG, mint)))!);
  }
  async held(owner: Address, mint: Address, program: Address = TOKEN_PROGRAM): Promise<bigint> {
    return this.amount(await wallet(owner, mint, program));
  }
  async amount(account: Address): Promise<bigint> {
    const d = await this.chain.data(account);
    return d ? new Reader(d, 64).u64() : 0n;
  }
  async vault(mint: Address) {
    return this.held(await at.token(mint), WSOL);
  }
  async spare() {
    return wallet(this.treasury.address, WSOL);
  }

  async collect(t: Launched, payer = this.admin) {
    const list = await one.collectAll(t.mint, t.place, await this.spare());
    return this.chain.send([...list, computeLimit(500_000)], [payer], this.tables);
  }

  /** Buys until the curve ends and moves the token to its full pool. Changes `t.place`. */
  async fill(t: Launched, buyer?: KeyPairSigner, partner?: Address | null): Promise<KeyPairSigner> {
    buyer ??= await this.person(1000n);
    await this.buy(buyer, t, 200n * SOL, partner);
    const payer = await this.person(10n);
    const move = await moveToFullPool(payer, t.mint, this.curve);
    await this.chain.send([...move.instructions, computeLimit(600_000)], [payer, ...move.nfts], this.tables);
    t.place = await this.fullPlace(t.mint, move);
    return buyer;
  }
  /** Meteora makes the larger position first, so which one is the lead's depends on how the fee is shared. The owner decides. */
  async fullPlace(mint: Address, move: { pool: Address; nfts: KeyPairSigner[] }): Promise<one.Place & { on: "full" }> {
    const token = addressBytes(await at.token(mint)), [a, b] = move.nfts.map((n) => n.address) as [Address, Address];
    const first = (await this.chain.data(await at.positionNft(a)))!.slice(32, 64).every((v, i) => v === token[i]);
    return { on: "full", pool: move.pool, leadNft: first ? a : b, projectNft: first ? b : a };
  }

  async pools(t: Launched): Promise<one.Pools> {
    return { curvePool: await at.curvePool(this.curve, t.mint), fullPool: t.place.on === "full" ? t.place.pool : null };
  }

  async pairSignature(starter: Address, copy: Address, first: Address, floor: bigint, cap: bigint, expires: bigint) {
    return this.sign(pairMessage(starter, copy, first, floor, cap, expires));
  }
  async priceSignature(group: Address, joined: bigint, least: bigint, expires: bigint) {
    return this.sign(priceMessage(group, joined, least, expires));
  }
}

/** The transaction has to fail with this error. */
export async function refused(run: Promise<unknown>, word: string | RegExp): Promise<void> {
  try {
    await run;
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    const all = e.message + "\n" + e.logs.join("\n");
    if (typeof word === "string" ? all.includes(word) : word.test(all)) return;
    throw new Error(`refused, but not because of ${word}:\n${all}`);
  }
  throw new Error(`this should have been refused with ${word}`);
}
