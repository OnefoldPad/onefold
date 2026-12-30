// Builds the website into web/dist: pages with one shared header and footer, small scripts, styles, icons and the worker for the phone app.
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { dice, drawing, type Pose } from "../web/src/birds.ts";
import site from "../config/site.json" with { type: "json" };

/** The address people see. A server sets SITE_URL, without it this is your own computer. */
const ADDRESS = (process.env.SITE_URL ?? site.address).replace(/\/$/, "");
const root = new URL("..", import.meta.url).pathname, web = `${root}web/`, out = `${web}dist/`;
const read = (f: string) => readFileSync(web + f, "utf8");
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}a`, { recursive: true });
cpSync(`${web}static`, out, { recursive: true });

// ---------------------------------------------------------------- styles and scripts, named after their content
const hashed = (name: string, data: string | Uint8Array) => {
  const [stem, end] = name.split("."), file = `a/${stem}.${createHash("sha256").update(data).digest("hex").slice(0, 8).toUpperCase()}.${end}`;
  writeFileSync(out + file, data);
  return `/${file}`;
};
const small = async (file: string) => (await build({ entryPoints: [web + file], write: false, bundle: true, minify: true, external: ["*.woff2", "*.jpg", "*.webp"], ...(file.endsWith(".ts") ? { format: "iife" as const } : {}), target: "es2022" })).outputFiles[0]!.text;
const styles = { page: hashed("page.css", (await small("styles/page.css")) + (await small("styles/app.css")) + (await small("styles/menu.css"))), home: hashed("home.css", (await small("styles/home.css")) + (await small("styles/menu.css"))) };
const theme = hashed("theme.js", await small("src/theme.ts"));

const scripts = await build({
  entryPoints: readdirSync(`${web}src/pages`).map((f) => `${web}src/pages/${f}`), bundle: true, splitting: true, format: "esm", minify: true, target: "es2022", outdir: `${out}a`, entryNames: "[name].[hash]", chunkNames: "part.[hash]", metafile: true, legalComments: "none",
});
const script = Object.fromEntries(Object.entries(scripts.metafile.outputs).filter(([, o]) => o.entryPoint).map(([f, o]) => [o.entryPoint!.replace(/^.*\/|\.ts$/g, ""), `/a/${f.split("/").at(-1)}`]));
const parts = Object.fromEntries(Object.entries(scripts.metafile.outputs).filter(([, o]) => o.entryPoint).map(([, o]) => [o.entryPoint!.replace(/^.*\/|\.ts$/g, ""), o.imports.filter((i) => i.kind === "import-statement").map((i) => `/a/${i.path.split("/").at(-1)}`)]));

// ---------------------------------------------------------------- the frame around every page
const ICON = {
  arrow: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10h12M11 5l5 5-5 5"/></svg>`,
  down: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v16M5 13l7 7 7-7"/></svg>`,
  menu: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2.5h-15L6 16zM10 21h4"/></svg>`,
  github: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1.8a10.2 10.2 0 0 0-3.2 19.9c.5.1.7-.2.7-.5v-1.9c-2.8.6-3.4-1.2-3.4-1.2-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.6 1.1 1.6 1.1.9 1.6 2.4 1.1 3 .9.1-.7.4-1.1.6-1.4-2.3-.3-4.6-1.1-4.6-5a3.9 3.9 0 0 1 1-2.7c-.1-.3-.5-1.3.1-2.7 0 0 .9-.3 2.8 1a9.7 9.7 0 0 1 5.1 0c2-1.3 2.8-1 2.8-1 .6 1.4.2 2.4.1 2.7a3.9 3.9 0 0 1 1 2.7c0 3.9-2.4 4.8-4.6 5 .4.3.7.9.7 1.9v2.8c0 .3.2.6.7.5A10.2 10.2 0 0 0 12 1.8z"/></svg>`,
  x: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.7 3h3.1l-6.8 7.8L22 21h-6.3l-4.9-6.4L5.2 21H2.1l7.3-8.3L1.7 3h6.4l4.4 5.9L17.7 3zm-1.1 16.2h1.7L7.2 4.7H5.4l11.2 14.5z"/></svg>`,
  sun: `<svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.55 1.55M17.15 17.15l1.55 1.55M5.3 18.7l1.55-1.55M17.15 6.85l1.55-1.55"/></svg>`,
  moon: `<svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.3 14.2A8.5 8.5 0 0 1 9.8 3.7a8.5 8.5 0 1 0 10.5 10.5z"/></svg>`,
};
// While a link does not exist yet its icon leads to a sensible page of our own.
const LINK = { github: site.github || "/docs#code", x: site.x || "/", buy: site.buy || "/onefold" };
const outside = (url: string) => (url.startsWith("http") ? ` target="_blank" rel="noopener noreferrer"` : "");
const NAV = [["explore", "Explore"], ["launch", "Launch"], ["partner", "Partners"], ["lead", "Take the lead"], ["docs", "Docs"]] as const;
const LOGO = `<img src="/logo.png" alt="" width="217" height="192">`;
const nav = (page: string) => NAV.map(([p, t]) => `<a href="/${p}"${p === page ? ` class="on" aria-current="page"` : ""}>${t}</a>`).join("");
const header = (page: string) => {
  const app = page !== "index" ? `<button class="wallet" data-connect data-connect-button><span>Connect wallet</span></button><a class="icon-btn bell" href="/alerts" aria-label="Alerts">${ICON.bell}</a>` : "";
  return `<header class="top"><div class="top-left"><a class="brand" href="/" aria-label="Onefold home">${LOGO}</a><nav class="nav" aria-label="Main">${nav(page)}</nav></div>
<div class="top-right">${app}<a class="icon-btn gh" href="${LINK.github}"${outside(LINK.github)} aria-label="GitHub">${ICON.github}</a><a class="icon-btn xx" href="${LINK.x}"${outside(LINK.x)} aria-label="X">${ICON.x}</a><button class="icon-btn theme" id="theme" aria-label="Change theme">${ICON.sun}${ICON.moon}</button><a class="buy" href="${LINK.buy}"${outside(LINK.buy)}>Buy $ONEFOLD</a><button class="icon-btn burger" aria-label="Menu" aria-expanded="false" aria-controls="menu">${ICON.menu}</button></div></header>`;
};
/** The same menu on every page, for screens where the links do not fit beside the logo. */
const MENU = [...NAV.slice(0, 4), ["copies", "Bring a copy home"], ["how-it-works", "How it works"], ["onefold", "$ONEFOLD"], ["docs", "Docs"], ["alerts", "Alerts"]] as const;
const menu = (page: string) => `<nav class="menu" id="menu" aria-label="Menu" hidden><div>${MENU.map(([p, t]) => `<a href="/${p}"${p === page ? ` class="on" aria-current="page"` : ""}>${t}</a>`).join("")}</div>${page === "index" ? `<a class="btn btn-navy" href="/wallet">Connect wallet</a>` : `<button class="btn btn-navy" data-connect data-connect-button><span>Connect wallet</span></button>`}</nav>`;
const heaven = `<img class="sky light" src="/hero-sky-light.jpg" alt=""><img class="sky dark" src="/hero-sky-dark.jpg" alt=""><canvas aria-hidden="true"></canvas>`;
const footer = `<footer class="foot"><div class="wrap"><a class="brand" href="/">${LOGO}Onefold</a>
<nav aria-label="Footer"><a class="u" href="/how-it-works">How it works</a><a class="u" href="/explore">Explore</a><a class="u" href="/copies">Bring a copy home</a><a class="u" href="/docs">Docs</a><a class="u" href="/roadmap">Roadmap</a><a class="u" href="/onefold">$ONEFOLD</a><a class="u" href="/terms">Terms and own risk</a><a class="u" href="${LINK.github}"${outside(LINK.github)}>GitHub</a><a class="u" href="${LINK.x}"${outside(LINK.x)}>X</a></nav>
<span>${new URL(ADDRESS).host}</span><div class="risk"><span>Tokens can lose all their value. You trade at your own risk.</span><span>Open source. Built on Solana.</span></div></div></footer>`;

