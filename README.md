# Plumb

An optimistic oracle for yes/no questions in which the markets pay for their own security.

Live: https://plumb-oracle.vercel.app, running against the Base Sepolia test network. Press "Try a demo wallet" at the top right to bet, stake and vote with test tokens. Nothing needs installing.

"Plumb" is a working name. It is easy to change: the name appears in `web/src/components` and in the token contract.

## The problem

UMA settles event markets for Polymarket. A disputed answer is decided by a vote of staked UMA tokens, and an answer wins with more than 65% of the staked weight. On 13 October 2026 all staked UMA was worth about $7.9M, so 65% of it was about $5.1M, while the largest sampled Polymarket market held $34.2M. The vote that decides the market was worth less than the market.

It stays that way because the stakers are not paid by the people they protect. Polymarket pays a $5 to $20 reward per question, and it goes to whoever proposes the answer. Stakers are paid in newly issued tokens. More money in the markets does not make the stake more valuable, so it does not make the vote more expensive to buy.

## What Plumb changes

Voting is UMA's, on purpose: commit and reveal, a 65% supermajority, a 0.1% penalty on wrong and absent votes. Three rules change how the vote is paid for.

1. **A market pays for the money it holds.** The fee is charged on the pot for as long as it is held and paid in dollars to the stakers. No tokens are issued to pay them.
2. **A market cannot outgrow the vote.** A market may hold at most the cost of a winning vote divided by a safety multiple (1.5 here). A bet that would break the cap is refused.
3. **The fee rises as the cap gets close.** About 1% a year for a small market, 10% at 80% of the cap, 50% at the cap. Higher fees draw in stake, which raises the cap and brings the rate back down.

Two smaller changes: the bond for proposing or disputing an answer is 0.5% of the money the answer decides instead of a flat amount, and the half of a losing bond that UMA sends to its Store is paid to the stakers.

## What it does not solve

- **The cap is per market.** Someone who has bought a winning vote can use it on several disputed markets at once, and their total is not capped.
- **The cap follows the token price.** Here the price is set by hand by the owner of `TokenPriceFeed`. A production version would need a price that cannot be pushed around, and would still shrink the cap when the price falls.
- **A platform still has to choose this oracle.** The fee is paid by bettors and not out of the platform's revenue, but that alone does not win adoption.
- **The cost of a vote is a benchmark.** It is 65% of the staked value at the quoted price, not the price of a real attack.
- **The fee comes out of the whole pot**, so a late bettor shares the cost of the time earlier money spent in the market.
- **The penalty is charged to everyone staked when the vote is counted**, including a staker who joined after the vote began.
- UMA's first design also charged contracts in proportion to the money at risk and bought back tokens with the proceeds. Why that was dropped is an open question this project has not answered.

## Layout

```
contracts/   Solidity, Hardhat, tests, deploy and seed scripts
web/         Next.js app: dashboard, market pages, staking, calculator
analysis/    The three rules applied to Polymarket's real open interest
```

| Contract | What it does |
|---|---|
| `SecurityModel` | The three rules as arithmetic: cost of a vote, cap, fee curve |
| `Court` | Staking, commit-reveal voting, penalties, fee distribution |
| `Oracle` | Propose, dispute, settle; bonds scaled to the money at stake |
| `Markets` | Demo yes/no pool markets that enforce the cap and pay the fee |
| `PlumbToken`, `TestUSD`, `TokenPriceFeed` | The staked token, a test stablecoin, and the token's price |

## What it would cost on real markets

`analysis/fees_on_polymarket.py` applies the cap and the fee curve to a snapshot of Polymarket's open interest taken on 5 December 2026 (\$319M across its open markets) and solves for the stake the fees would support.

```bash
python3 analysis/fees_on_polymarket.py
```

| Return stakers ask | Stake supported | Cap per market | Fees per year | Average rate |
|---|---|---|---|---|
| 10% | $64.6M | $28.0M | $7.2M | 2.3% |
| 15% | $53.5M | $23.2M | $8.9M | 2.8% |
| 20% | $50.2M | $21.8M | $11.2M | 3.5% |

For scale, all staked UMA was worth \$3.4M that day. The table holds open interest fixed, which a fee would not, and it covers each market against an attack on that market alone. Covering all open interest at once would take \$737M of stake.

## Deployed on Base Sepolia

Chain ID 84532, deployed 2026-12-04 with the two-minute demo clocks.

