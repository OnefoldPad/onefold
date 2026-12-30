<p align="center"><img src="docs/img/home.webp" alt="Onefold on a computer and a phone. One idea, one token." width="100%"></p>

**Onefold is a launchpad on Solana where every idea launches once.** Before a launch it looks for the same idea among the live tokens it knows. If nobody had it, you launch. If somebody did, you join the first token with a link of your own and earn on the trades you bring.

<table><tr>
<td><b>Fold 1</b><br><a href="#fold-1--one-idea-one-token">The idea</a></td>
<td><b>Fold 2</b><br><a href="#fold-2--the-check">The check</a></td>
<td><b>Fold 3</b><br><a href="#fold-3--the-launch">The launch</a></td>
<td><b>Fold 4</b><br><a href="#fold-4--after-the-launch">After the launch</a></td>
<td><b>Fold 5</b><br><a href="#fold-5--under-the-paper">Under the paper</a></td>
<td><b>Fold 6</b><br><a href="#fold-6--run-it-yourself">Run it yourself</a></td>
<td><b>Fold 7</b><br><a href="#fold-7--try-to-tear-it">Try to tear it</a></td>
</tr></table>

> [!NOTE]
> Onefold lives at **[onefoldpad.fun](https://onefoldpad.fun)**. The program is on Solana and launching is open. The token of the launchpad is $ONEFOLD, [`5GStATMtqqLpyHTQXYoMAD84hwXnnkD9HdsFvvkVpump`](https://pump.fun/coin/5GStATMtqqLpyHTQXYoMAD84hwXnnkD9HdsFvvkVpump).

## Fold 1 · One idea, one token

When a token does well, copies of it show up within minutes. Buyers and trading spread over near twins, and all of them get weaker. Onefold gives the second person something better to do than launch a twin.

![Three copies of one idea fold into the first token, and the people who had them become its partners](docs/img/fold.svg)

The first token is the oldest **live** one on Solana, wherever it was launched. A token that was launched here cannot push an older one aside. The ten rules are written in plain English in **[docs/rules.md](docs/rules.md)**, and their numbers sit in one file, [`config/rules.json`](config/rules.json), which the program, the engine and the website all read.

## Fold 2 · The check

![The check compares name, ticker, picture and meaning with live tokens and gives one of four answers](docs/img/check.svg)

<img src="docs/img/exists.webp" alt="The launch page of Onefold after the check found the same idea" width="100%">

<details><summary><b>How two names become the same name</b></summary>

&nbsp;

Case, spaces, accents, invisible signs and letters from other alphabets that look alike are folded away. So are doubled and swapped letters, digits used as letters, and added words. Every line below is a case from [`tests/words.test.ts`](tests/words.test.ts).

| Typed | Compared with | Answer |
|:--|:--|:--|
| `K1ngf1sher` | Kingfisher | the same |
| `Kingfihser` | Kingfisher | the same |
| `Kingfisher CTO` | Kingfisher | the same |
| `L4mplight` | Lamplight | the same |
| `Baby Kingfisher` | Kingfisher | near |
| `Kingston` | Kingfisher | different |
| `Moon Dog` | Moon Cat | different |
| `Lemon` | Melon | different |

</details>

<details><summary><b>How two pictures become the same picture</b></summary>

&nbsp;

A small vision model (DINOv2) finds the pictures worth a closer look. Then one is laid over the other, moved, zoomed, turned and mirrored, until it fits or does not. The models run inside the engine on an ordinary processor, and [`tests/pairs.test.ts`](tests/pairs.test.ts) measures both directions: changed pictures have to be found again, and different ones may never be called the same.

Pictures that are stretched or covered with large words are still often missed.

</details>

<details><summary><b>When the check is wrong</b></summary>

&nbsp;

You say in your own words what your idea is. A second and stricter comparison reads it and answers at once, with the reason. It can turn "may exist" into a launch. It cannot do that for the same picture, or for the same name and ticker together. A token launched after an appeal shows the similar one on its page.

</details>

**From anywhere.** The same check runs in a terminal, in your own code and as a tool for an AI agent. [How to use it](packages/onefoldpad/README.md).

```sh
npx onefoldpad check "Paper Boat" BOAT
```

## Fold 3 · The launch

![A launch is one transaction with one signature: check result, launch and first buy](docs/img/signature.svg)

The engine signs what it checked, and Solana's own signature program verifies that signature inside the same transaction. A result fits one wallet, one mint, one name, one ticker and one picture, so it is of no use to anybody else.

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant W as Website
    participant E as Engine
    participant S as Program on Solana
    You->>W: name, ticker, picture, one sentence
    W->>E: is this a new idea?
    E-->>W: new, with a signed result for ten minutes
    W->>W: builds the transaction and tries it out
    W-->>You: what leaves your wallet, what comes in, the total fee
    You->>S: one signature
    S->>S: verifies the result, registers the idea, opens the curve, first buy
    S-->>You: a live token
```

Once the curve is full, trading moves to a full Meteora pool by itself. What the curve did not sell is burned, and the settings of the token are locked from its first second.

## Fold 4 · After the launch

<img src="docs/img/token.webp" alt="The page of a token with its chart, trades and the button to buy" width="100%">

**Partners.** Anybody can join a token and get a link. When others trade through it, the program writes down the earnings in the same transaction as the trade, and only the partner's wallet can take them out. It works for live tokens from other launchpads too. Your own trades earn nothing.

**New leads.** A token is not stuck with somebody who left.

![Quiet for 14 days, an application, a vote of 3 days, 2 open days, then the program hands over. The old lead can stop it with one tap](docs/img/lead.svg)

**Bringing copies home.** Whoever holds a copy can swap it into the first token, alone in one transaction or as a group. In a group everybody gets the same price, the lowest price is fixed when the group opens, and until it runs you can take your tokens back at any time.

**Names stay honest.** A lead can change name and picture. The new one goes through the check again, and the old one stays on the page with its dates.

## Fold 5 · Under the paper

![Your browser builds, the engine checks, the program on Solana keeps the rules](docs/img/parts.svg)

| Where | What | Written in |
|:--|:--|:--|
| [`programs/onefold`](programs/onefold/src) | the Solana program: ideas, leads, votes, partners, groups | Rust, Anchor |
| [`engine`](engine) | index of live tokens, the check, market data, alerts, web server | TypeScript on Node, SQLite |
| [`keeper`](keeper) | brings in the launchpad's own earnings, buys and burns $ONEFOLD | TypeScript on Node |
| [`lib`](lib) | the language of the program: addresses, instructions, prices, signatures | TypeScript |
| [`packages/onefoldpad`](packages/onefoldpad) | the check for a terminal, your code or an AI agent, on npm | TypeScript, no other package |
| [`web`](web) | the website, installable on a phone | HTML, CSS, TypeScript, no framework |
| [`config`](config) | every number of the rules, and where the program lives | JSON |

<details><summary><b>All instructions of the program</b></summary>

&nbsp;

| For | Instructions |
|:--|:--|
| Ideas | `launch` `rename` |
| Trading | `trade` `join` `link_fee` `sweep` |
| Earnings | `collect_curve` `collect_surplus` `collect_full` `take_lead` `take_partner` `take_link` `take_project` `burn_rest` |
| Leads | `still_here` `apply` `vote` `take_back` `count` `hand_over` `close_application` |
| Groups | `open_group` `join_group` `leave_group` `start_run` `finish_run` `close_group` |
| Settings | `setup` `change_settings` `accept_admin` |

</details>

> [!IMPORTANT]
> There is no instruction with which the project could move, stop or redirect anybody's tokens or earnings. The admin can change four things: the address of the treasury, the key that signs checks, the curve for new tokens, and who the next admin is. A test goes through every instruction and fails when a new one appears.

## Fold 6 · Run it yourself

You need Node 24.

```sh
npm ci
npm run models      # four model files, each compared with its hash
npm run web         # builds the website
npm run engine      # http://localhost:3700
```

The engine now shows live tokens and checks ideas. Launching stays closed until it knows a network.

<details><summary><b>Settings</b></summary>

&nbsp;

| Setting | What it is |
|:--|:--|
| `RPC_URL`, `RPC_PER_SECOND` | a Solana node and how many questions a second it allows. The public one is fine to look around, not for a busy day |
| `BACKUP_RPC_URL` | asked for a single call when the first one does not answer |
| `FIRST_WALLETS` | wallets that can launch before everybody can, with commas between them. Without it, launching is open |
| `CHECK_SIGNING_SECRET` | signs check results and can never move money. `node scripts/new-signer.ts` makes one |
| `SITE_URL` | where people find the website. `npm run web` reads it too |
| `DATA_DIR`, `MODELS_DIR`, `PORT` | where data and models live, and the port |
| `PROXIES` | how many proxies stand in front of the engine |
| `HIDDEN` | `1` asks search engines to stay away while a website is not open yet |

</details>

<details><summary><b>A network of your own</b></summary>

&nbsp;

You also need Rust and the Solana tools.

```sh
cp config/shares.example.json config/shares.json  # then set how a fee is shared
scripts/build.sh                                  # builds the program
solana program deploy target/programs/onefold.so  # with your own program key
node scripts/open-network.ts                      # says what it will do and what it costs; --send does it
```

</details>

<details><summary><b>A server</b></summary>

&nbsp;

```sh
docker build -t onefold --build-arg SITE_URL=https://your.site .
docker run -p 3700:3700 -e SITE_URL=https://your.site -v onefold:/data onefold
```

Everything the engine knows is one SQLite file in `/data`.

</details>

<details><summary><b>The keeper</b></summary>

&nbsp;

What the launchpad itself earns goes to one address. The [keeper](keeper) looks after it: it brings the earnings in, buys $ONEFOLD with them and burns what it bought, by itself, every hour. It also burns what a curve did not sell.

```sh
docker run -e RPC_URL=... -e EARNINGS_KEY=... onefold node keeper/main.ts
```

It is a program of its own because it holds a key, and the website holds none that can move money. The key reaches Onefold's own earnings and nothing else. The keeper remembers nothing: each round starts from what the chain says, so a crash cannot lose or double anything. It tries every transaction out first and signs a swap only when it would do exactly what was promised.

</details>

## Fold 7 · Try to tear it

122 tests run in memory against the real Meteora programs. These are some of the ways we tried to break Onefold.

| Somebody tries to | What happens | Test |
|:--|:--|:--|
| use the check result of another person | it fits one wallet and one mint | [`launch.stolen-check`](tests/launch.test.ts) |
| change the name after the check | the signature no longer fits | [`launch.swapped-name`](tests/launch.test.ts) |
| launch the same idea in the same moment | the second launch fails | [`launch.race`](tests/launch.test.ts) |
| trade in a circle with twelve wallets | the ring ends with less than it started | [`partner.wash-many-wallets`](tests/partner.test.ts) |
| pass a sale off as a fee | it does not count | [`partner.sale-into-vault`](tests/partner.test.ts) |
| vote twice with the same tokens | they rest in the program | [`vote.same-tokens-twice`](tests/lead.test.ts) |
| vote with tokens borrowed for a second | no votes are left behind | [`vote.flash`](tests/lead.test.ts) |
| push the price down before a group swaps | the group waits | [`group.sandwich`](tests/safety.test.ts) |
| run off with the copies of a group | they cannot leave without the finish in the same transaction | [`group.no-finish`](tests/group.test.ts) |
| put a script into a token's name | it is shown as letters on every page | [`browser.hostile-names`](tests/browser.test.ts) |
| lead the engine into its own network with a picture link | the address is refused | [`net`](tests/safety.test.ts) |
| answer the keeper with a swap that takes more than it should | nothing is signed | [`keeper`](tests/keeper.test.ts) |
| use up the engine alone | the others take turns | [`engine.flood`](tests/safety.test.ts) |
| cut off every source and the node | the pages stay up and say what is missing | [`cut`](tests/safety.test.ts) |

```sh
scripts/build.sh && scripts/fetch-programs.sh   # our program, and copies of the real ones it builds on
npm test
scripts/proofs-on-validator.sh                  # the core promises on a local Solana validator
```

**A busy hour in 40 seconds.** 40 launches, 600 readers, 12 buyers and 300 open pages, against an index of 1,668 real tokens, while one visitor asks without end. Everybody except that visitor is served. From picture to live token takes 5 seconds in the middle and 10 at worst.

## What it cannot do

Onefold can refuse a second launch on Onefold. It cannot stop a copy from being launched somewhere else. It shows that copy beside the first token and gives its holders a way there. The check can miss a copy, and it can be wrong. No outside company has reviewed the program.

> [!WARNING]
> Tokens can lose all their value. Nothing here is advice, and you use this software at your own risk.

---

Found a hole? [SECURITY.md](SECURITY.md) &nbsp;·&nbsp; Want to help? [CONTRIBUTING.md](CONTRIBUTING.md) &nbsp;·&nbsp; [@OnefoldPad](https://x.com/OnefoldPad) on X

MIT. Fonts: Gabarito and Figtree, SIL Open Font License. Models: Apache 2.0, listed in [`config/models.json`](config/models.json).
