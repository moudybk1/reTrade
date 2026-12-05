# Design System

**reTrade** uses the **Estuary** palette defined in [`web/app/globals.css`](../web/app/globals.css): a light theme (default) and a dark "Dark Ink" theme, switched with `data-theme="light" | "dark"` on `<html>` and persisted in `localStorage` (`retrade-theme`). Brand colors: Biru Tinta (Ink Navy) `#20394B`, Estuary Teal `#007C76`, Jingga Bakar (Terracotta) `#D9683B`.

## Color Tokens

| Token | Light | Dark | Usage |
| --- | --- | --- | --- |
| `--void` | `#f7f4ee` | `#0a0a0b` | Outer canvas and header backdrop |
| `--canvas` | `#ffffff` | `#111112` | Panel / card surface |
| `--raised` | `#f0ece3` | `#18181a` | Inputs, secondary buttons, nested chips |
| `--raised-2` | `#e6e0d4` | `#212123` | Active tab pills, hover surfaces |
| `--raised-3` | `#d8d0c1` | `#2c2c2f` | Selected chips |
| `--line-subtle` | `rgb(32 57 75 / 0.075)` | `rgb(255 255 255 / 0.05)` | Row dividers |
| `--line` | `rgb(32 57 75 / 0.13)` | `rgb(255 255 255 / 0.085)` | Primary hairline borders |
| `--line-2` | `rgb(32 57 75 / 0.23)` | `rgb(255 255 255 / 0.15)` | Interactive control borders |
| `--fg` | `#20394b` | `#eceae5` | Primary text and key figures |
| `--fg-2` | `#4a6274` | `#b4b1ab` | Secondary labels and table text |
| `--fg-3` | `#718696` | `#8c8983` | Muted metadata, column headers, timestamps |
| `--accent` / `--accent-fg` | `#007c76` / `#ffffff` | `#14a69e` / `#041c1a` | Estuary Teal: brand accent, active tabs, primary buttons |
| `--bid` / `--bid-fg` | `#007c76` / `#006661` | `#0e968f` / `#3cd4cb` | Buy/long, filled exposure, up candles |
| `--ask` / `--ask-fg` | `#d9683b` / `#bf5228` | `#d9683b` / `#ef8a61` | Jingga Bakar: asks, rejected verdicts, down candles |
| `--warn` | `#d9683b` | `#e67d4c` | Pending sync, paused state, zero room |
| `--open-bar` | `#20394b` | `#8a96a0` | Open (unfilled) exposure bar |
| `--cap-line` | `#d9683b` | `#e67d4c` | Cap line, DemoVenue bid marker in the order book |

Charts read `--chart-grid`, `--chart-crosshair` and `--chart-border` per theme.

## Typography

Loaded with `next/font` in [`web/app/layout.tsx`](../web/app/layout.tsx):

- **Text (`--font-text`)**: `Inika` (local files in `web/app/fonts/`, 400/700). Body copy and labels. Medium and semibold weights render as the nearest available (400/700).
- **Display (`--font-display`)**: `Figtree` (400 to 700). Headings (`h1` to `h3`), `.display`, the page-transition title, and live numbers (`.num`, `tabular-nums`, so prices keep their width).
- **Buttons and navigation (`--font-button`)**: `Public Sans` (variable). `Button`, `ButtonLink`, the landing CTAs and the app header.
- **Figures (`--font-figures`, `font-mono`)**: `Be Vietnam Pro` (400/500). Eyebrow labels, transaction hashes, wallet and contract addresses. It is a proportional face.

## Component Primitives

- **Panels**: `panel` class: `bg-canvas`, `border-line`, `--shadow-panel`, on a `--void` page.
- **Vector Asset Logos (`AssetBadge`)**: Inline SVGs in [`web/components/market.tsx`](../web/components/market.tsx) for Bitcoin (`#F7931A`), Ethereum (`#627EEA`), and Solana (`#9945FF → #14F195`), no external CDN.
- **Data Visualization**: TradingView `lightweight-charts` v5, re-themed from the CSS tokens when the theme changes. Price and depth data are a Hyperliquid reference feed (offchain) and are labelled as such. DemoVenue bids (Unichain Sepolia) are drawn on top.
- **Motion**: `flash-row`, `flash-num`, `rise`, `pulse-dot`, `flow-dash`, all under `prefers-reduced-motion: no-preference`.
