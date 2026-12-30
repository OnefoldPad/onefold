// A busy launch hour pressed into under a minute, and fake volume seen from the page. Every visitor has an own address and is paced like in real life.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Address } from "@solana/kit";
import { Stage, drawing } from "./stage.ts";
import { SOL } from "./world.ts";

process.env.PROXIES = "1";
const s = await Stage.open({ fair: true, background: true });
after(() => s.close());
s.node.forgets = false;
(s.world.chain as import("./chain.ts").FastChain).svm.withBlockhashCheck(false);
const actions = await import("../web/src/actions.ts"), { get } = await import("../web/src/api.ts");
const base = `http://127.0.0.1:${s.port}`;

// each visitor comes from an own address, as a proxy in front of the engine would report it
const from = new AsyncLocalStorage<string>(), plain = globalThis.fetch, codes = new Map<string, number>(), times = new Map<string, number[]>();
globalThis.fetch = (async (url: string | URL, o: RequestInit = {}) => {
  const u = String(url), ip = from.getStore();
  if (!u.startsWith(base) || !ip) return plain(url, o);
  const t = performance.now(), r = await plain(url, { ...o, headers: { ...(o.headers as Record<string, string>), "x-forwarded-for": ip } });
  const kind = u.slice(base.length).replace(/^\/api\//, "").split(/[/?]/)[0] || "home";
  codes.set(`${r.status}`, (codes.get(`${r.status}`) ?? 0) + 1);
  times.set(kind, [...(times.get(kind) ?? []), performance.now() - t]);
  return r;
}) as typeof fetch;
let last = 0;
const visitor = <T>(work: () => Promise<T>) => from.run(`10.${(++last >> 16) & 255}.${(last >> 8) & 255}.${last & 255}`, work);
const at = (list: number[], part: number) => Math.round([...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * part))]!);
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));

const WORDS = ["Amber", "Basalt", "Cobalt", "Dapple", "Ember", "Fjord", "Garnet", "Hollow", "Indigo", "Juniper", "Kelp", "Lantern", "Marble", "Nectar", "Opal", "Pepper", "Quartz", "Rustic", "Saffron", "Tundra"];
const THINGS = ["Otter", "Teapot", "Glider", "Compass", "Walrus", "Harbor", "Violin", "Meadow", "Rocket", "Badger", "Pumpkin", "Canoe", "Falcon", "Biscuit", "Turbine", "Orchard", "Pelican", "Anvil", "Cactus", "Lagoon"];
// two different words each, so that no two of them are the same idea
const idea = (i: number) => {
  const a = WORDS[i % 20]!, b = THINGS[(i * 7 + Math.floor(i / 20)) % 20]!;
  return { name: `${a} ${b}`, ticker: `${a.slice(0, 3)}${b.slice(0, 3)}${String.fromCharCode(65 + (i % 26))}`.toUpperCase() };
};

test("ranking.costs-money: twelve wallets trading in a circle climb only by losing SOL, own trades do not count, and the page cannot be fooled about people", async () => {
  const [lead, honest, cheat] = await Promise.all([s.person(), s.person(), s.person()]);
  const mint = await visitor(async () => s.launch(lead, { name: "Copper Heron", ticker: "HERON", picture: await visitor(async () => s.upload(await drawing(900))) }));
  for (const p of [honest, cheat]) await visitor(async () => s.press(p, await actions.becomePartner(p.address, { mint, name: "Copper Heron" })));
  const buyers = await Promise.all([1, 2, 3].map(() => s.person())), ring = await Promise.all(Array.from({ length: 12 }, () => s.person(20n)));
  for (const b of buyers) await visitor(async () => s.press(b, await actions.trade(b.address, await s.page(mint), true, 2n * SOL, 500, honest.address)));
  const purse = async () => (await Promise.all([cheat, ...ring].map((w) => s.world.chain.lamports(w.address)))).reduce((a, b) => a + b, 0n);
  const before = await purse();
  // the cheat's own wallet through the own link
  await visitor(async () => s.press(cheat, await actions.trade(cheat.address, await s.page(mint), true, 3n * SOL, 500, cheat.address)));
  let r = await get<{ partners: { wallet: string; earned: string; traders: number }[] }>("ranking");
  assert.deepEqual(r.partners.map((p) => p.wallet), [honest.address], "own trades bring no place at all");
  await visitor(async () => s.press(cheat, await actions.trade(cheat.address, await s.page(mint), false, await s.world.held(cheat.address, mint), 500, cheat.address)));
  let volume = 6n * SOL;
  for (const w of ring)
    await visitor(async () => {
      await s.press(w, await actions.trade(w.address, await s.page(mint), true, 5n * SOL, 1000, cheat.address));
      await s.press(w, await actions.trade(w.address, await s.page(mint), false, await s.world.held(w.address, mint), 1000, cheat.address));
      volume += 10n * SOL;
    });
  r = await get("ranking");
  assert.deepEqual(r.partners.map((p) => p.wallet), [cheat.address, honest.address], "a place can be bought");
  const mine = (await get<{ partner: { poolDue: string; linkDue: string }[] }>(`person/${cheat.address}`)).partner[0]!;
  await visitor(async () => s.press(cheat, await actions.claim(cheat.address, { mint, name: "Copper Heron", poolDue: mine.poolDue, linkDue: mine.linkDue, page: await s.page(mint) })));
  const lost = before - (await purse());
  assert.ok(lost > 0n && lost * 200n > volume, `the ring lost ${Number(lost) / 1e9} SOL on ${Number(volume) / 1e9} SOL of circles`);
  console.log(`  the ring moved about ${Number(volume) / 1e9} SOL in circles, took out everything it had earned, and is ${(Number(lost) / 1e9).toFixed(3)} SOL poorer`);
});

