// $ONEFOLD on the website: its address and how much of it has been burned, read from the chain.
import type { Address } from "@solana/kit";
import site from "../config/site.json" with { type: "json" };
import { Reader } from "../lib/bytes.ts";
import * as node from "./node.ts";

/** Every token that ever existed, in whole units with 6 decimals. Nobody can make more. */
const START = 1_000_000_000n * 1_000_000n;
let burned: string | null = null, asked = 0;

/** Never waits: a number that is a minute old is good enough, and none at all is better than a guess. */
export function coin(): { mint: string; burned: string | null } | null {
  if (!site.token) return null;
  if (Date.now() - asked > 60_000) {
    asked = Date.now();
    void node.accounts([site.token as Address]).then(([a]) => { if (a && a.data.length >= 82) burned = String(START - new Reader(a.data, 36).u64()); }).catch(() => {});
  }
  return { mint: site.token, burned };
}
