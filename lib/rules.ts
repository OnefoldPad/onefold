import raw from "../config/rules.json" with { type: "json" };
import network from "../config/network.json" with { type: "json" };
import type { Address } from "@solana/kit";

export const RULES = raw;
export const NETWORK = network as unknown as { program: Address; curve: Address | ""; treasury: Address | ""; table: Address | "" };
export const DAY = 86_400;