test("load: many launches, readers, traders and open pages at once, and one visitor who asks without end", async () => {
  // a full index to compare with
  const LIVE = Number(process.env.LOAD_LIVE ?? 1500), LAUNCHES = Number(process.env.LOAD_LAUNCHES ?? 24), READERS = Number(process.env.LOAD_READERS ?? 250), EVERY = Number(process.env.LOAD_EVERY ?? 600);
  for (let i = 0; i < LIVE; i++) s.stranger({ mint: `${"C".repeat(40)}${[i >> 10, (i >> 5) & 31, i & 31].map((x) => "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghij"[x]).join("")}`, name: `Zq${i.toString(36)} ${(i * 7919).toString(36)}`, ticker: `Z${i.toString(36)}` });
  const people = await Promise.all(Array.from({ length: LAUNCHES }, () => s.person())), buyers = await Promise.all(Array.from({ length: 12 }, () => s.person()));
  const pictures = await Promise.all(people.map((_, i) => drawing(3000 + i)));
  codes.clear();
  times.clear();
  const open: AbortController[] = [], started = performance.now(), mints: Address[] = [], waited: number[] = [];
  for (let i = 0; i < 300; i++) {
    const stop = new AbortController();
    open.push(stop);
    void plain(`${base}/api/live`, { signal: stop.signal, headers: { "x-forwarded-for": `172.16.${i >> 8}.${i & 255}` } }).then((r) => r.body?.getReader().read()).catch(() => {});
  }
  let busy = true, moved = 0;
  const greedy = visitor(async () => {
    const seen = { ok: 0, wait: 0, other: 0 };
    while (busy) {
      const all = await Promise.all(Array.from({ length: 10 }, () => plain(`${base}/api/check`, { method: "POST", headers: { "x-forwarded-for": "66.6.6.6", "content-type": "application/json" }, body: JSON.stringify({ name: "Same Thing", ticker: "SAME" }) }).then((r) => (r.arrayBuffer(), r.status), () => 0)));
      for (const c of all) c === 200 ? seen.ok++ : c === 429 ? seen.wait++ : seen.other++;
      await nap(30);
    }
    return seen;
  });
  const launches = people.map((p, i) => visitor(async () => {
    await nap(i * EVERY);
    const t = performance.now(), { name, ticker } = idea(i);
    const mint = await s.launch(p, { name, ticker, about: `${name} is number ${i}`, picture: await s.upload(pictures[i]!) }, SOL / 2n);
    waited.push(performance.now() - t);
    mints.push(mint);
  }));
  const readers = Array.from({ length: READERS }, (_, i) => visitor(async () => {
    await nap((i * 37) % 6000);
    for (const path of ["/", "/api/state", "/api/tokens?sort=trades", "/explore", "/api/tokens?find=zq1", "/api/ranking", "/api/quiet", "/api/copies", ...mints.slice(-1).flatMap((m) => [`/t/${m}`, `/api/token/${m}`, `/api/token/${m}/trades`, `/api/token/${m}/chart?range=1D`])]) {
      const r = await fetch(base + path);
      await r.arrayBuffer();
      assert.ok(r.ok, `${path}: ${r.status}`);
      await nap(60);
    }
  }));
  const trades = buyers.map((b, i) => visitor(async () => {
    await nap(3000 + i * 300);
    while (!mints.length) await nap(100);
    const mint = mints[i % mints.length]!;
    // many people buy the same small token in the same second, so the price can run away; then people press again
    for (let n = 0; ; n++)
      try {
        await s.press(b, await actions.trade(b.address, await s.page(mint), true, SOL / 5n, 1500, null));
        break;
      } catch (e) {
        moved++;
        if (n > 5 || !/^The price moved more than your limit/.test((e as Error).message)) throw e;
      }
    assert.ok((await s.world.held(b.address, mint)) > 0n);
  }));
  const results = await Promise.allSettled([...launches, ...readers, ...trades]);
  busy = false;
  const flood = await greedy, seconds = (performance.now() - started) / 1000;
  for (const o of open) o.abort();
  const failed = results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason?.message));
  console.log(`  ${seconds.toFixed(0)} s, ${LAUNCHES} launches, ${READERS} readers, ${buyers.length} buyers, 300 open pages, ${LIVE} live tokens. From picture to live token: middle ${at(waited, 0.5)} ms, slowest ${at(waited, 1)} ms`);
  console.log(`  answers ${JSON.stringify(Object.fromEntries(codes))}; milliseconds (middle / 95 of 100 / slowest): ${[...times].map(([k, v]) => `${k} ${at(v, 0.5)}/${at(v, 0.95)}/${at(v, 1)}`).join(", ")}`);
  console.log(`  ${moved} buys had to be pressed again because the price had moved`);
  console.log(`  the endless visitor: ${flood.ok} answered, ${flood.wait} asked to wait, ${flood.other} other`);
  assert.deepEqual(failed, []);
  assert.equal(new Set(mints).size, LAUNCHES);
  assert.deepEqual([...codes.keys()].filter((c) => c !== "200"), [], "nobody but the endless visitor is turned away");
  assert.ok(flood.wait > flood.ok && flood.other === 0);
  // every launch is in the index and in the program's register
  for (const m of mints) assert.equal((await s.page(m)).here !== null, true);
  assert.equal((await get<{ ok: boolean; waiting: number }>("health")).waiting, 0);
});
