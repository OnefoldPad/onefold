// Attacks on the engine and the website's data, and what happens when a source goes away.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHmac, randomBytes } from "node:crypto";
import type { Address } from "@solana/kit";
import { addressBytes } from "../lib/bytes.ts";
import { Stage, drawing } from "./stage.ts";
import { SOL } from "./world.ts";

const s = await Stage.open();
after(() => s.close());
const actions = await import("../web/src/actions.ts"), { get, post, Problem } = await import("../web/src/api.ts"), { NoGo } = await import("../web/src/chain.ts");
const { seal } = await import("../engine/alerts.ts"), net = await import("../engine/net.ts"), { Pace, Turns, visitor, TooMany } = await import("../engine/fair.ts");
const { escape, html } = await import("../web/src/dom.ts"), sources = await import("../engine/sources.ts"), node = await import("../engine/node.ts"), { metadataLink, metadataInside } = await import("../engine/check.ts");
const base = `http://127.0.0.1:${s.port}`, says = (status: number) => (e: unknown) => e instanceof Problem && e.status === status;
let picture = 700;
const pic = async () => s.upload(await drawing(picture++));
const lead = await s.person(), boat = await s.launch(lead, { name: "Paper Boat", ticker: "BOAT", about: "A small boat", picture: await pic() });

test("index.simulated: a pretended trade, a failed one, and events printed by another program change nothing", async () => {
  const before = await s.page(boat), last = s.node.kept.at(-1)!;
  const buyer = await s.person();
  await s.press(buyer, await actions.trade(buyer.address, before, true, SOL, 100, null));
  const tx = (await node.transaction(s.node.kept.at(-1)!.signature))!;
  const trades = () => s.engine.store.one<{ n: number }>("select count(*) as n from trade")!.n;
  const n = trades();
  await s.engine.home.absorb("1".repeat(88), tx);
  assert.equal(trades(), n, "the signature of a simulation");
  await s.engine.home.absorb("5".repeat(88), { ...tx, meta: { ...tx.meta!, err: { InstructionError: [0, "Custom"] } } });
  assert.equal(trades(), n, "a failed transaction");
  await s.engine.home.absorb(s.node.kept.at(-1)!.signature, tx);
  assert.equal(trades(), n, "the same one twice");
  const { readEvents } = await import("../lib/onefold.ts"), { ONEFOLD } = await import("../lib/addresses.ts");
  const data = tx.meta!.logMessages!.find((l) => l.startsWith("Program data: "))!, evil = "Ev1L111111111111111111111111111111111111111";
  assert.equal(readEvents([`Program ${ONEFOLD} invoke [1]`, data, `Program ${ONEFOLD} success`]).length, 1);
  assert.equal(readEvents([`Program ${evil} invoke [1]`, data, `Program log: Program ${ONEFOLD} invoke [1]`, data, `Program ${evil} success`]).length, 0);
  assert.equal(readEvents([`Program ${ONEFOLD} invoke [1]`, `Program ${evil} invoke [2]`, data, `Program ${evil} success`, `Program ${ONEFOLD} success`]).length, 0);
  assert.ok(last);
});

