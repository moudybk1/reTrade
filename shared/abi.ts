import { parseAbi } from 'viem';

// Event signatures here are the cross-chain contract (docs/08-api.md). Do not change after deploy.

export const registryAbi = parseAbi([
  'function setLimit(bytes32 market, uint256 maxLong)',
  'function limits(address trader, bytes32 market) view returns (uint256 maxLong, uint256 nonce, uint256 updatedAt)',
  'event LimitSet(address indexed trader, bytes32 indexed market, uint256 maxLong, uint256 nonce, uint256 timestamp)',
]);

export const venueAbi = parseAbi([
  'function fill(uint256 orderId, uint256 qty) returns (uint256 filledTotal)',
  'function venueCancel(uint256 orderId)',
  'function nextOrderId() view returns (uint256)',
  'function orders(uint256) view returns (address maker, bytes32 market, uint256 price, uint256 qty, uint256 filled, bool open)',
  'event OrderPlaced(uint256 indexed orderId, address indexed maker, bytes32 indexed market, uint256 price, uint256 qty, uint256 timestamp)',
  'event OrderFilled(uint256 indexed orderId, address indexed maker, uint256 fillQty, uint256 filledTotal, uint256 timestamp)',
  'event OrderCancelled(uint256 indexed orderId, address indexed maker, uint256 filledTotal, uint256 timestamp)',
]);

export const guardAbi = parseAbi([
  'function placeBid(bytes32 market, uint8 strategy, uint256 price, uint256 qty) returns (uint256 orderId, uint256 accepted)',
  'function cancelBid(uint256 orderId)',
  'function enforce(bytes32 market)',
  'function pause()',
  'function unpause()',
  'function paused() view returns (bool)',
  'function owner() view returns (address)',
  'function operator() view returns (address)',
  'function withdraw(address to, uint256 amount)',
  'function coverDebt()',
  'function books(bytes32 market) view returns (uint256 limit, uint256 limitNonce, uint256 filled, uint256 open)',
  'function remaining(bytes32 market) view returns (uint256)',
  'function reservations(uint256 orderId) view returns (bytes32 market, uint8 strategy, uint256 reserved, uint256 filledSeen, bool live)',
  'function orderCount(bytes32 market) view returns (uint256)',
  'function orderIdAt(bytes32 market, uint256 index) view returns (uint256)',
  'event Reserved(bytes32 indexed market, uint8 indexed strategy, uint256 indexed orderId, uint256 requested, uint256 accepted, uint256 remainingAfter, uint256 timestamp)',
  'event Rejected(bytes32 indexed market, uint8 indexed strategy, uint256 requested, uint256 limit, uint256 filled, uint256 open, uint256 timestamp)',
  'event LimitApplied(bytes32 indexed market, uint256 maxLong, uint256 nonce, uint256 originTimestamp, uint256 timestamp)',
  'event FillApplied(uint256 indexed orderId, bytes32 indexed market, uint256 filledTotal, uint256 originTimestamp, uint256 timestamp)',
  'event Released(uint256 indexed orderId, bytes32 indexed market, uint256 releasedQty, uint8 reason, uint256 timestamp)',
  'event Paused(bool paused)',
  'event Withdrawn(address indexed to, uint256 amount)',
  'error NotOwner()',
  'error NotOperator()',
  'error UnknownOrder()',
  'error ZeroQty()',
  'error ZeroAddress()',
  'error Reentrant()',
]);

export const reactiveAbi = parseAbi([
  'function coverDebt()',
  'function withdraw(address to, uint256 amount)',
  'function reactions() view returns (uint256)',
  'function callbacksRequested() view returns (uint256)',
  'event Forwarded(uint8 indexed kind, uint256 indexed ref, uint256 value, uint256 originChainId, uint256 originTxHash)',
]);

export const deltaVaultAbi = parseAbi([
  'function configurePool(bytes32 market, bytes32 poolId, uint256 liquidityUnits, uint160 sqrtPriceLowerX96, uint160 sqrtPriceUpperX96, uint160 sqrtPriceX96, int24 tick, uint16 driftThresholdBps)',
  'function manualRebalance(bytes32 market, int24 tick, uint160 sqrtPriceX96)',
  'function setTargetDelta(bytes32 market, int256 targetDelta)',
  'function netDeltaOf(bytes32 market) view returns (int256 netDelta, uint256 driftBps, bool needsRebalance)',
  'function computeSpotDelta(uint256 liquidityUnits, uint160 sqrtPriceLowerX96, uint160 sqrtPriceUpperX96, uint160 sqrtPriceX96) view returns (uint256)',
  'event PoolConfigured(bytes32 indexed market, bytes32 indexed poolId, uint256 liquidityUnits, uint160 sqrtPriceLowerX96, uint160 sqrtPriceUpperX96, uint256 initialSpotDelta, uint256 initialHedge)',
  'event DeltaRebalanced(bytes32 indexed market, bytes32 indexed poolId, int24 tick, uint256 spotDelta, uint256 prevHedge, uint256 newHedge, uint256 originTimestamp, uint256 timestamp)',
  'event SwapObservedWithinBand(bytes32 indexed market, bytes32 indexed poolId, int24 tick, int256 netDelta, uint256 driftBps, uint256 timestamp)',
]);

/** Demo-only liquidity-free v4 pool whose price the owner moves (contracts/src/DemoPoolSwapper.sol). */
export const demoPoolAbi = parseAbi([
  'function moveTo(uint160 sqrtPriceX96)',
  'function currentSqrtPriceX96() view returns (uint160)',
  'function poolId() view returns (bytes32)',
  'event Moved(uint160 fromSqrtPriceX96, uint160 toSqrtPriceX96)',
]);

export const uniswapDeltaReactiveAbi = parseAbi([
  'function reactions() view returns (uint256)',
  'function callbacksRequested() view returns (uint256)',
  'function lastForwardedTick() view returns (int24)',
  'event DeltaSignalForwarded(bytes32 indexed poolId, int24 prevTick, int24 newTick, uint160 sqrtPriceX96, uint256 originChainId, uint256 originTxHash)',
]);

/** Local anvil only: contracts/test/mocks/MockSystem.sol. */
export const mockSystemAbi = parseAbi([
  'struct LogRecord { uint256 chainId; address contractAddress; uint256 topic0; uint256 topic1; uint256 topic2; uint256 topic3; bytes data; uint256 blockNumber; uint256 opCode; uint256 blockHash; uint256 txHash; uint256 logIndex; }',
  'function deliver(address reactive, LogRecord log_)',
  'function deliverCallback(address sender, address recipient, uint64 gasLimit, bytes payload)',
  'event CallbackRequested(address indexed sender, uint256 chainId, address recipient, uint64 gasLimit, bytes payload)',
]);
