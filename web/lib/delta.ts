/**
 * Concentrated-liquidity Uniswap v4 Delta Neutral math.
 * Computes exact base-asset inventory (spot delta), quote USDC inventory,
 * offsetting perpetual short hedge size, impermanent loss vs delta neutral PnL,
 * and "Every Second Counts" unhedged drift across latency tiers.
 */

export type DeltaPositionInput = {
  /** Live mark price of the base asset in USD */
  markPrice: number;
  /** Total LP capital deployed in USD */
  capitalUsd: number;
  /** Symmetric range half-width percentage (e.g. 10 = +/-10% around entry) */
  rangePct: number;
  /** Simulated price shock percentage from entry (-20 to +20) */
  shockPct: number;
  /** Uniswap v4 pool fee tier in bps (e.g. 5 = 0.05%, 30 = 0.30%) */
  feeTierBps: number;
  /** Annualized perp funding yield in % (positive = shorts receive funding) */
  fundingAprPct: number;
  /** Rebalance trigger: |net delta| in % of the LP's max base inventory (the vault's drift band). Default 1. */
  driftBandPct?: number;
};

export type DeltaSnapshot = {
  entryPrice: number;
  shockedPrice: number;
  lowerPrice: number;
  upperPrice: number;
  /** Liquidity parameter L = capital / (2 * sqrt(P0) - sqrt(Pa) - P0 / sqrt(Pb)) */
  liquidityL: number;
  /** Spot base units at entry (P0) */
  entrySpotQty: number;
  /** Spot base units at shocked price P */
  currentSpotQty: number;
  /** Quote USDC held by LP at shocked price P */
  currentQuoteUsd: number;
  /** Base token share of LP value (%) */
  baseSharePct: number;
  /** Base inventory at or below the lower bound (the vault's liquidityUnits) */
  maxBaseQty: number;
  /** Short hedge opened at entry: equal to the LP's base inventory, so net delta starts at 0 */
  entryHedgeQty: number;
  /** Required short perp contracts to bring Net Delta -> 0 */
  targetShortHedgeQty: number;
  /** Unhedged LP value at shocked price */
  lpValueUsd: number;
  /** Unhedged IL % relative to 50/50 HODL */
  ilPct: number;
  /** Net delta after the shock, before any rebalance: LP delta - entry hedge */
  deltaDriftQty: number;
  /** |drift| in basis points of maxBaseQty (what the vault compares to its band) */
  driftBps: number;
  /** The drift reached the band: the vault resizes the short */
  needsRebalance: boolean;
  /** Short hedge after the vault reacts: target if the band was crossed, else unchanged */
  hedgeAfterQty: number;
  /** Hedge trade: > 0 sells more perp (short grows), < 0 buys back (short shrinks) */
  hedgeTradeQty: number;
  /** Net delta after the vault reacts: 0 if rebalanced, else the in-band residual */
  netDeltaAfterQty: number;
  /** LP value change from entry to the shocked price (what an unhedged LP gains or loses) */
  lpPnlUsd: number;
  /** P&L of the entry short over the same move: -entryHedge * (P - P0) */
  hedgePnlUsd: number;
  /** LP + hedge: what is left is the gamma (curvature) cost, which LP fees must pay for */
  hedgedPnlUsd: number;
  /** Dollar directional exposure unhedged if rebalance is delayed */
  driftNotionalUsd: number;
  /** Estimated gross LP fee APR % (scaled by concentration multiplier) */
  lpFeeAprPct: number;
  /** Combined net Delta Neutral APY % */
  netApyPct: number;
  inRange: boolean;
};

/** Exact Uniswap v3/v4 concentrated liquidity base inventory x(P) for liquidity L in [Pa, Pb]. */
export function concentratedBaseQty(L: number, pa: number, pb: number, p: number): number {
  if (p <= pa) {
    return L * (1 / Math.sqrt(pa) - 1 / Math.sqrt(pb));
  }
  if (p >= pb) {
    return 0;
  }
  return L * (1 / Math.sqrt(p) - 1 / Math.sqrt(pb));
}

/** Exact Uniswap v3/v4 concentrated liquidity quote inventory y(P) for liquidity L in [Pa, Pb]. */
export function concentratedQuoteUsd(L: number, pa: number, pb: number, p: number): number {
  if (p <= pa) return 0;
  if (p >= pb) {
    return L * (Math.sqrt(pb) - Math.sqrt(pa));
  }
  return L * (Math.sqrt(p) - Math.sqrt(pa));
}

