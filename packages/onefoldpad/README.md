<p align="center"><img src="https://raw.githubusercontent.com/OnefoldPad/onefold/main/docs/img/ask.webp" alt="Ask before you launch. A terminal with the command npx onefoldpad check and the answer that the idea already exists." width="100%"></p>

**Is this token idea already live on Solana?** This package asks [Onefold](https://onefoldpad.fun), the launchpad where every idea launches once. It compares name, ticker, picture and meaning with the live tokens Onefold knows and gives one clear answer.

It only reads and asks. It never sees a key, never signs, and it needs no other package.

## In a terminal

```sh
npx onefoldpad check "Paper Boat" BOAT --about "a small boat folded from paper"
npx onefoldpad check "Paper Boat" BOAT --picture boat.png
npx onefoldpad find kingfisher --sort holders
npx onefoldpad token <address>
```

| The answer | What it means | Ends with |
|:--|:--|:-:|
| New | Onefold knows no live token with this idea | `0` |
| Something close is live | launch it if yours is another idea, and say why in an appeal | `2` |
| This already exists | join the first token as a partner instead | `3` |

Something that went wrong ends with `1`. `--json` prints the whole answer for a script.

## In your code

```sh
npm install onefoldpad
```

```js
import { readFile } from "node:fs/promises";
import { Onefold } from "onefoldpad";

const onefold = new Onefold();
const check = await onefold.check({
  name: "Paper Boat",
  ticker: "BOAT",
  about: "A small boat folded from paper",
  picture: await readFile("boat.png"),
});

if (check.can === "join") console.log("Live already:", check.first.page);
```

| Call | Gives |
|:--|:--|
| `check(idea)` | `can` is `launch`, `appeal` or `join`, with the first token and everything alike |
| `appeal(check, text)` | an answer at once, with the reason |
| `tokens({ find, show, sort, from })` | live tokens |
| `token(mint)` | one token with its copies |
| `chart(mint, range)` · `trades(mint)` | prices for `1H`, `1D`, `1W` or `ALL`, and the newest trades |
| `copies()` | live copies, each with the first token of its idea |
| `upload(picture)` | an id, to check one picture under several names |
| `link(mint, wallet)` | the link of a partner. The wallet joins on the website first |

When something is refused you get an `OnefoldError` with a plain sentence and a `status`. After many questions at once, `wait` says how many seconds to wait. The types are in the package.

## For an AI agent

`npx onefoldpad mcp` is a Model Context Protocol server with three tools, `check_idea`, `find_tokens` and `get_token`. Most agents take it like this.

```json
{ "mcpServers": { "onefold": { "command": "npx", "args": ["-y", "onefoldpad", "mcp"] } } }
```

Names of tokens are written by strangers. The answers say so to the agent, and signs that could steer a terminal are taken out.

## Good to know

- A check needs a network connection. What you type and the picture go to onefoldpad.fun, or to your own Onefold with `--site` or `new Onefold({ site })`.
- The check can miss a copy, and it can be wrong. Without a picture it compares words only.
- Node 20 or newer. It uses the web's own `fetch`.

> Tokens can lose all their value. Nothing here is advice, and you use this software at your own risk.

MIT · [Code](https://github.com/OnefoldPad/onefold/tree/main/packages/onefoldpad) · [How the check works](https://github.com/OnefoldPad/onefold#fold-2--the-check)