type Meta = { title: string; text: string; h1?: string; p?: string; side?: string; frame?: "home" | "bare" };
const swap = (s: string) => s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
  const v = { ...ICON, ...LINK, address: ADDRESS, host: new URL(ADDRESS).host, token: site.token }[k];
  if (v === undefined) throw new Error(`unknown word {{${k}}}`);
  return v;
});
/** Parts of a page for the time before and after $ONEFOLD has an address. */
const timely = (s: string) => s.replace(/\[\[(before|after)\]\]([\s\S]*?)\[\[end\]\]/g, (_, when: string, text: string) => ((when === "after") === Boolean(site.token) ? text : ""));
for (const file of readdirSync(`${web}pages`)) {
  const name = file.replace(".html", ""), all = timely(read(`pages/${file}`)), head = /^<!--(\{.*?\})-->\n/s.exec(all);
  if (!head) throw new Error(`${file} has no description at its top`);
  const m = JSON.parse(head[1]!) as Meta, body = swap(all.slice(head[0].length)), js = script[name] ?? script.plain!, home = m.frame === "home";
  const title = name === "index" ? m.title : `${m.title} | Onefold`;
  writeFileSync(out + file, `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${m.text}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${m.text}"><meta property="og:image" content="${ADDRESS}/card.jpg"><meta property="og:type" content="website"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#5aa5ea">
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48"><link rel="icon" href="/icon-96.png" type="image/png" sizes="96x96"><link rel="apple-touch-icon" href="/icon-180.png"><link rel="manifest" href="/app.webmanifest">
<link rel="preload" href="/Gabarito.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/Figtree.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${home ? styles.home : styles.page}">
<script src="${theme}"></script>
<script type="module" src="${js}"></script>${(parts[name] ?? []).map((p) => `<link rel="modulepreload" href="${p}">`).join("")}
</head>
<body data-page="${name}" data-state="live">
${m.frame ? body.replace("{header}", header(name)).replace("{sky}", heaven) : `<div class="phead"><div class="bg">${heaven}</div>
${header(name)}
<div class="wrap ptitle" id="title"><div><h1>${m.h1}</h1><p>${m.p}</p></div>${swap(m.side ?? "")}</div></div>
<main class="body"><div class="wrap" id="page">${body}</div></main>`}
${footer}
${menu(name)}
</body>
</html>
`);
}

