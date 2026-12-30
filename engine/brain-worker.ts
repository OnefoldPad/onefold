// Runs the models beside the main program, so that the website keeps answering while a picture is being compared.
import { parentPort, workerData } from "node:worker_threads";
import { readFileSync } from "node:fs";
import ort from "onnxruntime-node";
import { BadPicture, overlay, prepare, small } from "./picture.ts";

const { folder, threads } = workerData as { folder: string; threads: number };
const start = (file: string) =>
  ort.InferenceSession.create(`${folder}/${file}`, { intraOpNumThreads: threads, interOpNumThreads: 1, graphOptimizationLevel: "all", executionProviders: ["cpu"] });
let picture: Promise<ort.InferenceSession> | undefined, meaning: Promise<ort.InferenceSession> | undefined, nude: Promise<ort.InferenceSession> | undefined;

const unit = (v: Float32Array): Float32Array => {
  let sum = 0;
  for (const x of v) sum += x * x;
  const size = Math.sqrt(sum) || 1;
  return v.map((x) => x / size);
};

async function look(tensors: Float32Array[]): Promise<Float32Array[]> {
  const session = await (picture ??= start("picture.onnx"));
  const all = new Float32Array(tensors.length * tensors[0]!.length);
  tensors.forEach((t, i) => all.set(t, i * t.length));
  const out = await session.run({ [session.inputNames[0]!]: new ort.Tensor("float32", all, [tensors.length, 3, 224, 224]) });
  const { data, dims } = out[session.outputNames[0]!]! as { data: Float32Array; dims: readonly number[] };
  const [, tokens, width] = dims as [number, number, number];
  // the first token describes the whole picture
  return tensors.map((_, i) => unit(data.slice(i * tokens * width, i * tokens * width + width)));
}

async function bare(tensor: Float32Array): Promise<number> {
  const session = await (nude ??= start("nude.onnx"));
  const out = await session.run({ [session.inputNames[0]!]: new ort.Tensor("float32", tensor, [1, 3, 384, 384]) });
  const [yes, no] = out[session.outputNames[0]!]!.data as Float32Array;
  return 1 / (1 + Math.exp(no! - yes!));
}

// ---- words to numbers, the way the meaning model was trained

const ids = new Map(readFileSync(`${folder}/words.txt`, "utf8").split("\n").map((w, i) => [w, i] as const));
function pieces(text: string): number[] {
  const out = [ids.get("[CLS]")!];
  const words = text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? [];
  for (const word of words) {
    if (out.length >= 127) break;
    let at = 0;
    const found: number[] = [];
    while (at < word.length) {
      let end = word.length, id: number | undefined;
      for (; end > at; end--) if ((id = ids.get((at ? "##" : "") + word.slice(at, end))) !== undefined) break;
      if (id === undefined) break;
      found.push(id);
      at = end;
    }
    out.push(...(at < word.length ? [ids.get("[UNK]")!] : found));
  }
  return [...out.slice(0, 127), ids.get("[SEP]")!];
}

async function read(texts: string[]): Promise<Float32Array[]> {
  const session = await (meaning ??= start("meaning.onnx"));
  const lists = texts.map(pieces), long = Math.max(...lists.map((l) => l.length)), n = texts.length;
  const input = new BigInt64Array(n * long), mask = new BigInt64Array(n * long);
  lists.forEach((l, i) => l.forEach((id, j) => ((input[i * long + j] = BigInt(id)), (mask[i * long + j] = 1n))));
  const t = (d: BigInt64Array) => new ort.Tensor("int64", d, [n, long]);
  const out = await session.run({ input_ids: t(input), attention_mask: t(mask), token_type_ids: t(new BigInt64Array(n * long)) });
  const { data, dims } = out[session.outputNames[0]!]! as { data: Float32Array; dims: readonly number[] };
  const width = dims[2]!;
  return lists.map((l, i) => {
    const mean = new Float32Array(width);
    for (let j = 0; j < l.length; j++) for (let k = 0; k < width; k++) mean[k]! += data[(i * long + j) * width + k]! / l.length;
    return unit(mean);
  });
}

export type Ask = { id: number } & ({ kind: "picture"; data: Uint8Array; both: boolean; nude: boolean } | { kind: "texts"; texts: string[] } | { kind: "overlay"; grey: Uint8Array; others: Uint8Array[] });

parentPort!.on("message", async (ask: Ask) => {
  try {
    if (ask.kind === "overlay") return parentPort!.postMessage({ id: ask.id, value: ask.others.map((o) => overlay(ask.grey, o)) });
    if (ask.kind === "texts") return parentPort!.postMessage({ id: ask.id, value: await read(ask.texts) });
    const { prints, tensors, opened } = await prepare(ask.data);
    const seen = await look(ask.both ? [tensors.picture, tensors.mirror] : [tensors.picture]);
    parentPort!.postMessage({
      id: ask.id,
      value: { prints, seen: seen[0], mirror: seen[1] ?? null, nude: ask.nude ? await bare(tensors.nude) : 0, width: opened.width, height: opened.height, small: new Uint8Array(await small(opened.png)) },
    });
  } catch (e) {
    parentPort!.postMessage({ id: ask.id, error: (e as Error).message, bad: e instanceof BadPicture });
  }
});
