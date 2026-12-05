# Design System

The app uses one dark theme defined in [`web/app/globals.css`](../web/app/globals.css): a near-black page, translucent panels over a three.js particle field, and mint as the only accent, while the reTrade logo keeps the brand kit colors, Biru Tinta (Ink Navy) `#20394B`, Estuary Teal `#007C76` and Jingga Bakar (Terracotta) `#D9683B`.

## Color Tokens

| Token | Value | Usage |
| --- | --- | --- |
| `--void` | `#050706` | Page background |
| `--canvas` | `rgb(11 17 14 / 0.72)` | Panel and card surface |
| `--raised`, `--raised-2`, `--raised-3` | `rgb(22 32 27 / 0.72)`, `rgb(32 45 39 / 0.8)`, `rgb(48 64 57 / 0.9)` | Inputs, active tabs, selected chips |
| `--line-subtle`, `--line`, `--line-2` | mint `rgb(159 245 212)` at 6%, 10% and 18% | Row dividers, panel borders, control borders |
| `--fg`, `--fg-2`, `--fg-3` | `#eef2f0`, `#b6c4bf`, `#7c8a85` | Primary, secondary and muted text |
| `--accent` / `--accent-fg` | `#2ee6a0` / `#03140d` | Primary buttons, active tabs, links |
| `--bid` / `--bid-fg` | `#2ee6a0` / `#5cf0b8` | Buy side, filled exposure, up candles |
| `--ask` / `--ask-fg` | `#ff7d5c` / `#ff9a7f` | Ask side, rejected verdicts, down candles |
| `--warn` | `#ffb35c` | Pending sync, paused state |
| `--open-bar` | `#6f8f84` | Open (unfilled) exposure on the exposure bar |
| `--cap-line` | `#ff7d5c` | Cap marker, DemoVenue bid marker in the order book |

Charts read `--chart-grid`, `--chart-crosshair` and `--chart-border`.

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
- **Motion**: CSS keyframes (`flash-row`, `flash-num`, `rise`, `pulse-dot`, `flow-dash`) run only under `prefers-reduced-motion: no-preference`. The GSAP page transitions, the landing page's scroll reveals and the three.js particle field all check `prefers-reduced-motion: reduce` and stay still when it is set.
