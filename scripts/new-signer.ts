// Makes the secret that signs check results. It can never move money. Put the secret into the engine's surroundings as
// CHECK_SIGNING_SECRET and give the address to scripts/open-network.ts. Nothing is written to disk: node scripts/new-signer.ts
import { randomBytes } from "node:crypto";
import { createSignerFromKeyPair, createKeyPairFromPrivateKeyBytes } from "@solana/kit";

const secret = randomBytes(32), signer = await createSignerFromKeyPair(await createKeyPairFromPrivateKeyBytes(new Uint8Array(secret)));
console.log(`CHECK_SIGNING_SECRET=${secret.toString("hex")}\nCHECKER=${signer.address}`);
