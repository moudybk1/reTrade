# UI & UX Architecture

The **reTrade** web interface follows a modern perpetual trading terminal architecture designed for immediate comprehension without multi-page hopping.

## Information Architecture

The landing page lives at `/`. Primary navigation: Terminal (`/trade`), Delta (`/delta`), Risk Cap (`/limit`), Proof (`/loop`) and History (`/history`). Switching between `BTC-PERP`, `ETH-PERP` and `SOL-PERP` (with each market's cap and room) is the market dropdown in the instrument bar. The old `/markets` overview redirects to `/trade`. Legacy deep links `/limit` (under Terminal) and `/history` (under Reactive Proof) remain active as aliases.

1. **Terminal (`/trade`)**: two columns, trading on the left and risk controls on the right:
   - **Sticky Top Header**: `reTrade Guard` brand mark, 5 navigation tabs, live Testnet/indexer status pill, and wallet menu.
   - **Sticky Market Instrument Bar**: Vector-logo market selector (`BTC-PERP`, `ETH-PERP`, `SOL-PERP`), live Mark Price & % change, `Max Cap | Filled | Open Bids | Room Left | Used %`, and live Reactive sync badge.
   - **Interactive 3-Step Quick Guide** (dismissible): Clickable cards for `1. Set Max Cap (Base)`, `2. Place Bot Order (Unichain)`, and `3. Fill or Cancel Live Bids`.
   - **Left Main Column**:
     - *Shared Exposure Guard Hero Card*: Displays `Filled + Open Bids <= Max Cap`, prominent `Available Room`, interactive `ExposureBar`, and clickable 3-bot allocation cards (`Market Maker`, `TWAP`, `Agentic`).
     - *Interactive Chart & Depth Deck*: Tabbed TradingView **Price Chart** (Hyperliquid reference candles, labelled offchain, + volume + dashed DemoVenue open-bid price lines), **Market Depth** (Hyperliquid reference L2 bids/asks, labelled offchain, with click-to-snap price), and **Exposure History** (stepped onchain exposure vs cap).
     - *Orders & Audit Drawer*: 5 tabs: `Open Orders`, `Order History`, `Guard Decisions` (filterable with expandable math snapshots), `Cross-Chain Proofs`, and `Cap History`.
   - **Right Sticky Action Rail (`372px`)**:
     - Segmented mode switcher: **Place Order (Unichain)** | **Set Max Cap (Base)**.
     - Plain-English helper copy, unit-badged inputs (`USD` / `QTY`), quick presets (`25%`, `50%`, `100%`, `Test Trim`), color-coded **Pre-Trade Guard Verdict** preview card, live 3-hop `LoopStepper`, and owner `Pause/Resume` & `Enforce` controls.
2. **Delta Neutral (`/delta`)**: Uniswap v4 delta-neutral simulator with the vault's rules (LP delta curve, perp short opened at LP delta, swap shock resized only past the drift band, hedged vs unhedged P&L), plus the live `DeltaNeutralVault` position and its `DeltaRebalanced` feed on Unichain Sepolia.
3. **Reactive Proof (`/loop`)**: Cross-chain verification dashboard featuring median/p95/max path latency cards (`limit`, `fill`, `cancel`), interactive latency bar chart, filterable 3-hop transaction proof table, and copyable deployed contract addresses with block explorer links.

## UX Principles

1. **Clarity before density**: The shared exposure invariant and 3-step workflow sit front and center above the chart so first-time users understand the product in seconds.
2. **Explicit cross-chain state**: Sync status (`Active · 2 s sync`, `Syncing across chains`, `No cap set`) and 3-hop hashes are always visible without guessing.
3. **Zero silent failures**: Pre-trade guard verdicts preview exact accept/trim/reject outcomes before signing, and wallet cancellations and RPC errors always show a toast.
4. **Responsive mobile support**: Desktop uses a two column layout with a sticky order ticket. Below 1024 px the page links move into a menu button in the top bar and the columns stack.