test("site.hostile-metadata: scripts in names stay text, everywhere", async () => {
  const bad = `<img src=x onerror=alert(1)>"'\``;
  assert.equal(escape(bad), "&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&#96;");
  assert.equal(String(html`<b title="${bad}">${[bad, html`<i>${bad}</i>`]}</b>`).match(/<img|onerror=alert\(1\)>/g), null);
  const mint = "So1ar11111111111111111111111111111111111112" as Address;
  s.stranger({ mint, name: bad, ticker: `"><svg onload=alert(1)>` });
  const list = await get<{ tokens: { name: string }[] }>("tokens?find=onerror");
  assert.equal(list.tokens[0]?.name, bad, "sent as it is, as data");
  const thumb = await fetch(`${base}/p/${mint}`), text = await thumb.text();
  assert.ok(!/onload|<svg[^>]*><svg/.test(text.slice(5)));
  assert.match(thumb.headers.get("content-security-policy")!, /default-src 'none'/);
  const page = await fetch(`${base}/explore`), policy = page.headers.get("content-security-policy")!;
  assert.match(policy, /script-src 'self';/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  // links of strangers: only ordinary web links survive
  for (const link of ["javascript:alert(1)", "data:text/html,x", "https://user:pass@evil.example", "file:///etc/passwd", " "]) assert.ok(!/^(javascript|data|file)|@/.test(sources.link(link)), link);
  // broken metadata accounts: no crash, no endless reading
  for (const d of [new Uint8Array(0), new Uint8Array(70), new Uint8Array(400).fill(255), randomBytes(900)]) assert.equal(typeof metadataLink(d) + typeof metadataInside(d), "stringstring");
});

test("net: a picture link cannot lead into our own network", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::", "fe80::1", "fc00::1", "fd12::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1"])
    assert.equal(net.inside(ip), true, ip);
  for (const ip of ["1.1.1.1", "8.8.8.8", "172.32.0.1", "192.169.0.1", "2606:4700::1111"]) assert.equal(net.inside(ip), false, ip);
  for (const link of ["http://example.com/a.png", "https://127.0.0.1/a.png", "https://[::1]/a.png", "https://localhost/a.png", "https://example.com:8080/a.png", "https://a:b@example.com/", "file:///etc/passwd", "ftp://example.com/x", "https://2130706433/", "https://0x7f.1/"])
    await assert.rejects(net.download(link, 1000, 2000), link);
});

test("net.too-large: a huge answer is refused, and it does not count as a fault of the source", async () => {
  const { createServer } = await import("node:http"), big = createServer((_, a) => {
    const part = Buffer.alloc(1_000_000, " ");
    let n = 0;
    const more = () => { while (n++ < 40) if (!a.write(part)) return void a.once("drain", more); a.end("{}"); };
    more();
  });
  await new Promise<void>((r) => big.listen(0, "127.0.0.1", r));
  const there = `http://127.0.0.1:${(big.address() as { port: number }).port}`, [n] = node.NODES;
  for (let i = 0; i < 6; i++) await assert.rejects(n!.json(there, { urgent: true }), (e: unknown) => e instanceof net.Refusal && /too large/.test(e.message));
  assert.ok((await s.page(boat)).name, "the node is still asked");
  assert.equal((await post<{ result: unknown }>("rpc", { method: "getLatestBlockhash", params: [] })).result !== undefined, true);
  big.closeAllConnections();
  await new Promise((r) => big.close(r));
});

test("engine.open-pages: one visitor can hold 40 live connections, the 41st waits, others are not touched", async () => {
  const stop = new AbortController(), ask = () => fetch(`${base}/api/live`, { signal: stop.signal });
  const all = await Promise.all(Array.from({ length: 40 }, ask));
  assert.ok(all.every((r) => r.status === 200));
  assert.equal((await fetch(`${base}/api/live`)).status, 429);
  stop.abort();
  for (let i = 0; i < 40; i++) {
    const r = await fetch(`${base}/api/live`);
    void r.body?.cancel();
    if (r.status === 200) return;
    await new Promise((x) => setTimeout(x, 50));
  }
  assert.fail("closed pages still count");
});