export function computeDeltaSnapshot(input: DeltaPositionInput): DeltaSnapshot {
  const entryPrice = Math.max(1, input.markPrice);
  const capitalUsd = Math.max(100, input.capitalUsd);
  const r = Math.min(0.45, Math.max(0.02, input.rangePct / 100));
  const lowerPrice = entryPrice * (1 - r);
  const upperPrice = entryPrice * (1 + r);
  const shockedPrice = Math.max(0.01, entryPrice * (1 + input.shockPct / 100));

  const sq0 = Math.sqrt(entryPrice);
  const sqA = Math.sqrt(lowerPrice);
  const sqB = Math.sqrt(upperPrice);

  // At P0: V0 = L * ((sq0 - sqA) + P0 * (1/sq0 - 1/sqB))
  const unitValueAtEntry = sq0 - sqA + entryPrice * (1 / sq0 - 1 / sqB);
  const liquidityL = unitValueAtEntry > 0 ? capitalUsd / unitValueAtEntry : 0;

  const entrySpotQty = concentratedBaseQty(liquidityL, lowerPrice, upperPrice, entryPrice);
  const entryQuoteUsd = concentratedQuoteUsd(liquidityL, lowerPrice, upperPrice, entryPrice);
  const currentSpotQty = concentratedBaseQty(liquidityL, lowerPrice, upperPrice, shockedPrice);
  const currentQuoteUsd = concentratedQuoteUsd(liquidityL, lowerPrice, upperPrice, shockedPrice);

  const lpValueUsd = currentSpotQty * shockedPrice + currentQuoteUsd;
  const hodlValueUsd = entrySpotQty * shockedPrice + entryQuoteUsd;
  const ilPct = hodlValueUsd > 0 ? ((lpValueUsd - hodlValueUsd) / hodlValueUsd) * 100 : 0;

  const baseValueUsd = currentSpotQty * shockedPrice;
  const baseSharePct = lpValueUsd > 0 ? (baseValueUsd / lpValueUsd) * 100 : 0;

  // Before rebalance, hedge is still at entrySpotQty. Drift = currentSpotQty - entrySpotQty.
  const deltaDriftQty = currentSpotQty - entrySpotQty;
  const driftNotionalUsd = Math.abs(deltaDriftQty) * shockedPrice;

  // Hedge leg, same rules as DeltaNeutralVault: short = LP delta at entry; after the move the
  // short is resized to the new LP delta only if |net| crossed the band (in bps of max inventory).
  const maxBaseQty = concentratedBaseQty(liquidityL, lowerPrice, upperPrice, lowerPrice);
  const entryHedgeQty = entrySpotQty;
  const driftBps = maxBaseQty > 0 ? (Math.abs(deltaDriftQty) / maxBaseQty) * 10_000 : 0;
  const needsRebalance = driftBps >= (input.driftBandPct ?? 1) * 100;
  const hedgeAfterQty = needsRebalance ? currentSpotQty : entryHedgeQty;
  const lpPnlUsd = lpValueUsd - capitalUsd;
  const hedgePnlUsd = -entryHedgeQty * (shockedPrice - entryPrice);

  // Concentration multiplier relative to full-range (~1 / (1 - sqrt(Pa/Pb)))
  const concMult = Math.min(18, 1 / Math.max(0.05, 1 - Math.sqrt(lowerPrice / upperPrice)));
  const basePoolApr = input.feeTierBps >= 30 ? 4.8 : input.feeTierBps >= 5 ? 3.2 : 1.9;
  const lpFeeAprPct = Number((basePoolApr * Math.pow(concMult, 0.72)).toFixed(1));
  // Funding accrues on the short's notional, which is the base share of the LP at entry.
  const hedgeNotionalShare = (entryHedgeQty * entryPrice) / capitalUsd;
  const netApyPct = Number((lpFeeAprPct + input.fundingAprPct * hedgeNotionalShare).toFixed(1));

  return {
    entryPrice,
    shockedPrice,
    lowerPrice,
    upperPrice,
    liquidityL,
    entrySpotQty,
    currentSpotQty,
    currentQuoteUsd,
    baseSharePct,
    maxBaseQty,
    entryHedgeQty,
    targetShortHedgeQty: currentSpotQty,
    lpValueUsd,
    ilPct,
    deltaDriftQty,
    driftBps,
    needsRebalance,
    hedgeAfterQty,
    hedgeTradeQty: hedgeAfterQty - entryHedgeQty,
    netDeltaAfterQty: currentSpotQty - hedgeAfterQty,
    lpPnlUsd,
    hedgePnlUsd,
    hedgedPnlUsd: lpPnlUsd + hedgePnlUsd,
    driftNotionalUsd,
    lpFeeAprPct,
    netApyPct,
    inRange: shockedPrice > lowerPrice && shockedPrice < upperPrice,
  };
}

/** Generates price curve points across [lowerPrice * 0.94, upperPrice * 1.06] for charting Spot LP Delta vs Rebalanced Hedge. */
export function buildDeltaCurve(input: DeltaPositionInput, steps = 40) {
  const snap = computeDeltaSnapshot(input);
  // Always include the shocked price, even when the shock lands outside a narrow range.
  const minP = Math.min(snap.lowerPrice * 0.94, snap.shockedPrice * 0.97);
  const maxP = Math.max(snap.upperPrice * 1.06, snap.shockedPrice * 1.03);
  const pts: {
    price: number;
    spotDelta: number;
    staticHedge: number;
    reactiveNetDelta: number;
    unhedgedDrift: number;
  }[] = [];

  for (let i = 0; i <= steps; i++) {
    const p = minP + ((maxP - minP) * i) / steps;
    const spot = concentratedBaseQty(snap.liquidityL, snap.lowerPrice, snap.upperPrice, p);
    pts.push({
      price: p,
      spotDelta: spot,
      staticHedge: snap.entrySpotQty,
      reactiveNetDelta: 0,
      unhedgedDrift: spot - snap.entrySpotQty,
    });
  }
  return { snap, pts };
}

/**
 * Estimates expected adverse exposure / slippage cost ($) during a rebalance delay
 * under a fast market move (volatility %/min, delay in seconds, unhedged notional $).
 */
export function estimateLatencyDriftUsd(driftNotionalUsd: number, delaySec: number, volPctPerMin = 1.2): number {
  // Price continues moving proportional to sqrt(time) in a diffusive/flash move
  const moveFraction = (volPctPerMin / 100) * Math.sqrt(delaySec / 60);
  return driftNotionalUsd * moveFraction;
}
