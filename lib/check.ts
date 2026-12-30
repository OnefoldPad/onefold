// The messages that the engine signs. They must be built byte for byte like in programs/onefold/src/check.rs.
import type { Address, Instruction } from "@solana/kit";
import { sha256 } from "@noble/hashes/sha2.js";
import { NOBODY, addressBytes, join, little, utf8 } from "./bytes.ts";
import { ED25519, ONEFOLD } from "./addresses.ts";

export type Checked = {
  /** 16 bytes. */
  key: Uint8Array;
  similar: Address | null;
  replaces: Address | null;
  expires: bigint;
};
export type Words = { name: string; ticker: string; uri: string };

export function wordsHash({ name, ticker, uri }: Words): Uint8Array {
  return sha256(join(...[name, ticker, uri].flatMap((s) => [little(utf8(s).length, 2), utf8(s)])));
}

export function nameMessage(kind: "launch" | "rename", who: Address, mint: Address, number: number, c: Checked, words: Words): Uint8Array {
  return sha256(
    join(
      utf8("onefold"), utf8(kind), addressBytes(ONEFOLD), addressBytes(who), addressBytes(mint), little(number, 4),
      c.key, addressBytes(c.similar ?? NOBODY), addressBytes(c.replaces ?? NOBODY), little(c.expires, 8), wordsHash(words),
    ),
  );
}

export function pairMessage(starter: Address, copy: Address, first: Address, floor: bigint, cap: bigint, expires: bigint): Uint8Array {
  return sha256(
    join(
      utf8("onefold"), utf8("pair"), addressBytes(ONEFOLD), addressBytes(starter), addressBytes(copy), addressBytes(first),
      little(floor, 8), little(cap, 8), little(expires, 8),
    ),
  );
}

export function priceMessage(group: Address, joined: bigint, least: bigint, expires: bigint): Uint8Array {
  return sha256(
    join(utf8("onefold"), utf8("price"), addressBytes(ONEFOLD), addressBytes(group), little(joined, 8), little(least, 8), little(expires, 8)),
  );
}

/** Lets Solana itself verify the engine's signature, in the same transaction. */
export function signatureInstruction(signer: Uint8Array, signature: Uint8Array, message: Uint8Array): Instruction {
  const layout = [1, 0, 48, 0, 255, 255, 16, 0, 255, 255, 112, 0, 32, 0, 255, 255];
  return { programAddress: ED25519, accounts: [], data: join(Uint8Array.from(layout), signer, signature, message) };
}
