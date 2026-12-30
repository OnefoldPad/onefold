// How a fee is shared. Only the program's build, the opening of a network and the tests need it, never the website or the engine.
import { existsSync, readFileSync } from "node:fs";

const file = (name: string) => new URL(`../config/${name}.json`, import.meta.url);
/** False while only the example is there. */
export const OWN_SHARES = existsSync(file("shares"));
export const SHARES = JSON.parse(readFileSync(file(OWN_SHARES ? "shares" : "shares.example"), "utf8")) as {
  leadShareOfPoolSidePct: number; partnerShareOfProjectSideBps: number; partnerShareOfLinkFeeBps: number;
};
