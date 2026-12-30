// Starts everything: node engine/main.ts
import { Engine } from "./server.ts";
import { SETTINGS, ready } from "./settings.ts";

const engine = new Engine();
const port = await engine.start();
console.log(`Onefold is listening on port ${port} with ${engine.shelf.size} live tokens. Launching is ${ready() ? "open" : "closed until the network addresses and the signing secret are set"}. Node: ${new URL(SETTINGS.node).host}`);
let leaving = false;
for (const s of ["SIGINT", "SIGTERM"] as const)
  process.on(s, () => {
    if (leaving) process.exit(1);
    leaving = true;
    void engine.stop().then(() => process.exit(0));
  });
process.on("unhandledRejection", (e) => console.error("not handled:", e));
