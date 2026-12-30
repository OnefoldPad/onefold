// Opens Onefold on a network after the program has been deployed there: settings, the curve every token starts on, the
// treasury's account for wrapped SOL and the address table that keeps transactions small. Then it writes config/network.json.
//
//   RPC_URL=... ADMIN_KEY=path/to/key.json TREASURY=address CHECKER=address node scripts/open-network.ts [--send]
//
// Without --send it only says what it would do and what it costs. Steps that are already done are left out.
import { readFileSync, writeFileSync } from "node:fs";
import {
  address, createKeyPairSignerFromBytes, createSolanaRpc, generateKeyPairSigner, getBase64EncodedWireTransaction, getSignatureFromTransaction, signTransaction, type Address, type Instruction, type KeyPairSigner,
} from "@solana/kit";
import { getCreateLookupTableInstructionAsync, getExtendLookupTableInstruction } from "@solana-program/address-lookup-table";
import { ONEFOLD, WSOL, at, tableAddresses, wallet } from "../lib/addresses.ts";
import { Reader } from "../lib/bytes.ts";
import { createCurve } from "../lib/curve.ts";
import * as one from "../lib/onefold.ts";
import { OWN_SHARES, SHARES } from "../lib/shares.ts";
import { compile, computeLimit, computePrice, openAccount } from "../lib/tx.ts";

export async function openNetwork(o: { node: string; admin: KeyPairSigner; treasury: Address; checker: Address; send: boolean; say?: (s: string) => void }) {
  const rpc = createSolanaRpc(o.node), say = o.say ?? console.log, { admin } = o;
  const data = async (a: Address) => {
    const { value } = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send();
    return value ? { bytes: new Uint8Array(Buffer.from(value.data[0], "base64")), lamports: value.lamports } : null;
  };
  const balance = async () => (await rpc.getBalance(admin.address, { commitment: "confirmed" }).send()).value;
  const send = async (what: string, list: Instruction[], signers: KeyPairSigner[]) => {
    const { value: life } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const t = await signTransaction(signers.map((s) => s.keyPair), compile(admin.address, [...list, computeLimit(400_000), computePrice(20_000n)], life) as never), wire = getBase64EncodedWireTransaction(t);
    const sim = await rpc.simulateTransaction(wire, { encoding: "base64", commitment: "confirmed" }).send();
    if (sim.value.err) throw new Error(`${what}: the network would refuse this. ${JSON.stringify(sim.value.err, (_, v) => (typeof v === "bigint" ? Number(v) : v))}\n${(sim.value.logs ?? []).join("\n")}`);
    if (!o.send) return say(`would do: ${what}`);
    const before = await balance(), signature = getSignatureFromTransaction(t);
    await rpc.sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" }).send();
    for (let i = 0; ; i++) {
      const { value: [status] } = await rpc.getSignatureStatuses([signature]).send();
      if (status?.err) throw new Error(`${what}: failed, ${signature}`);
      if (status && status.confirmationStatus !== "processed") break;
      if (i > 120) throw new Error(`${what}: not confirmed yet, look at ${signature} before trying again`);
      await new Promise((r) => setTimeout(r, 500));
    }
    say(`done: ${what}, ${Number(before - (await balance())) / 1e9} SOL, ${signature}`);
  };

  if (!OWN_SHARES) say("careful: config/shares.json is missing, so the example values are used");
  const program = await data(ONEFOLD);
  if (!program) throw new Error(`The program ${ONEFOLD} is not on this network yet. Deploy it first.`);
  const programData = new Reader(program.bytes, 4).address(), old = await data(await at.settings());
  let curve: Address;
  if (old) {
    const s = one.readSettings(old.bytes);
    if (s.treasury !== o.treasury || s.checker !== o.checker) throw new Error(`The settings on this network already name treasury ${s.treasury} and checker ${s.checker}. Change them with the admin's key first.`);
    curve = s.curve;
    say(`already there: settings, curve ${curve}`);
  } else {
    const config = await generateKeyPairSigner();
    curve = config.address;
    await send(`curve ${curve}, settings`, [await createCurve(config, admin, SHARES.leadShareOfPoolSidePct), await one.setup(admin.address, programData, o.treasury, o.checker, curve)], [admin, config]);
  }
  if (!(await data(await wallet(o.treasury, WSOL)))) await send("the treasury's account for wrapped SOL", [await openAccount(admin.address, o.treasury, WSOL)], [admin]);
  // Meteora lends the rent for new pools from this address. On the main network it has had SOL for a long time.
  const lender = await data(await at.curveAuthority());
  say(`Meteora's pool address holds ${Number(lender?.lamports ?? 0n) / 1e9} SOL${(lender?.lamports ?? 0n) < 30_000_000n ? ": too little to open pools here" : ""}`);
  const list = await tableAddresses(curve, o.treasury), recentSlot = await rpc.getSlot({ commitment: "finalized" }).send();
  const create = await getCreateLookupTableInstructionAsync({ authority: admin, payer: admin, recentSlot }), table = create.accounts[0].address;
  await send(`address table ${table} with ${list.length} addresses`, [create, getExtendLookupTableInstruction({ address: table, authority: admin, payer: admin, addresses: list })], [admin]);
  return { program: ONEFOLD, curve, treasury: o.treasury, table };
}

if (process.argv[1]?.endsWith("open-network.ts")) {
  const need = (k: string) => process.env[k] ?? (console.error(`${k} is missing`), process.exit(1));
  const admin = await createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(readFileSync(need("ADMIN_KEY"), "utf8")) as number[])), send = process.argv.includes("--send");
  const made = await openNetwork({ node: need("RPC_URL"), admin, treasury: address(need("TREASURY")), checker: address(need("CHECKER")), send });
  if (send) {
    const path = new URL("../config/network.json", import.meta.url).pathname, now = JSON.parse(readFileSync(path, "utf8")) as object;
    writeFileSync(path, `${JSON.stringify({ ...now, ...made }, null, 2)}\n`);
    console.log("config/network.json is written. Build the website again and restart the engine. The address table can be used after about 15 seconds.");
  } else console.log("Nothing was sent. Run it again with --send to do it.");
}
