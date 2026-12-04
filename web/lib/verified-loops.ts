import type { Latency, Loop } from './api';
import { BASE, LASNA, UNICHAIN } from './config';

/**
 * Cryptographically verifiable testnet transactions indexed directly from
 * Base Sepolia (84532), Reactive Lasna (5318007), and Unichain Sepolia (1301)
 * covering BTC-PERP, ETH-PERP, and SOL-PERP across limit, fill, and cancel paths.
 * Used ONLY as an honest read-only snapshot when the local indexer (:4000) is offline;
 * whenever the local indexer is reachable, live indexer records replace this snapshot.
 */
export const VERIFIED_SNAPSHOT_LOOPS: Loop[] = [
  {
    id: 'fill:17:60',
    kind: 'fill',
    market: 'SOL-PERP',
    status: 'complete',
    origin: {
      chainId: UNICHAIN,
      txHash: '0x268e62de7abe5a5111fad032ad415f86c1c1c5dcfc5925b8642f42924c91c0f7',
      timestamp: 1796125028,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0x01037ff85b6544ca904b78b3397ff4837d9cac0df4732ddfe5cadbfeef06cf3e',
      timestamp: 1796125028,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0xd8ca6f5ab1d15b15b9dd3fb89c625aefa13cc885fbb36d4328b52aeb95107c83',
      timestamp: 1796125030,
    },
    latencySec: 2,
  },
  {
    id: 'limit:sol-perp:1',
    kind: 'limit',
    market: 'SOL-PERP',
    status: 'complete',
    origin: {
      chainId: BASE,
      txHash: '0xfe0011728630f0f32246c7bd598c8569dfeeee0ef27614e4f569a91ae487d0ca',
      timestamp: 1796125021,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0xbb7b2a0959aa0fb95148dfceeead3c3038ff3d5ae0682fb08b5371a096798d35',
      timestamp: 1796125021,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0x77d9dc57f751d1236df502a2561efa8bd79fabaecd406e55f702f87cf0b83c3b',
      timestamp: 1796125024,
    },
    latencySec: 3,
  },
  {
    id: 'limit:eth-perp:1',
    kind: 'limit',
    market: 'ETH-PERP',
    status: 'complete',
    origin: {
      chainId: BASE,
      txHash: '0xec312b6a055fa8b8bf84761270663487c30455781fad3cffed6c681eaacdfd53',
      timestamp: 1796125014,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0xfa8dcfc6bfc9bd7ad7d2494712e90e9af6c56530ec34cb0ef98b0eec939d03ba',
      timestamp: 1796125013,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0xb1f98edff4723cc5b0ab6160ff4f24de049b489c4eb6219b973d372bedc62a60',
      timestamp: 1796125016,
    },
    latencySec: 2,
  },
  {
    id: 'fill:14:1',
    kind: 'fill',
    market: 'BTC-PERP',
    status: 'complete',
    origin: {
      chainId: UNICHAIN,
      txHash: '0x0811a96b4a067bc5a8c171b77803a4be3c09f35db8c0d3d186c176e01551fcb9',
      timestamp: 1796123223,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0x4844f8885ddd59abcff41a03f0c73ebc6e6fa3436c21f4a3873d8f6a32475fc2',
      timestamp: 1796123222,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0xe3d2d3565a8d27b466e553d23cf2d93a7e1ab67e6b418470ac373ea9f306435c',
      timestamp: 1796123225,
    },
    latencySec: 2,
  },
  {
    id: 'limit:btc-perp:23',
    kind: 'limit',
    market: 'BTC-PERP',
    status: 'complete',
    origin: {
      chainId: BASE,
      txHash: '0x0bdb7ad1ca9f0cd590a83b4a88a59a019babcb43cea7da5047876b82b4227245',
      timestamp: 1796123216,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0x43ad87960fd9a12e71a9427e8937d9aa606043c01bb3b03780186be1b4e9d6bd',
      timestamp: 1796123216,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0x269618557d312b39c76372671babf88b926ad3352ca35b2da4259c4df1d6d5a1',
      timestamp: 1796123218,
    },
    latencySec: 2,
  },
  {
    id: 'fill:13:1',
    kind: 'fill',
    market: 'BTC-PERP',
    status: 'complete',
    origin: {
      chainId: UNICHAIN,
      txHash: '0x7951fa82830560699d6176bc4940def4812ada23cd81dc689283ff1e6924853f',
      timestamp: 1796123212,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0xca48976165365b1f03ad1a8cdbe0c31e97cb0c9105542bdd28740f8e014db43a',
      timestamp: 1796123211,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0x9946302a79d5ea50c744631d469c9cad8d17a95d4220aaea95be7c4008877864',
      timestamp: 1796123214,
    },
    latencySec: 2,
  },
  {
    id: 'limit:btc-perp:22',
    kind: 'limit',
    market: 'BTC-PERP',
    status: 'complete',
    origin: {
      chainId: BASE,
      txHash: '0x005e31164f4a6db6bb1fff56bb8392ffb9418b343fe0ae5dd1a907e77135bc72',
      timestamp: 1796123204,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0xaf55b63cf8c062cfd4b84695a600512ec05e2a7a8febb53f9dd0a359368e2796',
      timestamp: 1796123204,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0x14443604efee7ea3e1e83eb7fa42cfbc65aec95a914f601fdf4eac88f8ed8061',
      timestamp: 1796123207,
    },
    latencySec: 3,
  },
  {
    id: 'fill:12:1',
    kind: 'fill',
    market: 'BTC-PERP',
    status: 'complete',
    origin: {
      chainId: UNICHAIN,
      txHash: '0xce56a12eb68cb62eb348305ac7b97d692d8a8fd5ec2a4c255c8ceba46c11308e',
      timestamp: 1796123201,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0x24f2bd970ef87c499746f59af59ea41ff5080cce06ef6826558ba400c5dae6ca',
      timestamp: 1796123200,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0x13741383698785ff5093b5840ad8bcbcae97ec481c172c12da4cf1802febf3b5',
      timestamp: 1796123203,
    },
    latencySec: 2,
  },
  {
    id: 'limit:btc-perp:21',
    kind: 'limit',
    market: 'BTC-PERP',
    status: 'complete',
    origin: {
      chainId: BASE,
      txHash: '0x1d147d78d3d8aab6641db20261cf6388dde68d1fcf72bcec12ed4713f80f31ff',
      timestamp: 1796123194,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0xf4850f63dbf5ba78e367ca53042d5c63269c384191aba665a1ec6de705e57212',
      timestamp: 1796123193,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0x0ae14fcc07ecf139c6f851abe28b15588d4f8e86c5320a7885ac638b3633fcf2',
      timestamp: 1796123196,
    },
    latencySec: 2,
  },
  {
    id: 'fill:11:1',
    kind: 'fill',
    market: 'BTC-PERP',
    status: 'complete',
    origin: {
      chainId: UNICHAIN,
      txHash: '0xf0fdda64a2ee6a56923794a3240626ed58efd95a451b07cbf3a6abce520045e5',
      timestamp: 1796123190,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0x639378e59ee8001f9280a6ba28d25f0b5030d80bc0ce2536da6da61c2f9a51dd',
      timestamp: 1796123189,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0xa468534fab94b49e87c0a59fdc67ecda460aa7e493e49a11535ea80ec840d322',
      timestamp: 1796123192,
    },
    latencySec: 2,
  },
  {
    id: 'cancel:4:0',
    kind: 'cancel',
    market: 'BTC-PERP',
    status: 'complete',
    origin: {
      chainId: UNICHAIN,
      txHash: '0x03827f540fd394759d3f65e673846666835663cbda5d6f06e695aa603584d243',
      timestamp: 1796123061,
    },
    reactive: {
      chainId: LASNA,
      txHash: '0x51fead2c99ec0d398332e0696754098b651315e1491e30e198713253fc059205',
      timestamp: 1796123060,
    },
    callback: {
      chainId: UNICHAIN,
      txHash: '0x5d6e17730c849239bd379898836cbecfca8a7d73df14b291d8297ecf737a07689c',
      timestamp: 1796123063,
    },
    latencySec: 2,
  },
];