test("engine.doors: other sites, other questions, other paths and broken requests are turned away", async () => {
  const send = (path: string, o: RequestInit = {}) => fetch(base + path, o).then((r) => r.status);
  const body = JSON.stringify({ name: "A", ticker: "B" });
  assert.equal(await send("/api/check", { method: "POST", body, headers: { origin: "https://evil.example" } }), 403);
  for (const method of ["getProgramAccounts", "requestAirdrop", "getBlock", "getSignaturesForAddress", "__proto__", ""]) await assert.rejects(post("rpc", { method, params: [] }), says(403), method);
  await assert.rejects(post("rpc", { method: "getMultipleAccounts", params: [Array(101).fill(boat)] }), says(400));
  for (const path of ["/../../package.json", "/%2e%2e/%2e%2e/package.json", "/..%2f..%2fpackage.json", "/.env", "/engine/settings.ts", "/%00", "/a%00.html"]) assert.equal(await send(path), 404, path);
  assert.equal(await send("/%E0%A4%A"), 400);
  assert.equal(await send("/api/check", { method: "POST", body: "not json" }), 400);
  assert.equal(await send("/api/check", { method: "POST", body: "[1]" }), 400);
  assert.equal(await send("/api/check", { method: "POST", body: "x".repeat(70_000) }), 413);
  assert.equal(await send("/api/nothing"), 404);
  assert.equal(await send("/explore", { method: "DELETE" }), 404);
  for (const path of ["token/nothing", "token/__proto__", "person/1", "group/%27%20or%201=1", `token/${"1".repeat(32)}`]) await assert.rejects(get(path), (e: unknown) => e instanceof Problem && [400, 404].includes(e.status), path);
  // questions that try to become a part of the database's language
  for (const find of ["' or 1=1 --", "%", "_", "\\", "a' union select * from push --"]) assert.ok(Array.isArray((await get<{ tokens: unknown[] }>(`tokens?find=${encodeURIComponent(find)}`)).tokens));
  assert.ok((await get<{ ok: boolean }>("health")).ok);
});

test("ticket.first-wallets: before launching is open, only the named wallets get one, and the website says it is closed", async () => {
  const { SETTINGS } = await import("../engine/settings.ts"), stranger = await s.person(), mint = (await s.person()).address, c = await s.check({ name: "Velvet Anvil", ticker: "ANVIL", picture: await pic() });
  SETTINGS.first = [lead.address];
  try {
    await assert.rejects(post("ticket", { id: c.id, wallet: stranger.address, mint }), says(403));
    assert.equal((await get<{ open: boolean }>("state")).open, false);
    await post("ticket", { id: c.id, wallet: lead.address, mint });
  } finally {
    SETTINGS.first = [];
  }
  assert.equal((await get<{ open: boolean }>("state")).open, true);
});
test("ticket: a signed result cannot be had without a clear check, a picture, or for somebody else's change", async () => {
  const mint = "11111111111111111111111111111112";
  await assert.rejects(post("ticket", { id: "nothing", wallet: lead.address, mint }), says(404));
  const bare = await s.check({ name: "No Picture", ticker: "NOPIC" });
  await assert.rejects(post("ticket", { id: bare.id, wallet: lead.address, mint }), says(400));
  const taken = await s.check({ name: "Paper Boat", ticker: "BOAT", picture: await pic() });
  await assert.rejects(post("ticket", { id: taken.id, wallet: lead.address, mint }), says(409));
  const change = await s.check({ name: "Paper Ship", ticker: "SHIP", picture: await pic(), own: boat });
  await assert.rejects(post("ticket", { id: change.id, wallet: lead.address, mint }), says(409), "a change for another token");
  const thief = await s.person();
  await assert.rejects(post("ticket", { id: change.id, wallet: thief.address, mint: boat }), says(403), "not the lead");
  const appeal = await s.check({ name: "Paper Boat", ticker: "FOLD", picture: await pic() });
  await assert.rejects(post("ticket", { id: appeal.id, wallet: lead.address, mint }), says(409), "an appeal that nobody made");
  await assert.rejects(s.appeal(taken.id, "It is a completely different idea about ships").then((a) => { if (!a.pass) throw new Error("no"); }));
});

test("link.page-truth: the page of a copy says so, and a link with a partner who never joined pays nobody", async () => {
  const other = await s.launch(await s.person(), { name: "Lamplight", ticker: "LAMP", about: "A lamp", picture: await pic() });
  await s.pretend(other, boat);
  assert.equal((await s.page(other)).copyOf?.mint, boat);
  const buyer = await s.person(), stranger = await s.person();
  await s.press(buyer, await actions.trade(buyer.address, await s.page(boat), true, SOL, 100, stranger.address));
  assert.equal(s.engine.store.one<{ partner: string | null }>("select partner from trade where who = ?", buyer.address)!.partner, null);
});

