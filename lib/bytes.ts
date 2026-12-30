// Reading and writing the exact bytes that Solana programs use. Amounts are always bigint.
import { getAddressDecoder, getAddressEncoder, type Address } from "@solana/kit";

const toBytes = getAddressEncoder();
const toAddress = getAddressDecoder();
export const NOBODY = "11111111111111111111111111111111" as Address;

export const addressBytes = (a: Address): Uint8Array => toBytes.encode(a) as Uint8Array;
export const bytesAddress = (b: Uint8Array): Address => toAddress.decode(b);
export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

export function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function little(value: bigint | number, size: number): Uint8Array {
  let v = BigInt(value);
  if (v < 0n) v += 1n << BigInt(size * 8);
  if (v < 0n || v >= 1n << BigInt(size * 8)) throw new RangeError("number does not fit");
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    out[i] = Number(v & 255n);
    v >>= 8n;
  }
  return out;
}

/** Reads fields one after another. */
export class Reader {
  data: Uint8Array;
  at: number;
  constructor(data: Uint8Array, at = 0) {
    this.data = data;
    this.at = at;
  }
  bytes(size: number): Uint8Array {
    if (this.at + size > this.data.length) throw new RangeError("account is too short");
    return this.data.slice(this.at, (this.at += size));
  }
  number(size: number): bigint {
    let v = 0n;
    const b = this.bytes(size);
    for (let i = size - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]!);
    return v;
  }
  u8 = () => Number(this.number(1));
  u32 = () => Number(this.number(4));
  u64 = () => this.number(8);
  u128 = () => this.number(16);
  i64 = () => BigInt.asIntN(64, this.number(8));
  bool = () => this.u8() === 1;
  address = () => bytesAddress(this.bytes(32));
  text = () => new TextDecoder().decode(this.bytes(this.u32()));
}