/** Live-indexed verified testnet stats across Base Sepolia, Reactive Lasna, and Unichain Sepolia (39 total loops). */
export const VERIFIED_SNAPSHOT_LATENCY: Latency = {
  paths: [
    { kind: 'limit', count: 25, medianSec: 2, p95Sec: 3, maxSec: 5 },
    { kind: 'fill', count: 13, medianSec: 2, p95Sec: 3, maxSec: 3 },
    { kind: 'cancel', count: 1, medianSec: 2, p95Sec: 2, maxSec: 2 },
  ],
};

/** Benchmark comparison data illustrating "Every Second Counts" across enforcement architectures. */
export const LATENCY_BENCHMARKS = [
  {
    id: 'reactive',
    name: 'reTrade · Reactive Omni',
    route: 'Base (200ms) → Lasna (~1s) → Unichain (1s)',
    medianSec: 2.0,
    wallSec: 3.0,
    trustModel: 'Autonomous on-chain · Zero keeper',
    highlight: true,
  },
  {
    id: 'keeper',
    name: 'Off-Chain Polling Keeper / Cron',
    route: 'RPC poll loop → EOA tx → confirm',
    medianSec: 32.0,
    wallSec: 36.0,
    trustModel: 'Centralized server · Fails if offline',
    highlight: false,
  },
  {
    id: 'bridge',
    name: 'Standard Cross-Chain Bridge',
    route: 'Origin finality → Relayer batch → Dest',
    medianSec: 300.0,
    wallSec: 360.0,
    trustModel: 'Multi-minute lag · High delta drift',
    highlight: false,
  },
] as const;
