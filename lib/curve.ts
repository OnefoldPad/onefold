// The curve every Onefold token starts on, its prices, and the move to the full pool.
import {
  AccountRole, generateKeyPairSigner, type Address, type Instruction, type KeyPairSigner, type TransactionSigner,
} from "@solana/kit";
import {
  ActivationType, BaseFeeMode, CollectFeeMode, DAMM_V2_MIGRATION_FEE_ADDRESS, DammV2DynamicFeeMode, MigratedCollectFeeMode, MigrationFeeOption,
  MigrationOption, TokenAuthorityOption, TokenType, TradeDirection, buildCurveWithMarketCap, getCreateConfig2Instruction,
  getMigrationDammV2Instruction, getPoolConfigStateDecoder, getWithdrawLeftoverInstruction, type ConfigParameters,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { getSwapResultFromPartialInput } from "@meteora-ag/dynamic-bonding-curve-sdk/math";
import { Reader } from "./bytes.ts";
import { CURVE, FULL, SYSTEM, TOKEN_2022, TOKEN_PROGRAM, WSOL, at, derive, wallet } from "./addresses.ts";
import { RULES } from "./rules.ts";

/** Meteora's settings account for full pools whose fee the curve decides. */
export const FULL_CONFIG = DAMM_V2_MIGRATION_FEE_ADDRESS[MigrationFeeOption.Customizable]!;

/** All launch settings, made from config/rules.json and the lead's part of the pool's fees. */
export function launchSettings(leadPct: number): ConfigParameters {
  const { launch, fees } = RULES;
  return buildCurveWithMarketCap({
    token: {
      tokenType: TokenType.SPLToken, tokenBaseDecimal: launch.decimals, tokenQuoteDecimal: 9,
      tokenAuthorityOption: TokenAuthorityOption.CreatorUpdateAuthority, totalTokenSupply: launch.supply, leftover: 0,
    },
    fee: {
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: { startingFeeBps: fees.poolFeeBps, endingFeeBps: fees.poolFeeBps, numberOfPeriod: 0, totalDuration: 0 },
      },
      dynamicFeeEnabled: false, collectFeeMode: CollectFeeMode.QuoteToken, creatorTradingFeePercentage: leadPct,
      poolCreationFee: 0, enableFirstSwapWithMinFee: false,
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2, migrationFeeOption: MigrationFeeOption.Customizable,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
      migratedPoolFee: { collectFeeMode: MigratedCollectFeeMode.QuoteToken, dynamicFee: DammV2DynamicFeeMode.Disabled, poolFeeBps: fees.poolFeeBps },
    },
    // All liquidity is locked for good. Only its fees can be collected.
    liquidityDistribution: {
      partnerPermanentLockedLiquidityPercentage: 100 - leadPct, partnerLiquidityPercentage: 0,
      creatorPermanentLockedLiquidityPercentage: leadPct, creatorLiquidityPercentage: 0,
    },
    lockedVesting: { totalLockedVestingAmount: 0, numberOfVestingPeriod: 0, cliffUnlockAmount: 0, totalVestingDuration: 0, cliffDurationFromMigrationTime: 0 },
    activationType: ActivationType.Timestamp,
    initialMarketCap: launch.startMarketCapSol,
    migrationMarketCap: launch.fullPoolMarketCapSol,
  });
}

export async function createCurve(config: TransactionSigner, payer: TransactionSigner, leadPct: number): Promise<Instruction> {
  const fees = await at.fees();
  return getCreateConfig2Instruction({
    config, payer, feeClaimer: fees, leftoverReceiver: fees, quoteMint: WSOL, systemProgram: SYSTEM,
    eventAuthority: await at.curveEvents(), program: CURVE, configParameters: launchSettings(leadPct), transferFeeParameters: null,
  });
}

// ---------------------------------------------------------------- reading pools

const same = (data: Uint8Array, tag: number[]) => data.length > 8 && tag.every((b, i) => data[i] === b);

export type CurvePool = {
  config: Address; creator: Address; mint: Address; baseReserve: bigint; quoteReserve: bigint; sqrtPrice: bigint;
  projectFee: bigint; leadFee: bigint; progress: number; leadSurplusTaken: boolean; restTaken: boolean; hasSwap: number; activation: bigint;
};
export function readCurvePool(data: Uint8Array): CurvePool {
  if (!same(data, [213, 224, 5, 209, 98, 69, 119, 92])) throw new Error("this is not a curve pool");
  const f = (offset: number) => new Reader(data, offset);
  return {
    config: f(72).address(), creator: f(104).address(), mint: f(136).address(), baseReserve: f(232).u64(), quoteReserve: f(240).u64(),
    projectFee: f(272).u64(), sqrtPrice: f(280).u128(), activation: f(296).u64(), progress: data[308]!, leadSurplusTaken: data[310] === 1,
    restTaken: data[309] === 1, leadFee: f(360).u64(), hasSwap: data[370]!,
  };
}

export type FullPool = {
  tokenA: Address; tokenB: Address; vaultA: Address; vaultB: Address; liquidity: bigint; sqrtPrice: bigint; sqrtMin: bigint; sqrtMax: bigint; creator: Address;
};
export function readFullPool(data: Uint8Array): FullPool {
  if (!same(data, [241, 154, 109, 4, 17, 177, 109, 188])) throw new Error("this is not a full pool");
  const f = (offset: number) => new Reader(data, offset);
  return {
    tokenA: f(168).address(), tokenB: f(200).address(), vaultA: f(232).address(), vaultB: f(264).address(), liquidity: f(360).u128(),
    sqrtMin: f(424).u128(), sqrtMax: f(440).u128(), sqrtPrice: f(456).u128(), creator: f(648).address(),
  };
}

