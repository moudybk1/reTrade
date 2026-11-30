# API

Monday Guard punya tiga permukaan API: ABI kontrak (satu-satunya yang bisa mengubah keadaan), REST API indexer (hanya baca), dan antarmuka internal runner. Tidak ada endpoint HTTP yang menulis: semua perubahan adalah transaksi on-chain dari wallet trader atau key operator.

## 8.1 ABI kontrak

### LimitRegistry (Base Sepolia)

| Tanda tangan | Akses | Keterangan |
| --- | --- | --- |
| `setLimit(bytes32 market, uint256 maxLong)` | Siapa saja, untuk dirinya | Menaikkan nonce, mengeluarkan `LimitSet` |
| `limits(address trader, bytes32 market) returns (uint256 maxLong, uint256 nonce, uint256 updatedAt)` | Baca | Batas terakhir di registry |
| `event LimitSet(address indexed trader, bytes32 indexed market, uint256 maxLong, uint256 nonce, uint256 timestamp)` | - | Dipantau Reactive |

### DemoVenue (Unichain Sepolia)

| Tanda tangan | Akses | Keterangan |
| --- | --- | --- |
| `placeBid(bytes32 market, uint256 price, uint256 qty) returns (uint256 orderId)` | Siapa saja | Maker adalah pemanggil |
| `fill(uint256 orderId, uint256 qty) returns (uint256 filledTotal)` | Siapa saja | Taker demo; dipotong ke sisa order |
| `cancel(uint256 orderId) returns (uint256 filledTotal)` | Maker | Aman dipanggil dua kali |
| `venueCancel(uint256 orderId)` | Admin | Meniru pembatalan dari sisi venue |
| `orders(uint256) returns (address maker, bytes32 market, uint256 price, uint256 qty, uint256 filled, bool open)` | Baca | - |
| `event OrderPlaced(uint256 indexed orderId, address indexed maker, bytes32 indexed market, uint256 price, uint256 qty, uint256 timestamp)` | - | Untuk indexer |
| `event OrderFilled(uint256 indexed orderId, address indexed maker, uint256 fillQty, uint256 filledTotal, uint256 timestamp)` | - | Dipantau Reactive |
| `event OrderCancelled(uint256 indexed orderId, address indexed maker, uint256 filledTotal, uint256 timestamp)` | - | Dipantau Reactive |

Error: `NotMaker`, `NotAdmin`, `NotOpen`, `ZeroQty`.

### ExposureGuard (Unichain Sepolia)

| Tanda tangan | Akses | Keterangan |
| --- | --- | --- |
| `placeBid(bytes32 market, uint8 strategy, uint256 price, uint256 qty) returns (uint256 orderId, uint256 accepted)` | Operator atau owner | `(0, 0)` berarti ditolak |
| `cancelBid(uint256 orderId)` | Operator atau owner | - |
| `onLimitSet(address reactive, bytes32 market, uint256 maxLong, uint256 nonce, uint256 originTimestamp)` | Callback proxy | - |
| `onFill(address reactive, uint256 orderId, uint256 filledTotal, uint256 originTimestamp)` | Callback proxy | - |
| `onCancel(address reactive, uint256 orderId, uint256 filledTotal, uint256 originTimestamp)` | Callback proxy | - |
| `enforce(bytes32 market)` | Siapa saja | Hanya membatalkan jika buku melebihi batas |
| `setOperator(address)` | Owner | - |
| `coverDebt()` | Siapa saja | Melunasi utang callback dari saldo kontrak |
| `books(bytes32 market) returns (uint256 limit, uint256 limitNonce, uint256 filled, uint256 open)` | Baca | Keadaan eksposur |
| `remaining(bytes32 market) returns (uint256)` | Baca | Sisa jatah |
| `reservations(uint256 orderId) returns (bytes32 market, uint8 strategy, uint256 reserved, uint256 filledSeen, bool live)` | Baca | - |
| `orderCount(bytes32)`, `orderIdAt(bytes32, uint256)` | Baca | Menelusuri order per market |

