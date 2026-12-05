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
import { demoPoolAbi } from '../../shared/abi.ts';

const SYSTEM: Address = '0x8888888888888888888888888888888888888888';
/** Reactive callback proxy on Unichain Sepolia (dev.reactive.network/origins-and-destinations). */
const UNICHAIN_SEPOLIA_PROXY: Address = '0x775c9B990ADe401060B78D0e98684eEf8d2466C1';
/** Official Uniswap v4 PoolManager on Unichain Sepolia (docs.uniswap.org). */
const UNICHAIN_SEPOLIA_POOL_MANAGER: Address = '0x00b036b58a818b1bc34d502d3fe730db729e62ac';
/** Circle USDC on Unichain Sepolia (6 decimals): currency1 of the demo ETH/USDC pool. */
const UNICHAIN_SEPOLIA_USDC: Address = '0x31d0220469e10c4e71834a79b1f276d740d3768f';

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

/** sqrtPriceX96 of a USD price for an ETH(18)/USDC(6) v4 pool. */
export const ethUsdcSqrtX96 = (usd: number) => BigInt(Math.floor(Math.sqrt(usd * 1e-12) * 2 ** 96));

/** Live ETH mid from Hyperliquid (DELTA_DEMO_PRICE overrides). */
export async function ethMark(): Promise<number> {
  if (process.env.DELTA_DEMO_PRICE) return Number(process.env.DELTA_DEMO_PRICE);
  const res = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'allMids' }),
  });
  const px = Number(((await res.json()) as Record<string, string>).ETH);
  if (!(px > 0)) throw new Error('Could not read the ETH price; set DELTA_DEMO_PRICE.');
  return px;
}

/**
 * Delta-neutral extension: DeltaNeutralVault (Unichain) + UniswapDeltaReactive (Lasna), which watches
 * PoolManager.Swap for one pool and calls the vault back. The pool is UNISWAP_V4_POOL_ID, or with
 * `--demo-pool` a liquidity-free ETH/USDC pool created by DemoPoolSwapper at the live ETH price, so
 * Reactive is billed only when that pool is moved (npm run delta:move).
 * Local anvil has no Uniswap v4, so there a mock PoolManager emits the same Swap event.
 */
export async function deployDelta(callbackProxy: Address): Promise<NonNullable<Deployments['delta']>> {
  const deployer = account('deployer').address;
  const vaultFund = parseEther(process.env.DELTA_VAULT_FUND_ETH ?? process.env.GUARD_FUND_ETH ?? '0.02');
  const reactiveFund = parseEther(process.env.DELTA_REACTIVE_FUND_REACT ?? process.env.REACTIVE_FUND_REACT ?? '1');
  const minTickDelta = Number(process.env.DELTA_MIN_TICK ?? 25);
  const poolManager = LOCAL
    ? (await create('unichain', 'MockUniswapV4PoolManager', [])).address
    : ((process.env.UNISWAP_V4_POOL_MANAGER as Address | undefined) ?? UNICHAIN_SEPOLIA_POOL_MANAGER);
  let poolId = (process.env.UNISWAP_V4_POOL_ID as Hex | undefined) ?? keccak256(toHex('UNI-V4-ETH-USDC-3000'));
  let demoPool: Deployed | undefined;
  if (process.argv.includes('--demo-pool')) {
    if (LOCAL) throw new Error('--demo-pool needs the real v4 PoolManager (testnet); local mode uses the mock.');
    const mark = await ethMark();
    // Native ETH / USDC; fee and tick spacing chosen so the pool id is new (initialize reverts on an existing pool).
    const zero = '0x0000000000000000000000000000000000000000';
    const key = { currency0: zero, currency1: UNICHAIN_SEPOLIA_USDC, fee: 4242, tickSpacing: 42, hooks: zero };
    demoPool = await create('unichain', 'DemoPoolSwapper', [poolManager, key, ethUsdcSqrtX96(mark)]);
    poolId = await publicClient('unichain').readContract({ address: demoPool.address, abi: demoPoolAbi, functionName: 'poolId' });
    console.log(`demo pool ${poolId} at $${mark}`);
  }

  // The vault needs the reactive address and the reactive needs the vault's: predict it from the
  // deployer's Lasna nonce. No other deployer tx may land on Lasna in between.
  const nonce = await publicClient('lasna').getTransactionCount({ address: deployer });
  const predicted = getContractAddress({ from: deployer, nonce: BigInt(nonce) });
  const vault = await create('unichain', 'DeltaNeutralVault', [callbackProxy, predicted], vaultFund);
  const uniId = BigInt(publicClient('unichain').chain.id);
  const reactive = await create(
    'lasna',
    'UniswapDeltaReactive',
    [uniId, poolManager, uniId, vault.address, poolId, minTickDelta],
    reactiveFund,
  );
  if (reactive.address.toLowerCase() !== predicted.toLowerCase()) {
    throw new Error(`UniswapDeltaReactive landed at ${reactive.address}, vault expects ${predicted}. Redeploy the delta pair.`);
  }
  return { vault, reactive, poolManager, poolId, ...(demoPool ? { demoPool } : {}) };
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

  const delta = process.argv.includes('--with-delta') ? await deployDelta(callbackProxy) : undefined;

  return {
    contracts: { registry, venue, guard, reactive },
    ...(delta ? { delta } : {}),
    trader,
    operator,
    callbackProxy,
    deployedAt: Date.now(),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--delta-only')) {
    // Adds the delta pair to the existing deployment: the guard, venue, registry and reactive stay.
    // deployedAt is kept on purpose, so the indexer does not wipe its database.
    if (!existsSync(DEPLOYMENTS_PATH)) throw new Error(`${DEPLOYMENTS_PATH} not found: deploy the core contracts first.`);
    const d: Deployments = JSON.parse(readFileSync(DEPLOYMENTS_PATH, 'utf8'));
    if (d.delta && !process.argv.includes('--force')) {
      throw new Error(`${DEPLOYMENTS_PATH} already has a delta pair. Pass --force to deploy a new one.`);
    }
    d.delta = await deployDelta(d.callbackProxy);
    writeFileSync(DEPLOYMENTS_PATH, JSON.stringify(d, null, 2) + '\n');
    console.log(`\nWrote delta to ${DEPLOYMENTS_PATH}. Next: npm run delta:configure -- --market ETH-PERP`);
  } else {
    if (existsSync(DEPLOYMENTS_PATH) && !process.argv.includes('--force')) {
      throw new Error(`${DEPLOYMENTS_PATH} already exists. Pass --force to deploy a new set and overwrite it.`);
    }
    const d = await deploy();
    writeFileSync(DEPLOYMENTS_PATH, JSON.stringify(d, null, 2) + '\n');
    console.log(`\nWrote ${DEPLOYMENTS_PATH}. Smoke test: npm run demo`);
  }
}
