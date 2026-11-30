# Database

Sumber kebenaran Monday Guard adalah storage kontrak; database hanyalah salinan baca yang bisa dihapus dan dibangun ulang dari event kapan saja. Indexer memakai satu berkas SQLite dengan sepuluh tabel: satu tabel log mentah, sisanya referensi dan turunan untuk API.

## Storage on-chain (sumber kebenaran)

| Kontrak | Storage | Isi |
| --- | --- | --- |
| `LimitRegistry` | `limits[trader][market]` | `maxLong`, `nonce`, `updatedAt` |
| `DemoVenue` | `orders[orderId]`, `nextOrderId` | `maker`, `market`, `price`, `qty`, `filled`, `open` |
| `ExposureGuard` | `books[market]` | `limit`, `limitNonce`, `filled`, `open` |
| `ExposureGuard` | `reservations[orderId]` | `market`, `strategy`, `reserved`, `filledSeen`, `live` |
| `ExposureGuard` | `_orderIds[market]` | Daftar id order, urut waktu |
| `ExposureReactive` | `lastLimitNonce`, `lastFilledTotal`, `cancelForwarded` | State dedup |

## Kenapa SQLite

| Pertimbangan | Keputusan |
| --- | --- |
| Volume | Ratusan sampai ribuan baris selama event; satu berkas cukup |
| Operasi | Tanpa server database; satu volume Docker |
| Penulis | Hanya proses indexer; mode WAL agar API bisa membaca bersamaan |
| Pemulihan | Hapus berkas, indexer memindai ulang dari blok deploy |
| Jalur naik | Skema hanya memakai tipe yang juga ada di Postgres |

Angka kontrak (`uint256`) disimpan sebagai `TEXT` desimal agar tidak kehilangan presisi. Hash dan alamat disimpan sebagai `TEXT` heksadesimal huruf kecil.

## Relasi

| Dari | Ke | Hubungan |
| --- | --- | --- |
| `contracts.chain_id` | `chains.chain_id` | Banyak ke satu |
| `raw_logs.chain_id` | `chains.chain_id` | Banyak ke satu |
| `orders.market_id` | `markets.market_id` | Banyak ke satu |
| `decisions.order_id` | `orders.order_id` | Banyak ke satu, boleh kosong (penolakan dan batas) |
| `limits.market_id` | `markets.market_id` | Banyak ke satu |
| `loops.ref` + `loops.value` | `limits` atau `orders` | Kunci logis sesuai `kind` |
| `exposure.market_id` | `markets.market_id` | Satu ke satu |

## Skema

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE chains (
  chain_id     INTEGER PRIMARY KEY,          -- 84532, 5318007, 1301
  name         TEXT NOT NULL,
  explorer_url TEXT NOT NULL
);

CREATE TABLE contracts (
  name         TEXT PRIMARY KEY,             -- registry | venue | guard | reactive
  chain_id     INTEGER NOT NULL REFERENCES chains(chain_id),
  address      TEXT NOT NULL,
  deploy_block INTEGER NOT NULL,
  deploy_tx    TEXT NOT NULL
);

CREATE TABLE markets (
  market_id TEXT PRIMARY KEY,                -- bytes32 hex
  symbol    TEXT NOT NULL UNIQUE             -- BTC-PERP
);

