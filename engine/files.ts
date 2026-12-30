// Names and pictures of tokens, kept under the hash of their content: what was checked can never be exchanged for something else.
import { createHash } from "node:crypto";
import { now, type Store } from "./store.ts";

export const idOf = (data: Uint8Array) => createHash("sha256").update(data).digest("base64url").slice(0, 22);

export class Files {
  store: Store;
  constructor(store: Store) {
    this.store = store;
  }
  keep(data: Uint8Array, type: string, used = false): string {
    const id = idOf(data);
    this.store.run("insert into file (id, type, data, at, used) values (?, ?, ?, ?, ?) on conflict (id) do update set used = max(used, excluded.used), at = excluded.at", id, type, data, now(), used ? 1 : 0);
    return id;
  }
  get = (id: string) => this.store.one<{ type: string; data: Uint8Array }>("select type, data from file where id = ?", id);
  use = (id: string) => void this.store.run("update file set used = 1 where id = ?", id);
  /** Forgets uploads that never became a token. */
  tidy() {
    const old = now() - 2 * 86_400;
    this.store.run("delete from file where used = 0 and at < ?", old);
    this.store.run("delete from upload where at < ?", old);
    this.store.run("delete from checked where at < ?", now() - 30 * 86_400);
  }
}
