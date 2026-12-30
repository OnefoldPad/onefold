#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { Onefold, OnefoldError, type List } from "./index.ts";
import { checkText, line, safe, tokenText } from "./words.ts";

const HELP = `Onefold. One idea, one token.

  onefoldpad check <name> <ticker>   is this idea already live on Solana?
      --about "..."                  one sentence about the idea
      --picture <file>               compare the picture too
  onefoldpad find <words>            live tokens by name, ticker or address
      --sort trades|new|holders|worth
  onefoldpad token <address>         one token and its copies
  onefoldpad mcp                     tools for an AI agent

  --json     the whole answer as JSON
  --site     another Onefold than https://onefoldpad.fun

check ends with 0 when the idea is new, 2 when something close is live and 3 when it exists.`;

async function main(): Promise<number> {
  const { values: v, positionals: [what, ...rest] } = parseArgs({
    allowPositionals: true,
    options: { about: { type: "string" }, picture: { type: "string" }, sort: { type: "string" }, site: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" } },
  });
  const version = (JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
  if (v.version) return console.log(version), 0;
  if (v.help || !what) return console.log(HELP), 0;
  if (v.site && !URL.canParse(v.site)) throw new Error("--site needs a whole address, like https://onefoldpad.fun");
  const one = new Onefold(v.site ? { site: v.site } : {});
  const show = (value: object, words: string) => console.log(v.json ? JSON.stringify(value, null, 2) : words);
  switch (what) {
    case "check": {
      if (rest.length !== 2) throw new Error('Give a name and a ticker, like: onefoldpad check "Paper Boat" BOAT');
      const picture = v.picture ? await readFile(v.picture).catch(() => { throw new Error(`The picture ${v.picture} cannot be read.`); }) : undefined;
      const c = await one.check({ name: rest[0]!, ticker: rest[1]!, ...(v.about ? { about: v.about } : {}), ...(picture ? { picture } : {}) });
      show(c, checkText(c));
      return { launch: 0, appeal: 2, join: 3 }[c.can];
    }
    case "find": {
      if (!rest.length) throw new Error("What should I look for?");
      if (v.sort && !["trades", "new", "holders", "worth"].includes(v.sort)) throw new Error("--sort can be trades, new, holders or worth.");
      const { tokens } = await one.tokens({ find: rest.join(" "), sort: v.sort as List["sort"] });
      show(tokens, tokens.length ? tokens.map((t) => `${line(t)}\n  ${t.mint}`).join("\n") : "Onefold knows no live token like this.");
      return 0;
    }
    case "token": {
      const t = await one.token(rest[0] ?? "");
      show(t, tokenText(t));
      return 0;
    }
    case "mcp":
      await (await import("./mcp.ts")).serve(one, version);
      return 0;
  }
  throw new Error(`There is no command "${safe(what)}". Try onefoldpad --help`);
}

main().then((code) => { process.exitCode = code; }, (e: Error) => {
  console.error(e instanceof OnefoldError && e.wait ? `${e.message} (${e.wait} seconds)` : e.message);
  process.exitCode = 1;
});
