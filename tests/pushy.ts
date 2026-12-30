// A wallet that puts instructions of its own into a transaction before it signs, as Phantom and others do to protect their users.
import { getCompiledTransactionMessageDecoder, getCompiledTransactionMessageEncoder, getTransactionDecoder, getTransactionEncoder, partiallySignTransaction, type Address, type KeyPairSigner, type Transaction } from "@solana/kit";

type Message = { header: { numReadonlyNonSignerAccounts: number }; staticAccounts: Address[]; instructions: { programAddressIndex: number; accountIndices?: number[]; data?: Uint8Array }[] };
const MEMO = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr" as Address, BUDGET = "ComputeBudget111111111111111111111111111111";
/** A short memo stands for what they add. Like the real thing it brings a program the transaction did not name before. */
export const pushy = (who: KeyPairSigner, count: number, place: "front" | "behind", asked: number[] = []) => ({
  address: who.address,
  sign: async (bytes: Uint8Array) => {
    const t = getTransactionDecoder().decode(bytes) as unknown as Transaction, m = getCompiledTransactionMessageDecoder().decode(t.messageBytes) as unknown as Message;
    const size = m.staticAccounts.length, on = (i: number) => (i >= size && count ? i + 1 : i);
    const list = m.instructions.map((i) => ({ ...i, ...(i.accountIndices ? { accountIndices: i.accountIndices.map(on) } : {}) }));
    const cut = place === "front" ? 0 : list.findLastIndex((i) => m.staticAccounts[i.programAddressIndex] === BUDGET) + 1;
    const own = Array.from({ length: count }, () => ({ programAddressIndex: size, data: Uint8Array.of(111, 107) }));
    const next = !count ? m : { ...m, header: { ...m.header, numReadonlyNonSignerAccounts: m.header.numReadonlyNonSignerAccounts + 1 }, staticAccounts: [...m.staticAccounts, MEMO], instructions: [...list.slice(0, cut), ...own, ...list.slice(cut)] };
    const out = getTransactionEncoder().encode((await partiallySignTransaction([who.keyPair], { ...t, messageBytes: getCompiledTransactionMessageEncoder().encode(next as never) } as never)) as never) as Uint8Array;
    asked.push(out.length);
    return out;
  },
});
