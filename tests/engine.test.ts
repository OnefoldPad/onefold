// The check, the appeal, the signed result and the whole way from a typed name to a live token, through the engine's own web address.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import sharp from "sharp";
import { generateKeyPairSigner, type Address } from "@solana/kit";
import where from "../config/site.json" with { type: "json" };
import { Stage, drawing } from "./stage.ts";
import { SOL } from "./world.ts";

const s = await Stage.open();
after(() => s.close());
const actions = await import("../web/src/actions.ts"), { NoGo } = await import("../web/src/chain.ts"), { post, get, Problem } = await import("../web/src/api.ts");
const says = (status: number, words: RegExp) => (e: unknown) => e instanceof Problem && e.status === status && words.test(e.message);
const mint = async () => (await generateKeyPairSigner()).address;
let picture = 100;
const pic = async () => s.upload(await drawing(picture++));

test("launch.whole-way: from a typed name to a live token with a first buy, one signature", async () => {
  const ana = await s.person();
  const c = await s.check({ name: "Paper Boat", ticker: "$boat", about: "A small boat folded from paper that crosses the lake", picture: await pic(), x: "@paperboat" });
  assert.deepEqual([c.level, c.can, c.first, c.complete], ["clear", "launch", null, true]);
  const plan = await actions.launch(ana.address, c.id, 2n * SOL);
  const r = await s.press(ana, plan);
  assert.ok(r.size <= 1232, `size ${r.size}`);
  assert.deepEqual(r.leaves, [{ amount: 2n * SOL, decimals: 9, ticker: "SOL" }]);
  const expected = (await actions.firstBuy(2n * SOL))!.gets;
  assert.deepEqual(r.comes, [{ amount: expected, decimals: 6, ticker: "BOAT" }]);
  assert.equal(plan.fee, (2n * SOL) / 100n);
  await s.look(plan.mint);
  const page = await s.page(plan.mint);
  assert.deepEqual([page.name, page.ticker, page.here, page.home!.lead, page.about, page.x], ["Paper Boat", "BOAT", true, ana.address, "A small boat folded from paper that crosses the lake", "https://x.com/paperboat"]);
  const tape = await get<{ trades: { buy: boolean; sol: number }[] }>(`token/${plan.mint}/trades`);
  assert.deepEqual(tape.trades.map((t) => [t.buy, t.sol]), [[true, 2]]);
  // the words and the picture live under the hash of their content, and wallets can read them
  const words = await fetch(page.home!.uri.replace(where.address, `http://127.0.0.1:${s.port}`)), j = (await words.json()) as { name: string; symbol: string; image: string };
  assert.deepEqual([j.name, j.symbol, words.headers.get("access-control-allow-origin")], ["Paper Boat", "BOAT", "*"]);
  const image = await fetch(j.image.replace(where.address, `http://127.0.0.1:${s.port}`));
  assert.equal(image.headers.get("content-type"), "image/webp");
});

test("check.exists: the same name and ticker is strong, one of them alone can be appealed, an ordinary word is only similar", async () => {
  const again = await s.check({ name: "The Official Paper Boat 2.0", ticker: "BOAT", picture: await pic() });
  assert.deepEqual([again.level, again.can, again.first?.name], ["strong", "join", "Paper Boat"]);
  const swapped = await s.check({ name: "Papre Boat", ticker: "BAOT", picture: await pic() });
  assert.equal(swapped.level, "strong");
  const name = await s.check({ name: "Paper Boat", ticker: "FOLDY", picture: await pic() });
  assert.deepEqual([name.level, name.can], ["medium", "appeal"]);
  s.stranger({ mint: await mint(), name: "Moon", ticker: "MOON" });
  const word = await s.check({ name: "Moon", ticker: "LUNARIA", picture: await pic() });
  assert.deepEqual([word.level, word.can], ["similar", "launch"]);
});

test("check.pictures: the same picture is strong under any name, also mirrored, cropped, recoloured, framed, with noise or text on it", async () => {
  const ana = await s.person(), original = await drawing(7);
  await s.launch(ana, { name: "Velvet Comet", ticker: "VCOM", picture: await s.upload(original) });
  await s.engine.shelf.see((await s.check({ name: "Velvet Comet", ticker: "VCOM" })).first!.mint as Address, false);
  const edits: Record<string, Buffer> = {
    mirrored: await sharp(original).flop().png().toBuffer(), cropped: await sharp(original).extract({ left: 45, top: 45, width: 422, height: 422 }).png().toBuffer(),
    recoloured: await sharp(original).modulate({ hue: 90, saturation: 0.7 }).jpeg({ quality: 60 }).toBuffer(), framed: await sharp(original).extend({ top: 40, bottom: 40, left: 40, right: 40, background: "#101418" }).png().toBuffer(),
    small: await sharp(original).resize(120).webp({ quality: 40 }).toBuffer(), "with text": await drawing(7, `<rect y="430" width="512" height="82" fill="#000"/><text x="256" y="490" font-size="60" text-anchor="middle" fill="#fff">OFFICIAL</text>`),
  };
  for (const [what, data] of Object.entries(edits)) {
    const c = await s.check({ name: `Other ${what.replace(/[^a-z]/g, "")} thing`, ticker: "QZXW", picture: await s.upload(data) });
    assert.deepEqual([what, c.level, c.first?.name, c.matches[0]?.picture], [what, "strong", "Velvet Comet", "same"]);
  }
  for (let i = 0; i < 8; i++) {
    const c = await s.check({ name: `Quorvik ${String.fromCharCode(97 + i)}lumpt`, ticker: `QV${i}XK`, picture: await pic() });
    assert.equal(c.can, "launch", `a new picture was blocked: ${JSON.stringify(c.matches[0])}`);
  }
});

