// The page of $ONEFOLD: how much is burned, live.
import { $, whole } from "../dom.ts";
import { get } from "../api.ts";
import { every, start, type State } from "../ui.ts";

async function draw() {
  const { coin, network } = await get<State>("state"), seen = $<HTMLAnchorElement>("#seen");
  if (network.treasury && seen) seen.href = `https://solscan.io/account/${network.treasury}`;
  if (!coin?.burned) return;
  const gone = BigInt(coin.burned) / 1_000_000n;
  $("#burned")!.textContent = whole(gone);
  $("#left")!.textContent = whole(1_000_000_000n - gone);
}
start(draw);
every(30, draw);
