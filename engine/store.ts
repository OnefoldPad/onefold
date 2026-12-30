// The database: one SQLite file. Amounts of Onefold's own money are whole numbers written as text.
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import { mkdirSync } from "node:fs";

const TABLES = `
create table if not exists token (
  mint text primary key, name text not null, ticker text not null, icon text not null default '', decimals integer not null default 6, program text not null,
  holders integer, liquidity real not null default 0, trades integer not null default 0, volume real not null default 0, price_usd real not null default 0,
  change real not null default 0, worth real not null default 0, born_at integer not null default 0, traded_at integer not null default 0, seen_at integer not null default 0,
  x text not null default '', website text not null default '', verified integer not null default 0, tags text not null default '', pool text not null default '',
  supply real not null default 0, live integer not null default 0, here integer not null default 0, about text, first text,
  look blob, picture_state integer not null default 0, picture_at integer not null default 0, sense blob, spark text, grey blob
) without rowid;
create index if not exists token_live on token(live, seen_at);
create index if not exists token_first on token(first, live) where first is not null;
-- the lists are answered from this index alone, without reading the prints of a single picture
create index if not exists token_list on token(live, here, trades, holders, born_at, worth, name, ticker, tags);
create index if not exists token_copy on token(live, holders, first) where first is not null and first <> mint;

create table if not exists home (
  mint text primary key, lead text not null, last_seen integer not null, launched_at integer not null, named_at integer not null, past integer not null, applications integer not null,
  lead_due text not null, lead_total text not null, partners_due text not null, similar text, key text not null, name text not null, ticker text not null, uri text not null,
  pool text not null, place text not null, progress integer not null default 0, reserve text not null default '0', price text not null default '0', threshold text not null default '0',
  lead_nft text, project_nft text, cursor text, checked_at integer not null default 0, lead_since integer not null default 0
) without rowid;
create table if not exists past (mint text, number integer, from_at integer, until_at integer, lead text, name text, ticker text, uri text, primary key (mint, number)) without rowid;
create table if not exists partner (
  mint text, wallet text, pool_due text not null, link_due text not null, taken text not null, fees text not null, volume text not null, trades integer not null, since integer not null,
  primary key (mint, wallet)
) without rowid;
create index if not exists partner_wallet on partner(wallet);
create table if not exists application (
  address text primary key, mint text not null, number integer not null, applicant text not null, opened_at integer not null, vote_ends integer not null, hand_over_at integer not null,
  outside text not null, yes text not null, no text not null, voters integer not null, stage text not null, plan text not null
) without rowid;
create index if not exists application_mint on application(mint);
create table if not exists vote (application text, voter text, amount text not null, yes integer not null, primary key (application, voter)) without rowid;
create table if not exists party (
  address text primary key, copy text not null, first text not null, starter text not null, number text not null, floor text not null, cap text not null, joined text not null,
  received text not null, runs_at integer not null, ends_at integer not null, people integer not null, stage text not null
) without rowid;
create table if not exists ticket (party text, owner text, amount text not null, primary key (party, owner)) without rowid;

create table if not exists trade (
  mint text not null, signature text not null, n integer not null, slot integer not null, at integer not null, who text not null, buy integer not null, sol text not null, tokens text not null,
  fee text not null, partner text, earned text not null default '0', primary key (mint, signature, n)
) without rowid;
create index if not exists trade_time on trade(mint, at);
create index if not exists trade_partner on trade(partner, at) where partner is not null;
create index if not exists trade_who on trade(who, at);
create table if not exists moment (signature text not null, n integer not null, at integer not null, kind text not null, mint text, who text, data text not null, primary key (signature, n)) without rowid;
create index if not exists moment_mint on moment(mint, at);
create index if not exists moment_who on moment(who, at);

create table if not exists file (id text primary key, type text not null, data blob not null, at integer not null, used integer not null default 0) without rowid;
create table if not exists thumb (mint text primary key, data blob not null) without rowid;
create table if not exists upload (id text primary key, look blob not null, mirror blob not null, grey blob not null, at integer not null) without rowid;
create table if not exists checked (
  id text primary key, at integer not null, input text not null, result text not null, picture text not null, appeal text, answer text, kind text not null default 'launch', own text
) without rowid;
create table if not exists note (name text primary key, value text not null) without rowid;
create table if not exists push (endpoint text primary key, keys text not null, rules text not null, at integer not null, fails integer not null default 0) without rowid;
create table if not exists push_sent (endpoint text, what text, at integer not null, primary key (endpoint, what)) without rowid;
`;

export class Store {
  db: DatabaseSync;
  private ready = new Map<string, StatementSync>();
  constructor(folder: string) {
    if (folder !== ":memory:") mkdirSync(folder, { recursive: true });
    this.db = new DatabaseSync(folder === ":memory:" ? folder : `${folder}/onefold.db`);
    this.db.exec("pragma journal_mode = wal; pragma synchronous = normal; pragma busy_timeout = 5000; pragma cache_size = -32000");
    this.db.exec(TABLES);
  }
  private with(sql: string) {
    let s = this.ready.get(sql);
    if (!s) this.ready.set(sql, (s = this.db.prepare(sql)));
    return s;
  }
  all<T = Record<string, never>>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.with(sql).all(...values) as T[];
  }
  one<T = Record<string, never>>(sql: string, ...values: SQLInputValue[]): T | undefined {
    return this.with(sql).get(...values) as T | undefined;
  }
  run(sql: string, ...values: SQLInputValue[]) {
    return this.with(sql).run(...values);
  }
  /** Insert or replace the given columns. */
  put(table: string, keys: string[], row: Record<string, SQLInputValue>) {
    const names = Object.keys(row), rest = names.filter((n) => !keys.includes(n));
    this.run(
      `insert into ${table} (${names.join(", ")}) values (${names.map(() => "?").join(", ")}) on conflict (${keys.join(", ")}) do ${
        rest.length ? `update set ${rest.map((n) => `${n} = excluded.${n}`).join(", ")}` : "nothing"}`,
      ...Object.values(row),
    );
  }
  together<T>(work: () => T): T {
    this.db.exec("begin immediate");
    try {
      const v = work();
      this.db.exec("commit");
      return v;
    } catch (e) {
      this.db.exec("rollback");
      throw e;
    }
  }
  note(name: string): string | undefined {
    return this.one<{ value: string }>("select value from note where name = ?", name)?.value;
  }
  setNote(name: string, value: string) {
    this.put("note", ["name"], { name, value });
  }
  close() {
    this.ready.clear();
    this.db.close();
  }
}

/** Seconds that a test adds to the clock, to let days pass. */
export const clock = { ahead: Number(process.env.CLOCK_AHEAD ?? 0) };
export const now = () => Math.floor(Date.now() / 1000) + clock.ahead;
export const vector = (b: Uint8Array | null | undefined): Float32Array | null => (b ? new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer) : null);
export const blob = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
