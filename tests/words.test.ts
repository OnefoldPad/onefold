import { test } from "node:test";
import assert from "node:assert/strict";
import { distance, names, ordinary, plain, tickers, tight } from "../engine/words.ts";
import { compare, known, type Idea } from "../engine/compare.ts";

const SAME: [string, string][] = [
  ["Kingfisher", "kingfisher"], ["Kingfisher", "KING FISHER"], ["Kingfisher", "King-Fisher"], ["Kingfisher", "Kingfisher 2.0"], ["Kingfisher", "The Real Kingfisher"],
  ["Kingfisher", "Official Kingfisher"], ["Kingfisher", "Kingfisher Coin"], ["Kingfisher", "Kingfisher on Solana"], ["Kingfisher", "Kingfisher CTO"], ["Kingfisher", "Kingfisherr"],
  ["Kingfisher", "Kiingfisher"], ["Kingfisher", "Kingfihser"], ["Kingfisher", "Kingfishr"], ["Kingfisher", "K1ngf1sher"], ["Kingfisher", "Кіngfіѕhеr"], ["Kingfisher", "Ｋｉｎｇｆｉｓｈｅｒ"],
  ["Kingfisher", "King\u200bfisher"], ["Kingfisher", "Kíngfishér"], ["Kingfisher", "Kingfisher V2"], ["Kingfisher", "$Kingfisher"], ["Kingfisher", "kingfisher!!!"], ["Kingfisher", "🐦 Kingfisher 🐦"],
  ["Paper Boat", "PaperBoat"], ["Paper Boat", "Papper Boat"], ["Paper Boat", "Ρареr Воаt"], ["Paper Boat", "The Paper Boat Token"], ["Paper Boat", "Paper Boat Classic"], ["Paper Boat", "Paper Boat II"],
  ["Lamplight", "Lamplihgt"], ["Lamplight", "L4mplight"], ["Lamplight", "Lamplight Relaunch"], ["Sleepy Heron", "Sleepy  Heron Meme"], ["Sleepy Heron", "Sleepy Heron 3"], ["Sleepy Heron", "Sleepy Her0n"], ["Sleepy Heron", "Sleepy Hreon"],
  ["Нерпа", "нерпа"], ["ねこ", "ねこ coin"], ["Grumpy Otter", "GrumpyOtter"], ["Grumpy Otter", "Grumpy Otter Community Takeover"], ["Tin Robot Dance", "tin robot dance"], ["Moss", "MOSS"],
];
const NEAR: [string, string][] = [
  ["Kingfisher Bay", "Kingfisher"], ["Baby Kingfisher", "Kingfisher"], ["Kingfisher Wife", "Kingfisher"], ["Paper Boat Race", "Paper Boat"], ["Super Sleepy Heron", "Heron Sleepy Club"],
  ["Lamplight Street", "Lamplight"], ["Otter in Grumpy Mood", "Grumpy Otter"],
];
const DIFFERENT: [string, string][] = [
  ["Kingfisher", "Kingston"], ["Paper Boat", "Paper Crane"], ["Moon Cat", "Moon Dog"], ["Red Fox", "Red Box"], ["Lamplight", "Limelight Zone"], ["Cat", "Car"], ["Boat", "Goat"], ["Sleepy Heron", "Sleepy Otter"],
  ["Blue Whale", "Blue Snail"], ["Tide", "Tire"], ["Frogman", "Dogman"], ["2027", "2028"], ["Agent Seven", "Agent Smith"], ["Mint Tea", "Mint Toast"], ["Jelly", "Belly"], ["Sunday", "Monday"], ["Нерпа", "Нора"],
  ["Night Train", "Night Rain"], ["Kingfishing", "Kingfisher"], ["Paper Plane", "Paper Planet"], ["Bread", "Beard"], ["Marble", "Maple"], ["Stone Soup", "Stone Age"], ["Old Tree", "Old Three Houses"], ["Lemon", "Melon"], ["Dogecoin", "Hogecoin"], ["Lamplight", "Damplight"], ["Silver Spoon", "Silver Moon"],
];
test(`check.nasty-pairs: ${SAME.length} ways to write the same name are found`, () => {
  const wrong = SAME.filter(([a, b]) => names(a, b) !== "same" || names(b, a) !== "same").map(([a, b]) => `${a} / ${b}: ${names(a, b)} ${tight(a)} ${tight(b)}`);
  assert.deepEqual(wrong, []);
});
test(`check.near-pairs: ${NEAR.length} near names`, () => {
  assert.deepEqual(NEAR.filter(([a, b]) => names(a, b) !== "near").map(([a, b]) => `${a} / ${b}: ${names(a, b)}`), []);
});
test(`check.good-pairs: ${DIFFERENT.length} different names stay different`, () => {
  assert.deepEqual(DIFFERENT.filter(([a, b]) => names(a, b) === "same").map(([a, b]) => `${a} / ${b}`), []);
});

