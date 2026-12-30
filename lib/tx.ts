// Building transactions, and the small instructions of Solana's own programs that Onefold uses.
import {
  AccountRole, appendTransactionMessageInstructions, compileTransaction, compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage, getTransactionEncoder, pipe, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  type Address, type Blockhash, type Instruction, type Transaction,
} from "@solana/kit";
import { join, little } from "./bytes.ts";
import { ATA_PROGRAM, SYSTEM, TOKEN_PROGRAM, WSOL, wallet } from "./addresses.ts";

const COMPUTE = "ComputeBudget111111111111111111111111111111" as Address;
const { READONLY, WRITABLE, READONLY_SIGNER, WRITABLE_SIGNER } = AccountRole;

export const computeLimit = (units: number): Instruction => ({ programAddress: COMPUTE, accounts: [], data: join(Uint8Array.of(2), little(units, 4)) });
export const computePrice = (micro: bigint): Instruction => ({ programAddress: COMPUTE, accounts: [], data: join(Uint8Array.of(3), little(micro, 8)) });

export const sendSol = (from: Address, to: Address, lamports: bigint): Instruction => ({
  programAddress: SYSTEM,
  accounts: [{ address: from, role: WRITABLE_SIGNER }, { address: to, role: WRITABLE }],
  data: join(little(2, 4), little(lamports, 8)),
});

/** Makes the token account of `owner` unless it is there already. */
export const openAccount = async (payer: Address, owner: Address, mint: Address, program: Address = TOKEN_PROGRAM): Promise<Instruction> => ({
  programAddress: ATA_PROGRAM,
  accounts: [
    { address: payer, role: WRITABLE_SIGNER }, { address: await wallet(owner, mint, program), role: WRITABLE }, { address: owner, role: READONLY },
    { address: mint, role: READONLY }, { address: SYSTEM, role: READONLY }, { address: program, role: READONLY },
  ],
  data: Uint8Array.of(1),
});

/** Puts SOL into the wallet's own wrapped SOL account. */
export async function wrap(owner: Address, lamports: bigint): Promise<Instruction[]> {
  const account = await wallet(owner, WSOL);
  return [
    await openAccount(owner, owner, WSOL),
    sendSol(owner, account, lamports),
    { programAddress: TOKEN_PROGRAM, accounts: [{ address: account, role: WRITABLE }], data: Uint8Array.of(17) },
  ];
}

/** Closes a token account; wrapped SOL comes back as SOL. */
export async function unwrap(owner: Address, mint: Address = WSOL, program: Address = TOKEN_PROGRAM): Promise<Instruction> {
  return {
    programAddress: program,
    accounts: [
      { address: await wallet(owner, mint, program), role: WRITABLE }, { address: owner, role: WRITABLE }, { address: owner, role: READONLY_SIGNER },
    ],
    data: Uint8Array.of(9),
  };
}

export type Tables = Record<Address, Address[]>;
export type Life = { blockhash: Blockhash; lastValidBlockHeight: bigint };

export function compile(payer: Address, instructions: readonly Instruction[], life: Life, tables: Tables = {}): Transaction {
  return pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(life, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
    (m) => compressTransactionMessageUsingAddressLookupTables(m, tables),
    (m) => compileTransaction(m),
  ) as Transaction;
}

export const SIZE_LIMIT = 1232;
export const sizeOf = (t: Transaction) => getTransactionEncoder().encode(t).length;
