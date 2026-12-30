// The front of the model worker: asks one thing at a time, new checks before background work, and starts the worker again if it dies.
import { Worker } from "node:worker_threads";
import { BadPicture, type Prints } from "./picture.ts";
import type { Ask } from "./brain-worker.ts";

export type Seen = { prints: Prints; seen: Float32Array; mirror: Float32Array | null; nude: number; width: number; height: number; small: Uint8Array };
type Job = { ask: Omit<Ask, "id">; done: (v: never) => void; fail: (e: Error) => void };
export class Busy extends Error {}

export class Brain {
  private worker: Worker | null = null;
  private first: Job[] = [];
  private later: Job[] = [];
  private now: Job | null = null;
  private timer: NodeJS.Timeout | undefined;
  private id = 0;
  private stopped = false;
  private folder: string;
  private threads: number;
  constructor(folder: string, threads = 2) {
    this.folder = folder;
    this.threads = threads;
  }

  /** Looks at a picture. `later` is for background work that has to step aside for people. */
  picture = (data: Uint8Array, o: { both?: boolean; nude?: boolean; later?: boolean } = {}) =>
    this.ask<Seen>({ kind: "picture", data, both: o.both ?? false, nude: o.nude ?? false }, o.later);
  texts = (texts: string[], later = false) => (texts.length ? this.ask<Float32Array[]>({ kind: "texts", texts }, later) : Promise.resolve([]));

  overlay = (grey: Uint8Array, others: Uint8Array[], later = false) => (others.length ? this.ask<number[]>({ kind: "overlay", grey, others }, later) : Promise.resolve([]));

  get waiting() {
    return this.first.length + (this.now ? 1 : 0);
  }

  private ask<T>(ask: object, later = false): Promise<T> {
    if (this.stopped) return Promise.reject(new Busy("The check is restarting. Please try again in a moment."));
    if (!later && this.first.length >= 400) return Promise.reject(new Busy("Too many checks are waiting. Please try again in a moment."));
    return new Promise<T>((done, fail) => {
      (later ? this.later : this.first).push({ ask: ask as Omit<Ask, "id">, done: done as never, fail });
      this.next();
    });
  }

  private next() {
    if (this.now) return;
    const job = this.first.shift() ?? this.later.shift();
    if (!job) return;
    this.now = job;
    this.worker ??= this.start();
    this.worker.ref();
    this.timer = setTimeout(() => this.crashed(new Error("the models took too long")), 60_000);
    this.worker.postMessage({ ...job.ask, id: ++this.id });
  }

  private start() {
    const w = new Worker(new URL("./brain-worker.ts", import.meta.url), { workerData: { folder: this.folder, threads: this.threads } });
    w.on("message", (m: { id: number; value?: never; error?: string; bad?: boolean }) => {
      if (m.id !== this.id) return;
      const job = this.now;
      this.finish();
      if (m.error) job?.fail(m.bad ? new BadPicture(m.error) : new Error(m.error));
      else job?.done(m.value!);
      this.next();
    });
    w.on("error", (e) => this.crashed(e as Error));
    return w;
  }
  private finish() {
    clearTimeout(this.timer);
    this.now = null;
    if (!this.first.length && !this.later.length) this.worker?.unref();
  }
  private crashed(e: Error) {
    const job = this.now;
    void this.worker?.terminate();
    this.worker = null;
    this.finish();
    job?.fail(e);
    this.next();
  }
  /** Lets the model that runs right now finish: stopping it halfway takes the whole process down. */
  async stop() {
    const left = [...this.first, ...this.later];
    this.first = [];
    this.later = [];
    this.stopped = true;
    for (const j of left) j.fail(new Busy("The check is restarting. Please try again in a moment."));
    while (this.now) await new Promise((r) => setTimeout(r, 20));
    await this.worker?.terminate();
    this.worker = null;
  }
}