const TICKERS: [string, string, string][] = [
  ["FISHER", "FIHSER", "same"], ["FISHER", "fisher", "same"], ["FISHER", "$FISHER", "same"], ["FISHER", "FISHERR", "same"], ["FISHER", "F1SHER", "same"], ["FISHER", "FISHER2", "same"], ["FISHER", "FІЅНЕR", "same"],
  ["BOAT", "BAOT", "same"], ["LAMP", "LAMP2.0", "same"], ["KFISH", "FISH", "no"], ["CAT", "CAR", "no"], ["CAT", "ACT", "no"], ["BOAT", "GOAT", "no"], ["SOL", "SOUL", "no"], ["TIDE", "TIRE", "no"], ["AI", "IA", "no"],
  ["FISHER", "FISHES", "near"], ["LAMP", "LAMPS", "near"], ["ROCK", "SOCK", "no"], ["2027", "2028", "no"],
];
test(`check.tickers: ${TICKERS.length} pairs`, () => {
  assert.deepEqual(TICKERS.filter(([a, b, want]) => tickers(a, b) !== want || tickers(b, a) !== want).map(([a, b, want]) => `${a}/${b}: ${tickers(a, b)}, wanted ${want}`), []);
});
test("words: plain keeps other alphabets, distance counts a swap as one", () => {
  assert.equal(plain("Привет, мир"), "привет мир");
  assert.equal(distance("fisher", "fihser"), 1);
  assert.equal(distance("abc", "xyzuvw", 2), 3);
  assert.ok(ordinary("dog") && ordinary("ai") && !ordinary("kingfisher") && ordinary("kingfisher", 9));
});

const V = (...n: number[]) => Float32Array.from(n);
const idea = (o: Partial<Idea>): Idea => ({ name: "Kingfisher", ticker: "FISHER", about: "A small blue bird that dives for fish", prints: null, look: null, mirror: null, sense: null, ...o });
const live = (name: string, ticker: string, look: Float32Array | null = null, sense: Float32Array | null = null, about = "About a bird") =>
  known({ mint: "m", name, ticker, born_at: 1, here: 0, verified: 0, grey: null, about }, look, sense);
const level = (i: Idea, k: ReturnType<typeof live>, used = 1, fit = 0) => compare(i, k, { name: used, ticker: used }, fit).level;

test("rule 2: strong, medium, similar and none, exactly as written in the rules", () => {
  assert.equal(level(idea({}), live("King Fishr", "FIHSER")), "strong", "same name and ticker");
  assert.equal(level(idea({ look: V(1, 0) }), live("Other", "OTH", V(0.95, 0.31)), 1, 0.95), "strong", "same picture");
  assert.equal(level(idea({ look: V(0, 1), mirror: V(1, 0) }), live("Other", "OTH", V(1, 0)), 1, 0.95), "strong", "mirrored picture");
  assert.equal(level(idea({ look: V(1, 0) }), live("Other", "OTH", V(0.95, 0.31)), 1, 0.4), "none", "two simple logos that do not fit over each other");
  assert.equal(level(idea({}), live("Kingfisher", "KFR")), "medium", "same name alone");
  assert.equal(level(idea({}), live("River Bird", "FISHER")), "medium", "same ticker alone");
  assert.equal(level(idea({ name: "Kingfisher Bay", ticker: "KBAY", sense: V(1, 0) }), live("Kingfisher", "FISHER", null, V(0.8, 0.6))), "medium", "same meaning and near name");
  assert.equal(level(idea({ name: "Kingfisher Bay", ticker: "KBAY", sense: V(1, 0) }), live("Kingfisher", "FISHER", null, V(0.8, 0.6), "")), "similar", "a meaning that is only read from the name");
  assert.equal(level(idea({ name: "Kingfisher Bay", ticker: "KBAY" }), live("Kingfisher", "FISHER")), "similar", "near name alone");
  assert.equal(level(idea({ sense: V(1, 0) }), live("Halcyon", "HAL", null, V(0.9, 0.43))), "similar", "same meaning alone");
  assert.equal(level(idea({ name: "Dog", ticker: "MYDOG" }), live("Dog", "WOOF")), "similar", "an ordinary word");
  assert.equal(level(idea({ name: "Zorble", ticker: "ZRB" }), live("Zorble", "ZOR"), 9), "similar", "a word that nine live tokens share");
  assert.equal(level(idea({ name: "Dog", ticker: "DOG" }), live("DOG", "DOG")), "strong", "ordinary, but name and ticker are both the same");
  assert.equal(level(idea({ name: "Chess Pigeon", ticker: "CHPI" }), live("Night Train", "CHIP")), "similar", "swapped letters in the ticker of a different name");
  assert.equal(level(idea({}), live("Night Train", "TRAIN")), "none");
});
