// Registers an LP position on DeltaNeutralVault (owner only) and opens its matching short.
// The range is centred on the watched pool's current price, read from its latest Swap; the size
// uses the same concentrated-liquidity math as web/lib/delta.ts, so the vault and the page agree.
//
//   npm run delta:configure -- --market ETH-PERP --capital 100000 --range 10 --band 1
import { parseArgs } from 'node:util';
import { formatUnits, parseAbiItem, parseUnits } from 'viem';
import { deltaVaultAbi, demoPoolAbi } from '../../shared/abi.ts';
import { MARKETS, deployments, publicClient, walletClient } from '../../shared/config.ts';

const { values } = parseArgs({
  options: {
    market: { type: 'string', default: 'ETH-PERP' },
    capital: { type: 'string', default: '100000' }, // USD
    range: { type: 'string', default: '10' }, // +/- % around the current price
    band: { type: 'string', default: '1' }, // drift band, % of max base inventory
    'base-decimals': { type: 'string', default: '18' }, // token0 (ETH)
    'quote-decimals': { type: 'string', default: '6' }, // token1 (USDC)
    lookback: { type: 'string', default: '20000' }, // blocks to search for the latest Swap
  },
});

const d = deployments();
if (!d.delta) throw new Error('No delta pair in the deployments file. Run: npm run deploy -- --delta-only');
const market = MARKETS.find((m) => m.symbol === values.market);
if (!market) throw new Error(`Unknown market ${values.market}. One of: ${MARKETS.map((m) => m.symbol).join(', ')}`);
const baseDec = Number(values['base-decimals']);
const quoteDec = Number(values['quote-decimals']);

const uni = publicClient('unichain');
const swapEvent = parseAbiItem(
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
);
const head = await uni.getBlockNumber();
const stop = head - BigInt(values.lookback);
let last: { sqrtPriceX96: bigint; tick: number } | undefined;
if (d.delta.demoPool) {
  // The demo pool may not have swapped yet: read its price straight from the PoolManager.
  const sqrtPriceX96 = await uni.readContract({ address: d.delta.demoPool.address, abi: demoPoolAbi, functionName: 'currentSqrtPriceX96' });
  last = { sqrtPriceX96, tick: Math.floor(Math.log((Number(sqrtPriceX96) / 2 ** 96) ** 2) / Math.log(1.0001)) };
}
for (let to = head; !last && to > stop; to -= 500n) {
  const logs = await uni.getLogs({
    address: d.delta.poolManager,
    event: swapEvent,
    args: { id: d.delta.poolId },
    fromBlock: to - 499n > 0n ? to - 499n : 0n,
    toBlock: to,
  });
  const l = logs.at(-1);
  if (l) last = { sqrtPriceX96: l.args.sqrtPriceX96!, tick: l.args.tick! };
}
if (!last) throw new Error(`No Swap on pool ${d.delta.poolId} in the last ${values.lookback} blocks; raise --lookback.`);

// sqrtPriceX96 is the raw token1/token0 price; USD per base = raw * 10^(baseDec - quoteDec).
const rawPrice = (Number(last.sqrtPriceX96) / 2 ** 96) ** 2;
const usdPrice = rawPrice * 10 ** (baseDec - quoteDec);
// Position worth `capital` at P in [Pa, Pb]: V = L((sqrtP - sqrtPa) + P(1/sqrtP - 1/sqrtPb)).
const r = Number(values.range) / 100;
const lowerPrice = usdPrice * (1 - r);
const upperPrice = usdPrice * (1 + r);
const L = Number(values.capital) / (Math.sqrt(usdPrice) - Math.sqrt(lowerPrice) + usdPrice * (1 / Math.sqrt(usdPrice) - 1 / Math.sqrt(upperPrice)));
const snap = {
  lowerPrice,
  upperPrice,
  entrySpotQty: L * (1 / Math.sqrt(usdPrice) - 1 / Math.sqrt(upperPrice)),
  maxBaseQty: L * (1 / Math.sqrt(lowerPrice) - 1 / Math.sqrt(upperPrice)),
};
const toSqrtX96 = (usd: number) => BigInt(Math.floor(Math.sqrt(usd * 10 ** (quoteDec - baseDec)) * 2 ** 96));
const liquidityUnits = parseUnits(snap.maxBaseQty.toFixed(Math.min(12, baseDec)), baseDec);

console.log(
  `${market.symbol}: pool price $${usdPrice.toFixed(2)} (tick ${last.tick}), range $${snap.lowerPrice.toFixed(2)} - $${snap.upperPrice.toFixed(2)}, ` +
    `LP ${snap.entrySpotQty.toFixed(4)} base now, ${snap.maxBaseQty.toFixed(4)} max, band ${values.band}%`,
);
const hash = await walletClient('unichain', 'deployer').writeContract({
  address: d.delta.vault.address,
  abi: deltaVaultAbi,
  functionName: 'configurePool',
  args: [
    market.id,
    d.delta.poolId,
    liquidityUnits,
    toSqrtX96(snap.lowerPrice),
    toSqrtX96(snap.upperPrice),
    last.sqrtPriceX96,
    last.tick,
    Math.round(Number(values.band) * 100),
  ],
});
const receipt = await uni.waitForTransactionReceipt({ hash });
if (receipt.status !== 'success') throw new Error(`configurePool reverted: ${hash}`);
const [net, driftBps] = await uni.readContract({
  address: d.delta.vault.address,
  abi: deltaVaultAbi,
  functionName: 'netDeltaOf',
  args: [market.id],
});
console.log(`configured in ${hash}: net delta ${formatUnits(net, baseDec)}, drift ${driftBps} bps`);
