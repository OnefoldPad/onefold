// Asks the public swap service for a way from wrapped SOL into a token. Its answer is checked in round.ts before anything is signed.
import type { Address, Instruction } from "@solana/kit";
import { WSOL } from "../lib/addresses.ts";
import type { Tables } from "../lib/tx.ts";
import type { Way } from "./round.ts";

type Api = { programId: Address; accounts: { pubkey: Address; isSigner: boolean; isWritable: boolean }[]; data: string };
type Route = { outAmount: string; otherAmountThreshold: string; setupInstructions: Api[]; swapInstruction: Api; cleanupInstruction: Api | null; otherInstructions?: Api[]; addressesByLookupTableAddress?: Tables | null };
const open = (i: Api): Instruction => ({ programAddress: i.programId, accounts: i.accounts.map((a) => ({ address: a.pubkey, role: (a.isSigner ? 2 : 0) + (a.isWritable ? 1 : 0) })), data: new Uint8Array(Buffer.from(i.data, "base64")) });

export async function swapRoute(coin: Address, lamports: bigint, who: Address): Promise<Way> {
  const q = new URLSearchParams({ inputMint: WSOL, outputMint: coin, amount: String(lamports), taker: who, slippageBps: "100", transactionVersion: "0", maxAccounts: "48", wrapAndUnwrapSol: "false" });
  const headers = process.env.JUPITER_API_KEY ? { "x-api-key": process.env.JUPITER_API_KEY } : undefined;
  for (let i = 0; ; i++) {
    const a = await fetch(`https://api.jup.ag/swap/v2/build?${q}`, { headers, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if ((!a || a.status === 429 || a.status >= 500) && i < 4) { await new Promise((r) => setTimeout(r, 3_000 * (i + 1))); continue; }
    const r = (await a?.json().catch(() => null)) as Route | null;
    if (!a?.ok || !r?.swapInstruction) throw new Error("the swap service has no way to buy this right now");
    return { list: [...r.setupInstructions, r.swapInstruction, ...(r.otherInstructions ?? [])].map(open), gets: BigInt(r.outAmount), least: BigInt(r.otherAmountThreshold), tables: r.addressesByLookupTableAddress ?? {} };
  }
}