// ---------------------------------------------------------------- the phone app
// The logo is web/logo.png. A phone cuts it into its own shape, a browser tab gets it closer and with round corners.
for (const size of [180, 192, 512]) await sharp(`${web}logo.png`).resize(size, size).png().toFile(`${out}icon-${size}.png`);
const tab = async (size: number) => sharp(await sharp(`${web}logo.png`).extract({ left: 65, top: 65, width: 900, height: 900 }).resize(size, size).png().toBuffer())
  .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${size * 0.22}"/></svg>`), blend: "dest-in" }]).png().toBuffer();
writeFileSync(`${out}icon-96.png`, await tab(96));
const sizes = [16, 32, 48], pictures = await Promise.all(sizes.map(tab)), list = Buffer.alloc(6 + 16 * sizes.length);
list.writeUInt16LE(1, 2); list.writeUInt16LE(sizes.length, 4);
sizes.forEach((size, i) => {
  const o = 6 + 16 * i, before = pictures.slice(0, i).reduce((a, p) => a + p.length, list.length);
  list.writeUInt8(size, o); list.writeUInt8(size, o + 1); list.writeUInt16LE(1, o + 4); list.writeUInt16LE(32, o + 6); list.writeUInt32LE(pictures[i]!.length, o + 8); list.writeUInt32LE(before, o + 12);
});
writeFileSync(`${out}favicon.ico`, Buffer.concat([list, ...pictures]));
writeFileSync(`${out}app.webmanifest`, JSON.stringify({
  name: "Onefold", short_name: "Onefold", description: "One idea is one token.", start_url: "/explore", scope: "/", display: "standalone", background_color: "#5aa5ea", theme_color: "#5aa5ea",
  icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
}));
// The birds that do not move: one large with a few around it for empty pages, and the flock on the picture that other sites show beside a link.
const at = (x: number, y: number, size: number, turn: number, flap: number, o: Partial<Pose> = {}): Pose => ({ x, y, size, yaw: turn, pitch: 0.12, roll: -0.12, tilt: 0.8, flap, tip: flap * 1.35 + 0.1, air: 0, lift: 0, ...o });
writeFileSync(`${out}birds.svg`, drawing(600, 600, [at(300, 330, 170, 0.3, 0.55), at(92, 150, 42, 0.2, 0.7), at(486, 118, 34, 2.8, 0.2, { air: 0.3 }), at(120, 506, 36, 0.4, 0.1), at(470, 520, 48, 0.25, 0.62), at(272, 74, 20, 0.3, 0.4, { air: 0.8 })]));
const R = dice(11), line = Array.from({ length: 46 }, (_, i): Pose => {
  const t = (i + R() * 0.8) / 46, big = i % 9 === 4 ? 58 : i % 3 === 1 ? 34 : 18, wide = 118 * (1 - t) ** 0.7 + 16, x = 50 + t * 930, y = 470 - 270 * t ** 1.9 + 66 * Math.sin(t * 3.1) + (R() + R() - 1) * wide;
  return at(x, y, big * (1 - t * 0.3), 0.15 + R() * 0.4, -0.1 + R() * 0.85, { pitch: -0.1 + t * 0.55 + R() * 0.12, air: big < 20 ? 0.6 : 0 });
});
line.push(at(1052, 168, 62, 0.25, 0.6, { pitch: 0.4 }));
await sharp(`${web}static/hero-sky-light.jpg`).resize(1200, 630, { fit: "cover" }).composite([{ input: Buffer.from(drawing(1200, 630, line)) }]).jpeg({ quality: 88 }).toFile(`${out}card.jpg`);
// the page without a connection needs its script too, with every part of it
const files = scripts.metafile.outputs, whole = (f: string, seen = new Set<string>()): Set<string> => { if (!seen.has(f)) { seen.add(f); for (const i of files[f]!.imports) if (i.kind === "import-statement") whole(i.path, seen); } return seen; };
const plain = [...whole(Object.entries(files).find(([, o]) => o.entryPoint?.endsWith("/plain.ts"))![0])].map((f) => `/a/${f.split("/").at(-1)}`);
const kept = [styles.page, theme, "/offline", "/Gabarito.woff2", "/Figtree.woff2", "/logo.png", "/hero-sky-light.jpg", "/hero-sky-dark.jpg", "/birds.svg", ...plain];
const worker = (await build({ entryPoints: [`${web}src/worker.ts`], write: false, bundle: true, minify: true, format: "iife", target: "es2022", define: { KEPT: JSON.stringify(kept), VERSION: JSON.stringify(createHash("sha256").update(kept.join()).digest("hex").slice(0, 8)) } })).outputFiles[0]!.text;
writeFileSync(`${out}worker.js`, worker);
writeFileSync(`${out}robots.txt`, `User-agent: *\nAllow: /\nDisallow: /api/\n`);
const size = Object.entries(scripts.metafile.outputs).map(([f, o]) => `${f.split("/").at(-1)} ${(o.bytes / 1024).toFixed(0)}`).join(", ");
console.log(`web/dist is ready. Scripts in KB: ${size}`);
