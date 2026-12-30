# Security

## Report a problem

Open the **Security** tab of this repository and choose **Report a vulnerability**. The report stays private until there is a fix. Please leave the details out of public issues.

A good report says which part it is about (program, engine or website), what somebody could gain, and the steps or a test that shows it. `tests/stage.ts` gives you people, money and a clock in memory, so most attacks fit into a few lines. Please try them there and never on tokens or wallets of other people.

## What matters most

1. Taking tokens or earnings that belong to somebody else
2. Launching without a valid check result
3. Earning more as a partner than a trade paid
4. Moving the lead without a vote
5. Making a wallet sign something else than the page shows

## What we know

- The check can miss a copy or find one that is none. That is a wrong answer, not a hole, and an ordinary issue is the right place for it.
- The key that signs check results can let a copy pass if it is stolen. It cannot move money. The admin can replace it in one transaction.
- No outside company has reviewed the program.
