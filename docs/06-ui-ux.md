# UI & UX Architecture

The web app is a perpetuals-style trading terminal with the risk controls on the same screen as the chart, so a visitor can run the whole cross-chain flow from `/trade`.

## Information Architecture

Visitors arrive on the landing page `/` at retradex.xyz, and the app at app.retradex.xyz has five pages in its top bar: Terminal (`/trade`), Delta (`/delta`), Risk Cap (`/limit`), Proof (`/loop`) and History (`/history`). The market dropdown in the instrument bar switches between `BTC-PERP`, `ETH-PERP` and `SOL-PERP` and shows each market's cap and room, and the old `/markets` URL redirects to `/trade`.

1. **Terminal (`/trade`)**, with trading on the left and the order panel on the right:
   - **Top bar**: the reTrade mark, the five page links, the network status and the wallet button.
   - **Instrument bar** (sticky): market selector, mark price with its 24 h change, `Max Cap | Filled | Open Bids | Available Capacity | Cap Load`, and the Reactive sync badge.
   - **Workflow bar** (dismissible): `Set Cap on Base`, `Send Bot Order`, `Simulate Fill / Cancel`.
   - **Shared Exposure Guard card**: `filled + open <= cap`, the available room, the exposure bar and one row per bot (`Market Maker`, `TWAP`, `Agentic AI`).
   - **Chart deck**: `Price Chart` (Hyperliquid reference candles, labelled offchain, with the DemoVenue bids drawn as dashed lines), `Exposure Curve` and `Depth Matrix`, next to an `Order Book` / `Bot Split` panel.
   - **Orders drawer** with six tabs: `Open Orders`, `Guard Decisions`, `Order History`, `Cross Chain Proofs`, `Cap History` and `Smart Money` (Nansen).
   - **Order panel** with three tabs: `Bot Order` (Unichain), `Delta Hedge` (Uniswap v4) and `Risk Cap` (Base). The bot order tab has size presets (10, 25, 50, 100 qty) and previews the guard's verdict before you sign (`Full Accept`, `Auto Trim`, `Cap Full · Will Reject`).
2. **Delta (`/delta`)**: a Uniswap v4 delta neutral simulator that follows the vault's rules (LP delta curve, perp short opened at LP delta, swap shock resized only past the drift band, hedged against unhedged P&L), next to the live `DeltaNeutralVault` position and its `DeltaRebalanced` feed. It opens on the market where the vault holds a position.
3. **Risk Cap (`/limit`)**: cap governance with presets, the 3-hop propagation stepper and the cap history.
4. **Proof (`/loop`)**: latency cards for the limit, fill and cancel paths, the risk window comparison, a latency histogram, the 3-hop transaction ledger and the deployed addresses.
5. **History (`/history`)**: every guard decision, filterable by type and strategy, with the cap, filled and open math at that block.

## UX Principles

1. **The rule comes first.** The shared exposure card and the workflow bar sit above the chart, so a first-time visitor sees `filled + open <= cap` before the market data.
2. **Cross-chain state stays visible.** The sync badge (`Enforced · ~2s`, syncing, no cap set) and the 3-hop hashes are always on screen.
3. **No silent failures.** The order panel previews accept, trim or reject before signing, and wallet rejections and RPC errors show a toast.
4. **Mobile.** Below 1024 px the page links move into a menu and the columns stack. Wide tables scroll sideways, and the price chart drops the bid titles so the candles stay readable.
