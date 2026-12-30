// A small Solana node for tests: the in-memory chain behind the same web interface as a real node. It keeps finished transactions, so the engine can read them back.
import { createServer } from "node:http";
import {
  getBase58Decoder, getBase58Encoder, getBase64EncodedWireTransaction, getCompiledTransactionMessageDecoder, getSignatureFromTransaction, getTransactionDecoder, type Address, type Transaction,
} from "@solana/kit";
import { FailedTransactionMetadata } from "litesvm";
import { Reader } from "../lib/bytes.ts";
import { TOKEN_2022, TOKEN_PROGRAM } from "../lib/addresses.ts";
import type { FastChain } from "./chain.ts";

const TABLES = "AddressLookupTab1e1111111111111111111111111";
const base58 = getBase58Decoder(), from58 = getBase58Encoder();
type Balance = { accountIndex: number; mint: Address; owner: Address; uiTokenAmount: { amount: string; decimals: number } };
type Kept = { signature: string; slot: number; at: number; err: unknown; keys: Address[]; answer: object };
const jsonError = (e: { err(): unknown; toString(): string }) => {
  const text = String(e.toString());
  const custom = /InstructionError.*?(\d+).*?Custom\D+(\d+)/s.exec(text);
  return custom ? { InstructionError: [Number(custom[1]), { Custom: Number(custom[2]) }] } : text.slice(0, 300);
};

