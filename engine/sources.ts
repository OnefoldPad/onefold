// The free public places that know tokens. Each one can be missing; what they answer is brought into one form.
import type { Address } from "@solana/kit";
import { SETTINGS } from "./settings.ts";
import { Down, Source } from "./net.ts";
import { TOKEN_2022, TOKEN_PROGRAM } from "../lib/addresses.ts";

export type Market = {
  mint: Address; name: string; ticker: string; icon: string; decimals: number; program: Address;
  /** null: this source does not know it. */
  holders: number | null;
  liquidity: number; trades: number; volume: number; priceUsd: number; change: number; worth: number;
  bornAt: number; x: string; website: string; verified: boolean; tags: string[]; pool: string; supply: number; from: string;
  /** Prices a while ago, as [seconds ago, dollars], when the source knows them. */
  past?: [number, number][];
};

export const jupiter = new Source("Jupiter", SETTINGS.jupiterKey ? 220 : 2_050);
export const jupiterOld = new Source("Jupiter (old address)", 1_100);
export const dexscreener = new Source("DexScreener", 260);
export const gecko = new Source("GeckoTerminal", 2_100);
export const jupiterCharts = new Source("Jupiter charts", 260);
export const SOURCES = [jupiter, jupiterOld, dexscreener, gecko, jupiterCharts];

