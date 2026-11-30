// Demo taker. Fills one order, or with --auto keeps filling random open guard bids.
//
//   npm run taker -- --order 3 --qty 20
//   npm run taker -- --auto
import { parseArgs } from 'node:util';
import { venueAbi } from '../shared/abi.ts';
import { deployments, sleep, walletClient } from '../shared/config.ts';
import { fill, uni } from './guard.ts';

const { values } = parseArgs({ options: { order: { type: 'string' }, qty: { type: 'string' }, auto: { type: 'boolean' } } });
const { venue, guard } = deployments().contracts;

if (values.auto) {
  const taker = walletClient('unichain', 'taker');
  for (;;) {
    const next = await uni.readContract({ address: venue.address, abi: venueAbi, functionName: 'nextOrderId' });
    // ponytail: scans the last 20 orders each round; use the indexer's /orders?status=live if the book grows
    for (let id = next - 1n; id > 0n && id >= next - 20n; id--) {
      const [maker, , , qty, filled, open] = await uni.readContract({
        address: venue.address,
        abi: venueAbi,
        functionName: 'orders',
        args: [id],
      });
      if (!open || maker.toLowerCase() !== guard.address.toLowerCase() || Math.random() < 0.5) continue;
      const take = BigInt(Math.ceil(Math.random() * Number(qty - filled)));
      const hash = await taker.writeContract({ address: venue.address, abi: venueAbi, functionName: 'fill', args: [id, take] });
      await uni.waitForTransactionReceipt({ hash });
      console.log(`filled ${take} of order #${id}  ${hash}`);
    }
    await sleep(4000);
  }
} else {
  if (!values.order || !values.qty) throw new Error('Usage: npm run taker -- --order <id> --qty <n>   (or --auto)');
  const loop = await fill(BigInt(values.order), BigInt(values.qty));
  console.log(`origin ${loop.originTx}\nreactive ${loop.reactiveTx}\ncallback ${loop.callbackTx}\nabout ${loop.latencySec} s`);
}
