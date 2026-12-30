// The check from start to end: what somebody typed, everything alike that is live, one clear result, the appeal, and the signature.
import { randomBytes } from "node:crypto";
import { createKeyPairFromPrivateKeyBytes, getAddressFromPublicKey, signBytes, type Address } from "@solana/kit";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8 } from "../lib/bytes.ts";
import { at } from "../lib/addresses.ts";
import { nameMessage, pairMessage, priceMessage, type Checked, type Words } from "../lib/check.ts";
import * as one from "../lib/onefold.ts";
import { RULES } from "../lib/rules.ts";
import { SETTINGS } from "./settings.ts";
import { forbidden } from "./allowed.ts";
import type { Brain } from "./brain.ts";
import { appeal as judge, type Finding, type Idea } from "./compare.ts";
import type { Files } from "./files.ts";
import { asHttps, download } from "./net.ts";
import * as node from "./node.ts";
import { BadPicture, keep } from "./picture.ts";
import { NUDE, sentence, type Shelf, type TokenRow } from "./shelf.ts";
import * as sources from "./sources.ts";
import { blob, now, vector, type Store } from "./store.ts";
import { plain, tight, tightTicker } from "./words.ts";

/** Something the visitor can put right. The words are shown on the page. */
export class Wrong extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** The kept prices of the last day, counted back from the newest one. */
export const past = (spark: string | null): [number, number][] => {
  const all = spark ? (JSON.parse(spark) as [number, number][]) : [], last = all.at(-1)?.[0] ?? 0;
  return all.filter(([at]) => last - at <= 87_600).map(([at, p]) => [Math.max(0, now() - at), p]);
};

export type Input = { name: string; ticker: string; about: string; picture: string; x: string; website: string };
export type Card = {
  mint: string; name: string; ticker: string; picture: string; holders: number | null; here: boolean; bornAt: number; trades: number; liquidity: number; change: number; price: number; worth: number;
  verified: boolean;
  /** The last 24 hours as [seconds ago, price]. */
  spark: [number, number][];
};
export type Match = { token: Card; level: Finding["level"]; name: Finding["name"]; ticker: Finding["ticker"]; picture: Finding["picture"]; meaning: Finding["meaning"]; ordinary: boolean };
export type Result = {
  id: string; kind: "launch" | "rename"; level: "clear" | "similar" | "medium" | "strong"; can: "launch" | "appeal" | "join"; first: Card | null; matches: Match[];
  /** False while the picture is missing. */
  complete: boolean;
  compared: { tokens: number; pictures: number; age: number; asked: string[]; missed: string[] }; took: number;
};
export type Answer = { pass: boolean; why: string; text: string; similar: Card | null };