const text = (v: unknown, most: number) => (typeof v === "string" ? v.replace(/[\p{Cc}\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, "").trim().slice(0, most) : "");
const number = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const link = (v: unknown): string => {
  try {
    const u = new URL(text(v, 400));
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : "";
  } catch {
    return "";
  }
};

type JupToken = Record<string, unknown> & { stats24h?: Record<string, unknown>; firstPool?: { createdAt?: string } };
/** The source says how much the price moved in some spans; that gives the price at their start. */
const before = (t: JupToken): [number, number][] =>
  ([["stats24h", 86_400], ["stats6h", 21_600], ["stats1h", 3600], ["stats5m", 300]] as const).flatMap(([k, ago]) => {
    const moved = (t[k] as { priceChange?: unknown } | undefined)?.priceChange, price = number(t.usdPrice);
    return typeof moved === "number" && moved > -100 && price > 0 ? [[ago, price / (1 + moved / 100)] as [number, number]] : [];
  });
function fromJupiter(t: JupToken): Market {
  const s = t.stats24h ?? {};
  const born = Date.parse(t.firstPool?.createdAt ?? "") || Date.parse(String(t.createdAt ?? "")) || 0;
  return {
    mint: String(t.id) as Address, name: text(t.name, 64), ticker: text(t.symbol, 20), icon: link(t.icon), decimals: number(t.decimals),
    program: t.tokenProgram === TOKEN_2022 ? TOKEN_2022 : TOKEN_PROGRAM, holders: t.holderCount == null ? null : number(t.holderCount),
    liquidity: number(t.liquidity), trades: number(s.numBuys) + number(s.numSells), volume: number(s.buyVolume) + number(s.sellVolume),
    priceUsd: number(t.usdPrice), change: number(s.priceChange), worth: number(t.mcap ?? t.fdv), bornAt: Math.floor(born / 1000),
    x: link(t.twitter), website: link(t.website), verified: t.isVerified === true, tags: Array.isArray(t.tags) ? t.tags.map(String) : [],
    pool: text(t.graduatedPool, 50), supply: number(t.circSupply), from: "Jupiter", past: before(t),
  };
}

async function jup(path: string, urgent = false, timeout?: number): Promise<Market[]> {
  const o = { urgent, ...(timeout ? { timeout } : {}) };
  let list: JupToken[];
  try {
    list = await jupiter.json<JupToken[]>(`https://api.jup.ag${path}`, { ...o, ...(SETTINGS.jupiterKey ? { headers: { "x-api-key": SETTINGS.jupiterKey } } : {}) });
  } catch (e) {
    if (!(e instanceof Down)) throw e;
    list = await jupiterOld.json<JupToken[]>(`https://lite-api.jup.ag${path}`, o);
  }
  return Array.isArray(list) ? list.map(fromJupiter).filter((t) => t.name && t.ticker) : [];
}
export const LISTS = ["toporganicscore", "toptraded", "toptrending"].flatMap((k) => ["24h", "6h", "1h", "5m"].map((t) => `/tokens/v2/${k}/${t}?limit=100`));
export const list = (path: string) => jup(path);
export const verified = () => jup("/tokens/v2/tag?query=verified");
export const byWord = (word: string, timeout?: number) => jup(`/tokens/v2/search?query=${encodeURIComponent(word)}`, true, timeout);
export const byMints = (mints: string[], urgent = false, timeout?: number) => jup(`/tokens/v2/search?query=${mints.slice(0, 100).join(",")}`, urgent, timeout);

type Pair = {
  chainId: string; pairAddress: string; baseToken: { address: string; name: string; symbol: string }; quoteToken: { address: string }; priceUsd?: string; priceNative?: string;
  txns?: { h24?: { buys: number; sells: number } }; volume?: { h24?: number }; priceChange?: { h24?: number }; liquidity?: { usd?: number }; marketCap?: number; fdv?: number;
  pairCreatedAt?: number; info?: { imageUrl?: string; websites?: { url: string }[]; socials?: { url: string; type: string }[] };
};
/** One token can have many pools; add them up and keep the oldest date. */
export function fromPairs(pairs: Pair[]): Market[] {
  const all = new Map<string, Market & { deepest: number }>();
  for (const p of pairs) {
    if (p.chainId !== "solana") continue;
    const deep = number(p.liquidity?.usd), born = Math.floor(number(p.pairCreatedAt) / 1000);
    const trades = number(p.txns?.h24?.buys) + number(p.txns?.h24?.sells), volume = number(p.volume?.h24);
    const old = all.get(p.baseToken.address);
    if (old) {
      old.liquidity += deep;
      old.trades += trades;
      old.volume += volume;
      if (born && (!old.bornAt || born < old.bornAt)) old.bornAt = born;
      if (deep > old.deepest) Object.assign(old, { deepest: deep, pool: p.pairAddress, priceUsd: number(p.priceUsd), change: number(p.priceChange?.h24) });
      continue;
    }
    all.set(p.baseToken.address, {
      mint: p.baseToken.address as Address, name: text(p.baseToken.name, 64), ticker: text(p.baseToken.symbol, 20), icon: link(p.info?.imageUrl), decimals: -1, program: TOKEN_PROGRAM,
      holders: null, liquidity: deep, trades, volume, priceUsd: number(p.priceUsd), change: number(p.priceChange?.h24), worth: number(p.marketCap ?? p.fdv), bornAt: born,
      x: link(p.info?.socials?.find((s) => s.type === "twitter")?.url), website: link(p.info?.websites?.[0]?.url), verified: false, tags: [], pool: p.pairAddress, supply: 0,
      from: "DexScreener", deepest: deep,
    });
  }
  return [...all.values()].map(({ deepest: _, ...m }) => m).filter((m) => m.name && m.ticker);
}
export const dexByWord = async (word: string, timeout?: number) =>
  fromPairs((await dexscreener.json<{ pairs?: Pair[] }>(`https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(word)}`, { urgent: true, ...(timeout ? { timeout } : {}) })).pairs ?? []);
export const dexByMints = async (mints: string[], urgent = false) =>
  fromPairs(await dexscreener.json<Pair[]>(`https://api.dexscreener.com/tokens/v1/solana/${mints.slice(0, 30).join(",")}`, { urgent }));

export type Candle = [time: number, open: number, high: number, low: number, close: number, volume: number];
type GeckoList<T> = { data?: { attributes: T; relationships?: { base_token?: { data?: { id?: string } } } }[] };
/** The deepest pool of a token. */
export async function geckoPool(mint: string): Promise<string | null> {
  const r = await gecko.json<{ data?: { attributes: { address: string } }[] }>(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}/pools`, { urgent: true });
  return r.data?.[0]?.attributes.address ?? null;
}
const SPANS = { minute: "MINUTE", hour: "HOUR", day: "DAY" } as const;
export async function jupiterCandles(mint: string, unit: "minute" | "hour" | "day", step: number, count: number): Promise<Candle[]> {
  const r = await jupiterCharts.json<{ candles?: Record<"time" | "open" | "high" | "low" | "close" | "volume", number>[] }>(
    `https://datapi.jup.ag/v2/charts/${mint}?interval=${step}_${SPANS[unit]}&to=${Date.now()}&candles=${count}&type=price&quote=usd`, { urgent: true, timeout: 6_000 });
  return (r.candles ?? []).map((c) => [c.time, c.open, c.high, c.low, c.close, c.volume] as Candle).filter((c) => c.every(Number.isFinite) && c[3] > 0);
}
export async function geckoCandles(pool: string, mint: string, unit: "minute" | "hour" | "day", step: number, count: number): Promise<Candle[]> {
  const r = await gecko.json<{ data?: { attributes: { ohlcv_list: Candle[] } } }>(
    `https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/${unit}?aggregate=${step}&limit=${count}&currency=usd&token=${mint}`, { urgent: true });
  return (r.data?.attributes.ohlcv_list ?? []).reverse();
}
export type Seen = { signature: string; at: number; who: string; buy: boolean; sol: number; tokens: number };
export async function geckoTrades(pool: string, mint: string, wsol: string): Promise<Seen[]> {
  const r = await gecko.json<GeckoList<Record<string, string>>>(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/trades`, { urgent: true });
  return (r.data ?? []).slice(0, 60).map(({ attributes: a }) => {
    const buy = a.to_token_address === mint;
    const other = buy ? a.from_token_address : a.to_token_address;
    return {
      signature: String(a.tx_hash), at: Math.floor(Date.parse(String(a.block_timestamp)) / 1000), who: String(a.tx_from_address), buy,
      sol: other === wsol ? number(buy ? a.from_token_amount : a.to_token_amount) : 0, tokens: number(buy ? a.to_token_amount : a.from_token_amount),
    };
  });
}
export async function geckoTrending(page = 1): Promise<string[]> {
  const r = await gecko.json<GeckoList<unknown>>(`https://api.geckoterminal.com/api/v2/networks/solana/trending_pools?page=${page}`);
  return (r.data ?? []).map((d) => d.relationships?.base_token?.data?.id?.replace("solana_", "") ?? "").filter(Boolean);
}
