// What the engine reads from its surroundings. There is one secret, and it can only sign check results.
import { readFileSync } from "node:fs";
import type { Address } from "@solana/kit";
import where from "../config/site.json" with { type: "json" };
import { NETWORK } from "../lib/rules.ts";

const env = process.env;
const here = (path: string) => new URL(`../${path}`, import.meta.url).pathname;
// A test network can bring its own addresses.
if (env.NETWORK_FILE) Object.assign(NETWORK, JSON.parse(readFileSync(env.NETWORK_FILE, "utf8")));

export const SETTINGS = {
  port: Number(env.PORT ?? 3700),
  /** Where the database and the pictures live. */
  data: env.DATA_DIR ?? here("data"),
  models: env.MODELS_DIR ?? here("models"),
  web: env.WEB_DIR ?? here("web/dist"),
  /** The address people see, without a slash at the end. Names and pictures of tokens are served from here. */
  site: (env.SITE_URL ?? where.address).replace(/\/$/, ""),
  node: env.RPC_URL ?? "https://api.mainnet-beta.solana.com",
  /** Asked for a single call when the first node does not answer. Never streamed from. */
  spareNode: env.BACKUP_RPC_URL ?? "",
  /** Questions a second that the first node allows. The public node stops people who ask more than about 10. */
  nodePerSecond: Number(env.RPC_PER_SECOND ?? 7.5),
  /** 64 hex signs. Signs check results and nothing else. */
  signingSecret: env.CHECK_SIGNING_SECRET ?? "",
  /** How many proxies in front of the engine add an address to x-forwarded-for. */
  proxies: Number(env.PROXIES ?? 0),
  /** Asks search engines to stay away, for a website that is not open yet. */
  hidden: env.HIDDEN === "1",
  /** Wallets that can launch before launching is open to everybody. Empty: it is open. */
  first: (env.FIRST_WALLETS ?? "").split(",").map((w) => w.trim()).filter(Boolean),
  jupiterKey: env.JUPITER_API_KEY ?? "",
  /** Off in tests that must not talk to the outside. */
  sources: env.SOURCES !== "off",
  threads: Number(env.MODEL_THREADS ?? 2),
};
export const network = () => NETWORK;
export const ready = () => Boolean(NETWORK.curve && NETWORK.treasury && SETTINGS.signingSecret);
export type { Address };