CREATE TABLE sync_cursors (
  contract   TEXT PRIMARY KEY REFERENCES contracts(name),
  last_block INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE raw_logs (
  chain_id        INTEGER NOT NULL REFERENCES chains(chain_id),
  tx_hash         TEXT NOT NULL,
  log_index       INTEGER NOT NULL,
  block_number    INTEGER NOT NULL,
  block_timestamp INTEGER NOT NULL,
  contract        TEXT NOT NULL REFERENCES contracts(name),
  event_name      TEXT NOT NULL,
  args_json       TEXT NOT NULL,
  PRIMARY KEY (chain_id, tx_hash, log_index)
);
CREATE INDEX raw_logs_event ON raw_logs (event_name, block_timestamp);

CREATE TABLE limits (
  market_id   TEXT NOT NULL REFERENCES markets(market_id),
  nonce       INTEGER NOT NULL,
  trader      TEXT NOT NULL,
  max_long    TEXT NOT NULL,
  origin_tx   TEXT NOT NULL,
  origin_ts   INTEGER NOT NULL,
  applied_tx  TEXT,                          -- NULL sampai LimitApplied
  applied_ts  INTEGER,
  PRIMARY KEY (market_id, nonce)
);

CREATE TABLE orders (
  order_id       INTEGER PRIMARY KEY,        -- id di DemoVenue
  market_id      TEXT NOT NULL REFERENCES markets(market_id),
  strategy       INTEGER NOT NULL CHECK (strategy IN (1, 2, 3)),
  price          TEXT NOT NULL,
  requested      TEXT NOT NULL,
  accepted       TEXT NOT NULL,
  filled         TEXT NOT NULL DEFAULT '0',
  status         TEXT NOT NULL CHECK (status IN ('live', 'filled', 'released')),
  release_reason INTEGER CHECK (release_reason IN (1, 2, 3)),
  placed_tx      TEXT NOT NULL,
  placed_ts      INTEGER NOT NULL,
  closed_ts      INTEGER
);
CREATE INDEX orders_market_status ON orders (market_id, status);

CREATE TABLE decisions (
  id               TEXT PRIMARY KEY,         -- chain_id:tx_hash:log_index
  market_id        TEXT NOT NULL REFERENCES markets(market_id),
  order_id         INTEGER REFERENCES orders(order_id),
  strategy         INTEGER CHECK (strategy IN (1, 2, 3)),
  type             TEXT NOT NULL CHECK (type IN
                     ('reserved', 'trimmed', 'rejected', 'released', 'fill', 'limit')),
  requested        TEXT,
  accepted         TEXT,
  limit_at         TEXT,                     -- keadaan guard saat keputusan
  filled_at        TEXT,
  open_at          TEXT,
  remaining_before TEXT,
  release_reason   INTEGER,
  tx_hash          TEXT NOT NULL,
  ts               INTEGER NOT NULL
);
CREATE INDEX decisions_market_ts ON decisions (market_id, ts DESC);
CREATE INDEX decisions_type ON decisions (type, ts DESC);

CREATE TABLE loops (
  id            TEXT PRIMARY KEY,            -- kind:ref:value
  kind          TEXT NOT NULL CHECK (kind IN ('limit', 'fill', 'cancel')),
  ref           TEXT NOT NULL,               -- market_id atau order_id
  value         TEXT NOT NULL,               -- nonce atau total terisi
  origin_chain  INTEGER NOT NULL,
  origin_tx     TEXT NOT NULL,
  origin_ts     INTEGER NOT NULL,
  reactive_tx   TEXT,
  reactive_ts   INTEGER,
  callback_tx   TEXT,
  callback_ts   INTEGER,
  latency_sec   INTEGER,                     -- callback_ts - origin_ts
  status        TEXT NOT NULL CHECK (status IN ('pending', 'complete', 'stale'))
);
CREATE INDEX loops_kind_ts ON loops (kind, origin_ts DESC);
CREATE INDEX loops_status ON loops (status);

CREATE TABLE exposure (
  market_id    TEXT PRIMARY KEY REFERENCES markets(market_id),
  limit_value  TEXT NOT NULL,
  limit_nonce  INTEGER NOT NULL,
  filled       TEXT NOT NULL,
  open         TEXT NOT NULL,
  as_of_block  INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
```

## Dari event ke tabel

| Event | Chain | Tabel yang ditulis |
| --- | --- | --- |
| `LimitSet` | Base Sepolia | `limits` (baris baru), `loops` (baru, `pending`, kunci `limit:market:nonce`) |
| `Forwarded` | Lasna | `loops` (`reactive_tx`, `reactive_ts`), dicocokkan lewat `kind`, `ref`, `value` |
| `LimitApplied` | Unichain Sepolia | `limits` (`applied_*`), `loops` (`callback_*`, `complete`), `decisions` (`limit`), `exposure` |
| `Reserved` | Unichain Sepolia | `orders` (baru), `decisions` (`reserved` atau `trimmed`), `exposure` |
| `Rejected` | Unichain Sepolia | `decisions` (`rejected`) |
| `OrderFilled` | Unichain Sepolia | `loops` (baru, kunci `fill:orderId:filledTotal`) |
| `FillApplied` | Unichain Sepolia | `orders` (`filled`, mungkin `status`), `loops` (`complete`), `decisions` (`fill`), `exposure` |
| `OrderCancelled` | Unichain Sepolia | `loops` (baru, kunci `cancel:orderId:filledTotal`) |
| `Released` | Unichain Sepolia | `orders` (`released`, `release_reason`), `decisions` (`released`), `exposure`; alasan 3 juga melengkapi `loops` |

- `trimmed` adalah `Reserved` dengan `accepted < requested`.
- `remaining_before` untuk `Reserved` dihitung sebagai `remainingAfter + accepted`; `limit_at`, `filled_at`, `open_at` dibaca dari baris `exposure` sebelum event diterapkan.
- Cancel yang dimulai guard sendiri (alasan 1 dan 2) juga memunculkan `OrderCancelled`; loop jenis ini ditandai `complete` tanpa efek, karena callback-nya memang tidak mengubah apa pun.
- Loop `pending` lebih dari 10 menit ditandai `stale`.

## Cara indexer menyinkronkan

1. Saat mulai, baca `sync_cursors`; jika kosong, mulai dari `deploy_block` tiap kontrak.
2. Ambil log per kontrak dengan `getLogs` dalam rentang blok bertahap, lalu polling tiap 1 detik.
3. Tulis setiap log ke `raw_logs` lebih dulu. Kunci utamanya membuat penulisan ulang aman.
4. Terapkan log ke tabel turunan dan majukan kursor dalam satu transaksi SQLite.
5. Setiap 30 detik, bandingkan `exposure` dengan `books(market)` di guard. Jika berbeda, catat peringatan dan tulis ulang dari chain.

Tabel turunan bisa dibangun ulang kapan saja dengan mengosongkannya dan memutar ulang `raw_logs` berurutan.

## Query utama

```sql
-- Jumlah dan maksimum latensi per jalur (halaman Loop)
SELECT kind,
       COUNT(*) AS loops,
       MAX(latency_sec) AS max_sec
FROM loops
WHERE status = 'complete' AND callback_tx IS NOT NULL
GROUP BY kind;
-- Median dihitung di aplikasi dari latency_sec yang diurutkan per kind.

-- Eksposur per strategi (halaman Overview)
SELECT strategy,
       SUM(CASE WHEN status = 'live'
                THEN CAST(accepted AS INTEGER) - CAST(filled AS INTEGER) ELSE 0 END) AS open,
       SUM(CAST(filled AS INTEGER)) AS filled
FROM orders
WHERE market_id = ?
GROUP BY strategy;

-- Riwayat keputusan (halaman History)
SELECT * FROM decisions
WHERE market_id = ? AND (? IS NULL OR type = ?)
ORDER BY ts DESC, id DESC
LIMIT ?;
```

`CAST ... AS INTEGER` aman di sini karena jumlah kontrak di demo jauh di bawah batas 64 bit; untuk nilai besar, jumlahkan di aplikasi dengan `BigInt`.

## Operasional

| Hal | Aturan |
| --- | --- |
| Lokasi | `DATABASE_PATH`, di volume Docker tersendiri |
| Cadangan | Tidak wajib; data bisa dipulihkan dari chain. Salin berkas sebelum merekam video |
| Migrasi | Berkas SQL bernomor di `indexer/migrations`, dijalankan saat mulai |
| Data pribadi | Tidak ada. Hanya alamat publik dan data on-chain |
| Retensi | Tidak ada penghapusan selama event |
