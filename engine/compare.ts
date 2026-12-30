// Is this the same idea? All rules about names, tickers, pictures and meaning meet here.
import type { Address } from "@solana/kit";
import type { Prints } from "./picture.ts";
import { core, names, ordinary, plain, tickers, tight, tightTicker, type Alike } from "./words.ts";

/** Set with the test pairs in tests/pairs.test.ts. */
export const LIMITS = { samePicture: 0.82, overlay: 0.95, surePicture: 0.72, sureOverlay: 0.992, nearPicture: 0.8, nearOverlay: 0.7, look: 0.72, sameMeaning: 0.62, closeMeaning: 0.5, differentMeaning: 0.42 };

export type Idea = { name: string; ticker: string; about: string; prints: Prints | null; look: Float32Array | null; mirror: Float32Array | null; sense: Float32Array | null };
export type Known = {
  mint: Address; name: string; ticker: string; tight: string; tightTicker: string; bornAt: number; here: boolean; verified: boolean;
  grey: Uint8Array | null; look: Float32Array | null; sense: Float32Array | null;
  /** Whether the token says anything about itself. Without words of its own its meaning is only its name again. */
  told: boolean;
};
export type PictureAlike = "same" | "near" | "no" | "unknown";
export type MeaningAlike = "same" | "near" | "no" | "unknown";
export type Level = "strong" | "medium" | "similar" | "none";
export type Finding = { mint: Address; level: Level; name: Alike; ticker: Alike; picture: PictureAlike; meaning: MeaningAlike; ordinary: boolean; score: number; pictureScore: number; meaningScore: number };

export const dot = (a: Float32Array, b: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
};

/** How alike the model thinks two pictures are, also when one of them is mirrored. */
export const lookScore = (idea: Pick<Idea, "look" | "mirror">, known: Pick<Known, "look">): number =>
  idea.look && known.look ? Math.max(dot(idea.look, known.look), idea.mirror ? dot(idea.mirror, known.look) : 0) : 0;

/**
 * The model finds pictures that show the same kind of thing, but to it all simple logos are alike. So "the same picture" needs a second witness:
 * laid over each other the two pictures have to fit. Pictures that only come close count as a hint, never as a reason on their own.
 */
export function pictures(score: number, overlay: number, known: boolean): PictureAlike {
  if (!known) return "unknown";
  if ((score >= LIMITS.samePicture && overlay >= LIMITS.overlay) || (score >= LIMITS.surePicture && overlay >= LIMITS.sureOverlay)) return "same";
  return score >= LIMITS.nearPicture && overlay >= LIMITS.nearOverlay ? "near" : "no";
}

/** `usedBy`: how many live tokens use the same name, or the same ticker. */
export function compare(idea: Idea, known: Known, usedBy: { name: number; ticker: number }, overlay = 0): Finding {
  const name = names(idea.name, known.name), ticker = tickers(idea.ticker, known.ticker);
  const pictureScore = lookScore(idea, known), picture = pictures(pictureScore, overlay, Boolean(idea.look && known.look));
  const meaningScore = idea.sense && known.sense ? dot(idea.sense, known.sense) : 0;
  const meaning: MeaningAlike = !idea.sense || !known.sense ? "unknown" : meaningScore >= LIMITS.sameMeaning ? "same" : meaningScore >= LIMITS.closeMeaning ? "near" : "no";
  const words = core(idea.name);
  const commonName = words.length === 1 && ordinary(words[0]!, usedBy.name);
  const commonTicker = ordinary(tightTicker(idea.ticker), usedBy.ticker);

  let level: Level = "none";
  if (picture === "same" || (name === "same" && ticker === "same")) level = "strong";
  else if (name === "same" && (!commonName || picture === "near")) level = "medium";
  // On its own a ticker counts only when it is written the same. CHPI and CHIP are two words until the names are alike too.
  else if (ticker === "same" && !commonTicker && (name !== "no" || plain(idea.ticker) === plain(known.ticker))) level = "medium";
  else if (meaning === "same" && (name === "near" || ticker === "near") && idea.about && known.told) level = "medium";
  else if (picture === "near" && (name === "near" || ticker !== "no")) level = "medium";
  else if (name !== "no" || ticker === "same" || picture === "near" || meaning === "same") level = "similar";

  const points = { same: 3, near: 1, no: 0, unknown: 0 };
  const score = { strong: 100, medium: 50, similar: 10, none: 0 }[level] + points[picture] * 4 + points[name] * 3 + points[ticker] * 2 + meaningScore;
  return {
    mint: known.mint, level, name, ticker, picture, meaning, ordinary: (name === "same" && commonName) || (ticker === "same" && commonTicker), score, pictureScore, meaningScore,
  };
}

/**
 * The second, stricter look after an appeal. What the person wrote about their idea is compared with what is known about the live token.
 * A strong match stays. Otherwise the pictures have to be clearly different, and the words must not describe the same thing.
 */
export function appeal(finding: Finding, words: { mine: Float32Array; theirs: Float32Array; written: string }): { pass: boolean; score: number; why: "strong" | "short" | "picture" | "meaning" | "different" } {
  const score = dot(words.mine, words.theirs);
  if (finding.level === "strong") return { pass: false, score, why: "strong" };
  const said = words.written.toLowerCase().match(/\p{L}{2,}/gu) ?? [];
  if (new Set(said).size < 4) return { pass: false, score, why: "short" };
  if (finding.picture === "near") return { pass: false, score, why: "picture" };
  if (score >= LIMITS.sameMeaning) return { pass: false, score, why: "meaning" };
  return { pass: true, score, why: "different" };
}

export const known = (t: { mint: string; name: string; ticker: string; born_at: number; here: number; verified: number; grey: Uint8Array | null; about?: string | null }, look: Float32Array | null, sense: Float32Array | null): Known => ({
  mint: t.mint as Address, name: t.name, ticker: t.ticker, tight: tight(t.name), tightTicker: tightTicker(t.ticker), bornAt: t.born_at, here: Boolean(t.here), verified: Boolean(t.verified),
  grey: t.grey, look, sense, told: Boolean(t.about),
});
