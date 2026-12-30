// Onefold from your own code. Everything here only reads and asks. Nothing in this package takes a key, signs or sends a transaction.

/** A token as Onefold knows it. Money is in US dollars. */
export type Token = {
  mint: string; name: string; ticker: string;
  /** Whole address of a small picture. */
  picture: string;
  /** The token's page on Onefold. */
  page: string;
  holders: number | null;
  /** Launched on Onefold, or somewhere else. */
  here: boolean;
  /** Unix time in seconds. */
  bornAt: number;
  price: number; worth: number; liquidity: number;
  /** Percent over 24 hours. */
  change: number;
  trades: number; verified: boolean;
};
export type Likeness = "same" | "near" | "no" | "unknown";
export type Match = { token: Token; level: "similar" | "medium" | "strong"; name: Likeness; ticker: Likeness; picture: Likeness; meaning: Likeness };
export type Idea = {
  name: string; ticker: string;
  /** One sentence about the idea. */
  about?: string;
  /** The picture itself, or the id that `upload` gave. Without one the check compares words only. */
  picture?: Blob | Uint8Array | string;
  x?: string; website?: string;
};
export type Check = {
  id: string;
  /** `launch`: the idea is new. `appeal`: something close is live, and you can say why yours is another idea. `join`: it is live already. */
  can: "launch" | "appeal" | "join";
  level: "clear" | "similar" | "medium" | "strong";
  /** The oldest live token with this idea. */
  first: Token | null;
  matches: Match[];
  /** False when no picture was compared. */
  complete: boolean;
  compared: { tokens: number; pictures: number; asked: string[]; missed: string[] };
};
export type Appeal = { pass: boolean; text: string; similar: Token | null };
export type Trade = { signature: string; at: number; who: string; buy: boolean; sol: number; tokens: number };
export type Range = "1H" | "1D" | "1W" | "ALL";
export type Chart = { points: [at: number, open: number, high: number, low: number, close: number, volume: number][]; unit: "SOL" | "USD"; at: number; from: string };
export type List = { find?: string; show?: "here" | "elsewhere" | "curve" | "quiet"; sort?: "trades" | "new" | "holders" | "worth"; from?: number };
export type Page = { tokens: Token[]; more: boolean };
export type Details = Token & { live: boolean; decimals: number; about: string; x: string | null; website: string | null; copies: Token[]; partners: number; lead: string | null };

/** Onefold said no, or could not be reached. `status` is 0 when there was no answer, and `wait` says how many seconds to wait after a 429. */
export class OnefoldError extends Error {
  readonly status: number;
  readonly wait: number;
  constructor(message: string, status: number, wait = 0) {
    super(message);
    this.name = "OnefoldError";
    this.status = status;
    this.wait = wait;
  }
}

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const known = (v: string, what = "token"): string => {
  if (typeof v !== "string" || !ADDRESS.test(v)) throw new OnefoldError(`This is not a ${what} address.`, 400);
  return v;
};
type Raw = Omit<Token, "page">;

export class Onefold {
  readonly site: string;
  private timeout: number;
  /** `site` is for an Onefold you run yourself. */
  constructor(options: { site?: string; timeout?: number } = {}) {
    this.site = new URL(options.site ?? "https://onefoldpad.fun").origin;
    this.timeout = options.timeout ?? 40_000;
  }

  private async ask<T>(path: string, body?: object | Uint8Array | Blob): Promise<T> {
    const raw = body instanceof Uint8Array || body instanceof Blob;
    let answer: Response, value: (T & { error?: string; wait?: number }) | null;
    try {
      answer = await fetch(`${this.site}/api/${path}`, {
        signal: AbortSignal.timeout(this.timeout),
        ...(body ? { method: "POST", headers: { "content-type": raw ? "application/octet-stream" : "application/json" }, body: (raw ? body : JSON.stringify(body)) as BodyInit } : {}),
      });
      value = (await answer.json().catch(() => null)) as typeof value;
    } catch {
      throw new OnefoldError("Onefold cannot be reached. Please check your connection and try again.", 0);
    }
    if (!answer.ok || !value) throw new OnefoldError(value?.error ?? "Onefold gave an answer that cannot be read.", answer.status, value?.wait ?? 0);
    return value;
  }
  private asToken(t: Raw): Token {
    return {
      mint: t.mint, name: t.name, ticker: t.ticker, picture: new URL(t.picture, this.site).href, page: `${this.site}/t/${t.mint}`, holders: t.holders, here: t.here, bornAt: t.bornAt,
      price: t.price, worth: t.worth, liquidity: t.liquidity, change: t.change, trades: t.trades, verified: t.verified,
    };
  }

