// One interface for two chains: LiteSVM (in memory, with a clock we can set) and a real local validator.
// Both run the real Meteora and metadata programs, copied from mainnet with scripts/fetch-programs.sh.
import {
  createSolanaRpc, generateKeyPairSigner, getBase64EncodedWireTransaction, getSignatureFromTransaction, lamports, partiallySignTransaction,
  type Address, type Instruction, type KeyPairSigner, type Transaction,
} from "@solana/kit";
import { getCreateLookupTableInstructionAsync, getExtendLookupTableInstruction } from "@solana-program/address-lookup-table";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { homedir } from "node:os";
import { readFileSync } from "node:fs";
import { addressBytes, join, little } from "../lib/bytes.ts";
import { CURVE, FULL, METADATA, ONEFOLD } from "../lib/addresses.ts";
import { FULL_CONFIG } from "../lib/curve.ts";
import { compile, sizeOf, type Life, type Tables } from "../lib/tx.ts";

export type Done = { logs: string[]; units: bigint; signature: string; size: number };
export class Refused extends Error {
  logs: string[];
  constructor(reason: string, logs: string[]) {
    super(reason);
    this.logs = logs;
  }
}

export interface Chain {
  /** Sends one transaction, signed by everybody in `signers`; the first one pays. Throws Refused when it fails. */
  send(instructions: Instruction[], signers: KeyPairSigner[], tables?: Tables): Promise<Done>;
  data(address: Address): Promise<Uint8Array | null>;
  lamports(address: Address): Promise<bigint>;
  now(): Promise<bigint>;
  /** Lets time pass. */
  wait(seconds: number): Promise<void>;
  fund(address: Address, amount: bigint): Promise<void>;
  /** Makes a lookup table. */
  table(addresses: Address[], payer: KeyPairSigner): Promise<Address>;
}

export const DEV = `${homedir()}/.onefold-dev`;
export const PROGRAMS = `${DEV}/programs`;
const TABLES = "AddressLookupTab1e1111111111111111111111111" as Address;
export const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111" as Address;

async function sign(instructions: Instruction[], signers: KeyPairSigner[], life: Life, tables: Tables): Promise<Transaction> {
  return partiallySignTransaction(signers.map((s) => s.keyPair), compile(signers[0]!.address, instructions, life, tables));
}

export class FastChain implements Chain {
  svm: LiteSVM;
  count = 0;
  /** A test node puts itself here, to see every transaction. */
  sender = (t: Transaction) => this.svm.sendTransaction(t);
  constructor() {
    this.svm = new LiteSVM().withNativeMints().withTransactionHistory(0n);
    this.svm.addProgramFromFile(CURVE, `${PROGRAMS}/dbc.so`);
    this.svm.addProgramFromFile(FULL, `${PROGRAMS}/dammv2.so`);
    this.svm.addProgramFromFile(METADATA, `${PROGRAMS}/metadata.so`);
    this.svm.addProgramFromFile(ONEFOLD, new URL("../target/programs/onefold.so", import.meta.url).pathname);
    const config = JSON.parse(readFileSync(`${PROGRAMS}/full-config.json`, "utf8"));
    this.put(FULL_CONFIG, FULL, Buffer.from(config.account.data[0], "base64"));
    const clock = this.svm.getClock();
    clock.unixTimestamp = 1_800_000_000n;
    this.svm.setClock(clock);
  }
  put(address: Address, owner: Address, data: Uint8Array) {
    this.svm.setAccount({
      address, data, executable: false, lamports: lamports(this.svm.minimumBalanceForRentExemption(BigInt(data.length)) + 1n), programAddress: owner,
      space: BigInt(data.length),
    });
  }
  async send(instructions: Instruction[], signers: KeyPairSigner[], tables: Tables = {}): Promise<Done> {
    this.svm.expireBlockhash();
    const t = await sign(instructions, signers, { blockhash: this.svm.latestBlockhash(), lastValidBlockHeight: 10n ** 9n }, tables);
    const result = this.sender(t);
    if (result instanceof FailedTransactionMetadata) throw new Refused(String(result.err()), result.meta().logs());
    return { logs: result.logs(), units: result.computeUnitsConsumed(), signature: String(++this.count), size: sizeOf(t) };
  }
  async data(address: Address) {
    const a = this.svm.getAccount(address);
    return a.exists && a.data.length ? new Uint8Array(a.data) : null;
  }
  async lamports(address: Address) {
    return this.svm.getBalance(address) ?? 0n;
  }
  async now() {
    return this.svm.getClock().unixTimestamp;
  }
  async wait(seconds: number) {
    const clock = this.svm.getClock();
    clock.unixTimestamp += BigInt(seconds);
    clock.slot += BigInt(Math.max(1, Math.round(seconds * 2.5)));
    this.svm.setClock(clock);
  }
  async fund(address: Address, amount: bigint) {
    this.svm.airdrop(address, lamports(amount));
  }
  async table(addresses: Address[]) {
    const { address } = await generateKeyPairSigner();
    const head = join(little(1, 4), little(2n ** 64n - 1n, 8), little(0, 8), new Uint8Array(36));
    this.put(address, TABLES, join(head, ...addresses.map(addressBytes)));
    return address;
  }
}