test("group.sandwich: when the price is pushed down before the run, the group waits", async () => {
  const ann = await s.person(), whale = await s.person(10_000n);
  const copy = await s.launch(ann, { name: "Tin Robot", ticker: "TINR", about: "A robot", picture: await pic() });
  await s.press(ann, await actions.trade(ann.address, await s.page(copy), true, 5n * SOL, 100, null));
  await s.press(whale, await actions.trade(whale.address, await s.page(copy), true, 30n * SOL, 100, null));
  await s.pretend(copy, boat);
  const c = await s.page(copy), f = await s.page(boat), part = (await s.world.held(ann.address, copy)) / 2n;
  const open = await actions.openGroup(ann.address, c, f, part, 1, part);
  await s.press(ann, open);
  s.pass(86_400 + 60);
  const group = await get<{ address: string; stage: string }>(`group/${open.group}`);
  await s.press(whale, await actions.trade(whale.address, await s.page(copy), false, await s.world.held(whale.address, copy), 5000, null));
  await assert.rejects(actions.runGroup(whale.address, group, c, f), (e: unknown) => (e instanceof Problem || e instanceof NoGo) && /lowest price/.test(e.message));
  const before = await s.world.held(ann.address, copy);
  await s.press(ann, await actions.leaveGroup(ann.address, group, c, f));
  assert.equal((await s.world.held(ann.address, copy)) - before, part, "all copies come back");
});

test("engine.flood: one visitor cannot use up the engine, the others take turns", async () => {
  const p = new Pace(5, 1);
  assert.deepEqual(Array.from({ length: 7 }, () => p.take("a") > 0), [false, false, false, false, false, true, true]);
  assert.equal(p.take("b"), 0);
  assert.equal(visitor("2a00:1:2:3:aaaa::1"), visitor("2a00:1:2:3:ffff::9"), "one home, one visitor");
  assert.notEqual(visitor("2a00:1:2:3::1"), visitor("2a00:1:2:4::1"));
  assert.equal(visitor("::ffff:1.2.3.4"), "1.2.3.4");
  const t = new Turns(1, 50), order: string[] = [], job = (who: string) => t.run(who, async () => { order.push(who); await new Promise((r) => setTimeout(r, 1)); });
  const all = [...Array.from({ length: 20 }, () => job("greedy")), job("kind")];
  await Promise.all(all);
  assert.ok(order.indexOf("kind") <= 2, `waited behind ${order.indexOf("kind")}`);
  const small = new Turns(1, 2), many = await Promise.allSettled(Array.from({ length: 6 }, () => small.run("x", () => new Promise((r) => setTimeout(r, 5)))));
  assert.equal(many.filter((m) => m.status === "rejected" && m.reason instanceof TooMany).length, 3);
  // somebody who writes their own forwarding header is still the same visitor
  assert.equal(s.engine.who({ headers: { "x-forwarded-for": "9.9.9.9" }, socket: { remoteAddress: "1.2.3.4" } } as never), "1.2.3.4");
});