const clean = (v: unknown, most: number) => (typeof v === "string" ? v.normalize("NFC").replace(/[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, " ").replace(/\s+/g, " ").trim().slice(0, most) : "");
export function readInput(body: Record<string, unknown>): Input {
  const name = clean(body.name, 100), ticker = clean(body.ticker, 40).replace(/^\$/, "").toUpperCase().replace(/\s/g, ""), about = clean(body.about, 400);
  if (!name) throw new Wrong("Please type a name.");
  if (!ticker) throw new Wrong("Please type a ticker.");
  if (utf8(name).length > RULES.launch.nameMaxBytes) throw new Wrong(`The name is too long. It can have ${RULES.launch.nameMaxBytes} letters.`);
  if (utf8(ticker).length > RULES.launch.tickerMaxBytes) throw new Wrong(`The ticker is too long. It can have ${RULES.launch.tickerMaxBytes} letters.`);
  if (!plain(name) || !/^[\p{L}\p{N}]+$/u.test(ticker)) throw new Wrong("Please use letters and numbers in the name and the ticker.");
  const web = (v: unknown, what: string) => {
    let s = clean(v, 200);
    if (!s) return "";
    if (what === "X" && /^@?\w{1,15}$/.test(s)) s = `x.com/${s.replace("@", "")}`;
    const url = sources.link(/^https?:\/\//i.test(s) ? s : `https://${s}`).replace(/^http:/, "https:");
    if (!url || !new URL(url).hostname.includes(".")) throw new Wrong(`The ${what} link cannot be read.`);
    if (what === "X" && !/^https:\/\/(www\.)?(x|twitter)\.com\//.test(url)) throw new Wrong("The X link has to start with x.com.");
    return url;
  };
  const input = { name, ticker, about, picture: /^[\w-]{22}$/.test(String(body.picture ?? "")) ? String(body.picture) : "", x: web(body.x, "X"), website: web(body.website, "website") };
  if (forbidden(`${name} ${ticker} ${about}`)) throw new Wrong("This cannot be launched here. Nothing sexual with children is allowed.", 403);
  return input;
}

/** The idea's place in the register on chain. */
export const keyOf = (name: string, ticker: string) => sha256(utf8(`${tight(name)}|${tightTicker(ticker)}`)).slice(0, 16);

type Saved = { id: string; at: number; input: Input; result: Result; answer: Answer | null; kind: "launch" | "rename"; own: string | null };

export class Checks {
  store: Store;
  shelf: Shelf;
  brain: Brain;
  files: Files;
  private asked = new Map<string, number>();
  private keys: Promise<{ pair: CryptoKeyPair; address: Address }> | null = null;
  constructor(store: Store, shelf: Shelf, brain: Brain, files: Files) {
    this.store = store;
    this.shelf = shelf;
    this.brain = brain;
    this.files = files;
  }

  card = (t: TokenRow): Card => ({
    mint: t.mint, name: t.name, ticker: t.ticker, picture: `/p/${t.mint}`, holders: t.holders, here: Boolean(t.here), bornAt: t.born_at, trades: t.trades, liquidity: Math.round(t.liquidity), change: t.change,
    price: t.price_usd, worth: Math.round(t.worth), verified: Boolean(t.verified),
    spark: past(t.spark),
  });

  /** Takes in a picture: reads it, refuses nude ones, keeps a square copy and its prints. */
  async upload(data: Uint8Array): Promise<{ id: string; url: string }> {
    const seen = await this.brain.picture(data, { both: true, nude: true });
    if (seen.width < 64 || seen.height < 64) throw new BadPicture("The picture is too small. Please use at least 256 x 256.");
    if (seen.nude >= NUDE) throw new Wrong("This picture cannot be used. Nude pictures are not allowed.", 403);
    const id = this.files.keep(new Uint8Array(await keep(data)), "image/webp");
    this.store.put("upload", ["id"], { id, grey: seen.prints.grey, look: blob(seen.seen), mirror: blob(seen.mirror!), at: now() });
    return { id, url: `/m/${id}` };
  }

  /** Asks the public sources about exactly this name and ticker, because the index cannot know every live token. */
  private async ask(name: string, ticker: string): Promise<{ asked: string[]; missed: string[] }> {
    if (!SETTINGS.sources) return { asked: [], missed: [] };
    const words = [...new Set([name, ticker, tight(name)].map((w) => w.toLowerCase()))].filter((w) => w.length > 1);
    const fresh = words.filter((w) => Date.now() - (this.asked.get(w) ?? 0) > 300_000);
    if (this.asked.size > 20_000) this.asked.clear();
    const asked = new Set<string>(), missed = new Set<string>();
    if (!fresh.length) return { asked: ["Jupiter", "DexScreener"], missed: [] };
    const from = async (source: string, work: Promise<sources.Market[]>) => {
      try {
        const list = await work;
        asked.add(source);
        return list;
      } catch {
        missed.add(source);
        return [];
      }
    };
    const [jup, dex] = await Promise.all([
      Promise.all(fresh.slice(0, 2).map((w) => from("Jupiter", sources.byWord(w, 3_500)))),
      Promise.all(fresh.map((w) => from("DexScreener", sources.dexByWord(w, 3_500)))),
    ]);
    const known = new Set(jup.flat().map((m) => m.mint));
    const extra = dex.flat().filter((m) => !known.has(m.mint) && m.liquidity >= RULES.live.minLiquidityUsd && m.trades > 0);
    this.shelf.learn(jup.flat());
    if (extra.length) {
      // DexScreener does not count holders; ask for them, and go on without when nobody answers
      const more = await from("Jupiter", sources.byMints(extra.map((m) => m.mint), true, 3_000));
      const counted = new Set(more.map((m) => m.mint));
      this.shelf.learn([...more, ...extra.filter((m) => !counted.has(m.mint))]);
    }
    if (asked.size) for (const w of fresh) this.asked.set(w, Date.now());
    return { asked: [...asked], missed: [...missed].filter((m) => !asked.has(m)) };
  }

  private async idea(input: Input): Promise<Idea> {
    const up = input.picture ? this.store.one<{ grey: Uint8Array; look: Uint8Array; mirror: Uint8Array }>("select * from upload where id = ?", input.picture) : undefined;
    if (input.picture && !up) throw new Wrong("Please add the picture again.");
    const [sense] = await this.brain.texts([sentence(input.name, input.about)]);
    return {
      ...input, sense: sense!, look: vector(up?.look), mirror: vector(up?.mirror),
      prints: up ? { grey: up.grey } : null,
    };
  }

  async run(input: Input, kind: "launch" | "rename" = "launch", own: string | null = null): Promise<Result> {
    const started = Date.now();
    const [{ asked, missed }, idea] = await Promise.all([this.ask(input.name, input.ticker), this.idea(input)]);
    let found = await this.shelf.find(idea, own ?? undefined);
    // Names alike, but the picture or the meaning of that token was never read: do it now, for the few that matter.
    const open = found.filter((f) => f.level !== "similar" || f.name !== "no" || f.ticker !== "no").slice(0, 6).map((f) => this.shelf.row(f.mint)!);
    const late = new Promise<void>((r) => setTimeout(r, 4_000).unref());
    const read = open.filter((t) => t.picture_state === 0 && t.icon), meaning = open.filter((t) => !t.sense || t.about === null);
    if (read.length || meaning.length) {
      await Promise.race([Promise.all([...read.map((t) => this.shelf.see(t.mint, false)), ...meaning.map((t) => this.describe(t))]), late]);
      found = await this.shelf.find(idea, own ?? undefined);
    }
    const matches = found.slice(0, 8).map((f) => ({ f, t: this.shelf.row(f.mint)! }));
    const top = matches[0]?.f.level ?? "none";
    const level = top === "none" ? "clear" : top;
    // Rule 3: among the tokens of this idea the oldest live one is the first.
    const first = level === "strong" || level === "medium" ? found.filter((f) => f.level === top).map((f) => this.shelf.row(f.mint)!).sort((a, b) => (a.born_at || Infinity) - (b.born_at || Infinity))[0]! : null;
    const age = this.store.one<{ at: number }>("select max(seen_at) as at from token")?.at ?? 0;
    const pictures = [...this.shelf.tokens.values()].reduce((n, k) => n + (k.look ? 1 : 0), 0);
    const list = matches.map(({ f, t }) => ({ token: this.card(t), level: f.level, name: f.name, ticker: f.ticker, picture: f.picture, meaning: f.meaning, ordinary: f.ordinary }));
    if (first) list.sort((a, b) => Number(b.token.mint === first.mint) - Number(a.token.mint === first.mint));
    const result: Result = {
      id: randomBytes(12).toString("base64url"), kind, level, can: level === "strong" ? "join" : level === "medium" ? "appeal" : "launch", first: first && this.card(first), matches: list,
      complete: Boolean(input.picture), compared: { tokens: this.shelf.size, pictures, age: age ? Math.max(0, now() - age) : -1, asked, missed }, took: Date.now() - started,
    };
    this.store.put("checked", ["id"], { id: result.id, at: now(), input: JSON.stringify(input), result: JSON.stringify(result), picture: input.picture, kind, own });
    return result;
  }

  saved(id: string): Saved {
    const r = this.store.one<{ id: string; at: number; input: string; result: string; answer: string | null; kind: "launch" | "rename"; own: string | null }>("select * from checked where id = ?", String(id));
    if (!r) throw new Wrong("This check is not known any more. Please run it again.", 404);
    return { ...r, input: JSON.parse(r.input) as Input, result: JSON.parse(r.result) as Result, answer: r.answer ? (JSON.parse(r.answer) as Answer) : null };
  }

  /** The words that a token from elsewhere uses about itself. Read once. */
  async describe(t: TokenRow): Promise<string> {
    if (t.about !== null) return t.about;
    let about = "";
    try {
      const [data] = await node.accounts([await at.metadata(t.mint)], true);
      const uri = data ? metadataLink(data.data) : metadataInside((await node.accounts([t.mint], true))[0]?.data);
      if (uri) {
        const j = JSON.parse(Buffer.from(await download(asHttps(uri), 200_000, 3_000)).toString()) as { description?: unknown };
        about = clean(j.description, 400);
      }
    } catch { /* many tokens have no readable words; the name has to be enough */ }
    this.store.run("update token set about = ?, sense = null where mint = ?", about, t.mint);
    await this.shelf.understand([t.mint], false);
    return about;
  }

  /** Rule 6: answered at once, with the reason. */
  async appeal(id: string, text: unknown): Promise<Answer> {
    const s = this.saved(id), written = clean(text, 600);
    if (s.result.can === "launch") throw new Wrong("Nothing stands in the way of this launch, so there is nothing to appeal.");
    if (forbidden(written)) throw new Wrong("This cannot be launched here.", 403);
    const against = s.result.matches.filter((m) => m.level === s.result.level);
    let answer: Answer = { pass: true, why: "different", text: "", similar: s.result.first };
    for (const m of against) {
      const row = this.shelf.row(m.token.mint);
      if (!row) continue;
      const about = await this.describe(row);
      const [mine, theirs] = await this.brain.texts([`${s.input.about} ${written}`.trim() || s.input.name, about || row.name]);
      const finding = { ...m, mint: row.mint, score: 0, pictureScore: 0, meaningScore: 0 };
      const j = judge(finding, { mine: mine!, theirs: theirs!, written });
      if (!j.pass) {
        const who = m.token.name;
        const why = {
          strong: m.picture === "same" ? `The picture is the same as the one of ${who}. An appeal cannot change that.` : `The name and the ticker are both the same as ${who}. An appeal cannot change that.`,
          short: "Please say in a few more words what your idea is about.",
          picture: `The picture is still very close to the one of ${who}. Use another picture and run the check again.`,
          meaning: `What you wrote describes the same thing as ${who}. You can join it as a partner.`, different: "",
        }[j.why];
        answer = { pass: false, why: j.why, text: why, similar: m.token };
        break;
      }
    }
    if (answer.pass) answer.text = `The words are about something else and the pictures are not alike. Your token page will show ${s.result.first?.name ?? "the other one"} as a similar token.`;
    this.store.run("update checked set appeal = ?, answer = ? where id = ?", written, JSON.stringify(answer), id);
    return answer;
  }

  // ---------------------------------------------------------------- signatures

  private signer() {
    if (!/^[0-9a-f]{64}$/i.test(SETTINGS.signingSecret)) throw new Wrong("Launching is not open yet.", 503);
    return (this.keys ??= (async () => {
      const pair = await createKeyPairFromPrivateKeyBytes(new Uint8Array(Buffer.from(SETTINGS.signingSecret, "hex")));
      return { pair, address: await getAddressFromPublicKey(pair.publicKey) };
    })());
  }
  async sign(message: Uint8Array) {
    const { pair, address } = await this.signer();
    return { signer: address, signature: Buffer.from(await signBytes(pair.privateKey, message)).toString("hex"), message: Buffer.from(message).toString("hex") };
  }

  /** The signed result that goes into the launch or the new name. Bound to one wallet, one mint, these words and ten minutes. */
  async ticket(id: string, who: Address, mint: Address) {
    const s = this.saved(id), { input } = s;
    if (now() - s.at > 1_800) throw new Wrong("This check is too old. Please run it again.", 409);
    if (!input.picture) throw new Wrong("Please add a picture first.");
    if (s.result.can !== "launch" && !s.answer?.pass) throw new Wrong("This idea already has a token. You can join it as a partner.", 409);
    if (s.kind === "rename" && s.own !== mint) throw new Wrong("This check belongs to another token.", 409);
    // Look once more: somebody may have launched the same thing a minute ago.
    const again = await this.shelf.find(await this.idea(input), s.own ?? undefined);
    const known = new Set(s.result.matches.filter((m) => m.level === "medium").map((m) => m.token.mint as string));
    const news = again.find((f) => f.level === "strong" || (f.level === "medium" && !known.has(f.mint)));
    if (news) throw new Wrong(`Somebody was faster: ${this.shelf.row(news.mint)?.name} is live now. Please run the check again.`, 409);

    const image = `${SETTINGS.site}/m/${input.picture}`;
    const data = utf8(JSON.stringify({
      name: input.name, symbol: input.ticker, description: input.about, image, external_url: input.website || SETTINGS.site,
      extensions: { ...(input.x ? { twitter: input.x } : {}), ...(input.website ? { website: input.website } : {}) },
    }));
    this.files.use(input.picture);
    const words: Words = { name: input.name, ticker: input.ticker, uri: `${SETTINGS.site}/m/${this.files.keep(data, "application/json", true)}` };

    const key = keyOf(input.name, input.ticker);
    const [entry, token] = await node.accounts([await at.idea(key), await at.token(mint)], true);
    let replaces: Address | null = null, number = 0;
    const holder = entry && one.readIdea(entry.data).mint;
    if (holder && holder !== mint) {
      if (this.shelf.tokens.has(holder)) throw new Wrong("This idea already has a live token here.", 409);
      replaces = holder;
    }
    if (s.kind === "rename") {
      if (!token) throw new Wrong("This token was not launched on Onefold.");
      const t = one.readToken(token.data);
      if (t.lead !== who) throw new Wrong("Only the lead can change the name.", 403);
      number = t.past;
    }
    const checked: Checked = { key, similar: s.answer?.pass ? ((s.answer.similar?.mint ?? null) as Address | null) : null, replaces, expires: BigInt(now() + RULES.check.validSeconds) };
    const signed = await this.sign(nameMessage(s.kind, who, mint, number, checked, words));
    return { ...signed, words, number, checked: { key: Buffer.from(key).toString("hex"), similar: checked.similar, replaces, expires: String(checked.expires) } };
  }
  pair = (starter: Address, copy: Address, first: Address, floor: bigint, cap: bigint, expires: bigint) => this.sign(pairMessage(starter, copy, first, floor, cap, expires));
  price = (group: Address, joined: bigint, least: bigint, expires: bigint) => this.sign(priceMessage(group, joined, least, expires));
}

/** The link inside a metadata account: after two addresses come name, ticker and link, each with its length. */
export function metadataLink(d: Uint8Array): string {
  const view = Buffer.from(d);
  let at = 65;
  for (let i = 0; i < 3; i++) {
    if (at + 4 > view.length) return "";
    const size = view.readUInt32LE(at);
    if (size > 1000 || at + 4 + size > view.length) return "";
    if (i === 2) return view.subarray(at + 4, at + 4 + size).toString().replace(/\0/g, "").trim();
    at += 4 + size;
  }
  return "";
}
/** Newer tokens carry their metadata in the mint itself, as extension number 19. */
export function metadataInside(d: Uint8Array | undefined): string {
  if (!d || d.length < 170) return "";
  const view = Buffer.from(d);
  for (let at = 166; at + 4 <= view.length; ) {
    const type = view.readUInt16LE(at), size = view.readUInt16LE(at + 2);
    if (type === 0) return "";
    if (type === 19) return metadataLink(Buffer.concat([Buffer.alloc(1), view.subarray(at + 4, at + 4 + size)]));
    at += 4 + size;
  }
  return "";
}
