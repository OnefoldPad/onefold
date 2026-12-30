// Alerts that arrive in the browser, also when the page is closed. The browser's own push service carries them; what they say is encrypted for that browser only.
import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";
import type { Shelf } from "./shelf.ts";
import type { Home } from "./home.ts";
import { now, type Store } from "./store.ts";
import { DAY, RULES } from "../lib/rules.ts";
import { Wrong } from "./check.ts";

export type Rule = { id: string; mint: string; kind: "above" | "below" | "move" | "quiet" | "vote" | "ends" | "copy" | "name" | "earned"; value?: number; wallet?: string };
export type Message = { title: string; body: string; url: string };
const KINDS = new Set(["above", "below", "move", "quiet", "vote", "ends", "copy", "name", "earned"]);
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const plain = (n: number) => (n >= 1 ? n.toFixed(2) : n.toFixed(Math.min(18, 3 - Math.floor(Math.log10(n || 1)))));
const url64 = (b: Uint8Array | string) => Buffer.from(b).toString("base64url");
const hkdf = (salt: Uint8Array, secret: Uint8Array, info: Uint8Array, size: number) =>
  createHmac("sha256", createHmac("sha256", salt).update(secret).digest()).update(info).update(Uint8Array.of(1)).digest().subarray(0, size);

/** Encrypts for one browser (RFC 8291, aes128gcm). */
export function seal(text: string, p256dh: string, auth: string): Buffer {
  const them = Buffer.from(p256dh, "base64url"), me = createECDH("prime256v1"), mine = me.generateKeys(), salt = randomBytes(16);
  const secret = hkdf(Buffer.from(auth, "base64url"), me.computeSecret(them), Buffer.concat([Buffer.from("WebPush: info\0"), them, mine]), 32);
  const key = hkdf(salt, secret, Buffer.from("Content-Encoding: aes128gcm\0"), 16), nonce = hkdf(salt, secret, Buffer.from("Content-Encoding: nonce\0"), 12);
  const box = createCipheriv("aes-128-gcm", key, nonce);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Uint8Array.of(mine.length), mine, box.update(Buffer.concat([Buffer.from(text), Uint8Array.of(2)])), box.final(), box.getAuthTag()]);
}

export class Alerts {
  store: Store;
  shelf: Shelf;
  home: Home;
  site: string;
  send: typeof fetch = fetch;
  private pair: { pub: Buffer; priv: Buffer };
  private timer: NodeJS.Timeout | undefined;
  constructor(store: Store, shelf: Shelf, home: Home, site: string) {
    this.store = store;
    this.shelf = shelf;
    this.home = home;
    this.site = site;
    // Made on the first start and kept with the database. It only proves to push services that messages come from the same server.
    let kept = store.note("push-key");
    if (!kept) {
      const e = createECDH("prime256v1");
      e.generateKeys();
      store.setNote("push-key", (kept = url64(e.getPrivateKey())));
    }
    const e = createECDH("prime256v1");
    e.setPrivateKey(Buffer.from(kept, "base64url"));
    this.pair = { pub: e.getPublicKey(), priv: Buffer.from(kept, "base64url") };
  }
  get key() {
    return url64(this.pair.pub);
  }

