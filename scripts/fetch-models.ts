// Downloads the models the check needs. Each file has to match the hash in config/models.json.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import models from "../config/models.json" with { type: "json" };

const folder = process.env.MODELS_DIR ?? new URL("../models/", import.meta.url).pathname;
mkdirSync(folder, { recursive: true });
const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
for (const m of Object.values(models)) {
  if (typeof m === "string") continue;
  const path = `${folder.replace(/\/$/, "")}/${m.file}`;
  if (existsSync(path) && hash(readFileSync(path)) === m.sha256) continue;
  const answer = await fetch(m.from);
  if (!answer.ok) throw new Error(`${m.is}: the download answered ${answer.status}`);
  const data = new Uint8Array(await answer.arrayBuffer());
  if (hash(data) !== m.sha256) throw new Error(`${m.is}: the file has another hash than expected: ${hash(data)}`);
  writeFileSync(path + ".part", data);
  renameSync(path + ".part", path);
  console.log(`${m.is}: ${data.length} bytes`);
}
