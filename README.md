# BetOnMe

BetOnMe is a classroom prototype on Arbitrum Sepolia. A participant stakes the Gold Goal test token, sets a goal and two deadlines, and appoints a referee and a beneficiary. A successful verdict returns the stake to the participant. A failed verdict sends it to the beneficiary. Once the review deadline expires, anyone can trigger a refund to the participant.

## Try the demo

1. Connect a MetaMask wallet funded with Arbitrum Sepolia test ETH.
2. Open **Make a new commitment** and claim 1,000 GOLDGOAL if this wallet has never claimed its allocation.
3. Create a commitment and share the commitment ID, goal, and success criteria with the referee.
4. Have the referee connect the designated wallet and open **I'm a referee**. During the review window, the referee submits the verdict and pays test ETH gas.
5. Open **Dashboard** to see commitments and referee assignments. Use the Arbiscan links to check creation and settlement transactions.

Goal text stays in the browser where it was entered. The chain records its digest and the commitment terms. The classroom beneficiary is a test wallet.

- [Main BetOnMe escrow](https://sepolia.arbiscan.io/address/0xE19f6c5a0024B167E00A7e426b7af2eEDAc08cDD)
- [Gold Goal token](https://sepolia.arbiscan.io/address/0x3d8C53E8E13B964adf3C19720373378e68F73A94)

## Development

Run `npm ci`, then `npm run build` to compile the contracts and refresh the browser artifacts. Run `npm test` for the local contract tests, or `npm run dev` for the web app at `http://127.0.0.1:8786/`.

Vercel serves the checked-in `dist/` directory. Commit refreshed artifacts when changing the Solidity sources. `Arbiscan-Standard-Input.json` is the compiler input for verifying the deployed contracts' source.

The repository also includes the local gas sponsorship experiment. The deployed classroom app uses the original escrow and does not run the relay.