export class LocalNode {
  chain: FastChain;
  kept: Kept[] = [];
  url = "";
  /** For tests: fail the next calls, or all of them. */
  broken = false;
  /** The in-memory chain knows only its newest block. Real nodes accept 150 of them, so tests with many people at once switch this off. */
  forgets = true;
  calls = 0;
  private server = createServer((q, a) => {
    const parts: Buffer[] = [];
    q.on("data", (d: Buffer) => parts.push(d));
    q.on("end", () => {
      this.calls++;
      if (this.broken) return void a.writeHead(503).end("gone");
      const body = JSON.parse(Buffer.concat(parts).toString()) as { id: number; method: string; params: never[] };
      let out: object;
      try {
        out = { result: this.reply(body.method, body.params ?? []) };
      } catch (e) {
        const x = e as { message: string; code?: number; data?: unknown };
        out = { error: { code: x.code ?? -32000, message: x.message, data: x.data } };
      }
      a.writeHead(200, { "content-type": "application/json" });
      a.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, ...out }, (_, v) => (typeof v === "bigint" ? Number(v) : v)));
    });
  });
  constructor(chain: FastChain) {
    this.chain = chain;
    chain.sender = (t) => this.take(t);
  }
  async start(port = 0): Promise<string> {
    await new Promise<void>((r) => this.server.listen(port, "127.0.0.1", r));
    return (this.url = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`);
  }
  stop() {
    this.server.closeAllConnections();
    return new Promise((r) => this.server.close(r));
  }

  private parts(t: Transaction) {
    const m = getCompiledTransactionMessageDecoder().decode(t.messageBytes) as {
      staticAccounts: Address[]; instructions: { programAddressIndex: number; accountIndices?: number[]; data?: Uint8Array }[];
      addressTableLookups?: { lookupTableAddress: Address; writableIndexes: number[]; readonlyIndexes: number[] }[];
    };
    const writable: Address[] = [], readonly: Address[] = [];
    for (const l of m.addressTableLookups ?? []) {
      const d = this.chain.svm.getAccount(l.lookupTableAddress);
      if (!d.exists) continue;
      const at = (i: number) => new Reader(d.data as Uint8Array, 56 + 32 * i).address();
      writable.push(...l.writableIndexes.map(at));
      readonly.push(...l.readonlyIndexes.map(at));
    }
    return { m, writable, readonly, keys: [...m.staticAccounts, ...writable, ...readonly] };
  }
  private balances(keys: Address[]): Balance[] {
    const out: Balance[] = [];
    keys.forEach((k, accountIndex) => {
      const a = this.chain.svm.getAccount(k);
      if (!a.exists || (a.programAddress !== TOKEN_PROGRAM && a.programAddress !== TOKEN_2022) || a.data.length < 165) return;
      const f = new Reader(a.data as Uint8Array), mint = f.address(), owner = f.address();
      const m = this.chain.svm.getAccount(mint);
      out.push({ accountIndex, mint, owner, uiTokenAmount: { amount: String(f.u64()), decimals: m.exists ? m.data[44]! : 0 } });
    });
    return out;
  }
  /** Runs a transaction and remembers what a real node would tell about it. */
  take(t: Transaction) {
    const { m, writable, readonly, keys } = this.parts(t), svm = this.chain.svm;
    const lamports = () => keys.map((k) => Number(svm.getBalance(k) ?? 0n));
    const before = lamports(), preTokenBalances = this.balances(keys);
    const result = svm.sendTransaction(t), signature = getSignatureFromTransaction(t) as string;
    const failed = result instanceof FailedTransactionMetadata, meta = failed ? result.meta() : result;
    const clock = svm.getClock(), err = failed ? jsonError(result) : null;
    if (failed && /AlreadyProcessed|BlockhashNotFound|SignatureFailure/.test(String(result.toString()))) return result;
    this.kept.push({
      signature, slot: Number(clock.slot), at: Number(clock.unixTimestamp), err, keys,
      answer: {
        slot: Number(clock.slot), blockTime: Number(clock.unixTimestamp), version: 0,
        transaction: {
          signatures: [signature],
          message: { accountKeys: m.staticAccounts, instructions: m.instructions.map((i) => ({ programIdIndex: i.programAddressIndex, accounts: i.accountIndices ?? [], data: base58.decode(i.data ?? new Uint8Array()) })) },
        },
        meta: { err, logMessages: meta.logs(), preBalances: before, postBalances: lamports(), preTokenBalances, postTokenBalances: this.balances(keys), loadedAddresses: { writable, readonly } },
      },
    });
    clock.slot += 1n;
    svm.setClock(clock);
    return result;
  }

  private account(address: Address, dataSlice?: { offset: number; length: number }) {
    const a = this.chain.svm.getAccount(address);
    if (!a.exists || (a.lamports === 0n && !a.data.length)) return null;
    return this.shape(a as never, dataSlice);
  }
  private shape(a: { data: Uint8Array; programAddress: Address; lamports: bigint; executable: boolean }, s?: { offset: number; length: number }) {
    return { data: [Buffer.from(s ? a.data.slice(s.offset, s.offset + s.length) : a.data).toString("base64"), "base64"], owner: a.programAddress, lamports: Number(a.lamports), executable: a.executable, rentEpoch: 0, space: a.data.length };
  }
  private reply(method: string, p: never[]): unknown {
    const svm = this.chain.svm, slot = Number(svm.getClock().slot), context = { slot, apiVersion: "3" };
    const [a, b] = p as unknown as [never, Record<string, never> | undefined];
    switch (method) {
      case "getLatestBlockhash": return { context, value: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 1e9 } };
      case "getSlot": return slot;
      case "getBalance": return { context, value: Number(svm.getBalance(a) ?? 0n) };
      case "getMinimumBalanceForRentExemption": return Number(svm.minimumBalanceForRentExemption(BigInt(a)));
      case "getAccountInfo": return { context, value: this.account(a, b?.dataSlice) };
      case "getMultipleAccounts": return { context, value: (a as Address[]).map((x) => this.account(x, b?.dataSlice)) };
      case "getProgramAccounts": {
        type F = { dataSize?: number; memcmp?: { offset: number; bytes: string } };
        const filters = ((b?.filters ?? []) as F[]).map((f) => ({ ...f, want: f.memcmp && from58.encode(f.memcmp.bytes) }));
        return svm.getProgramAccounts(a).filter((x) => filters.every((f) => (f.dataSize === undefined || x.data.length === f.dataSize) && (!f.want || f.want.every((v, i) => x.data[f.memcmp!.offset + i] === v))))
          .map((x) => ({ pubkey: x.address, account: this.shape(x as never, b?.dataSlice) }));
      }
      case "getTokenAccountsByOwner": {
        const q = b as unknown as { programId?: Address; mint?: Address };
        const programs = q.programId ? [q.programId] : [TOKEN_PROGRAM, TOKEN_2022];
        return {
          context,
          value: programs.flatMap((g) => svm.getProgramAccounts(g)).filter((x) => x.data.length >= 165 && new Reader(x.data as Uint8Array, 32).address() === a && (!q.mint || new Reader(x.data as Uint8Array).address() === q.mint))
            .map((x) => ({ pubkey: x.address, account: this.shape(x as never) })),
        };
      }
      case "getSignaturesForAddress": {
        const o = (b ?? {}) as { until?: string; before?: string; limit?: number };
        let list = this.kept.filter((k) => k.keys.includes(a)).reverse();
        if (o.before) list = list.slice(list.findIndex((k) => k.signature === o.before) + 1);
        const until = o.until ? list.findIndex((k) => k.signature === o.until) : -1;
        if (until >= 0) list = list.slice(0, until);
        return list.slice(0, o.limit ?? 1000).map((k) => ({ signature: k.signature, slot: k.slot, err: k.err, blockTime: k.at }));
      }
      case "getTransaction": return this.kept.find((k) => k.signature === a)?.answer ?? null;
      case "getSignatureStatuses":
        return { context, value: (a as string[]).map((s) => { const k = this.kept.find((x) => x.signature === s); return k ? { slot: k.slot, err: k.err, confirmationStatus: "confirmed", confirmations: 1 } : null; }) };
      case "simulateTransaction": {
        const t = getTransactionDecoder().decode(Buffer.from(a as string, "base64")) as unknown as Transaction;
        svm.withSigverify(b?.sigVerify === true).withBlockhashCheck(false);
        const r = svm.simulateTransaction(t);
        svm.withSigverify(true).withBlockhashCheck(this.forgets);
        const failed = r instanceof FailedTransactionMetadata, meta = r.meta();
        const want = (b?.accounts as { addresses?: Address[] } | undefined)?.addresses;
        const post = failed ? [] : r.postAccounts();
        return {
          context,
          value: {
            err: failed ? jsonError(r) : null, logs: meta.logs(), unitsConsumed: Number(meta.computeUnitsConsumed()),
            accounts: want && !failed ? want.map((w) => { const x = post.find((y) => y.address === w); return x ? (x.lamports ? this.shape(x as never) : null) : this.account(w); }) : null,
          },
        };
      }
      case "sendTransaction": {
        const t = getTransactionDecoder().decode(Buffer.from(a as string, "base64")) as unknown as Transaction;
        const r = this.take(t);
        if (r instanceof FailedTransactionMetadata) throw Object.assign(new Error("Transaction simulation failed"), { code: -32002, data: { err: jsonError(r), logs: r.meta().logs() } });
        svm.expireBlockhash();
        return getSignatureFromTransaction(t);
      }
      case "requestAirdrop": svm.airdrop(a, b as never); return "1".repeat(64);
    }
    throw Object.assign(new Error(`unknown method ${method}`), { code: -32601 });
  }
}
export const wire = getBase64EncodedWireTransaction;
