# Contributing

Small and clear changes are the easiest to say yes to. For something larger, open an issue first and describe what a person on Onefold would notice.

## Before you send it

```sh
npm ci && npm run models
npm run types
npm run web
scripts/build.sh && scripts/fetch-programs.sh
npm test
```

## How we write here

- A rule of Onefold lives in `docs/rules.md` in plain English and its number in `config/rules.json`. Change both together, or neither.
- Every new instruction or door of the engine needs a test for the way it should work and one for the way somebody would abuse it. `admin.few-calls` fails on purpose when the program gets a new instruction.
- Words on the website are short and say what happens to your tokens.
- No framework in the website, and no new package without a reason in the pull request.

## A wrong answer of the check

Tell us both tokens, or both names and pictures, and what the answer should have been. Pairs of names go straight into `tests/words.test.ts`.
