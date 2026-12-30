// Fairness instead of a daily stop: everybody gets a steady share, and when many people wait, they take turns.
import { isIP } from "node:net";

/** One visitor. Newer internet addresses come in blocks of 64 bits that all belong to one home. */
export const visitor = (ip: string): string => {
  const four = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (four) return four[1]!;
  if (isIP(ip) !== 6) return ip;
  const [head = "", tail] = ip.split("::");
  const a = head.split(":").filter(Boolean), b = tail === undefined ? [] : tail.split(":").filter(Boolean);
  return [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b].slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
};

/** A bucket that fills up again: `burst` at once, then `perSecond`. */
export class Pace {
  private seen = new Map<string, { left: number; at: number }>();
  private tidied = 0;
  private burst: number;
  private perSecond: number;
  constructor(burst: number, perSecond: number) {
    this.burst = burst;
    this.perSecond = perSecond;
  }
  /** Seconds to wait; 0 means go. */
  take(who: string, cost = 1): number {
    const t = Date.now() / 1000;
    let b = this.seen.get(who);
    if (!b) {
      if (this.seen.size > 50_000 && t - this.tidied > 5 && (this.tidied = t)) for (const [k, v] of this.seen) if (v.left + (t - v.at) * this.perSecond >= this.burst) this.seen.delete(k);
      this.seen.set(who, (b = { left: this.burst, at: t }));
    }
    b.left = Math.min(this.burst, b.left + (t - b.at) * this.perSecond);
    b.at = t;
    if (b.left < cost) return Math.ceil((cost - b.left) / this.perSecond);
    b.left -= cost;
    return 0;
  }
}

/** Runs `width` jobs at once. Visitors take turns, so one who sends a hundred checks waits behind one who sends one. */
export class Turns {
  private lines = new Map<string, (() => void)[]>();
  private running = 0;
  waiting = 0;
  private width: number;
  private each: number;
  constructor(width: number, each: number) {
    this.width = width;
    this.each = each;
  }
  async run<T>(who: string, work: () => Promise<T>): Promise<T> {
    const line = this.lines.get(who) ?? [];
    if (line.length >= this.each) throw new TooMany("You have several checks waiting already. Please let them finish.", 5);
    if (this.running >= this.width) {
      this.waiting++;
      await new Promise<void>((go) => {
        line.push(go);
        this.lines.set(who, line);
      });
      this.waiting--;
    } else this.running++;
    try {
      return await work();
    } finally {
      const next = this.lines.entries().next().value;
      if (next) {
        const [name, waiting] = next;
        // to the end of the round
        this.lines.delete(name);
        const go = waiting.shift()!;
        if (waiting.length) this.lines.set(name, waiting);
        go();
      } else this.running--;
    }
  }
}
export class TooMany extends Error {
  seconds: number;
  constructor(message: string, seconds: number) {
    super(message);
    this.seconds = seconds;
  }
}

/** Remembers an answer for a while. When making a new one fails, the old one is still better than nothing. */
export class Kept<T> {
  private all = new Map<string, { value: T; at: number }>();
  private going = new Map<string, Promise<T>>();
  private seconds: number;
  private most: number;
  constructor(seconds: number, most = 2000) {
    this.seconds = seconds;
    this.most = most;
  }
  async get(key: string, make: () => Promise<T>, seconds = this.seconds): Promise<{ value: T; at: number }> {
    const old = this.all.get(key);
    if (old && Date.now() - old.at < seconds * 1000) return old;
    let work = this.going.get(key);
    if (!work) {
      work = make().finally(() => this.going.delete(key));
      this.going.set(key, work);
    }
    try {
      const fresh = { value: await work, at: Date.now() };
      this.all.delete(key);
      this.all.set(key, fresh);
      if (this.all.size > this.most) this.all.delete(this.all.keys().next().value!);
      return fresh;
    } catch (e) {
      if (old) return old;
      throw e;
    }
  }
}
