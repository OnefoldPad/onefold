// The website and its data, from one small server.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { extname, normalize } from "node:path";
import { gzipSync } from "node:zlib";
import type { Address } from "@solana/kit";
import site from "../config/site.json" with { type: "json" };
import { NETWORK, RULES } from "../lib/rules.ts";
import { Alerts } from "./alerts.ts";
import { Brain, Busy } from "./brain.ts";
import { Checks, Wrong, readInput } from "./check.ts";
import { Pace, TooMany, Turns, visitor } from "./fair.ts";
import { Files } from "./files.ts";
import { Groups } from "./groups.ts";
import { Home } from "./home.ts";
import { Market, type Range } from "./market.ts";
import { Down, Refusal } from "./net.ts";
import { coin } from "./coin.ts";
import * as node from "./node.ts";
import { BadPicture, MOST_BYTES } from "./picture.ts";
import { SETTINGS, ready } from "./settings.ts";
import { Shelf } from "./shelf.ts";
import { SOURCES } from "./sources.ts";
import { Store, now } from "./store.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon",
};
/** Scripts only from ourselves, connections only to ourselves and to the swap service that the browser asks directly. */
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://api.jup.ag; "
  + "manifest-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
/** What a browser may ask a Solana node through us. Reading, simulating and sending; nothing else. */
const METHODS = new Set(["getLatestBlockhash", "getBalance", "getAccountInfo", "getMultipleAccounts", "getTokenAccountsByOwner", "getSignatureStatuses", "simulateTransaction", "sendTransaction", "getMinimumBalanceForRentExemption"]);

export class Engine {
  store: Store;
  brain: Brain;
  shelf: Shelf;
  files: Files;
  checks: Checks;
  home: Home;
  market: Market;
  groups: Groups;
  alerts: Alerts;
  server;
  private turns = new Turns(6, 6);
  private pace = { read: new Pace(120, 12), check: new Pace(12, 0.5), upload: new Pace(10, 0.25), rpc: new Pace(60, 6), write: new Pace(20, 0.5) };
  private pages = new Map<string, { data: Buffer; zip: Buffer | null; type: string; tag: string }>();
  private block: { value: unknown; at: number } | null = null;
  private listeners = new Map<string, number>();
  private listening = 0;
  /** Answers that are the same for everybody, kept for a moment, so that a thousand visitors cost as much as one. Anything new on the chain empties it. */
  private same = new Map<string, { value: unknown; until: number }>();
  private tidy: NodeJS.Timeout | undefined;

  constructor(folder = SETTINGS.data) {
    this.store = new Store(folder);
    this.brain = new Brain(SETTINGS.models, SETTINGS.threads);
    this.shelf = new Shelf(this.store, this.brain);
    this.files = new Files(this.store);
    this.checks = new Checks(this.store, this.shelf, this.brain, this.files);
    this.home = new Home(this.store, this.shelf);
    this.market = new Market(this.store, this.shelf, this.home, this.checks);
    this.groups = new Groups(this.shelf, this.home, this.checks);
    this.alerts = new Alerts(this.store, this.shelf, this.home, SETTINGS.site);
    this.home.listen(() => this.same.clear());
    this.server = createServer((q, a) => void this.answer(q, a));
    this.server.headersTimeout = 15_000;
    this.server.requestTimeout = 30_000;
    this.server.maxHeadersCount = 60;
  }

  start(port = SETTINGS.port, background = true) {
    if (background) {
      if (SETTINGS.sources) this.shelf.start();
      if (NETWORK.curve) this.home.start();
      this.alerts.start();
      this.tidy = setInterval(() => this.files.tidy(), 3_600_000);
    }
    return new Promise<number>((done) => this.server.listen(port, () => done((this.server.address() as { port: number }).port)));
  }
  async stop() {
    this.shelf.stop();
    this.home.stop();
    this.alerts.stop();
    clearInterval(this.tidy);
    this.server.closeAllConnections();
    await new Promise((r) => this.server.close(r));
    await this.brain.stop();
    this.store.close();
  }

