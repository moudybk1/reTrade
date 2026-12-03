# Design System

**reTrade** uses a custom **Obsidian & Electric Mint** dark trading terminal palette defined in [`web/app/globals.css`](../web/app/globals.css), paired with tabular numeric typography and inline vector asset logos.

## Color Tokens

| Token | Hex / Value | Usage |
| --- | --- | --- |
| `--void` | `#07080a` | Deep carbon outer canvas and header backdrop |
| `--canvas` | `#0d0f13` | Primary panel / card surface |
| `--raised` | `#14171f` | Inputs, secondary buttons, nested chips |
| `--raised-2` | `#1c212c` | Active tab pills, hover surfaces |
| `--line` | `rgb(255 255 255 / 0.08)` | Primary hairline borders |
| `--line-2` | `rgb(255 255 255 / 0.15)` | Interactive control borders & elevated overlays |
| `--fg` | `#f4f6fa` | Primary text and key numeric figures |
| `--fg-2` | `#a0a8b8` | Secondary labels and table text |
| `--fg-3` | `#6c7587` | Muted metadata, column headers, timestamps |
| `--accent` | `#2dd4bf` | Electric Mint — brand accent, active tabs, open bids, cap controls |
| `--accent-fg` | `#041614` | High-contrast dark ink on Electric Mint buttons |
| `--bid` / `--bid-fg` | `#10b981` / `#34d399` | Trading Emerald — Buy/Long CTA, filled exposure, healthy status, up candles |
| `--ask` / `--ask-fg` | `#f43f5e` / `#fb7185` | Crisp Rose — Ask depth, rejected verdicts, destructive actions, down candles |
| `--warn` | `#f59e0b` | Amber — Pending cross-chain sync, paused state, zero room left |

## Typography

Loaded via `next/font/google` in [`web/app/layout.tsx`](../web/app/layout.tsx):

- **UI Sans (`--font-text`)**: `Host Grotesk` — headings, labels, navigation, body copy.
- **Numeric Figures (`--font-numbers`, `.num`)**: `Public Sans` with `font-variant-numeric: tabular-nums` — prices, contract sizes, exposure counts, latencies, timestamps.
- **Monospace (`--font-figures`)**: `Geist Mono` — transaction hashes, wallet addresses, contract addresses.

## Component Primitives

- **Modular Cards**: `rounded-[10px] border border-line bg-canvas` with `12px–16px` outer spacing on `--void`.
- **Vector Asset Logos (`AssetBadge`)**: Inline crisp SVGs in [`web/components/market.tsx`](../web/components/market.tsx) for Bitcoin (`#F7931A`), Ethereum (`#627EEA`), and Solana (`#9945FF → #14F195`) — zero external CDN dependency.
- **Data Visualization**: TradingView `lightweight-charts` v5 (`CandlestickSeries`, `HistogramSeries`, `AreaSeries`, `LineSeries`) themed directly to `#0d0f13` with Electric Mint crosshairs.
- **Motion**: Subtle number-change highlight (`flash-num`), toast entrance (`rise`), and live syncing pulse (`live-dot`), all wrapped in `prefers-reduced-motion: no-preference`.
