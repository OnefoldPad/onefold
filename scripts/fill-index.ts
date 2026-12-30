// Fills the index for a while and stops. For a first start, or for work without a running engine: node scripts/fill-index.ts 50
import { Brain } from "../engine/brain.ts";
import { SETTINGS } from "../engine/settings.ts";
import { Shelf } from "../engine/shelf.ts";
import { Store } from "../engine/store.ts";
import * as sources from "../engine/sources.ts";

const until = Date.now() + Number(process.argv[2] ?? 50) * 1000;
const store = new Store(SETTINGS.data), brain = new Brain(SETTINGS.models, SETTINGS.threads), shelf = new Shelf(store, brain);
if (!store.one("select 1 as x from token limit 1")) {
  shelf.learn(await sources.verified());
  for (const path of sources.LISTS) shelf.learn(await sources.list(path));
}
const count = () => store.one<Record<string, number>>(
  "select count(*) as live, sum(picture_state = 1) as pictures, sum(picture_state = 2) as unreadable, sum(sense is not null) as words, sum(first is not null) as settled from token where live = 1");
// prices first, then names and pictures
for (let round = 0; round < 40 && Date.now() < until - 5_000 && store.one("select 1 as x from token where live = 1 and seen_at < ?", Math.floor(Date.now() / 1000) - 900); round++) await shelf.again().catch(() => {});
while (Date.now() < until) await shelf.look();
console.log({ ...count() });
await brain.stop();
store.close();