| Contract | Address |
|---|---|
| `Markets` | [`0x1E2E11786B99A381DC7656ecEa241B083a5862e9`](https://sepolia.basescan.org/address/0x1E2E11786B99A381DC7656ecEa241B083a5862e9) |
| `Oracle` | [`0xb93186f26c3832235E4f3e99b185a987b55F7dC6`](https://sepolia.basescan.org/address/0xb93186f26c3832235E4f3e99b185a987b55F7dC6) |
| `Court` | [`0xe962dB9EC1D9EB0CA35D882d38ECcFA613d988a7`](https://sepolia.basescan.org/address/0xe962dB9EC1D9EB0CA35D882d38ECcFA613d988a7) |
| `SecurityModel` | [`0xAE6C6a630d1aCEeD2759Bd52A3eBd9d29a004D3C`](https://sepolia.basescan.org/address/0xAE6C6a630d1aCEeD2759Bd52A3eBd9d29a004D3C) |
| `PlumbToken` | [`0x9f5f1f1819cf4DB17B934b74814f2A10424B2Bd6`](https://sepolia.basescan.org/address/0x9f5f1f1819cf4DB17B934b74814f2A10424B2Bd6) |
| `TestUSD` | [`0x1300f9b8C01453c21cbD59F2Da187D3Fa05EEfAB`](https://sepolia.basescan.org/address/0x1300f9b8C01453c21cbD59F2Da187D3Fa05EEfAB) |
| `TokenPriceFeed` | [`0x21576851Ed660b0D7ddAc46c64d8C5FfC3a83ec5`](https://sepolia.basescan.org/address/0x21576851Ed660b0D7ddAc46c64d8C5FfC3a83ec5) |

## Run it locally

Needs Node 20 or later.

```bash
cd contracts && npm install && npx hardhat test
```

Start a local chain in one terminal:

```bash
cd contracts && npx hardhat node
```

Deploy and seed it in another:

```bash
cd contracts && npm run deploy:local && npm run seed:local
```

Start the app:

```bash
cd web && npm install && npm run dev
```

Open http://localhost:3000. On the local chain the app signs with Hardhat's published test accounts, so you can switch between a bettor, a proposer, a disputer and three stakers from the menu at the top right, and move the chain's clock forward with the buttons under it. Restarting the chain resets everything; deploy and seed again.

A full dispute, start to finish: open "Will the Lakers win tonight's game?", move the clock past the close, ask the oracle, propose an answer as Pat, dispute it as Drew, vote as Alice and Bob, move the clock two minutes, reveal both votes, move it two minutes again, and count the votes.

## Deploy to a public test network

1. Copy `contracts/.env.example` to `contracts/.env` and put the private key of a throwaway wallet in it. The wallet needs a little test ETH (Base Sepolia) or test POL (Polygon Amoy) from a faucet. Never use a wallet that holds real funds.
2. Deploy and seed:

```bash
cd contracts && npx hardhat run scripts/deploy.ts --network baseSepolia
```

```bash
cd contracts && npx hardhat run scripts/seed-testnet.ts --network baseSepolia
```

The deploy script writes the addresses to `contracts/deployments/` and `web/src/chain/deployments/`. Commit both.

3. On Vercel, import the repository and set the root directory to `web`, or run `npx vercel deploy --prod` from `web/`. `web/vercel.json` tells Vercel the app is Next.js. A production build uses the public test deployment recorded in `web/src/chain/deployments/` by default. Set `NEXT_PUBLIC_CHAIN_ID` only to pick between several, and `NEXT_PUBLIC_RPC_URL` to use your own endpoint.

4. For demo wallets, make a second throwaway wallet, send it a little test ETH, and set its private key as `FAUCET_PRIVATE_KEY` in the Vercel project (and in `web/.env.local` to try it locally). It only ever holds test ETH. Without it the site still works for visitors who connect their own wallet.

### How a visitor signs on a public network

- **Demo wallet.** The app makes a key in the visitor's browser and keeps it in local storage. The `/api/gas` route sends it enough test ETH for a session of transactions, and the app then mints it 10,000 test dollars and claims 1,000 PLMB. This is for test tokens only: a key in local storage is not how real funds should be held.
- **Their own wallet.** "Connect wallet" appears when the browser has one. The visitor needs their own Base Sepolia ETH for gas.

What a visitor cannot do alone on the hosted site is decide a disputed answer. All but a sliver of the stake belongs to the deploy wallet, a vote needs more than 65% of the stake, and so a dispute that the deploy wallet does not vote in ends void after three rounds and refunds everyone. The local chain, with its three stakers and its clock buttons, is the place to show a dispute from start to finish.

The gas route limits how often one caller can ask, but the limit is kept in memory and is a courtesy. The real ceiling is the test ETH in the gas wallet; when it runs out, demo wallets stop working until it is refilled.

`PLUMB_CLOCKS=realistic` before the deploy command uses UMA's clocks (two hours to dispute, a day each to commit and reveal, seven days to leave) instead of two-minute ones.