test("alerts: messages are encrypted for one browser, only known push services are called, nothing is sent twice", async () => {
  const them = createECDH("prime256v1"), pub = them.generateKeys(), auth = randomBytes(16);
  const box = seal("hello", pub.toString("base64url"), auth.toString("base64url"));
  const salt = box.subarray(0, 16), from = box.subarray(21, 21 + box[20]!), text = box.subarray(21 + box[20]!);
  const hkdf = (a: Uint8Array, b: Uint8Array, info: Uint8Array, n: number) => createHmac("sha256", createHmac("sha256", a).update(b).digest()).update(info).update(Uint8Array.of(1)).digest().subarray(0, n);
  const secret = hkdf(auth, them.computeSecret(from), Buffer.concat([Buffer.from("WebPush: info\0"), pub, from]), 32);
  const open = createDecipheriv("aes-128-gcm", hkdf(salt, secret, Buffer.from("Content-Encoding: aes128gcm\0"), 16), hkdf(salt, secret, Buffer.from("Content-Encoding: nonce\0"), 12));
  open.setAuthTag(text.subarray(-16));
  assert.equal(Buffer.concat([open.update(text.subarray(0, -16)), open.final()]).toString(), "hello\u0002");

  const keys = { p256dh: pub.toString("base64url"), auth: auth.toString("base64url") }, endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  for (const bad of ["https://evil.example/push", "http://fcm.googleapis.com/x", "https://googleapis.com.evil.example/x", "https://127.0.0.1/x"]) await assert.rejects(post("alerts", { endpoint: bad, keys, rules: [] }), says(400), bad);
  await assert.rejects(post("alerts", { endpoint, keys: { p256dh: "x", auth: "y" }, rules: [] }), says(400));
  await assert.rejects(post("alerts", { endpoint, keys, rules: Array(51).fill({ id: "1", mint: boat, kind: "quiet" }) }), says(400));
  const at = Math.floor(Date.now() / 1000), rules = [{ id: "up", mint: "A".repeat(43), kind: "above", value: 0.0005 }, { id: "low", mint: "A".repeat(43), kind: "below", value: 0.0005 }];
  s.stranger({ mint: "A".repeat(43), name: "Night Train", ticker: "TRAIN" }); // its price is 0.001
  await post("alerts", { endpoint, keys, rules });
  const sent: string[] = [];
  s.engine.alerts.send = (async (to: string) => (sent.push(to), new Response(null, { status: 201 }))) as typeof fetch;
  await s.engine.alerts.round();
  await s.engine.alerts.round();
  assert.deepEqual(sent, [endpoint]);
  assert.deepEqual((await post<{ lately: { id: string; title: string }[] }>("lately", { rules })).lately.map((x) => [x.id, x.title]), [["up", "Night Train is above your price"]]);
  s.engine.alerts.send = (async () => new Response(null, { status: 410 })) as typeof fetch;
  s.pass(2 * 86_400);
  s.stranger({ mint: "A".repeat(43), name: "Night Train", ticker: "TRAIN" });
  await s.engine.alerts.round();
  assert.equal(s.engine.store.one("select 1 as x from push where endpoint = ?", endpoint), undefined, "a browser that is gone is forgotten");
  assert.ok(at);
});

test("cut: without any source and without a node the pages stay up, say what is missing, and come back", async () => {
  const buyer = await s.person();
  s.node.broken = true;
  assert.equal((await fetch(`${base}/t/${boat}`)).status, 200);
  assert.ok((await get<{ tokens: unknown[] }>("tokens")).tokens.length > 0);
  assert.equal((await s.page(boat)).name, "Paper Boat");
  assert.equal((await s.check({ name: "Kingfisher", ticker: "FISHER", picture: await pic() })).can, "launch", "the check works from its own index");
  await assert.rejects(actions.trade(buyer.address, await s.page(boat), true, SOL, 100, null), (e: unknown) => e instanceof Error && e.message.length > 20 && !/undefined|fetch failed|JSON/.test(e.message));
  s.node.broken = false;
  for (const x of node.NODES) (x as unknown as { rest: number; fails: number }).rest = 0;
  await s.press(buyer, await actions.trade(buyer.address, await s.page(boat), true, SOL, 100, null));
  assert.ok((await s.world.held(buyer.address, boat)) > 0n);
});

