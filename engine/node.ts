// Solana nodes: the first one for everything, the spare one only for a single call that the first did not answer.
import type { Address } from "@solana/kit";
import { SETTINGS } from "./settings.ts";
import { Down, Refusal, Source } from "./net.ts";
import { ONEFOLD, TOKEN_PROGRAM } from "../lib/addresses.ts";

const local = SETTINGS.node.includes("127.0.0.1");
export const mainNode = new Source("Solana node", local ? 0 : Math.ceil(1000 / SETTINGS.nodePerSecond));
export const spareNode = new Source("Spare Solana node", 60);
export const NODES = SETTINGS.spareNode ? [mainNode, spareNode] : [mainNode];

export class NodeSays extends Error {
  code: number;
  data: unknown;
  constructor(message: string, code: number, data: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}
type Answer<T> = { result?: T; error?: { code: number; message: string; data?: unknown } };

export async function call<T>(method: string, params: unknown[], o: { urgent?: boolean; timeout?: number } = {}): Promise<T> {
  const body = { jsonrpc: "2.0", id: 1, method, params };
  let last: Error = new Down("no node");
  for (const [node, url] of [[mainNode, SETTINGS.node], [spareNode, SETTINGS.spareNode]] as const) {
    if (!url) continue;
    try {
      const a = await node.json<Answer<T>>(url, { body, urgent: o.urgent ?? false, timeout: o.timeout ?? 10_000 });
      if (a.error) {
        // "too many" and "node is behind" are the node's problem, everything else is an answer
        if ([429, -32005, -32004, -32007, -32009, -32014, 403].includes(a.error.code)) throw new Down(a.error.message);
        throw new NodeSays(a.error.message, a.error.code, a.error.data);
      }
      return a.result as T;
    } catch (e) {
      if (e instanceof NodeSays) throw e;
      if (e instanceof Refusal) {
        const inner = (e.value as Answer<T>).error;
        last = new Down(inner?.message ?? e.message);
      } else last = e as Error;
    }
  }
  throw last;
}

const bytes = (data: [string, string]) => new Uint8Array(Buffer.from(data[0], "base64"));
type Raw = { data: [string, string]; owner: Address; lamports: number };
export type Account = { data: Uint8Array; owner: Address; lamports: bigint };

export async function accounts(list: Address[], urgent = false): Promise<(Account | null)[]> {
  const out: (Account | null)[] = [];
  for (let i = 0; i < list.length; i += 100) {
    const r = await call<{ value: (Raw | null)[] }>("getMultipleAccounts", [list.slice(i, i + 100), { encoding: "base64", commitment: "confirmed" }], { urgent });
    out.push(...r.value.map((a) => a && { data: bytes(a.data), owner: a.owner, lamports: BigInt(a.lamports) }));
  }
  return out;
}
export async function programAccounts(): Promise<{ address: Address; data: Uint8Array }[]> {
  const r = await call<{ pubkey: Address; account: Raw }[]>("getProgramAccounts", [ONEFOLD, { encoding: "base64", commitment: "confirmed" }], { timeout: 30_000 });
  return r.map((a) => ({ address: a.pubkey, data: bytes(a.account.data) }));
}
export type Signature = { signature: string; slot: number; err: unknown; blockTime: number | null };
/** Newest first, everything after `until`. */
export async function signatures(address: Address, until: string | null, most = 1000): Promise<Signature[]> {
  const out: Signature[] = [];
  let before: string | undefined;
  while (out.length < most) {
    const page = await call<Signature[]>("getSignaturesForAddress", [address, { limit: 1000, commitment: "confirmed", ...(until ? { until } : {}), ...(before ? { before } : {}) }]);
    out.push(...page);
    if (page.length < 1000) break;
    before = page.at(-1)!.signature;
  }
  return out;
}
type Balance = { accountIndex: number; mint: Address; owner?: Address; uiTokenAmount: { amount: string } };
export type Tx = {
  slot: number; blockTime: number | null;
  transaction: { signatures: string[]; message: { accountKeys: Address[]; instructions: { programIdIndex: number; accounts: number[]; data: string }[] } };
  meta: { err: unknown; logMessages: string[] | null; preTokenBalances: Balance[] | null; postTokenBalances: Balance[] | null; preBalances: number[]; postBalances: number[]; loadedAddresses?: { writable: Address[]; readonly: Address[] } } | null;
};
export const transaction = (signature: string, urgent = false) =>
  call<Tx | null>("getTransaction", [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }], { urgent });

/** Every wallet that holds a token, largest first. Only for tokens where the list is short enough to ask for. */
export async function holders(mint: Address, program: Address): Promise<{ owner: Address; amount: bigint }[]> {
  const r = await call<{ account: Raw }[]>(
    "getProgramAccounts",
    [program, { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 32, length: 40 }, filters: [...(program === TOKEN_PROGRAM ? [{ dataSize: 165 }] : []), { memcmp: { offset: 0, bytes: mint } }] }],
    { urgent: true, timeout: 20_000 },
  );
  const sums = new Map<Address, bigint>();
  const { bytesAddress } = await import("../lib/bytes.ts");
  for (const { account } of r) {
    const d = bytes(account.data);
    if (d.length < 40) continue;
    const amount = Buffer.from(d.slice(32, 40)).readBigUInt64LE();
    const owner = bytesAddress(d.slice(0, 32));
    if (amount) sums.set(owner, (sums.get(owner) ?? 0n) + amount);
  }
  return [...sums].map(([owner, amount]) => ({ owner, amount })).sort((a, b) => (a.amount < b.amount ? 1 : -1));
}
