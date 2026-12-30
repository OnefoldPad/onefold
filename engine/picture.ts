// Pictures: safe decoding, and laying two of them over each other to see whether one is an edited copy.
import sharp from "sharp";

sharp.concurrency(1);
sharp.cache(false);

export const MOST_BYTES = 5 * 1024 * 1024;
const MOST_PIXELS = 40_000_000;
const SIDE = 224;

export class BadPicture extends Error {}

export type Opened = { png: Buffer; width: number; height: number; type: string };

/** First frame only, size limits, no metadata. SVG is refused because it can carry scripts and links. */
export async function open(data: Uint8Array): Promise<Opened> {
  if (data.length > MOST_BYTES) throw new BadPicture("The picture is larger than 5 MB.");
  try {
    const image = sharp(data, { limitInputPixels: MOST_PIXELS, failOn: "error", pages: 1 });
    const meta = await image.metadata();
    if (!meta.width || !meta.height || !["png", "jpeg", "webp", "gif", "avif", "heif"].includes(meta.format ?? "")) throw new BadPicture("Please use a PNG, JPG, WEBP or GIF picture.");
    const png = await image.rotate().resize(512, 512, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).png().toBuffer();
    const size = await sharp(png).metadata();
    return { png, width: size.width!, height: size.height!, type: meta.format! };
  } catch (e) {
    if (e instanceof BadPicture) throw e;
    throw new BadPicture("This file is not a picture that can be read.");
  }
}

/** The square that Onefold keeps and shows. */
export const keep = (data: Uint8Array): Promise<Buffer> =>
  sharp(data, { limitInputPixels: MOST_PIXELS, pages: 1 }).rotate().resize(512, 512, { fit: "cover" }).webp({ quality: 88 }).toBuffer();

/** The small one for lists. */
export const small = (png: Buffer): Promise<Buffer> => sharp(png).resize(160, 160, { fit: "cover" }).webp({ quality: 80 }).toBuffer();

/** Cuts away a frame in one colour, so that a border around a copied picture changes nothing. */
async function unframed(png: Buffer): Promise<Buffer> {
  try {
    const { data, info } = await sharp(png).trim({ threshold: 18 }).toBuffer({ resolveWithObject: true });
    const whole = await sharp(png).metadata();
    return info.width * info.height > 0.2 * whole.width! * whole.height! ? data : png;
  } catch {
    return png;
  }
}

async function pixels(png: Buffer, side: number, mean: number[], deviation: number[], mirror: boolean, fit: "cover" | "fill"): Promise<Float32Array> {
  let image = sharp(png).resize(side, side, { fit, kernel: "cubic" }).removeAlpha().toColourspace("srgb");
  if (mirror) image = image.flop();
  const raw = await image.raw().toBuffer();
  const n = side * side, out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = (raw[i * 3 + c]! / 255 - mean[c]!) / deviation[c]!;
  return out;
}

export const GREY = 64;
/** A small grey copy, kept for laying two pictures over each other. */
const greyOf = async (png: Buffer): Promise<Uint8Array> =>
  new Uint8Array(await sharp(png).resize(GREY, GREY, { fit: "cover" }).grayscale().blur(0.8).raw().toBuffer());

/** The spots that are compared: inside a circle, because many token pictures are cut round. */
const spots = (step: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let y = -0.42; y <= 0.42; y += step) for (let x = -0.42; x <= 0.42; x += step) if (x * x + y * y <= 0.42 * 0.42) out.push([x, y]);
  return out;
};
const spotAt = (x: number, y: number) => Math.round((y + 0.5) * GREY - 0.5) * GREY + Math.round((x + 0.5) * GREY - 0.5);
const COARSE = spots(0.075), FINE = spots(0.03);