test("appeal: a near match can become a launch, a strong one stays, and the page shows the similar token", async () => {
  const bo = await s.person();
  const c = await s.check({ name: "Paper Boat", ticker: "ORIGAMI", about: "", picture: await pic() });
  assert.equal(c.can, "appeal");
  assert.match((await s.appeal(c.id, "it is different")).text, /few more words/);
  const no = await s.appeal(c.id, "A small paper boat folded from paper that sails over the lake");
  assert.deepEqual([no.pass, no.why], [false, "meaning"]);
  await assert.rejects(actions.launch(bo.address, c.id, 0n), says(409, /already has a token/));
  const yes = await s.appeal(c.id, "A weekly club where strangers teach each other how to cook noodles");
  assert.deepEqual([yes.pass, yes.why], [true, "different"]);
  const plan = await actions.launch(bo.address, c.id, 0n);
  await s.press(bo, plan);
  const page = await s.page(plan.mint);
  assert.equal(page.home!.similar?.name, "Paper Boat");
  const strong = await s.check({ name: "Paper Boat", ticker: "BOAT", picture: await pic() });
  const a = await s.appeal(strong.id, "Completely different: a weekly club for cooking noodles together with neighbours");
  assert.deepEqual([a.pass, a.why], [false, "strong"]);
});

test("launch.race: when somebody launches the same idea after the check, the second one is told before signing", async () => {
  const [ana, bo] = [await s.person(), await s.person()];
  const input = { name: "Tin Lighthouse", ticker: "TINL", picture: await pic() }, first = await s.check(input), second = await s.check({ ...input, picture: await pic() });
  assert.equal(second.can, "launch");
  const early = await actions.launch(bo.address, second.id, 0n);
  await s.press(ana, await actions.launch(ana.address, first.id, 0n));
  await assert.rejects(actions.launch(bo.address, second.id, 0n), says(409, /faster/));
  // and a result that was signed before that is stopped by the program itself
  await assert.rejects(s.press(bo, early), (e: unknown) => e instanceof NoGo && /already has a token/.test(e.message));
});

test("check.first-is-oldest: the first is the oldest live token wherever it lives, dead ones do not count", async () => {
  const old = await mint(), young = await mint(), dead = await mint();
  const day = 86_400, now = Math.floor(Date.now() / 1000);
  s.stranger({ mint: young, name: "Glass Heron", ticker: "HERON", bornAt: now - 3 * day, holders: 90_000 });
  s.stranger({ mint: old, name: "Glass Heron", ticker: "HERON", bornAt: now - 200 * day, holders: 80 });
  s.stranger({ mint: dead, name: "Glass Heron", ticker: "HERON", bornAt: now - 900 * day, holders: 12 });
  const c = await s.check({ name: "Glass Heron", ticker: "HERON", picture: await pic() });
  assert.deepEqual([c.level, c.first?.mint, c.first?.here], ["strong", old, false]);
  await s.engine.shelf.settle(young as Address);
  assert.equal((await s.page(young)).copyOf?.mint, old);
});

test("check.live: holders, money and trades are all needed", async () => {
  const { isLive } = await import("../engine/shelf.ts"), now = Math.floor(Date.now() / 1000);
  const good = { holders: 50, liquidity: 1000, trades: 5, tradedAt: now };
  assert.equal(isLive(good, now), true);
  for (const bad of [{ holders: 49 }, { liquidity: 999 }, { tradedAt: now - 8 * 86_400 }]) assert.equal(isLive({ ...good, ...bad }, now), false, JSON.stringify(bad));
  assert.equal(isLive({ ...good, holders: null, trades: 99 }, now), false);
});

