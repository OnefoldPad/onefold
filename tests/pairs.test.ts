// The pictures and the meaning, pair by pair, with the real models. The names and tickers are in words.test.ts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { Brain } from "../engine/brain.ts";
import { dot, LIMITS, lookScore, pictures } from "../engine/compare.ts";
import { SETTINGS } from "../engine/settings.ts";
import { drawing } from "./stage.ts";

const brain = new Brain(SETTINGS.models, 1);
after(() => brain.stop());

const EDITS: Record<string, (b: Buffer) => Promise<Buffer>> = {
  "saved again in bad quality": (b) => sharp(b).jpeg({ quality: 35 }).toBuffer(),
  mirrored: (b) => sharp(b).flop().png().toBuffer(),
  "cropped to 85 percent": (b) => sharp(b).extract({ left: 38, top: 38, width: 436, height: 436 }).png().toBuffer(),
  recoloured: (b) => sharp(b).modulate({ hue: 90 }).png().toBuffer(),
  "black and white": (b) => sharp(b).greyscale().png().toBuffer(),
  darker: (b) => sharp(b).modulate({ brightness: 0.7 }).png().toBuffer(),
  blurred: (b) => sharp(b).blur(3).png().toBuffer(),
};
const MANY = 12;
const originals = await Promise.all(Array.from({ length: MANY }, (_, i) => drawing(500 + i)));
const seen: Awaited<ReturnType<Brain["picture"]>>[] = [];
for (const o of originals) seen.push(await brain.picture(o, { both: true }));
const verdict = async (a: (typeof seen)[number], b: (typeof seen)[number]) =>
  pictures(lookScore({ look: a.seen, mirror: a.mirror! }, { look: b.seen }), (await brain.overlay(a.prints.grey, [b.prints.grey]))[0]!, true);

test(`check.pictures: ${MANY} pictures, each changed in ${Object.keys(EDITS).length} ways, are found again (at most 3 missed)`, async () => {
  const missed: string[] = [];
  for (const [what, edit] of Object.entries(EDITS))
    for (const [i, o] of originals.entries()) if ((await verdict(await brain.picture(await edit(o), { both: true }), seen[i]!)) !== "same") missed.push(`${what} ${i}`);
  assert.ok(missed.length <= 3, missed.join(", "));
});
test(`check.pictures: ${(MANY * (MANY - 1)) / 2} pairs of different pictures are never called the same`, async () => {
  const wrong: string[] = [];
  for (let i = 0; i < MANY; i++) for (let j = 0; j < i; j++) if ((await verdict(seen[i]!, seen[j]!)) === "same") wrong.push(`${i}/${j}`);
  assert.deepEqual(wrong, []);
});

const SAME: [string, string][] = [
  ["A cat that wears a crown and rules the city", "The city is ruled by a cat with a crown"], ["A frog who drives a taxi at night", "A night taxi with a frog as the driver"],
  ["A sleepy bear that drinks coffee", "A bear who is tired and drinks coffee all day"], ["A robot that waters plants", "A gardening robot who gives water to the plants"],
  ["A paper boat on a lake", "A small boat folded from paper sailing over the lake"], ["A dog flying to the moon in a rocket", "A rocket with a dog on its way to the moon"],
  ["A penguin who sells ice cream", "An ice cream shop run by a penguin"], ["An owl that works the night shift", "The owl on night duty who works until morning"],
  ["A snail that delivers parcels", "Parcel delivery by a snail"], ["A goose who is a lawyer", "A lawyer that happens to be a goose"],
  ["A shark knitted from red wool", "A red woollen shark, made by knitting"], ["A pigeon that plays chess", "A chess playing pigeon"],
];
const DIFFERENT: [string, string][] = [
  ["A cat that wears a crown and rules the city", "A frog who drives a taxi at night"], ["A sleepy bear that drinks coffee", "A robot that waters plants"], ["A paper boat on a lake", "A shark knitted from red wool"],
  ["A dog flying to the moon in a rocket", "An owl that works the night shift"], ["A penguin who sells ice cream", "A lawyer that happens to be a goose"], ["A snail that delivers parcels", "A volcano that only yawns"],
  ["A pigeon that plays chess", "An orchestra of potatoes"], ["A lighthouse the size of a thumb", "A vampire who loves garlic bread"], ["The last balloon after the party", "A beekeeper with nine thousand bees"],
  ["A clock that runs backwards", "A banana who saves the day"], ["A turnip king in his garden", "A submarine made from a teapot"], ["A library ghost", "A hamster doing taxes"],
  ["A fish that rides a bicycle", "A bear that keeps bees"], ["A sandcastle mayor", "A kettle choir"], ["A wooden rocket from the shed", "A polite dragon"], ["A cold coffee served by a yeti", "The tin of biscuits is empty again"],
];
test(`check.meaning: ${SAME.length} ideas said in two ways, ${DIFFERENT.length} pairs of different ideas`, async () => {
  const score = async ([a, b]: [string, string]) => {
    const [x, y] = await brain.texts([a, b]);
    return dot(x!, y!);
  };
  const same: number[] = [], different: number[] = [];
  for (const p of SAME) same.push(await score(p));
  for (const p of DIFFERENT) different.push(await score(p));
  const missed = SAME.filter((_, i) => same[i]! < LIMITS.sameMeaning), wrong = DIFFERENT.filter((_, i) => different[i]! >= LIMITS.sameMeaning);
  assert.deepEqual(wrong, [], "different ideas called the same");
  assert.ok(missed.length <= 1, JSON.stringify(missed.map((m) => m[0])));
});
