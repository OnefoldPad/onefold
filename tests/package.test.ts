// The npm package against the real engine: from code, from a terminal and as an agent's tools.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSigner } from "@solana/kit";
import { Onefold, OnefoldError } from "../packages/onefoldpad/src/index.ts";
import { safe } from "../packages/onefoldpad/src/words.ts";
import { Stage, drawing } from "./stage.ts";

const s = await Stage.open();
after(() => s.close());
const site = `http://127.0.0.1:${s.port}`, one = new Onefold({ site });
const says = (status: number, words: RegExp) => (e: unknown) => e instanceof OnefoldError && e.status === status && words.test(e.message);
const run = (args: string[], input = "", at = site) => new Promise<{ code: number | null; out: string; err: string }>((done) => {
  const p = spawn(process.execPath, ["packages/onefoldpad/src/cli.ts", ...args, "--site", at]);
  let out = "", err = "";
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (err += d));
  p.on("close", (code) => done({ code, out, err }));
  p.stdin.end(input);
});
const picture = await drawing(41), ana = await s.person();
const mint = await s.launch(ana, { name: "Velvet Comet", ticker: "VCOM", about: "A comet made of velvet that crosses the sky", picture: await s.upload(picture) });

test("package.check: new, already there, and the same picture under another name", async () => {
  const fresh = await one.check({ name: "Quiet Lantern", ticker: "QLAN", about: "A lantern that never makes a sound" });
  assert.deepEqual([fresh.can, fresh.first, fresh.complete], ["launch", null, false]);
  const again = await one.check({ name: "Velvet Comet", ticker: "$vcom" });
  assert.deepEqual([again.can, again.level, again.first?.mint, again.first?.page], ["join", "strong", mint, `${site}/t/${mint}`]);
  await s.engine.shelf.see(mint, false);
  const same = await one.check({ name: "Something Else", ticker: "ELSE", picture });
  assert.deepEqual([same.can, same.complete, same.matches[0]?.picture], ["join", true, "same"]);
  assert.equal((await fetch(same.first!.picture)).status, 200);
});

test("package.appeal: another idea with the same name passes, the same idea does not", async () => {
  const c = await one.check({ name: "Velvet Comet", ticker: "SOFA", about: "A shop for old furniture" });
  assert.equal(c.can, "appeal");
  assert.equal((await one.appeal(c, "We repair sofas and chairs from the seventies and sell them in a small shop by the harbour")).pass, true);
  const no = await one.appeal(c.id, "hm");
  assert.ok(!no.pass && no.text.length > 10);
});

test("package.read: lists, one token, its trades and chart, and a partner's link", async () => {
  assert.deepEqual((await one.tokens({ find: "vcom" })).tokens.map((t) => t.mint), [mint]);
  const t = await one.token(mint);
  assert.deepEqual([t.name, t.here, t.live, t.lead, t.copies], ["Velvet Comet", true, true, ana.address, []]);
  assert.ok(Array.isArray(await one.trades(mint)) && Array.isArray((await one.chart(mint, "1D")).points) && Array.isArray(await one.copies()));
  assert.equal(one.link(mint, ana.address), `${site}/t/${mint}?p=${ana.address}`);
});

test("package.no: what cannot be read is refused with a sentence, and nothing leaves for a wrong address", async () => {
  await assert.rejects(one.check({ name: "", ticker: "A" }), says(400, /name/));
  await assert.rejects(one.token("../state"), says(400, /not a token address/));
  assert.throws(() => one.link(mint, "me"), says(400, /not a wallet address/));
  await assert.rejects(new Onefold({ site: "http://127.0.0.1:9" }).tokens(), says(0, /cannot be reached/));
  const slow = createServer((_, a) => a.writeHead(429, { "content-type": "application/json" }).end('{"error":"Please wait a moment.","wait":7}')).listen(0);
  const at = `http://127.0.0.1:${(slow.address() as AddressInfo).port}`;
  await assert.rejects(new Onefold({ site: at }).tokens(), (e) => e instanceof OnefoldError && e.status === 429 && e.wait === 7);
  assert.match((await run(["find", "x"], "", at)).err, /wait a moment.*7 seconds/);
  slow.close();
});

test("package.terminal: the words, the end code, JSON, and a picture from a file", async () => {
  const there = await run(["check", "Velvet Comet", "VCOM"]);
  assert.deepEqual([there.code, there.err], [3, ""]);
  assert.match(there.out, /already exists[\s\S]*Velvet Comet \$VCOM/);
  assert.equal((await run(["check", "Quiet Lantern", "QLAN"])).code, 0);
  const file = join(mkdtempSync(join(tmpdir(), "onefold-")), "a.png");
  writeFileSync(file, picture);
  const seen = await run(["check", "Something Else", "ELSE", "--picture", file, "--json"]);
  assert.deepEqual([seen.code, JSON.parse(seen.out).can], [3, "join"]);
  assert.match((await run(["check", "Velvet Comet"])).err, /a name and a ticker/);
  assert.equal((await run(["dance"])).code, 1);
});

test("package.hostile: a token's name cannot steer the terminal", async () => {
  assert.equal(safe("\u001b[2JGood\u202e\u200b\ndog\u0007"), "[2JGood dog");
  s.stranger({ mint: (await generateKeyPairSigner()).address, name: "Evil\u001b[31m\nDog", ticker: "EVLD" });
  const { out } = await run(["find", "EVLD"]);
  assert.ok(out.includes("EVLD") && !/[\u001b\u202e]/.test(out));
});

test("package.agent: the tools answer over standard input, also to nonsense, in any order", async () => {
  const say = (id: number | undefined, method: string, params: object = {}) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
  const { out, code } = await run(["mcp"], [
    say(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } }), say(undefined, "notifications/initialized"), say(2, "tools/list"),
    say(3, "tools/call", { name: "check_idea", arguments: { name: "Velvet Comet", ticker: "VCOM" } }), say(4, "tools/call", { name: "check_idea", arguments: { name: "Velvet Comet" } }),
    say(5, "tools/call", { name: "sign", arguments: {} }), say(6, "nothing"), "{broken", "[]", say(7, "tools/call", { name: "get_token", arguments: { mint } }),
  ].join("\n"));
  const all = out.trim().split("\n").map((l) => JSON.parse(l)), by = (id: number) => all.find((m) => m.id === id);
  assert.equal(code, 0);
  assert.equal(all.length, 9);
  assert.equal(by(1).result.protocolVersion, "2025-06-18");
  assert.deepEqual(by(2).result.tools.map((t: { name: string }) => t.name), ["check_idea", "find_tokens", "get_token"]);
  assert.match(by(3).result.content[0].text, /already exists/);
  assert.deepEqual([by(4).result.isError, by(5).result.isError, by(6).error.code], [true, true, -32601]);
  assert.deepEqual(all.filter((m) => m.id === null).map((m) => m.error.code).sort(), [-32600, -32700].sort());
  assert.match(by(7).result.content[0].text, /Velvet Comet/);
});

test("package.small: it needs no other package and knows no word for a key", () => {
  const p = JSON.parse(readFileSync("packages/onefoldpad/package.json", "utf8"));
  assert.deepEqual([p.dependencies, p.scripts], [undefined, undefined]);
  for (const f of ["index", "words", "mcp", "cli"]) assert.doesNotMatch(readFileSync(`packages/onefoldpad/src/${f}.ts`, "utf8"), /secret|privateKey|sendTransaction|signTransaction/i);
});