| Event | Field |
| --- | --- |
| `Reserved` | `market` (indexed), `strategy` (indexed), `orderId` (indexed), `requested`, `accepted`, `remainingAfter`, `timestamp` |
| `Rejected` | `market` (indexed), `strategy` (indexed), `requested`, `limit`, `filled`, `open`, `timestamp` |
| `LimitApplied` | `market` (indexed), `maxLong`, `nonce`, `originTimestamp`, `timestamp` |
| `FillApplied` | `orderId` (indexed), `market` (indexed), `filledTotal`, `originTimestamp`, `timestamp` |
| `Released` | `orderId` (indexed), `market` (indexed), `releasedQty`, `reason`, `timestamp` |

Error: `NotOwner`, `NotOperator`, `UnknownOrder`, `ZeroQty`, ditambah `NotAuthorized` dan `CallbackNotAuthorized` dari library Reactive.

### ExposureReactive (Reactive Lasna)

| Tanda tangan | Akses | Keterangan |
| --- | --- | --- |
| `react(LogRecord log)` | System contract | Satu callback per event yang lolos dedup |
| `coverDebt()` | Siapa saja | - |
| `lastLimitNonce(bytes32)`, `lastFilledTotal(uint256)`, `cancelForwarded(uint256)` | Baca | State dedup |
| `reactions()`, `callbacksRequested()` | Baca | Penghitung |
| `event Forwarded(uint8 indexed kind, uint256 indexed ref, uint256 value, uint256 originChainId, uint256 originTxHash)` | - | `kind` 1 batas, 2 fill, 3 cancel. Menyambung kaki loop untuk indexer |

## 8.2 REST API indexer

Basis: `/api/v1`. Semua respons JSON, hanya `GET`. Angka kontrak dikirim sebagai string desimal; waktu sebagai detik Unix.

| Endpoint | Mengembalikan |
| --- | --- |
| `GET /health` | Status, blok terakhir per chain, jumlah loop menunggu |
| `GET /config` | Chain, alamat kontrak, daftar market, URL explorer |
| `GET /markets/{market}/exposure` | Batas, terisi, terbuka, sisa, status batas, rincian per strategi |
| `GET /markets/{market}/limits` | Riwayat batas dengan latensi |
| `GET /markets/{market}/orders` | Order; filter `status`, `strategy` |
| `GET /orders/{orderId}` | Satu order dengan semua keputusannya |
| `GET /markets/{market}/events` | Keputusan guard; filter `type`, `strategy` |
| `GET /loops` | Loop; filter `kind`, `status` |
| `GET /loops/{id}` | Satu loop dengan tiga kakinya |
| `GET /stats/latency` | Jumlah, median, p95, maksimum per jalur |
| `GET /stream` | Server-sent events: `exposure`, `decision`, `loop` |

`{market}` adalah simbol (`BTC-PERP`) atau id heksadesimal 32 byte.

### Aturan umum

| Aturan | Nilai |
| --- | --- |
| Paginasi | `?limit=` (bawaan 50, maksimum 200) dan `?cursor=`; respons memuat `nextCursor` atau `null` |
| Urutan | Terbaru dulu |
| Cache | `Cache-Control: no-store` untuk eksposur dan loop; 60 detik untuk `/config` |
| CORS | Hanya origin web Monday Guard |
| Batas laju | 60 permintaan per menit per IP; kelebihan dijawab 429 |
| Validasi | Parameter divalidasi dengan skema; nilai tak dikenal dijawab 400 |

### Contoh respons

Nilai di contoh adalah bentuk data, bukan hasil nyata.