  readRules(v: unknown): Rule[] {
    if (!Array.isArray(v) || v.length > 50) throw new Wrong("Too many alerts. A browser can have 50.");
    return v.map((r: Record<string, unknown>) => {
      const rule = { id: String(r.id).slice(0, 40), mint: String(r.mint), kind: String(r.kind) as Rule["kind"], ...(r.value != null ? { value: Number(r.value) } : {}), ...(r.wallet != null ? { wallet: String(r.wallet) } : {}) };
      if (!KINDS.has(rule.kind) || !ADDRESS.test(rule.mint) || (rule.wallet !== undefined && !ADDRESS.test(rule.wallet)) || (rule.kind === "earned" && !rule.wallet) || (rule.value !== undefined && !Number.isFinite(rule.value))) throw new Wrong("This alert cannot be read.");
      return rule;
    });
  }
  /** Remembers a browser and what it wants to hear about. */
  subscribe(body: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; rules?: unknown }) {
    const url = new URL(String(body.endpoint));
    // the well known push services only, otherwise the engine could be told to call any address
    if (url.protocol !== "https:" || !/(^|\.)(googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(url.hostname)) throw new Wrong("This browser's push service is not supported.");
    const p256dh = String(body.keys?.p256dh), auth = String(body.keys?.auth);
    if (Buffer.from(p256dh, "base64url").length !== 65 || Buffer.from(auth, "base64url").length !== 16) throw new Wrong("This browser's push keys cannot be read.");
    this.store.put("push", ["endpoint"], { endpoint: url.href, keys: JSON.stringify({ p256dh, auth }), rules: JSON.stringify(this.readRules(body.rules)), at: now(), fails: 0 });
  }
  unsubscribe = (endpoint: string) => {
    this.store.run("delete from push where endpoint = ?", endpoint);
    this.store.run("delete from push_sent where endpoint = ?", endpoint);
  };

  /** What is true right now for one rule, since when, and with a name so that it is said only once. */
  due(r: Rule): { once: string; at: number; message: Message } | null {
    const t = this.shelf.row(r.mint);
    if (!t) return null;
    const url = `/t/${t.mint}`, lead = `/lead?t=${t.mint}`, h = this.home.row(t.mint), day = Math.floor(now() / 86_400), v = r.value ?? 0, price = `$${t.ticker} trades at ${plain(t.price_usd)} dollars.`;
    const say = (once: string | number, at: number, title: string, body: string, to = url) => ({ once: `${r.id}:${once}`, at, message: { title, body, url: to } });
    type Open = { number: number; opened_at: number; vote_ends: number };
    switch (r.kind) {
      case "above": return t.price_usd >= v && v > 0 ? say(`${v}:${day}`, t.seen_at, `${t.name} is above your price`, price) : null;
      case "below": return t.price_usd > 0 && t.price_usd <= v ? say(`${v}:${day}`, t.seen_at, `${t.name} is below your price`, price) : null;
      case "move": return v > 0 && Math.abs(t.change) >= v ? say(`${v}:${t.change > 0 ? "up" : "down"}:${day}`, t.seen_at, `${t.name} is ${t.change > 0 ? "up" : "down"} ${Math.abs(t.change).toFixed(1)}% today`, price) : null;
      case "quiet": return h && now() - h.last_seen >= RULES.quiet.days * DAY ? say(h.last_seen, h.last_seen + RULES.quiet.days * DAY, `${t.name} has gone quiet`, `Its lead has signed nothing for ${RULES.quiet.days} days. Anybody can apply to lead it.`, lead) : null;
      case "vote": {
        const a = h && this.store.one<Open>("select number, opened_at, vote_ends from application where mint = ? and opened_at > ? and stage = 'voting' and vote_ends > ? order by number desc limit 1", t.mint, h.last_seen, now());
        return a ? say(a.number, a.opened_at, `A vote is open for ${t.name}`, "Somebody wants to lead this token. Holders can vote now.", lead) : null;
      }
      case "ends": {
        const a = h && this.store.one<Open>("select number, opened_at, vote_ends from application where mint = ? and opened_at > ? and vote_ends between ? and ? order by number desc limit 1", t.mint, h.last_seen, now() - 3 * DAY, now() + 6 * 3600);
        if (!a) return null;
        return a.vote_ends > now() ? say(`${a.number}:soon`, now(), `The vote for ${t.name} ends soon`, "You have less than six hours to vote.", lead) : say(`${a.number}:over`, a.vote_ends, `The vote for ${t.name} is over`, "Look at the result.", lead);
      }
      case "copy": {
        const c = this.store.one<{ mint: string; name: string; born_at: number }>("select mint, name, born_at from token where first = ? and mint <> ? and live = 1 and born_at > ? order by born_at desc limit 1", t.mint, t.mint, now() - 2 * DAY);
        return c ? say(c.mint, c.born_at, `A new copy of ${t.name}`, `${c.name} looks like the same idea.`) : null;
      }
      case "name": {
        const p = this.store.one<{ number: number; name: string; until_at: number }>("select number, name, until_at from past where mint = ? and until_at > ? order by number desc limit 1", t.mint, now() - 7 * DAY);
        return p ? say(p.number, p.until_at, p.name === t.name ? `${t.name} has a new picture or ticker` : `${p.name} is now ${t.name}`, "The lead changed it. The old one stays on the token page.") : null;
      }
      case "earned": {
        const x = this.store.one<{ at: number; buy: number }>("select at, buy from trade where mint = ? and partner = ? and at > ? order by at desc limit 1", t.mint, r.wallet ?? "", now() - 2 * DAY);
        // many trades in one hour are one message
        return x ? say(Math.floor(x.at / 3600), x.at, `Somebody ${x.buy ? "bought" : "sold"} ${t.name} through your link`, "Your partner page has the numbers.", "/partner") : null;
      }
    }
  }
  /** What the page shows without any message being sent. */
  lately(rules: unknown) {
    return this.readRules(rules).flatMap((r) => {
      const d = this.due(r);
      return d ? [{ id: r.id, kind: r.kind, mint: r.mint, at: d.at, ...d.message }] : [];
    }).sort((a, b) => b.at - a.at);
  }

  async round() {
    for (const p of this.store.all<{ endpoint: string; keys: string; rules: string }>("select * from push where fails < 5")) {
      for (const r of JSON.parse(p.rules) as Rule[]) {
        const d = this.due(r);
        if (!d || this.store.one("select 1 as x from push_sent where endpoint = ? and what = ?", p.endpoint, d.once)) continue;
        this.store.put("push_sent", ["endpoint", "what"], { endpoint: p.endpoint, what: d.once, at: now() });
        await this.deliver(p.endpoint, JSON.parse(p.keys) as { p256dh: string; auth: string }, d.message);
      }
    }
    this.store.run("delete from push_sent where at < ?", now() - 40 * 86_400);
  }
  async deliver(endpoint: string, keys: { p256dh: string; auth: string }, message: Message) {
    const { origin } = new URL(endpoint), pub = this.pair.pub;
    const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: url64(this.pair.priv), x: url64(pub.subarray(1, 33)), y: url64(pub.subarray(33)) } });
    const head = `${url64('{"typ":"JWT","alg":"ES256"}')}.${url64(JSON.stringify({ aud: origin, exp: now() + 43_200, sub: this.site }))}`;
    const token = `${head}.${url64(sign("sha256", Buffer.from(head), { key, dsaEncoding: "ieee-p1363" }))}`;
    try {
      const a = await this.send(endpoint, {
        method: "POST", signal: AbortSignal.timeout(10_000), body: new Uint8Array(seal(JSON.stringify(message), keys.p256dh, keys.auth)),
        headers: { authorization: `vapid t=${token}, k=${this.key}`, "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "43200", urgency: "normal" },
      });
      if (a.status === 404 || a.status === 410) this.unsubscribe(endpoint);
      else this.store.run(a.ok ? "update push set fails = 0 where endpoint = ?" : "update push set fails = fails + 1 where endpoint = ?", endpoint);
    } catch {
      this.store.run("update push set fails = fails + 1 where endpoint = ?", endpoint);
    }
  }
  start() {
    const go = () => void this.round().catch(() => {}).finally(() => (this.timer = setTimeout(go, 20_000)));
    this.timer = setTimeout(go, 20_000);
  }
  stop = () => clearTimeout(this.timer);
}
