// Every address Onefold works out, in one place.
import { getProgramDerivedAddress, type Address } from "@solana/kit";
import { addressBytes, little, utf8 } from "./bytes.ts";
import { NETWORK } from "./rules.ts";

export const ONEFOLD = NETWORK.program;
export const CURVE = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN" as Address;
export const FULL = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG" as Address;
export const WSOL = "So11111111111111111111111111111111111111112" as Address;
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address;
export const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" as Address;
export const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL" as Address;
export const METADATA = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s" as Address;
export const SYSTEM = "11111111111111111111111111111111" as Address;
export const INSTRUCTIONS = "Sysvar1nstructions1111111111111111111111111" as Address;
export const ED25519 = "Ed25519SigVerify111111111111111111111111111" as Address;

type Seed = string | Address | Uint8Array;
const cache = new Map<string, Promise<Address>>();

export function derive(program: Address, ...seeds: [string, ...Seed[]]): Promise<Address> {
  const parts = seeds.map((s, i) => (typeof s !== "string" ? s : i === 0 ? utf8(s) : addressBytes(s as Address)));
  const name = program + parts.map((p) => p.join()).join("|");
  let found = cache.get(name);
  if (!found) {
    if (cache.size > 5000) cache.clear();
    found = getProgramDerivedAddress({ programAddress: program, seeds: parts }).then(([a]) => a);
    cache.set(name, found);
  }
  return found;
}

export const at = {
  settings: () => derive(ONEFOLD, "settings"),
  fees: () => derive(ONEFOLD, "fees"),
  token: (mint: Address) => derive(ONEFOLD, "token", mint),
  idea: (key: Uint8Array) => derive(ONEFOLD, "idea", key),
  past: (mint: Address, n: number) => derive(ONEFOLD, "past", mint, little(n, 4)),
  partner: (mint: Address, wallet: Address) => derive(ONEFOLD, "partner", mint, wallet),
  application: (mint: Address, n: number) => derive(ONEFOLD, "apply", mint, little(n, 4)),
  vote: (application: Address, voter: Address) => derive(ONEFOLD, "vote", application, voter),
  group: (starter: Address, n: bigint) => derive(ONEFOLD, "group", starter, little(n, 8)),
  ticket: (group: Address, owner: Address) => derive(ONEFOLD, "ticket", group, owner),
  metadata: (mint: Address) => derive(METADATA, "metadata", METADATA, mint),
  curveAuthority: () => derive(CURVE, "pool_authority"),
  curveEvents: () => derive(CURVE, "__event_authority"),
  fullAuthority: () => derive(FULL, "pool_authority"),
  fullEvents: () => derive(FULL, "__event_authority"),
  curvePool: (config: Address, mint: Address) => derive(CURVE, "pool", config, ...bigFirst(mint, WSOL)),
  curveVault: (mint: Address, pool: Address) => derive(CURVE, "token_vault", mint, pool),
  fullPool: (config: Address, mint: Address) => derive(FULL, "pool", config, ...bigFirst(mint, WSOL)),
  fullVault: (mint: Address, pool: Address) => derive(FULL, "token_vault", mint, pool),
  position: (nft: Address) => derive(FULL, "position", nft),
  positionNft: (nft: Address) => derive(FULL, "position_nft_account", nft),
};

export const wallet = async (owner: Address, mint: Address, program: Address = TOKEN_PROGRAM): Promise<Address> =>
  (await getProgramDerivedAddress({ programAddress: ATA_PROGRAM, seeds: [owner, program, mint].map(addressBytes) }))[0];

function bigFirst(a: Address, b: Address): [Address, Address] {
  const [x, y] = [addressBytes(a), addressBytes(b)];
  for (let i = 0; i < 32; i++) if (x[i] !== y[i]) return x[i]! > y[i]! ? [a, b] : [b, a];
  return [a, b];
}

/** Addresses that are the same for every launch and trade. They live in one lookup table, so that transactions stay small. */
export const tableAddresses = async (curve: Address, treasury: Address): Promise<Address[]> => [
  await at.settings(), await at.fees(), curve, await at.curveAuthority(), WSOL, METADATA, TOKEN_PROGRAM, ATA_PROGRAM, SYSTEM, await at.curveEvents(),
  CURVE, INSTRUCTIONS, FULL, await at.fullAuthority(), await at.fullEvents(), TOKEN_2022, treasury, await wallet(treasury, WSOL),
];
