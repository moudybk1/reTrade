# User Flows

**reTrade** puts trading, cross-chain risk governance and audit in one terminal (`/trade`, with the landing page at `/`). Next to it sit a Uniswap v4 delta neutral simulator (`/delta`), cap governance (`/limit`), the Reactive proof ledger (`/loop`) and the guard decision history (`/history`).

## Flow Overview

| ID | Flow | Actor | Surface |
| --- | --- | --- | --- |
| F1 | Switch Perpetual Market | Trader | Market dropdown in the top Instrument Bar |
| F2 | Publish / Update Max Long Cap | Trader (Base Sepolia) | Terminal order panel → **Risk Cap** (or `/limit`) |
| F3 | Place Bot Buy Order (Accept / Trim / Reject) | Operator / Owner (Unichain Sepolia) | Terminal order panel → **Bot Order** |
| F4 | Simulate Fill or Cancel on Live Bids | Trader / Taker (Unichain Sepolia) | Terminal orders drawer → **Open Orders** |
| F5 | Lower Cap Below Exposure (Auto-Cancel) | Trader → Reactive → Guard | Terminal order panel → **Risk Cap** |
| F6 | Audit 3-Hop Cross-Chain Proofs & Latency | Anyone / Judge | Terminal **Cross Chain Proofs** tab or `/loop` |

## Detailed Flows

### F1: Switch Perpetual Market
- Click the market selector (`BTC-PERP`, `ETH-PERP`, `SOL-PERP`) in the sticky instrument bar. Its dropdown lists each market's max cap and room left.
- The terminal switches the chart, the order book, the mark price (copied into `Limit Price`), the Shared Exposure Guard card, the open orders and the guard decisions to that market.

### F2: Set the Max Long Cap (Base → Unichain)
1. Click **Set Cap on Base** in the workflow bar or open the **Risk Cap** tab of the order panel.
2. Enter a target cap, drag the slider or pick a preset.
3. Review the impact notice (e.g., room added or excess open bids that will be auto-cancelled) and the dashed preview line on the Exposure Bar.
4. Click **Publish BTC Cap on Base** (the wallet switches to Base Sepolia `84532` if needed).
5. Watch the 3-hop stepper move from `Base Origin` to `Reactive Relay` to the Unichain callback (~2 s).

### F3: Place Bot Buy Order (Unichain Sepolia)
1. Open the **Bot Order** tab and pick a strategy (`MM`, `TWAP` or `Agentic`), or click one of the bot rows in the Shared Exposure Guard card.
2. Set `Limit Price` (it follows the mark price, or click a row in the **Order Book**) and `Order Size` (presets 10, 25, 50, 100).
3. Check the verdict preview (`Full Accept`, `Auto Trim` or `Cap Full · Will Reject`) before signing.
4. Submit `placeBid` on Unichain Sepolia (`1301`). Toast confirms the exact accepted or trimmed quantity.

### F4: Fill or Cancel Live Orders
1. Open the **Open Orders** tab at the bottom of the terminal (if the current market has `0` open bids, 1-click buttons offer to jump straight to another market with live bids).
2. Click **Fill 50%**, **Fill All**, **Cancel** (guard-side instant release), or **Venue Cancel** (exchange-side cancel triggering Reactive `onCancel`).
3. Pending orders lock briefly with a `Syncing fill…` / `Syncing cancel…` badge to prevent double-submission during the ~2 s Reactive callback window.

### F5 & F6: Audit & Verification
- Click any row in **Guard Decisions** to expand the exact block snapshot (`Cap`, `Filled`, `Open`, `Room Before`, `Requested`, `Accepted`).
- Visit `/loop` (`Reactive Proof`) to inspect every 3-hop `Origin → Reactive Lasna → Unichain Callback` transaction pair, median/p95/max latency histograms, and explorer links for all four contracts.
