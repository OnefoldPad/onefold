// Talking to the outside: every source has its own pace, its own health, and a rest after it says "too many".
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent, request } from "node:https";

export class Down extends Error {}
type Waiting = { go: () => void; urgent: boolean };

export class Source {
  name: string;
  gap: number;
  /** When it last answered well, and when it last failed. */
  good = 0;
  bad = 0;
  why = "";
  /** For tests and emergencies: behaves as if the source were gone. */
  cut = false;
  private rest = 0;
  private next = 0;
  private fails = 0;
  private line: Waiting[] = [];
  private timer: NodeJS.Timeout | undefined;
  constructor(name: string, gap: number) {
    this.name = name;
    this.gap = gap;
  }

  get resting() {
    return this.cut || Date.now() < this.rest;
  }
  get health() {
    return { name: this.name, ok: !this.resting && this.good >= this.bad, lastGood: this.good, lastBad: this.bad, why: this.why };
  }

  /** Waits for a turn. A person who is waiting goes before background work. */
  private turn(urgent: boolean, patience: number): Promise<void> {
    return new Promise((done, fail) => {
      const w: Waiting = { urgent, go: () => (clearTimeout(late), done()) };
      const late = setTimeout(() => {
        this.line = this.line.filter((x) => x !== w);
        fail(new Down(`${this.name} is busy`));
      }, patience);
      if (urgent) this.line.splice(this.line.filter((x) => x.urgent).length, 0, w);
      else this.line.push(w);
      this.move();
    });
  }
  private move() {
    if (this.timer || !this.line.length) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.next = Date.now() + this.gap;
      this.line.shift()?.go();
      this.move();
    }, Math.max(0, this.next - Date.now()));
  }

  async json<T>(url: string, o: { urgent?: boolean; timeout?: number; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
    if (this.resting) throw new Down(`${this.name} is resting`);
    const timeout = o.timeout ?? 12_000;
    await this.turn(o.urgent ?? false, o.urgent ? timeout : 120_000);
    if (this.resting) throw new Down(`${this.name} is resting`);
    try {
      const answer = await fetch(url, {
        signal: AbortSignal.timeout(timeout), headers: { accept: "application/json", ...(o.body ? { "content-type": "application/json" } : {}), ...o.headers },
        ...(o.body ? { method: "POST", body: JSON.stringify(o.body) } : {}),
      });
      if (answer.status === 429) {
        this.rest = Date.now() + Math.min(60_000, Math.max(2_000, Number(answer.headers.get("retry-after") ?? 0) * 1000 || 5_000));
        throw new Down(`${this.name} says too many requests`);
      }
      if (answer.status >= 500 || answer.status === 403) throw new Down(`${this.name} answered ${answer.status}`);
      const value = JSON.parse(await limited(answer, this.name)) as T;
      if (!answer.ok) throw new Refusal(`${this.name} answered ${answer.status}`, value);
      this.good = Date.now();
      this.fails = 0;
      return value;
    } catch (e) {
      if (e instanceof Refusal) throw e;
      this.bad = Date.now();
      this.why = (e as Error).message.slice(0, 200);
      if (++this.fails >= 4) this.rest = Math.max(this.rest, Date.now() + Math.min(60_000, 2_000 * 2 ** Math.min(5, this.fails - 4)));
      throw e instanceof Down ? e : new Down(`${this.name}: ${this.why}`);
    }
  }
}
/** One wallet with a million accounts must not fill our memory, and it is no reason to give the source a rest either. */
async function limited(answer: Response, from: string): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const p of answer.body as unknown as AsyncIterable<Uint8Array>) {
    if ((size += p.length) > MOST) throw new Refusal(`${from}: this answer is too large`, null);
    parts.push(p);
  }
  return Buffer.concat(parts).toString();
}
const MOST = 16_000_000;

/** The source works, but it does not like this one question. */
export class Refusal extends Error {
  value: unknown;
  constructor(message: string, value: unknown) {
    super(message);
    this.value = value;
  }
}

/** Addresses inside our own network. A picture link must never lead there. */
export function inside(ip: string): boolean {
  if (isIP(ip) === 6) {
    const s = ip.toLowerCase();
    const four = /^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (four) return inside(four[1]!);
    return !/^[23]/.test(s) || s.startsWith("2001:db8") || s.startsWith("2002:") || s.startsWith("2001:0:") || s.startsWith("2001::");
  }
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32)
    || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
}

const agent = new Agent({ keepAlive: true, maxSockets: 8 });
/** Downloads something a stranger linked to: https only, public addresses only, with a size and time limit, at most three redirects. */
export async function download(link: string, most: number, timeout = 8_000, hops = 3): Promise<Uint8Array> {
  const url = new URL(link);
  if (url.protocol !== "https:" || (url.port && url.port !== "443") || url.username) throw new Error("only plain https links");
  const found = isIP(url.hostname) ? [{ address: url.hostname, family: isIP(url.hostname) }] : await lookup(url.hostname, { all: true });
  if (!found.length || found.some((f) => inside(f.address))) throw new Error("this address is not public");
  const to = found[0]!;
  return new Promise((done, fail) => {
    const r = request(
      url,
      {
        agent, timeout, headers: { accept: "*/*" },
        // connect to the address that was checked, not to whatever the name says a moment later
        lookup: (_h, o, cb) => ((o as { all?: boolean }).all ? (cb as unknown as (e: null, a: object[]) => void)(null, [to]) : cb(null, to.address, to.family)),
      },
      (answer) => {
        const { statusCode = 0, headers } = answer;
        if (statusCode >= 300 && statusCode < 400 && headers.location && hops) {
          answer.resume();
          return download(new URL(headers.location, url).href, most, timeout, hops - 1).then(done, fail);
        }
        if (statusCode !== 200) return answer.resume(), fail(new Error(`answered ${statusCode}`));
        const parts: Buffer[] = [];
        let size = 0;
        answer.on("data", (d: Buffer) => {
          if ((size += d.length) > most) return r.destroy(new Error("too large"));
          parts.push(d);
        });
        answer.on("end", () => done(new Uint8Array(Buffer.concat(parts))));
        answer.on("error", fail);
      },
    );
    const late = setTimeout(() => r.destroy(new Error("took too long")), timeout);
    r.on("close", () => clearTimeout(late));
    r.on("timeout", () => r.destroy(new Error("took too long")));
    r.on("error", fail);
    r.end();
  });
}
/** Links in token data are often written for other ways of storing files. */
export function asHttps(link: string): string {
  const s = link.trim();
  if (s.startsWith("ipfs://")) return `https://ipfs.io/ipfs/${s.slice(7).replace(/^ipfs\//, "")}`;
  if (s.startsWith("ar://")) return `https://arweave.net/${s.slice(5)}`;
  return s.replace(/^http:\/\//, "https://");
}