  /** Is this idea live already? Compares name, ticker, picture and meaning with the live tokens Onefold knows. */
  async check(idea: Idea): Promise<Check> {
    const { picture, ...words } = idea, id = picture === undefined || typeof picture === "string" ? (picture ?? "") : await this.upload(picture);
    const r = await this.ask<Omit<Check, "first" | "matches"> & { first: Raw | null; matches: (Omit<Match, "token"> & { token: Raw })[] }>("check", { ...words, picture: id });
    return {
      id: r.id, can: r.can, level: r.level, first: r.first && this.asToken(r.first), complete: r.complete,
      matches: r.matches.map((m) => ({ token: this.asToken(m.token), level: m.level, name: m.name, ticker: m.ticker, picture: m.picture, meaning: m.meaning })),
      compared: { tokens: r.compared.tokens, pictures: r.compared.pictures, asked: r.compared.asked, missed: r.compared.missed },
    };
  }
  /** Hands in a picture and gives its id for `check`. Uploads that never become a token are deleted after about two days. */
  async upload(picture: Blob | Uint8Array): Promise<string> {
    return (await this.ask<{ id: string }>("picture", picture)).id;
  }
  /** When a check says `appeal`: say in your own words what makes the idea another one. */
  async appeal(check: Check | string, text: string): Promise<Appeal> {
    const r = await this.ask<{ pass: boolean; text: string; similar: Raw | null }>("appeal", { id: typeof check === "string" ? check : check.id, text });
    return { pass: r.pass, text: r.text, similar: r.similar && this.asToken(r.similar) };
  }

  /** Live tokens. `find` looks for a name, a ticker or an address. For the next page pass how many you already have as `from`. */
  async tokens(list: List = {}): Promise<Page> {
    const q = new URLSearchParams(Object.entries(list).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    const r = await this.ask<{ tokens: Raw[]; more: boolean }>(`tokens?${q}`);
    return { tokens: r.tokens.map((t) => this.asToken(t)), more: r.more };
  }
  /** One token with its copies. */
  async token(mint: string): Promise<Details> {
    const r = await this.ask<Raw & Omit<Details, "copies" | "partners" | "lead"> & { copyList: Raw[]; partnerCount: number; home: { lead: string } | null }>(`token/${known(mint)}`);
    return {
      ...this.asToken(r), live: r.live, decimals: r.decimals, about: r.about, x: r.x || null, website: r.website || null,
      copies: r.copyList.map((t) => this.asToken(t)), partners: r.partnerCount, lead: r.home?.lead ?? null,
    };
  }
  async chart(mint: string, range: Range = "1D"): Promise<Chart> {
    return this.ask<Chart>(`token/${known(mint)}/chart?range=${encodeURIComponent(range)}`);
  }
  async trades(mint: string): Promise<Trade[]> {
    return (await this.ask<{ trades: Trade[] }>(`token/${known(mint)}/trades`)).trades;
  }
  /** Live copies, each with the first token of its idea. */
  async copies(): Promise<{ copy: Token; first: Token }[]> {
    return (await this.ask<{ copies: { token: Raw; first: Raw }[] }>("copies")).copies.map((c) => ({ copy: this.asToken(c.token), first: this.asToken(c.first) }));
  }
  /** The link of a partner. The wallet has to join the token on the website first. */
  link(mint: string, wallet: string): string {
    return `${this.site}/t/${known(mint)}?p=${known(wallet, "wallet")}`;
  }
}
