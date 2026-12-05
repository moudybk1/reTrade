// Moves the demo Uniswap v4 pool (DemoPoolSwapper, owner only) and waits for the vault's reaction:
// one real PoolManager.Swap -> UniswapDeltaReactive on Lasna -> DeltaNeutralVault callback.
//
//   npm run delta:move -- --shock=-3        # move 3% down from the pool's current price (note the =)
//   npm run delta:move -- --price 1450      # move to a USD price
//   npm run delta:move -- --mark            # move to the live Hyperliquid ETH price
import { parseArgs } from 'node:util';
import { formatUnits, parseEventLogs } from 'viem';
import { deltaVaultAbi, demoPoolAbi } from '../../shared/abi.ts';
import { deployments, publicClient, sleep, walletClient } from '../../shared/config.ts';
import { ethMark, ethUsdcSqrtX96 } from './deploy.ts';

const { values } = parseArgs({
  options: { shock: { type: 'string' }, price: { type: 'string' }, mark: { type: 'boolean' }, timeout: { type: 'string', default: '60' } },
});
const d = deployments();
if (!d.delta?.demoPool) throw new Error('No demo pool in the deployments file. Run: npm run deploy -- --delta-only --demo-pool');
const { demoPool, vault } = d.delta;

const uni = publicClient('unichain');
const usd = (sqrt: bigint) => (Number(sqrt) / 2 ** 96) ** 2 * 1e12;
const current = await uni.readContract({ address: demoPool.address, abi: demoPoolAbi, functionName: 'currentSqrtPriceX96' });
const target = values.mark
  ? await ethMark()
  : values.price
    ? Number(values.price)
    : values.shock
      ? usd(current) * (1 + Number(values.shock) / 100)
      : NaN;
if (!(target > 0)) throw new Error('Pass --shock <pct>, --price <usd> or --mark.');

const from = await uni.getBlockNumber();
const sentAt = Date.now();
const hash = await walletClient('unichain', 'deployer').writeContract({
  address: demoPool.address,
  abi: demoPoolAbi,
  functionName: 'moveTo',
  args: [ethUsdcSqrtX96(target)],
});
const receipt = await uni.waitForTransactionReceipt({ hash });
if (receipt.status !== 'success') throw new Error(`moveTo reverted: ${hash}`);
console.log(`pool $${usd(current).toFixed(2)} -> $${target.toFixed(2)}  swap tx ${hash}`);

// The vault answers with DeltaRebalanced (band crossed) or SwapObservedWithinBand. A move under the
// reactive's minTickDelta gets no callback at all.
for (;;) {
  if (Date.now() - sentAt > Number(values.timeout) * 1000) {
    console.log('No vault callback yet: the move may be under minTickDelta, or check the reactive balance / debt.');
    break;
  }
  const logs = await uni.getLogs({ address: vault.address, fromBlock: from });
  const events = parseEventLogs({ abi: deltaVaultAbi, logs });
  const hit = events.find((e) => e.eventName === 'DeltaRebalanced');
  if (hit && hit.eventName === 'DeltaRebalanced') {
    const { prevHedge, newHedge, spotDelta } = hit.args;
    const side = newHedge > prevHedge ? 'sell' : 'buy back';
    console.log(
      `vault rebalanced in ${((Date.now() - sentAt) / 1000).toFixed(1)} s: LP ${formatUnits(spotDelta, 18)} ETH, ` +
        `short ${formatUnits(prevHedge, 18)} -> ${formatUnits(newHedge, 18)} (${side})  tx ${hit.transactionHash}`,
    );
    break;
  }
  const inBand = events.find((e) => e.eventName === 'SwapObservedWithinBand');
  if (inBand && inBand.eventName === 'SwapObservedWithinBand') {
    console.log(`vault saw the swap, drift ${inBand.args.driftBps} bps inside the band: no hedge trade  tx ${inBand.transactionHash}`);
    break;
  }
  await sleep(1000);
}