test("cut: each public source alone, the answer names who did not answer", async () => {
  const { SETTINGS } = await import("../engine/settings.ts"), real = globalThis.fetch;
  const market = { id: "B".repeat(43), name: "Glass Heron", symbol: "HERON", icon: "", decimals: 6, tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", holderCount: 700, liquidity: 9000, usdPrice: 0.01, stats24h: { numBuys: 40, numSells: 30, buyVolume: 1, sellVolume: 1 }, firstPool: { id: "x", createdAt: "2026-01-01T00:00:00Z" } };
  const pair = { chainId: "solana", baseToken: { address: "B".repeat(43), name: "Glass Heron", symbol: "HERON" }, liquidity: { usd: 9000 }, txns: { h24: { buys: 90, sells: 60 } }, volume: { h24: 5 }, priceUsd: "0.01", pairCreatedAt: 1_700_000_000_000, pairAddress: "x" };
  let gone = "";
  globalThis.fetch = (async (url: string | URL, o?: RequestInit) => {
    const u = String(url);
    if (u.startsWith("http://127.0.0.1")) return real(url, o);
    if (gone && new RegExp(gone).test(u)) throw new Error("no route");
    return Response.json(/dexscreener/.test(u) ? (/search/.test(u) ? { pairs: [pair] } : [pair]) : [market]);
  }) as typeof fetch;
  SETTINGS.sources = true;
  try {
    for (const [cut, missed] of [["jup\\.ag", "Jupiter"], ["dexscreener", "DexScreener"]] as const) {
      gone = cut;
      (s.engine.checks as unknown as { asked: Map<string, number> }).asked.clear();
      const c = await s.check({ name: "Glass Heron", ticker: "HERON", picture: await pic() });
      assert.ok(c.compared.missed.includes(missed), `${missed}: ${JSON.stringify(c.compared)}`);
      assert.ok(c.first?.name === "Glass Heron", `${missed} gone: ${c.level}`);
      for (const x of sources.SOURCES) Object.assign(x, { rest: 0, fails: 0 });
    }
    gone = ".";
    const c = await s.check({ name: "Quiet Meadow", ticker: "MEADOW", picture: await pic() });
    assert.deepEqual([c.can, c.compared.asked], ["launch", []]);
    assert.ok(c.compared.missed.length === 2);
  } finally {
    globalThis.fetch = real;
    SETTINGS.sources = false;
  }
});
test("source.chart: when one source of old prices is busy or empty, the other draws the chart", async () => {
  const sources = await import("../engine/sources.ts"), real = globalThis.fetch, mint = "So11111111111111111111111111111111111111112", asked: string[] = [];
  let first: () => Response = () => new Response("", { status: 429 });
  const chart = (s.engine.market as unknown as { candles(t: object, r: object): Promise<number[][]>; pools: { get(k: string, f: () => Promise<string>): Promise<unknown> } });
  await chart.pools.get(mint, async () => "pool");
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    asked.push(new URL(u).host);
    if (u.includes("datapi.jup.ag")) return first();
    return Response.json({ data: { attributes: { ohlcv_list: [[120, 2, 3, 1, 2, 9], [60, 1, 2, 1, 2, 9]] } } });
  }) as typeof fetch;
  try {
    const r = { unit: "day", step: 1, count: 10 };
    assert.deepEqual((await chart.candles({ mint }, r)).map((p) => p[0]), [60, 120]);
    Object.assign(sources.jupiterCharts, { rest: 0, fails: 0 });
    first = () => Response.json({ candles: [] });
    assert.equal((await chart.candles({ mint }, r)).length, 2);
    asked.length = 0;
    first = () => Response.json({ candles: [1, 2, 3].map((n) => ({ time: n * 60, open: 1, high: 2, low: 1, close: 2, volume: 5 })) });
    assert.equal((await chart.candles({ mint }, r)).length, 3);
    assert.deepEqual(asked, ["datapi.jup.ag"], "the second one is left alone when the first answers");
  } finally {
    globalThis.fetch = real;
    for (const x of sources.SOURCES) Object.assign(x, { rest: 0, fails: 0 });
  }
});
test("chart.gather: neighbours become one candle and lose neither the highest nor the lowest price", async () => {
  const { gather } = await import("../web/src/plot.ts");
  const all = Array.from({ length: 365 }, (_, i) => [i * 86_400, i + 1, i + 3, i, i + 2, 1] as [number, number, number, number, number, number]);
  const few = gather(all, 46);
  assert.ok(few.length <= 46 && few.length > 30, String(few.length));
  assert.deepEqual([few[0]![1], few.at(-1)![4], Math.min(...few.map((p) => p[3])), Math.max(...few.map((p) => p[2])), few.reduce((n, p) => n + p[5], 0)], [1, 366, 0, 367, 365]);
  for (let i = 1; i < few.length; i++) assert.ok(few[i]![0] > few[i - 1]![0]);
});
void addressBytes;