```json
GET /api/v1/markets/BTC-PERP/exposure
{
  "market": { "id": "0x...", "symbol": "BTC-PERP" },
  "limit": "100",
  "filled": "70",
  "open": "20",
  "remaining": "10",
  "limitStatus": "applied",
  "registry": { "maxLong": "100", "nonce": "3" },
  "guard": { "limit": "100", "nonce": "3", "appliedAt": 1796100000, "latencySec": 2 },
  "byStrategy": [
    { "strategy": "mm", "open": "20", "filled": "0" },
    { "strategy": "twap", "open": "0", "filled": "0" },
    { "strategy": "agentic", "open": "0", "filled": "70" }
  ],
  "asOfBlock": { "unichainSepolia": 123456, "baseSepolia": 654321 }
}
```

```json
GET /api/v1/loops?kind=limit&limit=1
{
  "items": [
    {
      "id": "limit:0x...:3",
      "kind": "limit",
      "status": "complete",
      "origin": { "chainId": 84532, "txHash": "0x...", "timestamp": 1796100000 },
      "reactive": { "chainId": 5318007, "txHash": "0x...", "timestamp": 1796100001 },
      "callback": { "chainId": 1301, "txHash": "0x...", "timestamp": 1796100002 },
      "latencySec": 2
    }
  ],
  "nextCursor": null
}
```

```json
GET /api/v1/markets/BTC-PERP/events?type=trimmed&limit=1
{
  "items": [
    {
      "id": "1301:0x...:4",
      "type": "trimmed",
      "strategy": "twap",
      "orderId": "3",
      "requested": "25",
      "accepted": "10",
      "snapshot": { "limit": "100", "filled": "70", "open": "20", "remainingBefore": "10" },
      "sentence": "TWAP asked for 25. Guard accepted 10.",
      "txHash": "0x...",
      "timestamp": 1796100100
    }
  ],
  "nextCursor": null
}
```

### Nilai enum

| Field | Nilai |
| --- | --- |
| `strategy` | `mm` (1), `twap` (2), `agentic` (3) |
| `type` keputusan | `reserved`, `trimmed`, `rejected`, `released`, `fill`, `limit` |
| `limitStatus` | `unset`, `pending`, `applied` |
| Status order | `live`, `filled`, `released` |
| `kind` loop | `limit`, `fill`, `cancel` |
| Status loop | `pending`, `complete`, `stale` (lebih dari 10 menit tanpa callback) |
| `reason` release | `operator` (1), `limit_lowered` (2), `venue` (3) |

### Error

```json
{ "error": { "code": "market_not_found", "message": "Unknown market: ETH-PERP" } }
```

| HTTP | `code` | Kapan |
| --- | --- | --- |
| 400 | `invalid_parameter` | Parameter gagal validasi |
| 404 | `market_not_found`, `order_not_found`, `loop_not_found` | Sumber tidak ada |
| 429 | `rate_limited` | Melebihi batas laju |
| 503 | `indexer_behind` | Indexer tertinggal lebih dari 60 detik; data tetap dikirim di field `stale` |
| 500 | `internal_error` | Lainnya; tanpa detail internal |

## 8.3 Antarmuka runner

Runner tidak membuka port. Ia dijalankan dari baris perintah dan hanya berbicara ke RPC.

```ts
type Strategy = 'mm' | 'twap' | 'agentic';

interface SubmitResult {
  status: 'reserved' | 'trimmed' | 'rejected';
  orderId: bigint | null;
  requested: bigint;
  accepted: bigint;
  remainingAfter: bigint;
  txHash: `0x${string}`;
}

interface GuardClient {
  submit(strategy: Strategy, price: bigint, qty: bigint): Promise<SubmitResult>;
  cancel(orderId: bigint): Promise<{ released: bigint; txHash: `0x${string}` }>;
  exposure(): Promise<{ limit: bigint; filled: bigint; open: bigint; remaining: bigint }>;
}
```

| Perintah | Fungsi |
| --- | --- |
| `pnpm demo` | Menjalankan skenario terima MVP dan menulis `LOOP.md` |
| `pnpm runner` | Menjalankan tiga strategi terus-menerus lewat guard |
| `pnpm taker --order <id> --qty <n>` | Mengisi satu order |
| `pnpm latency --path limit --count 10` | Menjalankan loop berulang dan mencetak median dan maksimum |