export type Position = { pool: Address; nft: Address; waiting: bigint; locked: bigint };
export function readPosition(data: Uint8Array): Position {
  if (!same(data, [170, 188, 143, 228, 122, 64, 247, 208])) throw new Error("this is not a position");
  const f = (offset: number) => new Reader(data, offset);
  return { pool: f(8).address(), nft: f(40).address(), waiting: f(144).u64(), locked: f(184).u128() };
}

export type CurveConfig = ReturnType<typeof readCurveConfig>;
export function readCurveConfig(data: Uint8Array) {
  return getPoolConfigStateDecoder().decode(data.slice(8));
}

// ---------------------------------------------------------------- prices, always in whole units

export type Quote = {
  /** What really leaves the wallet. Smaller than asked when the curve ends first. */
  pays: bigint;
  gets: bigint;
  /** The whole trading fee in lamports. */
  fee: bigint;
  sqrtPrice: bigint;
};

const FEE_PARTS = 1_000_000_000n;
const FEE = BigInt(RULES.fees.poolFeeBps) * 100_000n;
const up = (a: bigint, b: bigint) => (a + b - 1n) / b;

export function quoteCurve(pool: CurvePool, config: CurveConfig, buy: boolean, amount: bigint, now: bigint): Quote {
  const q = getSwapResultFromPartialInput(
    { poolState: { baseReserve: pool.baseReserve, quoteReserve: pool.quoteReserve, sqrtPrice: pool.sqrtPrice, activationPoint: pool.activation,
        hasSwap: pool.hasSwap, volatilityTracker: { volatilityAccumulator: 0n } } } as never,
    config as never, amount, { feesOnInput: buy, feesOnBaseToken: false, hasReferral: true }, buy ? TradeDirection.QuoteToBase : TradeDirection.BaseToQuote, now, false,
  );
  return {
    pays: q.includedFeeInputAmount, gets: q.outputAmount, fee: q.tradingFee + q.protocolFee + q.referralFee, sqrtPrice: q.nextSqrtPrice,
  };
}

/** The full pool spreads its liquidity over the whole price range, and takes its fee in SOL. */
export function quoteFull(pool: FullPool, buy: boolean, amount: bigint): Quote {
  const L = pool.liquidity;
  const P = pool.sqrtPrice;
  if (buy) {
    const fee = up(amount * FEE, FEE_PARTS);
    const next = P + ((amount - fee) << 128n) / L;
    return { pays: amount, gets: (L * (next - P)) / (P * next), fee, sqrtPrice: next };
  }
  const next = up(L * P, L + amount * P);
  const out = (L * (P - next)) >> 128n;
  const fee = up(out * FEE, FEE_PARTS);
  return { pays: amount, gets: out - fee, fee, sqrtPrice: next };
}

/** Lamports per whole token, as a number for reading only. */
export const priceOf = (sqrtPrice: bigint) => (Number(sqrtPrice) / 2 ** 64) ** 2 * 10 ** RULES.launch.decimals;

// ---------------------------------------------------------------- the move to the full pool

/** Meteora runs a service that does this on its own. Anybody can also do it with this. */
export async function moveToFullPool(payer: TransactionSigner, mint: Address, config: Address): Promise<{ instructions: Instruction[]; pool: Address; nfts: KeyPairSigner[] }> {
  const curvePool = await at.curvePool(config, mint);
  const pool = await at.fullPool(FULL_CONFIG, mint);
  const nfts = [await generateKeyPairSigner(), await generateKeyPairSigner()] as const;
  const move = getMigrationDammV2Instruction({
    virtualPool: curvePool, migrationMetadata: await derive(CURVE, "damm_v2", curvePool), config, poolAuthority: await at.curveAuthority(), pool,
    firstPositionNftMint: nfts[0], firstPosition: await at.position(nfts[0].address), firstPositionNftAccount: await at.positionNft(nfts[0].address),
    secondPositionNftMint: nfts[1], secondPosition: await at.position(nfts[1].address), secondPositionNftAccount: await at.positionNft(nfts[1].address),
    dammPoolAuthority: await at.fullAuthority(), ammProgram: FULL, baseMint: mint, quoteMint: WSOL, tokenAVault: await at.fullVault(mint, pool),
    tokenBVault: await at.fullVault(WSOL, pool), baseVault: await at.curveVault(mint, curvePool), quoteVault: await at.curveVault(WSOL, curvePool), payer,
    tokenBaseProgram: TOKEN_PROGRAM, tokenQuoteProgram: TOKEN_PROGRAM, token2022Program: TOKEN_2022, systemProgram: SYSTEM,
    dammEventAuthority: await at.fullEvents(),
  });
  const instruction: Instruction = { ...move, accounts: [...move.accounts, { address: FULL_CONFIG, role: AccountRole.READONLY }] };
  return { instructions: [instruction], pool, nfts: [...nfts] };
}

/** Sends what the curve did not sell to our fee address, where it can only be burned. */
export async function fetchRest(mint: Address, config: Address): Promise<Instruction> {
  const pool = await at.curvePool(config, mint);
  const fees = await at.fees();
  return getWithdrawLeftoverInstruction({
    poolAuthority: await at.curveAuthority(), config, virtualPool: pool, tokenBaseAccount: await wallet(fees, mint), baseVault: await at.curveVault(mint, pool),
    baseMint: mint, leftoverReceiver: fees, tokenBaseProgram: TOKEN_PROGRAM, eventAuthority: await at.curveEvents(), program: CURVE,
  });
}
