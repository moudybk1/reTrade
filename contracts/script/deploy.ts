// Deploys the four contracts in the order from docs/01-build-spec.md and writes
// deployments.json. Same code path for the testnets and for local anvil (LOCAL=1).
//
//   npm run build:contracts && npm run deploy
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { getContractAddress, keccak256, parseEther, toHex } from 'viem';
import type { Abi, Address, Hex } from 'viem';
import {
  DEPLOYMENTS_PATH,
  LOCAL,
  ROOT,
  account,
  publicClient,
  walletClient,
} from '../../shared/config.ts';
import type { ChainKey, Deployed, Deployments } from '../../shared/config.ts';

const SYSTEM: Address = '0x8888888888888888888888888888888888888888';
/** Reactive callback proxy on Unichain Sepolia (dev.reactive.network/origins-and-destinations). */
const UNICHAIN_SEPOLIA_PROXY: Address = '0x775c9B990ADe401060B78D0e98684eEf8d2466C1';
/** Official Uniswap v4 PoolManager on Unichain Sepolia (docs.uniswap.org). */
const UNICHAIN_SEPOLIA_POOL_MANAGER: Address = '0x00b036b58a818b1bc34d502d3fe730db729e62ac';

function artifact(name: string): { abi: Abi; bytecode: Hex; runtime: Hex } {
  const path = `${ROOT}contracts/out/${name}.sol/${name}.json`;
  if (!existsSync(path)) throw new Error(`${path} not found. Run \`npm run build:contracts\` first.`);
  const j = JSON.parse(readFileSync(path, 'utf8'));
  return { abi: j.abi, bytecode: j.bytecode.object, runtime: j.deployedBytecode.object };
}

async function create(chain: ChainKey, name: string, args: unknown[], value = 0n): Promise<Deployed> {
  const { abi, bytecode } = artifact(name);
  const client = publicClient(chain);
  const fees = await client.estimateFeesPerGas();
  // Lasna rejects EIP-1559 txs with maxPriorityFeePerGas = 0 (minimum tip cap is 1 wei).
  const tip = fees.maxPriorityFeePerGas && fees.maxPriorityFeePerGas > 0n ? fees.maxPriorityFeePerGas : 1_000_000_000n;
  const maxFee = fees.maxFeePerGas && fees.maxFeePerGas >= tip ? fees.maxFeePerGas : tip * 2n;
  const hash = await walletClient(chain, 'deployer').deployContract({
    abi,
    bytecode,
    args,
    value,
    ...(fees.maxFeePerGas !== undefined ? { maxPriorityFeePerGas: tip, maxFeePerGas: maxFee } : {}),
  });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`${name} deploy failed: ${hash}`);
  console.log(`${name.padEnd(17)} ${chain.padEnd(9)} ${receipt.contractAddress}  tx ${hash}`);
  return { chain, address: receipt.contractAddress, deployBlock: Number(receipt.blockNumber), deployTx: hash };
}

export async function deploy(): Promise<Deployments> {
  const deployer = account('deployer').address;
  const operator = account('operator').address;
  const trader = deployer; // one wallet is owner, trader and venue admin in the demo
  const guardFund = parseEther(process.env.GUARD_FUND_ETH ?? '0.02');
  const reactiveFund = parseEther(process.env.REACTIVE_FUND_REACT ?? '1');

  let callbackProxy = UNICHAIN_SEPOLIA_PROXY;
  if (LOCAL) {
    // MockSystem plays the system contract on "Lasna" and the callback proxy on "Unichain".
    await publicClient('lasna').request({
      method: 'anvil_setCode' as never,
      params: [SYSTEM, artifact('MockSystem').runtime] as never,
    });
    callbackProxy = (await create('unichain', 'MockSystem', [])).address;
  }

  // 1, 2
  const registry = await create('base', 'LimitRegistry', []);
  const venue = await create('unichain', 'DemoVenue', []);

  // 3. The guard needs the reactive address and the reactive needs the guard address,
  //    so predict the reactive address from the deployer's nonce on Lasna.
  const nonce = await publicClient('lasna').getTransactionCount({ address: deployer });
  const predicted = getContractAddress({ from: deployer, nonce: BigInt(nonce) });

  // 4, 5. No other deployer tx may land on Lasna in between.
  const guard = await create('unichain', 'ExposureGuard', [callbackProxy, predicted, venue.address, operator], guardFund);
  const reactive = await create(
    'lasna',
    'ExposureReactive',
    [BigInt(publicClient('base').chain.id), registry.address, BigInt(publicClient('unichain').chain.id), venue.address, guard.address, trader],
    reactiveFund,
  );
  if (reactive.address.toLowerCase() !== predicted.toLowerCase()) {
    throw new Error(
      `Reactive landed at ${reactive.address}, guard expects ${predicted}. Every callback will be rejected: redeploy.`,
    );
  }

  let deltaVault: Deployed | undefined;
  let deltaReactive: Deployed | undefined;
  if (process.argv.includes('--with-delta')) {
    const poolManager = (process.env.UNISWAP_V4_POOL_MANAGER as Address | undefined) ?? UNICHAIN_SEPOLIA_POOL_MANAGER;
    const watchedPoolId = (process.env.UNISWAP_V4_POOL_ID as Hex | undefined) ?? keccak256(toHex('UNI-V4-ETH-USDC-3000'));
    const nextNonce = await publicClient('lasna').getTransactionCount({ address: deployer });
    const predDelta = getContractAddress({ from: deployer, nonce: BigInt(nextNonce) });
    deltaVault = await create('unichain', 'DeltaNeutralVault', [callbackProxy, predDelta, guard.address], guardFund);
    deltaReactive = await create(
      'lasna',
      'UniswapDeltaReactive',
      [
        BigInt(publicClient('unichain').chain.id),
        poolManager,
        BigInt(publicClient('unichain').chain.id),
        deltaVault.address,
        watchedPoolId,
        25,
      ],
      reactiveFund,
    );
    if (deltaReactive.address.toLowerCase() !== predDelta.toLowerCase()) {
      throw new Error(`UniswapDeltaReactive landed at ${deltaReactive.address}, vault expects ${predDelta}.`);
    }
  }

  return {
    contracts: { registry, venue, guard, reactive },
    ...(deltaVault && deltaReactive ? { delta: { vault: deltaVault, reactive: deltaReactive } } : {}),
    trader,
    operator,
    callbackProxy,
    deployedAt: Date.now(),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (existsSync(DEPLOYMENTS_PATH) && !process.argv.includes('--force')) {
    throw new Error(`${DEPLOYMENTS_PATH} already exists. Pass --force to deploy a new set and overwrite it.`);
  }
  const d = await deploy();
  writeFileSync(DEPLOYMENTS_PATH, JSON.stringify(d, null, 2) + '\n');
  console.log(`\nWrote ${DEPLOYMENTS_PATH}. Smoke test: npm run demo`);
}