  who(q: IncomingMessage): string {
    const list = String(q.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    // only the entries that our own proxies added can be believed
    return visitor((SETTINGS.proxies ? list.at(-SETTINGS.proxies) : undefined) ?? q.socket.remoteAddress ?? "?");
  }
  private async body(q: IncomingMessage, most: number): Promise<Buffer> {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const p of q as AsyncIterable<Buffer>) {
      if ((size += p.length) > most) throw new Wrong("This is too large.", 413);
      parts.push(p);
    }
    return Buffer.concat(parts);
  }
  private async json(q: IncomingMessage): Promise<Record<string, unknown>> {
    try {
      const v = JSON.parse((await this.body(q, 64_000)).toString()) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch (e) {
      if (e instanceof Wrong) throw e;
    }
    throw new Wrong("This request cannot be read.");
  }
  private once<T>(key: string, seconds: number, make: () => T): T {
    const old = this.same.get(key), t = Date.now();
    if (old && old.until > t) return old.value as T;
    const value = make();
    if (this.same.size > 500) this.same.clear();
    this.same.set(key, { value, until: t + seconds * 1000 });
    return value;
  }
  private slow(kind: keyof Engine["pace"], who: string) {
    const wait = this.pace[kind].take(who);
    if (wait) throw new TooMany("That was a lot at once. Please wait a moment.", wait);
  }

  private async answer(q: IncomingMessage, a: ServerResponse) {
    a.setHeader("x-content-type-options", "nosniff");
    if (SETTINGS.hidden) a.setHeader("x-robots-tag", "noindex, nofollow");
    a.setHeader("referrer-policy", "strict-origin-when-cross-origin");
    a.setHeader("cross-origin-opener-policy", "same-origin-allow-popups");
    a.setHeader("strict-transport-security", "max-age=31536000");
    a.setHeader("permissions-policy", "camera=(), microphone=(), geolocation=()");
    const send = (status: number, value: unknown, cache = "no-store") => {
      const text = JSON.stringify(value), zip = text.length > 1200 && /\bgzip\b/.test(String(q.headers["accept-encoding"]));
      a.writeHead(status, { "content-type": "application/json", "cache-control": cache, vary: "accept-encoding", ...(zip ? { "content-encoding": "gzip" } : {}) });
      a.end(zip ? gzipSync(text) : text);
    };
    try {
      const url = new URL(q.url ?? "/", "http://x"), path = decodeURIComponent(url.pathname);
      // one address for everybody: a wallet and the kept partner links belong to exactly one
      if (q.headers.host === `www.${new URL(SETTINGS.site).host}`) return void a.writeHead(301, { location: SETTINGS.site + url.pathname.replace(/^\/+/, "/") + url.search }).end();
      if (path.startsWith("/api/")) {
        const v = await this.api(q, a, path.slice(5), url.searchParams);
        if (v !== STREAM) send(200, v);
        return;
      }
      if (q.method !== "GET" && q.method !== "HEAD") throw new Wrong("Not found.", 404);
      if (path.startsWith("/m/")) return this.file(a, path.slice(3));
      if (path.startsWith("/p/")) return this.thumb(a, path.slice(3));
      return this.page(q, a, path);
    } catch (e) {
      if (a.headersSent) return void a.end();
      if (e instanceof TooMany) return a.setHeader("retry-after", String(e.seconds)), send(429, { error: e.message, wait: e.seconds });
      if (e instanceof Wrong) return send(e.status, { error: e.message });
      if (e instanceof BadPicture) return send(400, { error: e.message });
      if (e instanceof Busy) return send(503, { error: e.message });
      if (e instanceof URIError) return send(400, { error: "This address cannot be read." });
      if (e instanceof Down || e instanceof Refusal) return send(503, { error: "A public source did not answer. Please try again in a moment." });
      console.error(q.method, q.url?.split("?")[0], (e as Error).stack);
      send(500, { error: "Something went wrong on our side. Nothing was signed or changed." });
    }
  }

  /** What a page needs to know before it can do anything. How a fee is shared is not part of it. */
  state() {
    const { fees, ...rules } = RULES;
    return {
      open: ready() && !SETTINGS.first.length, now: now(), site: { github: site.github, x: site.x, buy: site.buy }, network: { program: NETWORK.program, curve: NETWORK.curve, treasury: NETWORK.treasury, table: NETWORK.table },
      rules: { ...rules, fees: { poolFeeBps: fees.poolFeeBps, linkFeeBps: fees.linkFeeBps } }, counts: this.market.counts(), sources: [...SOURCES, ...node.NODES].map((s) => s.health),
      solUsd: this.shelf.row("So11111111111111111111111111111111111111112")?.price_usd ?? 0, push: this.alerts.key, coin: coin(),
    };
  }

  private async api(q: IncomingMessage, a: ServerResponse, path: string, p: URLSearchParams): Promise<unknown> {
    const who = this.who(q), [head, id = "", more] = path.split("/"), post = q.method === "POST";
    const wallet = (v: unknown): Address => {
      if (typeof v !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v)) throw new Wrong("This is not a Solana address.");
      return v as Address;
    };
    const amount = (v: unknown): bigint => {
      if (typeof v !== "string" || !/^\d{1,20}$/.test(v) || BigInt(v) >= 1n << 64n) throw new Wrong("This amount cannot be read.");
      return BigInt(v);
    };
    if (post) {
      // a page on another site must not be able to use a visitor's browser for this
      const from = q.headers.origin;
      if (from && !(URL.canParse(from) && new URL(from).host === q.headers.host)) throw new Wrong("Not allowed from another site.", 403);
      switch (head) {
        case "picture": {
          this.slow("upload", who);
          const data = await this.body(q, MOST_BYTES + 1);
          return this.turns.run(who, () => this.checks.upload(new Uint8Array(data)));
        }
        case "check": {
          this.slow("check", who);
          const b = await this.json(q), input = readInput(b), own = b.own ? wallet(b.own) : null;
          return this.turns.run(who, () => this.checks.run(input, own ? "rename" : "launch", own));
        }
        case "appeal": {
          this.slow("check", who);
          const b = await this.json(q);
          return this.turns.run(who, () => this.checks.appeal(String(b.id), b.text));
        }
        case "ticket": {
          this.slow("write", who);
          const b = await this.json(q);
          if (SETTINGS.first.length && !SETTINGS.first.includes(wallet(b.wallet))) throw new Wrong("Launching is not open yet.", 403);
          return this.checks.ticket(String(b.id), wallet(b.wallet), wallet(b.mint));
        }
        case "home-quote": {
          this.slow("write", who);
          const b = await this.json(q);
          return this.groups.swap(wallet(b.copy), wallet(b.first), amount(b.amount));
        }
        case "group-open": {
          this.slow("write", who);
          const b = await this.json(q);
          return this.groups.open(wallet(b.wallet), wallet(b.copy), wallet(b.first), amount(b.cap), Number(b.days));
        }
        case "group-run":
          this.slow("write", who);
          return this.groups.run(wallet((await this.json(q)).group));
        case "seen": {
          this.slow("write", who);
          const s = String((await this.json(q)).signature);
          if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(s)) throw new Wrong("This is not a transaction.");
          return { ok: await this.home.seen(s) };
        }
        case "rpc": {
          this.slow("rpc", who);
          return this.rpc(await this.json(q));
        }
        case "cards": {
          this.slow("read", who);
          const { mints } = await this.json(q);
          if (!Array.isArray(mints) || mints.length > 500) throw new Wrong("Too many tokens at once.");
          return { tokens: this.market.cards(mints.map(wallet)) };
        }
        case "lately":
          this.slow("read", who);
          return { lately: this.alerts.lately((await this.json(q)).rules) };
        case "alerts": {
          this.slow("write", who);
          const b = await this.json(q);
          if (b.off) this.alerts.unsubscribe(String(b.endpoint));
          else this.alerts.subscribe(b);
          return { ok: true };
        }
      }
      throw new Wrong("Not found.", 404);
    }
    if (q.method !== "GET") throw new Wrong("Not found.", 404);
    this.slow("read", who);
    switch (head) {
      case "state": return { ...this.once("state", 2, () => this.state()), now: now() };
      case "tokens":
        return this.once(`tokens ${p.get("show")} ${p.get("sort")} ${p.get("find")} ${p.get("from")}`.slice(0, 160), 3, () => ({ ...this.market.list({ show: p.get("show") ?? "", sort: p.get("sort") ?? "", find: p.get("find") ?? "", from: Number(p.get("from") ?? 0) }), counts: this.market.counts() }));
      case "token":
        if (more === "chart") return this.market.chart(id, (p.get("range") ?? "1D") as Range);
        if (more === "trades") return { trades: await this.market.trades(id) };
        if (more === "holders") return this.market.holders(id);
        return this.market.token(id);
      case "quiet": return this.once("quiet", 5, () => ({ tokens: this.market.quiet() }));
      case "copies": return this.once("copies", 5, () => ({ copies: this.market.copies() }));
      case "person": return this.market.person(wallet(id));
      case "ranking": return this.once("ranking", 5, () => ({ partners: this.market.ranking() }));
      case "groups": return { groups: this.market.groups(p.get("copy") ?? undefined) };
      case "group": {
        const g = this.market.group(wallet(id));
        if (!g) throw new Wrong("This group is not known.", 404);
        return g;
      }
      case "live": return this.live(q, a, who, p.get("mint") ?? "");
      case "health": return { ok: true, tokens: this.shelf.size, waiting: this.turns.waiting };
    }
    throw new Wrong("Not found.", 404);
  }

  private async rpc(b: Record<string, unknown>): Promise<unknown> {
    const method = String(b.method), params = Array.isArray(b.params) ? b.params : [];
    if (!METHODS.has(method) || JSON.stringify(params).length > 12_000) throw new Wrong("This question is not allowed.", 403);
    if (method === "getMultipleAccounts" && (!Array.isArray(params[0]) || params[0].length > 100)) throw new Wrong("Too many accounts at once.");
    const reply = (x: object) => ({ jsonrpc: "2.0", id: b.id ?? 1, ...x });
    try {
      if (method === "getLatestBlockhash") {
        // the same for everybody, and good for a minute
        if (!this.block || Date.now() - this.block.at > 1_500) this.block = { value: await node.call(method, [{ commitment: "confirmed" }], { urgent: true }), at: Date.now() };
        return reply({ result: this.block.value });
      }
      return reply({ result: await node.call(method, params, { urgent: true }) });
    } catch (e) {
      if (e instanceof node.NodeSays) return reply({ error: { code: e.code, message: e.message, data: e.data } });
      throw e;
    }
  }

  /** New trades as they happen. */
  private live(q: IncomingMessage, a: ServerResponse, who: string, mint: string) {
    const mine = this.listeners.get(who) ?? 0;
    if (mine >= 40) throw new TooMany("Too many pages are open at once.", 30);
    if (this.listening >= 5_000) throw new Wrong("Too many people are watching right now.", 503);
    this.listeners.set(who, mine + 1);
    this.listening++;
    a.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
    a.write("retry: 5000\n\n");
    if (mint) this.home.watch(mint);
    const off = this.home.listen((m, what) => {
      if ((!mint || m === mint) && a.writableLength < 200_000) a.write(`data: ${JSON.stringify({ mint: m, ...what })}\n\n`);
    });
    const beat = setInterval(() => {
      a.write(": still here\n\n");
      if (mint) this.home.watch(mint);
    }, 20_000);
    q.on("close", () => {
      this.listening--;
      const left = (this.listeners.get(who) ?? 1) - 1;
      if (left) this.listeners.set(who, left);
      else this.listeners.delete(who);
      clearInterval(beat);
      off();
    });
    return STREAM;
  }

  private file(a: ServerResponse, id: string) {
    const f = /^[\w-]{22}$/.test(id) ? this.files.get(id) : undefined;
    if (!f) throw new Wrong("Not found.", 404);
    // the content can never change, because the address is its hash; wallets and other sites may read it
    a.writeHead(200, { "content-type": f.type, "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*", "content-security-policy": "default-src 'none'" });
    a.end(f.data);
  }
  /** Small pictures come from us, so that no stranger's server learns who looks at a token. */
  private thumb(a: ServerResponse, mint: string) {
    const t = this.store.one<{ data: Uint8Array }>("select data from thumb where mint = ?", mint);
    if (t) {
      a.writeHead(200, { "content-type": "image/webp", "cache-control": "public, max-age=3600" });
      return void a.end(t.data);
    }
    const name = this.shelf.row(mint)?.ticker ?? "?";
    const sign = [...name.replace(/[^\p{L}\p{N}]/gu, "")][0]?.toUpperCase() ?? "?";
    a.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=60", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" });
    a.end(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="#5aa5ea"/><path d="M0 118q40-26 80-8t80-14v64H0z" fill="#f4690b"/><text x="80" y="86" font-family="system-ui,sans-serif" font-weight="700" font-size="64" fill="#fff" text-anchor="middle">${sign}</text></svg>`);
  }

  private page(q: IncomingMessage, a: ServerResponse, path: string) {
    let name = normalize(path).replace(/^(\.\.[/\\])+/, "");
    if (name.includes("\0") || name.includes("..")) throw new Wrong("Not found.", 404);
    if (name === "/") name = "/index.html";
    if (/^\/t\/[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(name)) name = "/token.html";
    if (!extname(name)) name += ".html";
    let status = 200, full = SETTINGS.web + name;
    if (!existsSync(full) || !statSync(full).isFile()) (status = 404), (name = "/not-found.html"), (full = SETTINGS.web + name);
    if (!existsSync(full)) throw new Wrong("Not found.", 404);
    const type = TYPES[extname(name)] ?? "application/octet-stream", text = /text|json|svg|manifest/.test(type);
    const cache = /\.[0-9A-Z]{8}\./.test(name) ? "public, max-age=31536000, immutable" : name.endsWith(".html") || name === "/worker.js" ? "no-cache" : "public, max-age=86400";
    const heads: Record<string, string> = { "content-type": type, "cache-control": cache, ...(name.endsWith(".html") ? { "content-security-policy": POLICY, "x-frame-options": "DENY" } : {}) };
    if (!text) {
      a.writeHead(status, { ...heads, "content-length": String(statSync(full).size) });
      if (q.method === "HEAD") return void a.end();
      return void createReadStream(full).pipe(a);
    }
    let f = this.pages.get(full);
    if (!f || !SETTINGS.web.endsWith("dist")) {
      const data = readFileSync(full);
      f = { data, zip: data.length > 1000 ? gzipSync(data) : null, type, tag: `"${createHash("sha1").update(data).digest("hex").slice(0, 16)}"` };
      this.pages.set(full, f);
    }
    heads.etag = f.tag;
    if (status === 200 && q.headers["if-none-match"] === f.tag) return a.writeHead(304, heads), void a.end();
    const zip = f.zip && /\bgzip\b/.test(String(q.headers["accept-encoding"]));
    a.writeHead(status, { ...heads, vary: "accept-encoding", ...(zip ? { "content-encoding": "gzip" } : {}) });
    a.end(q.method === "HEAD" ? undefined : zip ? f.zip : f.data);
  }
}
const STREAM = Symbol("stream");
