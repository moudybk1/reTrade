// Local stand-in for the three networks: starts three anvil nodes with the real chain ids,
// deploys everything, then plays the Reactive network by relaying logs and callbacks.
// Nothing here is used on testnet; there the real network does this job.
//
//   npm run local          (leave running, then in another shell: LOCAL=1 npm run demo)
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { parseEventLogs } from 'viem';
import { deploy } from '../contracts/script/deploy.ts';
import { mockSystemAbi } from '../shared/abi.ts';
import { CHAINS, DEPLOYMENTS_PATH, LOCAL, publicClient, sleep, walletClient } from '../shared/config.ts';
import type { ChainKey } from '../shared/config.ts';

if (!LOCAL) throw new Error('Run with LOCAL=1 (npm run local).');
const SYSTEM = '0x8888888888888888888888888888888888888888';

const nodes = (Object.keys(CHAINS) as ChainKey[]).map((key) =>
  spawn('anvil', ['--port', String(CHAINS[key].localPort), '--chain-id', String(CHAINS[key].id), '--silent'], {
    stdio: 'inherit',
  }),
);
const stop = () => nodes.forEach((n) => n.kill());
process.on('exit', stop);
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

for (const key of Object.keys(CHAINS) as ChainKey[]) {
  for (let i = 0; ; i++) {
    try {
      await publicClient(key).getBlockNumber();
      break;
    } catch {
      if (i > 50) throw new Error(`anvil for ${key} did not start on port ${CHAINS[key].localPort}`);
      await sleep(100);
    }
  }
}

const d = await deploy();
writeFileSync(DEPLOYMENTS_PATH, JSON.stringify(d, null, 2) + '\n');
console.log(`\nLocal chains ready, wrote ${DEPLOYMENTS_PATH}. Relaying. Ctrl+C to stop.`);

const lasna = publicClient('lasna');
const uni = publicClient('unichain');
const lasnaRelay = walletClient('lasna', 'relay');
const uniRelay = walletClient('unichain', 'relay');
const origins: { chain: ChainKey; address: `0x${string}`; deployBlock: number; reactive: `0x${string}` }[] = [
  { ...d.contracts.registry, reactive: d.contracts.reactive.address },
  { ...d.contracts.venue, reactive: d.contracts.reactive.address },
  ...(d.delta ? [{ ...d.delta.vault, reactive: d.delta.reactive.address }] : []),
];
const next = origins.map((o) => BigInt(o.deployBlock));

for (;;) {
  for (const [i, origin] of origins.entries()) {
    const client = publicClient(origin.chain);
    const head = await client.getBlockNumber();
    if (head < next[i]) continue;
    const logs = await client.getLogs({ address: origin.address, fromBlock: next[i], toBlock: head });
    next[i] = head + 1n;

    for (const log of logs) {
      const topic = (n: number) => BigInt(log.topics[n] ?? 0);
      // Origin log -> react() on "Lasna"
      const hash = await lasnaRelay.writeContract({
        address: SYSTEM,
        abi: mockSystemAbi,
        functionName: 'deliver',
        args: [
          origin.reactive,
          {
            chainId: BigInt(client.chain.id),
            contractAddress: log.address,
            topic0: topic(0),
            topic1: topic(1),
            topic2: topic(2),
            topic3: topic(3),
            data: log.data,
            blockNumber: log.blockNumber,
            opCode: BigInt(0xa0 + log.topics.length),
            blockHash: BigInt(log.blockHash),
            txHash: BigInt(log.transactionHash),
            logIndex: BigInt(log.logIndex),
          },
        ],
      });
      const receipt = await lasna.waitForTransactionReceipt({ hash });

      // Callback request -> destination call through the "callback proxy" on "Unichain"
      for (const req of parseEventLogs({ abi: mockSystemAbi, logs: receipt.logs, eventName: 'CallbackRequested' })) {
        const cb = await uniRelay.writeContract({
          address: d.callbackProxy,
          abi: mockSystemAbi,
          functionName: 'deliverCallback',
          args: [req.args.sender, req.args.recipient, req.args.gasLimit, req.args.payload],
          gas: req.args.gasLimit + 200_000n,
        });
        await uni.waitForTransactionReceipt({ hash: cb });
      }
    }
  }
  await sleep(200);
}
