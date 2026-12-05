# User Flows

**reTrade** consolidates trading execution, cross-chain risk governance, and audit verification into one unified terminal (`/trade`; `/` is the landing page), supported by a Uniswap v4 delta-neutral simulator (`/delta`), a multi-market overview (`/markets`) and a Reactive proof ledger (`/loop`). `/limit` and `/history` are legacy aliases that highlight the Terminal and Reactive Proof tabs.

## Flow Overview

| ID | Flow | Actor | Surface |
| --- | --- | --- | --- |
| F1 | Switch Perpetual Market | Trader | Market dropdown in the top Instrument Bar |
| F2 | Publish / Update Max Long Cap | Trader (Base Sepolia) | Terminal Right Panel → **Set Max Cap** (or `/limit`) |
| F3 | Place Bot Buy Order (Accept / Trim / Reject) | Operator / Owner (Unichain Sepolia) | Terminal Right Panel → **Place Order** |
| F4 | Simulate Fill or Cancel on Live Bids | Trader / Taker (Unichain Sepolia) | Terminal Bottom Drawer → **Open Orders** |
| F5 | Lower Cap Below Exposure (Auto-Cancel) | Trader → Reactive → Guard | Terminal Right Panel → **Set Max Cap** |
| F6 | Audit 3-Hop Cross-Chain Proofs & Latency | Anyone / Judge | Terminal **Cross-Chain Proofs** tab or `/loop` |

## Detailed Flows

### F1 — Switch Perpetual Market
- Click the asset selector (`BTC-PERP`, `ETH-PERP`, `SOL-PERP`) in the sticky Market Instrument Bar; its dropdown lists each market's max cap and room left.
- The terminal updates the vector asset logo, live TradingView candlestick chart, live L2 market depth, live mark price (auto-filled into `Limit Price`), Shared Exposure Guard bar, open orders, and guard decisions for that market.

### F2 — Publish / Update Max Long Cap (Base Sepolia → Unichain Sepolia)
1. Click Step 1 (**Set Max Cap**) in the guide bar or switch the right rail to **Set Max Cap**.
2. Enter a target cap, drag the slider, or pick a preset (`0`, `Filled`, `−20`, `+20`, `+50`).
3. Review the impact notice (e.g., room added or excess open bids that will be auto-cancelled) and the dashed preview line on the Exposure Bar.
4. Click **Publish Cap on Base** (prompts chain switch to Base Sepolia `84532` if needed).
5. Watch the live 3-hop **Cross-Chain Sync Status** stepper advance from `Base Origin` → `Reactive Relay` → `Unichain Applied` (~2 s).

### F3 — Place Bot Buy Order (Unichain Sepolia)
1. Switch the right rail to **Place Order** and pick a strategy (`MM`, `TWAP`, or `Agentic`), or click one of the 3 bot cards inside the Shared Exposure Guard hero panel.
2. Adjust `Limit Price` (auto-synced to live mark price, or click any row in **Market Depth**) and `Order Size` (`25%`, `50%`, `100%`, or `Test Trim`).
3. Inspect the color-coded **Pre-Trade Guard Verdict** (`Will Accept Full`, `Will Auto-Trim`, or `Will Reject`) before signing.
4. Submit `placeBid` on Unichain Sepolia (`1301`). Toast confirms the exact accepted or trimmed quantity.

### F4 — Fill or Cancel Live Orders
1. Open the **Open Orders** tab at the bottom of the terminal (if the current market has `0` open bids, 1-click buttons offer to jump straight to another market with live bids).
2. Click **Fill 50%**, **Fill All**, **Cancel** (guard-side instant release), or **Venue Cancel** (exchange-side cancel triggering Reactive `onCancel`).
3. Pending orders lock briefly with a `Syncing fill…` / `Syncing cancel…` badge to prevent double-submission during the ~2 s Reactive callback window.

### F5 & F6 — Audit & Verification
- Click any row in **Guard Decisions** to expand the exact block snapshot (`Cap`, `Filled`, `Open`, `Room Before`, `Requested`, `Accepted`).
- Visit `/loop` (`Reactive Proof`) to inspect every 3-hop `Origin → Reactive Lasna → Unichain Callback` transaction pair, median/p95/max latency histograms, and explorer links for all four contracts.