function fit(a: Uint8Array, b: Uint8Array, points: [number, number][], zoom: number, turn: number, dx: number, dy: number, flip: boolean): number {
  const c = Math.cos(turn) * zoom, s = Math.sin(turn) * zoom;
  let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
  for (const [x, y] of points) {
    let u = (c * x - s * y + dx + 0.5) * GREY - 0.5;
    const v = (s * x + c * y + dy + 0.5) * GREY - 0.5;
    if (flip) u = GREY - 1 - u;
    const i = Math.round(u), j = Math.round(v);
    if (i < 0 || j < 0 || i >= GREY || j >= GREY) continue;
    const p = a[j * GREY + i]!, q = b[spotAt(x, y)]!;
    n++, (sa += p), (sb += q), (aa += p * p), (bb += q * q), (ab += p * q);
  }
  return alike(n, points.length, sa, sb, aa, bb, ab);
}
function alike(n: number, of: number, sa: number, sb: number, aa: number, bb: number, ab: number): number {
  if (n < of * 0.72) return 0;
  const va = aa - (sa * sa) / n, vb = bb - (sb * sb) / n;
  if (va < n * 60 || vb < n * 60) return 0; // one flat colour fits everything
  // a negative of the picture counts as well
  return Math.abs((ab - (sa * sb) / n) / Math.sqrt(va * vb));
}
type Place = [zoom: number, turn: number, dx: number, dy: number, flip: boolean];
const PLACES: Place[] = [false, true].flatMap((flip) => [0.66, 0.74, 0.83, 0.92, 1, 1.09, 1.2, 1.35, 1.5].flatMap((zoom) => [-0.21, -0.1, 0, 0.1, 0.21].flatMap((turn) => {
  const out: Place[] = [];
  for (let dy = -0.12; dy <= 0.121; dy += 0.04) for (let dx = -0.12; dx <= 0.121; dx += 0.04) out.push([zoom, turn, dx, dy, flip]);
  return out;
})));
/** For every place and every rough spot: which point of the first picture lies there, or -1 outside of it. */
const WHERE = Int16Array.from(PLACES.flatMap(([zoom, turn, dx, dy, flip]) => {
  const c = Math.cos(turn) * zoom, s = Math.sin(turn) * zoom;
  return COARSE.map(([x, y]) => {
    const u = (c * x - s * y + dx + 0.5) * GREY - 0.5, i = Math.round(flip ? GREY - 1 - u : u), j = Math.round((s * x + c * y + dy + 0.5) * GREY - 0.5);
    return i < 0 || j < 0 || i >= GREY || j >= GREY ? -1 : j * GREY + i;
  });
}));

/** Lays picture `a` over picture `b`: moved, zoomed, turned a little, mirrored. 1 means they fit exactly. */
export function overlay(a: Uint8Array, b: Uint8Array): number {
  let best = 0, at: Place = PLACES[0]!;
  // the rough search reads the same spots every time, so where they lie is worked out once
  const n0 = COARSE.length, there = COARSE.map(([x, y]) => b[spotAt(x, y)]!);
  for (let k = 0; k < PLACES.length; k++) {
    let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
    for (let i = 0, from = k * n0; i < n0; i++) {
      const w = WHERE[from + i]!;
      if (w < 0) continue;
      const p = a[w]!, q = there[i]!;
      n++, (sa += p), (sb += q), (aa += p * p), (bb += q * q), (ab += p * q);
    }
    const v = alike(n, n0, sa, sb, aa, bb, ab);
    if (v > best) (best = v), (at = PLACES[k]!);
  }
  if (best < 0.5) return best;
  // look more closely around the best place
  let step = 1, fine = fit(a, b, FINE, ...at);
  for (let round = 0; round < 24 && step > 0.1; round++) {
    let better = false;
    for (const [z, t, x, y] of [[0.04, 0, 0, 0], [-0.04, 0, 0, 0], [0, 0.05, 0, 0], [0, -0.05, 0, 0], [0, 0, 0.02, 0], [0, 0, -0.02, 0], [0, 0, 0, 0.02], [0, 0, 0, -0.02]] as const) {
      const next: Place = [at[0] + z * step, at[1] + t * step, at[2] + x * step, at[3] + y * step, at[4]], v = fit(a, b, FINE, ...next);
      if (v > fine) (fine = v), (at = next), (better = true);
    }
    if (!better) step /= 2;
  }
  return fine;
}

export type Prints = { grey: Uint8Array };
export type Tensors = { picture: Float32Array; mirror: Float32Array; nude: Float32Array };

export async function prepare(data: Uint8Array): Promise<{ prints: Prints; tensors: Tensors; opened: Opened }> {
  const opened = await open(data);
  const png = await unframed(opened.png);
  const mean = [0.485, 0.456, 0.406], deviation = [0.229, 0.224, 0.225], half = [0.5, 0.5, 0.5];
  return {
    opened,
    prints: { grey: await greyOf(png) },
    tensors: {
      picture: await pixels(png, SIDE, mean, deviation, false, "cover"), mirror: await pixels(png, SIDE, mean, deviation, true, "cover"),
      nude: await pixels(opened.png, 384, half, half, false, "fill"),
    },
  };
}