export class RealChain implements Chain {
  rpc;
  constructor(url = "http://127.0.0.1:8899") {
    this.rpc = createSolanaRpc(url);
  }
  async send(instructions: Instruction[], signers: KeyPairSigner[], tables: Tables = {}): Promise<Done> {
    const { value: life } = await this.rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const t = await sign(instructions, signers, life, tables);
    const wire = getBase64EncodedWireTransaction(t);
    const sim = await this.rpc.simulateTransaction(wire, { encoding: "base64", commitment: "confirmed" }).send();
    if (sim.value.err) throw new Refused(show(sim.value.err), [...(sim.value.logs ?? [])]);
    await this.rpc.sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" }).send();
    const signature = getSignatureFromTransaction(t);
    for (let i = 0; i < 80; i++) {
      const { value } = await this.rpc.getSignatureStatuses([signature]).send();
      const status = value[0];
      if (status?.err) throw new Refused(show(status.err), []);
      if (status && status.confirmationStatus !== "processed")
        return { logs: [...(sim.value.logs ?? [])], units: sim.value.unitsConsumed ?? 0n, signature, size: sizeOf(t) };
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("the validator did not confirm the transaction");
  }
  async data(address: Address) {
    const { value } = await this.rpc.getAccountInfo(address, { encoding: "base64", commitment: "confirmed" }).send();
    return value && value.data[0] ? new Uint8Array(Buffer.from(value.data[0], "base64")) : null;
  }
  async lamports(address: Address) {
    return (await this.rpc.getBalance(address, { commitment: "confirmed" }).send()).value;
  }
  async now() {
    const slot = await this.rpc.getSlot({ commitment: "confirmed" }).send();
    return BigInt((await this.rpc.getBlockTime(slot).send()) ?? Math.floor(Date.now() / 1000));
  }
  async wait(seconds: number) {
    await new Promise((r) => setTimeout(r, seconds * 1000));
  }
  async fund(address: Address, amount: bigint) {
    await this.rpc.requestAirdrop(address, lamports(amount)).send();
    for (let i = 0; i < 80 && (await this.lamports(address)) < amount; i++) await this.wait(0.25);
  }
  async table(addresses: Address[], payer: KeyPairSigner) {
    const recentSlot = await this.rpc.getSlot({ commitment: "finalized" }).send();
    const create = await getCreateLookupTableInstructionAsync({ authority: payer, payer, recentSlot });
    const address = create.accounts[0].address;
    await this.send([create, getExtendLookupTableInstruction({ address, authority: payer, payer, addresses })], [payer]);
    await this.wait(1);
    return address;
  }
}

const show = (e: unknown) => JSON.stringify(e, (_, v) => (typeof v === "bigint" ? String(v) : v));