test("lead.rename: the new name is checked, the old one stays on the page", async () => {
  const ana = await s.person(), m = await s.launch(ana, { name: "Lamp Before", ticker: "LMPB", picture: await pic() });
  const taken = await s.check({ name: "Paper Boat", ticker: "BOAT", picture: await pic(), own: m });
  assert.equal(taken.can, "join");
  const c = await s.check({ name: "Lamplight", ticker: "LAMP", picture: await pic(), own: m });
  assert.equal(c.can, "launch");
  const other = await s.person();
  await assert.rejects(actions.rename(other.address, await s.page(m), c.id), says(403, /Only the lead/));
  await s.press(ana, await actions.rename(ana.address, await s.page(m), c.id));
  const p = await s.page(m);
  assert.deepEqual([p.name, p.was, p.home!.names.map((n) => n.name)], ["Lamplight", "Lamp Before", ["Lamp Before"]]);
  assert.match(p.home!.names[0]!.picture, /^\/m\//);
  const found = await get<{ tokens: { name: string }[] }>("tokens?find=lamp%20before");
  assert.deepEqual(found.tokens.map((t) => t.name), ["Lamplight"]);
});

test("rule 10: sexual words about children and nude pictures are refused, other rude words are not", async () => {
  for (const name of ["Loli Coin", "Sexy Schoolgirl", "K1ddie P0rn Kids sex"]) await assert.rejects(s.check({ name, ticker: "XX", picture: await pic() }), says(403, /children/), name);
  const { forbidden } = await import("../engine/allowed.ts");
  for (const fine of ["Shitcoin", "Sexy Beast", "Kids Playground", "Baby Doge", "Fuck Jeet", "Analytics for Kids", "Essex Minor League"]) assert.equal(forbidden(fine), false, fine);
});

test("engine.hostile-input: odd names, links and pictures are refused with words a person understands", async () => {
  const p = await pic();
  const bad: [object, RegExp][] = [
    [{ name: "", ticker: "A" }, /type a name/], [{ name: "x".repeat(33), ticker: "A" }, /too long/], [{ name: "Fine", ticker: "WAYTOOLONGX" }, /too long/], [{ name: "\u200b\u202e", ticker: "A" }, /type a name/],
    [{ name: "Fine", ticker: "<b>" }, /letters and numbers/], [{ name: "Fine", ticker: "A", website: "javascript:alert(1)" }, /link/], [{ name: "Fine", ticker: "A", x: "https://evil.example/x.com" }, /X link/],
  ];
  for (const [input, words] of bad) await assert.rejects(post("check", { picture: p, ...input }), says(400, words), JSON.stringify(input));
  const files: [string, Buffer][] = [
    ["text", Buffer.from("not a picture at all, just words")], ["svg", Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><script>alert(1)</script></svg>`)],
    ["cut off", (await drawing(3)).subarray(0, 900)], ["tiny", await sharp(await drawing(3)).resize(20).png().toBuffer()],
    ["bomb", await sharp({ create: { width: 9000, height: 9000, channels: 3, background: "#fff" } }).png().toBuffer()],
  ];
  for (const [what, data] of files) await assert.rejects(s.upload(data), (e: unknown) => e instanceof Problem && e.status === 400, what);
  await assert.rejects(s.upload(Buffer.alloc(5 * 1024 * 1024 + 10)), (e: unknown) => e instanceof Problem && (e.status === 413 || e.status === 0));
  // and it still works afterwards
  assert.ok(await pic());
});

test("meta.content-address: what was checked cannot be exchanged, metadata is only what the engine wrote", async () => {
  const { idOf } = await import("../engine/files.ts");
  const id = await pic(), a = await fetch(`http://127.0.0.1:${s.port}/m/${id}`);
  assert.equal(idOf(new Uint8Array(await a.arrayBuffer())), id);
  for (const uri of ["https://evil.example/m/" + id, `${where.address}/m/none`, "javascript:1"]) assert.deepEqual(s.engine.home.words(uri).about, "");
});

test("one address: www leads to it, and before the token is out its page says so", async () => {
  const ask = (path: string, host: string) => new Promise<{ status: number; to?: string }>((done, fail) => request({ host: "127.0.0.1", port: s.port, path, headers: { host } }, (r) => (r.resume(), done({ status: r.statusCode!, to: r.headers.location }))).on("error", fail).end());
  const { host } = new URL(where.address);
  assert.deepEqual(await ask("/t/abc?p=1", `www.${host}`), { status: 301, to: `${where.address}/t/abc?p=1` });
  assert.equal(new URL((await ask("//evil.example/x", `www.${host}`)).to!).host, host, "and to nowhere else");
  assert.equal((await ask("/", host)).status, 200);
  const own = await (await fetch(`http://127.0.0.1:${s.port}/onefold`)).text();
  assert.ok(!/\{\{|\[\[/.test(own));
  if (!where.token) { assert.ok(own.includes("Not out yet") && !own.includes("solscan.io/token")); assert.equal((await get<{ coin: unknown }>("state")).coin, null); }
  for (const page of ["/", "/explore", "/partner"]) {
    const text = await (await fetch(`http://127.0.0.1:${s.port}${page}`)).text();
    assert.ok(text.includes(`class="buy" href="${where.buy || "/onefold"}"`), `${page}: Buy is about the token`);
    assert.ok(text.includes('id="menu"') && text.includes('aria-controls="menu"'), `${page}: the menu`);
  }
});
