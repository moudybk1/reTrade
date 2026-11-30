# Blueprint sistem

Monday Guard terdiri dari lima komponen di dua lapisan: empat kontrak on-chain yang menegakkan batas, dan tiga proses off-chain (runner, indexer, web) yang boleh mati tanpa melonggarkan batas.

## Prinsip arsitektur

1. **Penegakan hanya on-chain.** Tidak ada proses off-chain yang bisa melewati atau melonggarkan batas.
2. **Fail closed.** Tanpa batas yang sudah diterapkan, semua order ditolak.
3. **Idempoten.** Setiap pesan lintas chain membawa nonce atau total kumulatif, sehingga duplikat dan urutan terbalik aman.
4. **Keterlambatan selalu konservatif.** Selama callback belum tiba, hitungan lebih ketat dari kenyataan, tidak pernah lebih longgar.
5. **Off-chain hanya membaca dan mengusulkan.** Runner mengusulkan order, indexer membaca event, web menampilkan.

## Komponen

| Komponen | Lapisan | Teknologi | Berjalan di | Tanggung jawab |
| --- | --- | --- | --- | --- |
| `LimitRegistry` | On-chain | Solidity 0.8.29 | Base Sepolia | Sumber batas dari trader |
| `ExposureReactive` | On-chain | Solidity, reactive-lib-omni | Reactive Lasna | Subscribe 3 event, minta callback, dedup |
| `ExposureGuard` | On-chain | Solidity, `AbstractCallback` | Unichain Sepolia | Hitungan jatah, akun eksekusi |
| `DemoVenue` | On-chain | Solidity | Unichain Sepolia | Buku bid uji, sumber event fill dan cancel |
| Runner | Off-chain | Node 22, TypeScript, viem | Laptop atau VPS | Tiga strategi, script demo, script taker |
| Indexer + API | Off-chain | Node 22, Hono, SQLite | VPS (Docker) | Membaca event 3 chain, menyusun loop, REST dan SSE |
| Web | Off-chain | Next.js, Tailwind, wagmi, viem | VPS atau Vercel | Set batas, riwayat, loop |

## Topologi dan batas kepercayaan

| Zona | Isi | Dipercaya untuk |
| --- | --- | --- |
| Trader | Wallet pemilik | Menetapkan batas, memiliki guard |
| Operator | Key runner | Memasang dan membatalkan bid dalam batas. Tidak bisa mengubah batas |
| Reactive Network | System contract, callback proxy | Mengantar event dan callback. Diautentikasi dua lapis di guard |
| Venue | `DemoVenue` | Mengeluarkan event yang benar. Dalam demo, dimiliki tim |
| Publik | Indexer, API, web | Tidak dipercaya untuk apa pun yang menyangkut dana atau batas |

## Alur data per jalur

| Jalur | Asal | Reactive | Tujuan | Kunci dedup | Target latensi |
| --- | --- | --- | --- | --- | --- |
| Batas | `LimitSet` di Base Sepolia | `react()` lalu `Forwarded(1)` | `onLimitSet` lalu `LimitApplied` | nonce per market | median di bawah 5 detik |
| Fill | `OrderFilled` di Unichain Sepolia | `react()` lalu `Forwarded(2)` | `onFill` lalu `FillApplied` | total terisi per order | median di bawah 5 detik |
| Cancel venue | `OrderCancelled` di Unichain Sepolia | `react()` lalu `Forwarded(3)` | `onCancel` lalu `Released` | sekali per order | median di bawah 5 detik |
| Order | Runner memanggil `placeBid` | tidak lewat Reactive | `Reserved` atau `Rejected` | satu transaksi | satu blok |

Target latensi adalah sasaran, bukan hasil ukur. Peserta lain melaporkan sekitar 2 detik di Base Sepolia.

## Mesin status

**Order di guard**

| Status | Masuk lewat | Keluar lewat |
| --- | --- | --- |
| `live` | `placeBid` diterima | fill penuh, cancel operator, batas turun, cancel venue |
| `filled` | `onFill` atau penyelesaian saat cancel, total = dipesan | akhir |
| `released` | `Released` dengan alasan 1, 2, atau 3 | akhir |

**Batas per market**

| Status | Arti | Yang terlihat di UI |
| --- | --- | --- |
| Belum diset | `limitNonce = 0`, batas 0 | "No limit yet. All orders are rejected." |
| Menunggu | Nonce di registry lebih besar dari nonce di guard | "Pending callback" dengan penghitung detik |
| Diterapkan | Nonce sama | "Applied in N s" |

## Konfigurasi

| Variabel | Dipakai oleh | Isi |
| --- | --- | --- |
| `BASE_SEPOLIA_RPC`, `UNICHAIN_SEPOLIA_RPC`, `LASNA_RPC` | Semua | URL RPC |
| `DEPLOYER_PRIVATE_KEY` | Script deploy | Key wallet testnet baru |
| `OPERATOR_PRIVATE_KEY` | Runner | Key khusus operator, hanya ETH Unichain Sepolia |
| `TAKER_PRIVATE_KEY` | Script taker | Key terpisah |
| `REGISTRY_ADDRESS`, `VENUE_ADDRESS`, `GUARD_ADDRESS`, `REACTIVE_ADDRESS` | Runner, indexer, web | Dari `deployments.json` |
| `MARKET_ID` | Runner, web | `keccak256("BTC-PERP")` |
| `DATABASE_PATH` | Indexer | Lokasi berkas SQLite |
| `NEXT_PUBLIC_API_URL` | Web | URL API. Tidak boleh ada rahasia di variabel `NEXT_PUBLIC_*` |

## Anggaran biaya testnet

| Kontrak | Token | Saldo awal | Dipakai untuk |
| --- | --- | --- | --- |
| `ExposureReactive` | lREACT | 1 | Setiap `react()` dan permintaan callback |
| `ExposureGuard` | ETH Unichain Sepolia | 0,02 | Setiap callback yang diterima |
| Operator | ETH Unichain Sepolia | 0,01 | Gas `placeBid` dan `cancelBid` |
| Trader | ETH Base Sepolia | 0,01 | Gas `setLimit` |

Angka saldo adalah titik awal. Catat pemakaian nyata setelah 10 loop pertama dan sesuaikan.

## Observabilitas

- Kontrak: `reactions` dan `callbacksRequested` di reactive; event `Forwarded` untuk menyambung tiga kaki loop.
- Indexer: `/health` melaporkan blok terakhir per chain dan jumlah loop yang masih menunggu.
- Peringatan operasional: loop menunggu lebih dari 60 detik, atau saldo kontrak di bawah 20% saldo awal.

## Urutan pembangunan

Kontrak, lalu script demo, lalu runner, lalu indexer, lalu web. Setiap lapisan bisa didemokan tanpa lapisan sesudahnya.
