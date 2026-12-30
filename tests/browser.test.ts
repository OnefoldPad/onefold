// The website in a real browser: hostile names on every page, forged links, and the phone app. Skipped where no browser is installed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { chromium } from "playwright-core";
import { Stage, drawing } from "./stage.ts";
import { SOL } from "./world.ts";

function installed(): string | null {
  if (process.env.CHROME) return process.env.CHROME;
  const cache = [`${homedir()}/Library/Caches/ms-playwright/`, `${homedir()}/.cache/ms-playwright/`].find(existsSync);
  const shell = cache && readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell")).sort().at(-1);
  if (!shell) return null;
  const inside = readdirSync(cache + shell).find((d) => d.startsWith("chrome")), exe = inside && readdirSync(`${cache}${shell}/${inside}`).find((f) => /^(chrome-)?headless[-_]shell$/.test(f));
  return exe ? `${cache}${shell}/${inside}/${exe}` : null;
}
const executablePath = installed(), skip = !executablePath || !existsSync(new URL("../web/dist/index.html", import.meta.url));
const EVIL = `<img src=x onerror=boom()>`, TICK = "EVIL";

if (skip) test("browser: skipped, no browser or no built website", { skip: true }, () => {});
else {
  const s = await Stage.open(), b = await chromium.launch({ executablePath: executablePath!, args: ["--disable-gpu", "--use-mock-keychain", "--renderer-process-limit=1"] });
  after(async () => {
    await b.close();
    await s.close();
  });
  const actions = await import("../web/src/actions.ts"), url = `http://localhost:${s.port}`;
  const lead = await s.person(), partner = await s.person();
  const mint = await s.launch(lead, { name: EVIL, ticker: TICK, about: `</script><script>boom()</script> {{7*7}} ${"\u202e"}back`, picture: await s.upload(await drawing(41)) }, SOL);
  await s.press(partner, await actions.becomePartner(partner.address, { mint, name: EVIL }));

  test("browser.hostile-names: a name that is a script is shown as letters on every page", async () => {
    const c = await b.newContext({ viewport: { width: 1280, height: 900 } }), p = await c.newPage(), wrong: string[] = [];
    await c.addInitScript(() => Object.assign(window, { boom: () => ((window as unknown as { bang: boolean }).bang = true) }));
    p.on("dialog", (d) => (wrong.push(`dialog ${d.message()}`), void d.dismiss()));
    p.on("console", (m) => m.type() === "error" && wrong.push(m.text()));
    p.on("pageerror", (e) => wrong.push(e.message));
    for (const path of ["/explore", `/t/${mint}`, `/t/${mint}?p=${partner.address}`, `/partner?t=${mint}`, `/lead?t=${mint}`, "/copies", `/launch?name=${encodeURIComponent(EVIL)}`, `/explore?find=${encodeURIComponent(EVIL)}`]) {
      await p.goto(url + path, { waitUntil: "networkidle" });
      assert.equal(await p.evaluate(() => (window as unknown as { bang?: boolean }).bang ?? false), false, path);
      assert.equal(await p.locator("img[src='x'], #x, main script").count(), 0, `${path} made an element out of a name`);
      if (/^\/(explore$|t\/)/.test(path)) assert.ok((await p.locator("body").innerText()).includes(EVIL), `${path} shows the name as it is`);
    }
    assert.deepEqual(wrong, []);
    await c.close();
  });

  test("browser.forged-links: broken addresses and strange partners end on a page with words, not in an error", async () => {
    const p = await b.newPage();
    for (const path of ["/t/not-a-token", `/t/${mint}?p=javascript:boom()`, `/t/${mint}?p=${"1".repeat(400)}`, "/copies?copy=%00&group=../../x", "/lead?t=%3Cscript%3E&n=-1", "/launch?change=nothing", "/nothing/here"]) {
      const errors: string[] = [], on = (e: Error) => void errors.push(e.message);
      p.on("pageerror", on);
      const r = await p.goto(url + path, { waitUntil: "networkidle" });
      p.off("pageerror", on);
      assert.ok(r!.status() < 500, `${path}: ${r!.status()}`);
      assert.deepEqual(errors, [], path);
      assert.ok((await p.locator("main").innerText()).trim().length > 30, `${path} is empty`);
    }
    await p.close();
  });

  test("browser.phone-app: the website can be installed, and it opens without a connection", async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), p = await c.newPage();
    await p.goto(`${url}/explore`, { waitUntil: "networkidle" });
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
    const cdp = await c.newCDPSession(p), m = (await cdp.send("Page.getAppManifest")) as { data?: string; errors: unknown[] }, app = JSON.parse(m.data!) as { name: string; display: string; icons: { src: string; purpose?: string }[] };
    assert.deepEqual([m.errors, app.name, app.display], [[], "Onefold", "standalone"]);
    for (const i of app.icons) assert.equal((await p.request.get(url + i.src)).status(), 200, i.src);
    const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as { installabilityErrors: { errorId: string }[] };
    assert.deepEqual(installabilityErrors.filter((e) => e.errorId !== "in-incognito"), []);
    await p.reload({ waitUntil: "networkidle" });
    await c.setOffline(true);
    await p.goto(`${url}/partner`, { waitUntil: "load" });
    assert.match(await p.locator("body").innerText(), /connection|offline/i);
    await c.close();
  });
}
