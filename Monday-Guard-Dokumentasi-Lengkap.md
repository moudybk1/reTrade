# Monday Guard: dokumentasi lengkap

Per 30 November 2026. Satu file berisi seluruh spesifikasi: build, blueprint, PRD, MVP, user flow, UI UX, design system, API, database, security, dan lampiran kode kontrak.

> Status: pilot testnet untuk Reactive Omni Buildathon. Kode kontrak di lampiran belum di-compile; jalankan `forge build` dan test sebelum dipakai.

## Daftar isi

1. Spesifikasi build
2. Blueprint sistem
3. PRD
4. MVP
5. User flow
6. UI UX
7. Design system
8. API
9. Database
10. Security
11. Lampiran: kode kontrak

---

# 1. Spesifikasi build

## Ringkasan dan keputusan final

Monday Guard adalah satu batas posisi long bersama untuk tiga strategi Monday (market maker, TWAP, Agentic Trade), ditegakkan oleh kontrak on-chain lewat Reactive Omni tanpa keeper atau server. Batas ditetapkan di Base Sepolia, ditegakkan di Unichain Sepolia, dan tetap berlaku saat server Monday atau governor AI mati.

Semua keputusan di bawah sudah dikunci. Jangan dibuka lagi kecuali uji coba hari pertama gagal.

| Keputusan | Pilihan final |
| --- | --- |
| Jalur lomba | Every Second Counts ($2.000 + $250). Pindah ke Reactive Meets AI hanya jika panitia menyarankan lewat DM |
| Chain | Base Sepolia 84532 (batas), Reactive Lasna 5318007 (reactive), Unichain Sepolia 1301 (eksekusi) |
| Repo | Repo baru `monday-guard`, publik, MIT. Repo `monday` masuk sebagai git submodule yang di-pin |
| Cakupan | Satu trader, satu guard, sisi long saja. Banyak market didukung lewat `bytes32 market` |
| Sumber kebenaran hitungan | `ExposureGuard` di Unichain Sepolia. Pemesanan jatah terjadi dalam transaksi yang sama dengan pemasangan order |
| Tugas Reactive | Membawa batas lintas chain, mencatat fill dan cancel dari venue, memicu pembatalan bid berlebih |
| Format event fill | Total terisi per order (kumulatif), bukan selisih, supaya duplikat dan urutan terbalik tidak merusak hitungan |
| Batas belum pernah diset | Dianggap 0. Semua order ditolak sampai callback batas pertama tiba |
| Batas diturunkan | Bid terbaru dibatalkan dulu sampai `terisi + terbuka <= batas`. Posisi yang sudah terisi tidak dijual |
| Order ditolak atau dipotong | Tidak revert. Guard mengeluarkan event supaya ada jejak on-chain |
| Pengisi order di demo | Script taker yang memanggil `venue.fill()` |
| Waktu | Semua timer dan latensi pakai `block.timestamp`, bukan nomor blok |
| Tidak dikerjakan di versi ini | Sisi short, penjualan otomatis, banyak trader, integrasi Perpl, governor di dalam loop |

Dua hal masih menunggu pihak lain: konfirmasi panitia bahwa modul baru di atas Monday diterima, dan saran jalur dari DM. Keduanya tidak menghalangi mulai build.

## Arsitektur dan alur

Empat kontrak di tiga chain: dua event masuk ke `ExposureReactive`, satu jalur callback keluar ke `ExposureGuard`.

```mermaid
flowchart LR
  subgraph Base["Base Sepolia (batas ditetapkan)"]
    REG[LimitRegistry]
  end
  subgraph Lasna["Reactive Lasna (otomasi tanpa keeper)"]
    RX[ExposureReactive]
  end
  subgraph Uni["Unichain Sepolia (eksekusi order)"]
    VEN[DemoVenue]
    GRD[ExposureGuard]
  end
  TRADER[Trader: set batas di web] --> REG
  REG -- event LimitSet --> RX
  VEN -- event OrderFilled / OrderCancelled --> RX
  RX -- callback --> GRD
  GRD -- order --> VEN
  RUNNER[Runner Monday: tiga strategi] --> GRD
```

Runner, indexer, dan web berada di luar chain dan boleh mati; batas tetap berlaku.

Venue tidak tahu soal guard dan hanya mengeluarkan event, seperti venue pihak ketiga sungguhan. Karena itu harus ada yang mengamati event dan memperbarui hitungan, dan itu tugas Reactive.

1. **Set batas.** Trader memanggil `LimitRegistry.setLimit()` di Base Sepolia. Reactive menerima `LimitSet` dan meminta callback `onLimitSet()` ke guard.
2. **Pasang order.** Runner memanggil `ExposureGuard.placeBid()`. Guard menghitung `sisa = batas - terisi - terbuka`, memotong ukuran, memesan jatah, lalu memanggil `DemoVenue.placeBid()` dalam transaksi yang sama.
3. **Fill dan cancel.** Venue mengeluarkan `OrderFilled` atau `OrderCancelled`. Reactive meminta callback `onFill()` atau `onCancel()`, dan guard memindahkan jumlah dari terbuka ke terisi atau membebaskan jatah.
4. **Batas turun.** Di dalam `onLimitSet()`, guard membatalkan bid terbaru sampai `terisi + terbuka <= batas`.

Selama callback fill belum tiba, jumlah itu masih dihitung sebagai terbuka. Total `terisi + terbuka` tidak berubah, jadi keterlambatan tidak pernah membuka celah melewati batas.

| Kejadian | Terisi | Terbuka | Sisa (batas 100) |
| --- | --- | --- | --- |
| Long 70, bid market maker 20 | 70 | 20 | 10 |
| TWAP minta 25, diterima 10 | 70 | 30 | 0 |
| Bid market maker 20 terisi | 90 | 10 | 0 |
| Batas diturunkan ke 80, bid TWAP 10 dibatalkan | 90 | 0 | 0 |

## Spesifikasi kontrak

Empat kontrak sudah ditulis sebagai draf (`LimitRegistry.sol`, `DemoVenue.sol`, `ExposureGuard.sol`, `ExposureReactive.sol`) dan dimuat di lampiran. Kodenya belum di-compile: langkah pertama adalah `forge build` dan mencocokkan nama dari library Reactive.

| Kontrak | Chain | Mewarisi | Tugas |
| --- | --- | --- | --- |
| `LimitRegistry` | Base Sepolia | - | Menyimpan batas per trader per market, mengeluarkan `LimitSet` |
| `DemoVenue` | Unichain Sepolia | - | Buku bid sederhana, mengeluarkan event order |
| `ExposureGuard` | Unichain Sepolia | `AbstractCallback` | Akun eksekusi, menghitung jatah, menerima callback |
| `ExposureReactive` | Reactive Lasna | `AbstractReactive` | Tiga subscription, satu callback per event |

### Event yang menjadi kontrak antar chain

Tanda tangan event ini tidak boleh berubah setelah deploy, karena `topic0` dipakai di subscription.

| Event | Indexed | Data |
| --- | --- | --- |
| `LimitSet` | `trader`, `market` | `maxLong`, `nonce`, `timestamp` |
| `OrderFilled` | `orderId`, `maker` | `fillQty`, `filledTotal`, `timestamp` |
| `OrderCancelled` | `orderId`, `maker` | `filledTotal`, `timestamp` |

`timestamp` dibawa di data karena `LogRecord` Reactive tidak punya field waktu. Nilai ini diteruskan sampai ke event guard supaya latensi satu loop bisa dihitung dari on-chain.

### ExposureGuard

| Fungsi | Pemanggil | Perilaku |
| --- | --- | --- |
| `placeBid(market, strategy, price, qty)` | Operator (runner) | Potong ke sisa jatah, pesan jatah, pasang di venue. Sisa 0 berarti `Rejected`, tanpa revert |
| `cancelBid(orderId)` | Operator | Batalkan di venue, selesaikan hitungan dari nilai balik venue |
| `onLimitSet(reactive, market, maxLong, nonce, originTs)` | Callback proxy | Abaikan nonce lama, set batas, batalkan bid terbaru bila melebihi |
| `onFill(reactive, orderId, filledTotal, originTs)` | Callback proxy | Pindahkan selisih dari terbuka ke terisi |
| `onCancel(reactive, orderId, filledTotal, originTs)` | Callback proxy | Selesaikan fill terakhir, bebaskan sisa jatah |
| `enforce(market)` | Siapa saja | Melanjutkan pembatalan selama `terisi + terbuka` di atas batas |
| `coverDebt()` | Siapa saja | Melunasi utang biaya callback dari saldo kontrak |

- Kode strategi: 1 market maker, 2 TWAP, 3 Agentic Trade.
- Setiap callback memakai dua modifier: `onlyServiceProvider` dan `onlyCallbackSender(reactive)`.
- Callback tidak pernah revert untuk input basi atau order tak dikenal, karena callback yang revert tetap ditagih.
- Event untuk UI: `Reserved` (diminta vs diterima), `Rejected`, `LimitApplied`, `FillApplied`, `Released` (alasan 1 operator, 2 batas turun, 3 venue).
- Pembatalan saat batas turun memindai paling banyak 60 order terbaru dan membatalkan paling banyak 8 per panggilan, supaya gas callback terbatas. Fungsi `enforce(market)` terbuka untuk melanjutkan sisanya.

### ExposureReactive

- Tiga subscription di constructor: `LimitSet` dengan `topic1 = trader`, lalu `OrderFilled` dan `OrderCancelled` dengan `topic2 = guard`.
- State yang disimpan: `lastLimitNonce[market]`, `lastFilledTotal[orderId]`, `cancelForwarded[orderId]`. Event basi atau ganda berhenti di sini dan tidak memakan biaya callback.
- `react()` tidak pernah revert: event yang tidak cocok dilewati.
- Setiap permintaan callback mengeluarkan event `Forwarded` untuk indexer.
- Gas callback: 1.000.000 untuk `onLimitSet`, 300.000 untuk `onFill` dan `onCancel`.

### DemoVenue

- `placeBid()` dipanggil guard. `fill(orderId, qty)` dipanggil script taker. `cancel()` hanya oleh maker dan aman dipanggil dua kali.
- `venueCancel(orderId)` oleh admin meniru pembatalan dari sisi venue (kedaluwarsa atau penolakan post-only). Ini satu-satunya jalur yang membuat `onCancel` bekerja nyata di demo.

## Detail Reactive Omni

Semua yang dibutuhkan desain ini didukung docs Omni: subscribe ke beberapa chain cukup dengan memanggil `subscribe()` sekali per chain, dan kontrak reactive sekarang kontrak biasa tanpa state ganda. Sumber: [Reactive Contracts](https://dev.reactive.network/reactive-contracts), [Callback Contracts](https://dev.reactive.network/callback-contracts), [Origins & Destinations](https://dev.reactive.network/origins-and-destinations), [Lasna Testnet](https://dev.reactive.network/reactive-mainnet).

| Jaringan | Chain ID | Callback proxy / system | Explorer |
| --- | --- | --- | --- |
| Base Sepolia | 84532 | `0x476F44b11F5C942c58f4c8E3d0300E5710743585` | sepolia.basescan.org |
| Unichain Sepolia | 1301 | `0x775c9B990ADe401060B78D0e98684eEf8d2466C1` | sepolia.uniscan.xyz |
| Reactive Lasna | 5318007 | `0x8888888888888888888888888888888888888888` | lasna.reactscan.net |

RPC Lasna: `https://lasna-rpc.rnk.dev/`. Mainnet dan testnet tidak boleh dicampur dalam satu loop.

### Aturan yang memengaruhi kode

- **Library.** `forge install Reactive-Network/reactive-lib-omni`, remapping `@reactive/=lib/reactive-lib-omni/`. Peserta lain memakai v0.1.0, commit `3ade0dc`; pin ke commit itu.
- **Subscribe.** `SYSTEM.subscribe(chainId, contract, topic0, topic1, topic2, topic3)`. Pakai `REACTIVE_IGNORE` untuk posisi topic yang bebas. Pencocokan hanya kesamaan persis.
- **react().** Tanda tangan `react(LogRecord memory log_) external onlySystem`. `txHash` dan `blockHash` bertipe `uint256`. Jumlah topic dibaca dari `opCode`.
- **Callback.** `SYSTEM.requestCallbackV_1_0({chainId, recipient, gasLimit, payload})`. Argumen pertama payload harus `address` dan diisi `address(0)`; jaringan menimpanya dengan alamat kontrak reactive.
- **Biaya reactive.** Dibayar dari saldo kontrak reactive dalam lREACT. Kontrak yang berutang tidak menerima transaksi reactive sampai utangnya lunas. `react()` yang revert tetap ditagih.
- **Biaya callback.** Ditagihkan ke kontrak penerima dalam token native chain tujuan, jadi `ExposureGuard` harus memegang ETH Unichain Sepolia. Callback yang revert tetap ditagih.
- **Gas callback.** Proxy menahan sebagian gas untuk pembukuannya. Menurut README peserta lain, permintaan di bawah 100.000 gas diabaikan; ini belum diverifikasi di docs.
- **Urutan dan duplikat.** Docs tidak memberi jaminan. Desain ini aman karena memakai nonce dan total kumulatif.

### Mendapatkan lREACT

Kirim ETH testnet ke kontrak faucet dengan `request(address)`. Kurs 1 ETH = 100 lREACT, maksimal 5 ETH per transaksi.

| Faucet di | Alamat |
| --- | --- |
| Base Sepolia | `0x2afaFD298b23b62760711756088F75B7409f5967` |
| Ethereum Sepolia | `0x9b9BB25f1A81078C544C829c5EB7822d747Cf434` |

```bash
cast send 0x2afaFD298b23b62760711756088F75B7409f5967 \
  --rpc-url $BASE_SEPOLIA_RPC --private-key $PRIVATE_KEY \
  "request(address)" $WALLET_ADDR --value 0.02ether
```

## Struktur repo

Repo baru `monday-guard` dengan commit pertama selama event; repo `monday` hanya masuk sebagai submodule yang di-pin, sehingga batas lama dan baru terlihat dari struktur.

```text
monday-guard/
  contracts/
    src/            LimitRegistry, DemoVenue, ExposureGuard, ExposureReactive
    test/           test Foundry
    script/         script deploy per chain
    foundry.toml
  runner/           tiga strategi -> guard -> venue, plus script taker
  indexer/          pembaca event tiga chain, SQLite, REST API (P1)
  web/              halaman overview, limit, history, loop
  vendor/monday/    git submodule, di-pin ke satu commit
  deployments.json  alamat kontrak per chain
  LOOP.md           tx hash satu loop penuh
  README.md
  LICENSE           MIT
```

| Bagian | Status |
| --- | --- |
| Empat kontrak, test, script deploy | Baru |
| Runner, adapter ke guard, script taker | Baru |
| Indexer dan halaman web | Baru |
| Matematika strategi dari `packages/core` | Dipakai ulang lewat submodule |
| Terminal, analytics, adapter Perpl, governor | Tidak ikut submission |

Pakai wallet testnet baru. Jangan salin `.env` atau key dari setup mainnet Monday, dan pastikan `.env` ada di `.gitignore` sebelum commit pertama.

## Runner, script demo, dan web

Satu script demo yang deterministik adalah bagian terpenting di luar kontrak: ia menghasilkan tx hash, angka latensi, dan alur untuk video.

### Runner (TypeScript + viem)

- Tiga strategi mengirim niat order ke satu fungsi `submit(strategy, price, qty)` yang memanggil `ExposureGuard.placeBid()` dengan key operator.
- Hasil dibaca dari log receipt: `Reserved` (diminta vs diterima) atau `Rejected`. Strategi memakai ukuran yang diterima, bukan yang diminta.
- Logika strategi diambil dari `vendor/monday/packages/core`. Jika dalam 2 jam API-nya tidak bisa dipakai di luar server Monday, tulis versi mini: market maker memasang bid berkala, TWAP memecah total menjadi slice, Agentic memasang satu bid searah.
- Script taker terpisah memanggil `DemoVenue.fill(orderId, qty)`.

### Script demo (`runner/demo.ts`)

Skenario lengkap sembilan langkah ada di bagian 4 (MVP). Ringkasnya: order ditolak sebelum ada batas, `setLimit(100)`, Agentic 70 terisi, market maker 20, TWAP minta 25 dan menerima 10, fill 20, runner dimatikan lalu `setLimit(80)` membatalkan bid TWAP, terakhir `setLimit(120)` dan `venueCancel()` untuk jalur `onCancel`.

Setiap langkah mencetak tx hash dan menulisnya ke `LOOP.md`. Tx reactive di Lasna diambil dari event `Forwarded` atau halaman kontrak di lasna.reactscan.net.

### Web

Empat halaman dalam satu aplikasi: Overview, Limit, History, Loop. Spesifikasi lengkap ada di bagian 6 (UI UX). Halaman Limit dan Loop lebih dulu; History setelah keduanya jalan.

## Test, deploy, dan latensi

Urutan deploy ditentukan oleh satu ketergantungan melingkar: guard butuh alamat reactive, dan reactive butuh alamat guard. Solusinya menghitung alamat reactive lebih dulu dari nonce deployer di Lasna.

### Urutan deploy

1. Base Sepolia: deploy `LimitRegistry`.
2. Unichain Sepolia: deploy `DemoVenue`.
3. Hitung alamat `ExposureReactive` yang akan datang di Lasna.
4. Unichain Sepolia: deploy `ExposureGuard` dengan alamat itu, sertakan ETH untuk biaya callback.
5. Lasna: deploy `ExposureReactive`, sertakan lREACT. Alamatnya harus sama dengan hasil langkah 3.
6. Uji asap: `setLimit()` di Base Sepolia, lalu baca `books(market)` di guard.

Jangan kirim transaksi lain dari deployer di Lasna antara langkah 3 dan 5, karena nonce akan bergeser.

```bash
# 3. prediksi alamat reactive
N=$(cast nonce $DEPLOYER --rpc-url https://lasna-rpc.rnk.dev/)
REACTIVE=$(cast compute-address $DEPLOYER --nonce $N | awk '{print $NF}')

# 4. guard di Unichain Sepolia
forge create src/ExposureGuard.sol:ExposureGuard --broadcast \
  --rpc-url $UNICHAIN_SEPOLIA_RPC --private-key $PRIVATE_KEY --value 0.02ether \
  --constructor-args 0x775c9B990ADe401060B78D0e98684eEf8d2466C1 $REACTIVE $VENUE $OPERATOR

# 5. reactive di Lasna
forge create src/ExposureReactive.sol:ExposureReactive --broadcast \
  --rpc-url https://lasna-rpc.rnk.dev/ --private-key $PRIVATE_KEY --value 1ether \
  --constructor-args 84532 $REGISTRY 1301 $VENUE $GUARD $TRADER
```

### Test Foundry

Di test, callback proxy digantikan alamat biasa yang dipanggil dengan `vm.prank`, dan system contract `0x8888...8888` di-mock sebelum `ExposureReactive` di-deploy.

- [ ] Batas 0: `placeBid` menghasilkan `Rejected`, tidak ada order di venue
- [ ] Potong: sisa 10, minta 25, diterima 10
- [ ] Fill memindahkan terbuka ke terisi; fill ganda dan urutan terbalik tidak mengubah apa pun
- [ ] Batas turun: bid terbaru dibatalkan sampai `terisi + terbuka <= batas`
- [ ] Nonce batas yang lama diabaikan
- [ ] Callback dari alamat selain proxy ditolak; alamat reactive yang salah ditolak
- [ ] `venueCancel` membebaskan sisa jatah lewat `onCancel`
- [ ] Fuzz: setelah urutan operasi apa pun, `terisi + terbuka <= batas` selama batas tidak diturunkan
- [ ] Reactive: tiap event menghasilkan payload yang benar; event basi tidak meminta callback
- [ ] Gas terburuk `onLimitSet` dengan 8 pembatalan di bawah gas limit callback

### Pengukuran latensi

- Latensi satu loop = `timestamp` di event guard dikurangi `originTimestamp` yang dibawa dari event asal. Keduanya on-chain.
- Script demo juga mencatat waktu dinding dari transaksi asal dikirim sampai event guard terlihat.
- Jalankan minimal 10 loop untuk dua jalur (batas dan fill). Laporkan median dan maksimum di README.
- `block.timestamp` beresolusi satu detik, jadi tulis angka sebagai "sekitar N detik".

## Jadwal 5 hari

Target submit Sabtu 5 Desember 2026 pukul 21.00 WIB, enam jam sebelum batas resmi 5 Desember 20.00 UTC (6 Desember 03.00 WIB). Loop on-chain harus terbukti paling lambat Selasa malam; kalau belum, jalankan rencana cadangan di bagian Risiko.

### Senin 30 Nov (malam ini): fondasi

- [ ] Balas DM: konfirmasi modul baru di atas Monday diterima, tanya saran jalur
- [ ] Buat repo `monday-guard` publik, lisensi MIT, `.gitignore` berisi `.env`
- [ ] `forge init`, pasang `reactive-lib-omni`, salin empat kontrak, `forge build` sampai lolos
- [ ] Wallet testnet baru; isi ETH Base Sepolia dan Unichain Sepolia; tukar lREACT lewat faucet

### Selasa 1 Des: loop pertama

- [ ] Tulis test guard dan reactive sampai hijau
- [ ] Deploy empat kontrak sesuai urutan, simpan alamat di `deployments.json`
- [ ] Alur 1 terbukti: `setLimit` di Base Sepolia sampai `LimitApplied` di Unichain Sepolia, tiga tx hash tercatat

### Rabu 2 Des: semua alur

- [ ] Alur fill, cancel dari venue, dan batas turun terbukti on-chain
- [ ] `runner/demo.ts` berjalan dari awal sampai akhir dan menulis `LOOP.md`

### Kamis 3 Des: runner dan latensi

- [ ] Tiga strategi berjalan lewat guard, taker mengisi order
- [ ] 10 loop per jalur, median dan maksimum latensi dicatat

### Jumat 4 Des: web

- [ ] Halaman Limit dan Loop
- [ ] Halaman History bila waktu cukup
- [ ] Draf README

### Sabtu 5 Des: kirim

- [ ] Rekam video di bawah 3 menit
- [ ] README final, cek ulang semua tautan dan tx hash
- [ ] Submit di DoraHacks sebelum 21.00 WIB

### Batas minimum yang harus jadi

Jika waktu habis, yang dikirim adalah: empat kontrak ter-deploy, script demo, `LOOP.md`, README, dan video. Runner dengan strategi asli Monday dan halaman web boleh dipotong; loop on-chain tidak boleh.

## Checklist submission dan README

Panitia meminta empat hal: repo publik, alamat kontrak, beberapa tx hash satu loop penuh, dan video di bawah tiga menit ([pengumuman resmi](https://blog.reactive.network/reactive-omni-buildathon-thirty-days-to-find-out-what-one-second-buys/)). Entry tanpa transaksi reactive dan callback tidak dinilai lebih lanjut.

- [ ] Repo `monday-guard` publik dan open-source
- [ ] Alamat empat kontrak di tiga chain
- [ ] Tx hash: event asal, transaksi reactive, callback, untuk jalur batas dan jalur fill
- [ ] Video di bawah 3 menit
- [ ] Jalur dipilih di DoraHacks

### Isi README, sesuai empat kriteria penilaian

| Kriteria | Yang ditunjukkan |
| --- | --- |
| Execution | Tabel alamat kontrak dan tabel tx hash per langkah loop, dengan tautan explorer |
| Integration | Bagian "Kenapa Reactive": venue tidak memanggil guard, batas dan eksekusi di chain berbeda, tetap jalan saat runner mati |
| Usefulness | Masalah nyata di Monday: tiga strategi menambah posisi yang sama dengan limit masing-masing |
| Craft | Diagram arsitektur, cara menjalankan test dan demo, tabel latensi, batasan yang jujur |

README juga wajib memuat bagian "Apa yang sudah ada sebelum event": Monday (terminal, analytics, governor) adalah karya lama dan hanya dipakai sebagai dependency lewat submodule; seluruh isi repo ini ditulis selama event. Tulis juga bahwa Perpl di Monad belum bisa disambungkan karena Monad belum didukung Reactive.

### Alur video

1. 0:00 - 0:20: masalahnya, tiga strategi dan satu posisi.
2. 0:20 - 1:00: set batas 100 di Base Sepolia, batas muncul di Unichain Sepolia, tampilkan tiga tx dan latensi.
3. 1:00 - 1:50: TWAP minta 25 dan dipotong jadi 10; fill tercatat lewat Reactive.
4. 1:50 - 2:30: matikan runner, turunkan batas ke 80, bid dibatalkan sendiri.
5. 2:30 - 2:50: halaman Loop dan penutup.

## Risiko dan rencana cadangan

Risiko terbesar bukan teknis: panitia bisa menilai ini project lama. Semua risiko teknis punya jalan keluar yang tidak mengubah desain.

| Risiko | Tanda | Tindakan |
| --- | --- | --- |
| Panitia menolak Monday sebagai dasar | Jawaban DM negatif | Hapus submodule, pakai strategi mini di runner. Kontrak dan loop tidak berubah |
| Nama di library berbeda dari docs | `forge build` gagal | Baca sumber `AbstractReactive` dan `AbstractCallback` di library yang di-pin, sesuaikan nama |
| Callback tidak sampai | Tidak ada `LimitApplied` setelah 1 menit | Cek utang kedua kontrak, saldo guard, gas limit, dan argumen `address(0)` pertama di payload |
| Subscription dua chain bermasalah | Event venue tidak memicu `react()` | Deploy `LimitRegistry` di Unichain Sepolia juga. Loop tetap lewat Lasna dan tetap sesuai jalur |
| Alamat reactive tidak sama dengan prediksi | Callback ditolak `CallbackNotAuthorized` | Deploy ulang guard dengan alamat reactive yang benar, lalu deploy ulang reactive |
| Saldo habis saat demo | Loop berhenti di tengah | Isi ulang, panggil `coverDebt()` di kedua kontrak, sediakan saldo lebih sebelum merekam |
| Waktu habis | Kamis malam runner belum jalan | Potong ke batas minimum di bagian Jadwal |

### Yang belum terverifikasi

- Kode kontrak belum di-compile; anggap sebagai draf yang harus lolos `forge build` dan test dulu.
- Nama persis di `reactive-lib-omni` diambil dari docs, bukan dari sumber library.
- Batas bawah gas callback 100.000 berasal dari README peserta lain.
- Angka gas untuk batas pindai dan batas pembatalan adalah perkiraan; ukur di test.
- Halaman DoraHacks tidak bisa dibuka saat riset; aturan diambil dari blog resmi Reactive. Cek halaman DoraHacks untuk aturan tambahan dan pilihan jalur.
- Apakah satu project boleh masuk lebih dari satu jalur belum diketahui.

---

# 2. Blueprint sistem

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

---

# 3. PRD

Monday Guard memberi trader satu batas posisi long per market yang berlaku untuk semua strategi sekaligus, dan menegakkannya on-chain tanpa bergantung pada server Monday. Versi ini adalah pilot testnet untuk Reactive Omni Buildathon, jalur Every Second Counts.

## Masalah

Di Monday, market maker, TWAP, dan Agentic Trade berjalan di akun yang sama dan masing-masing punya limit sendiri. Ketiganya bisa menambah posisi yang sama, sehingga total eksposur melewati yang diinginkan trader walau tiap strategi patuh pada limitnya.

Penjaga yang ada sekarang (risk gate dan governor) berjalan di server. Jika server atau governor mati, tidak ada yang menegakkan batas total.

## Tujuan dan bukan tujuan

| Tujuan | Ukuran berhasil |
| --- | --- |
| Satu batas long bersama lintas tiga strategi | `terisi + terbuka <= batas` selalu benar di guard |
| Penegakan tanpa keeper | Batas turun membatalkan bid saat runner mati, terbukti dengan tx hash |
| Lintas chain | Batas diset di Base Sepolia, ditegakkan di Unichain Sepolia |
| Bisa dijelaskan | Setiap pemotongan punya event on-chain dengan angka sebelum dan sesudah |
| Cepat | Median latensi satu loop di bawah 5 detik, dari minimal 10 loop per jalur |

Bukan tujuan versi ini: sisi short, penjualan otomatis, banyak trader, integrasi Perpl atau Monad, dana sungguhan, governor AI di dalam loop.

## Pengguna

| Persona | Kebutuhan | Yang dipakai |
| --- | --- | --- |
| Trader multi-strategi | Yakin total posisi tidak melewati angka yang ia tetapkan | Halaman Limit dan History |
| Juri buildathon | Memverifikasi loop on-chain dalam beberapa menit | Halaman Loop, README, `LOOP.md` |
| Developer Monday | Menyambungkan strategi tanpa menulis logika limit sendiri | `placeBid` di guard, runner |

## User story dan kriteria terima

| ID | Cerita | Kriteria terima |
| --- | --- | --- |
| US-1 | Sebagai trader, saya menetapkan batas long per market | `setLimit` berhasil; dalam 60 detik `LimitApplied` muncul di guard dengan nonce yang sama; UI berubah dari Pending ke Applied |
| US-2 | Sebagai trader, order yang melebihi sisa jatah dipotong, bukan gagal | Minta 25 saat sisa 10 menghasilkan order 10 dan event `Reserved(requested=25, accepted=10)` |
| US-3 | Sebagai trader, order ditolak jika jatah habis | Sisa 0 menghasilkan `Rejected`, tidak ada order di venue, transaksi tidak revert |
| US-4 | Sebagai trader, fill mengurangi jatah terbuka dan menambah terisi | Setelah `OrderFilled`, guard menunjukkan total yang sama lewat `FillApplied`, tanpa transaksi dari runner |
| US-5 | Sebagai trader, menurunkan batas membatalkan bid berlebih | Bid terbaru dibatalkan sampai `terisi + terbuka <= batas`; `Released` dengan alasan 2 |
| US-6 | Sebagai trader, batas tetap berlaku saat Monday mati | Dengan runner berhenti, US-5 tetap terjadi |
| US-7 | Sebagai trader, saya tahu kenapa order saya dipotong | Halaman History menampilkan kalimat dengan angka batas, terisi, terbuka, dan sisa saat itu |
| US-8 | Sebagai juri, saya melihat tiga transaksi tiap loop | Halaman Loop menampilkan tx asal, tx reactive, tx callback dengan tautan explorer dan latensi |
| US-9 | Sebagai developer, pembatalan dari sisi venue membebaskan jatah | `venueCancel` menghasilkan `Released` dengan alasan 3 |

## Kebutuhan fungsional

| ID | Kebutuhan | Prioritas |
| --- | --- | --- |
| FR-1 | Registry menyimpan batas per trader per market dengan nonce naik | P0 |
| FR-2 | Reactive meneruskan `LimitSet`, `OrderFilled`, `OrderCancelled` sebagai callback ke guard | P0 |
| FR-3 | Guard menghitung sisa jatah dan memotong atau menolak order | P0 |
| FR-4 | Guard hanya menerima callback dari proxy resmi dan dari reactive milik sendiri | P0 |
| FR-5 | Guard membatalkan bid terbaru saat batas turun | P0 |
| FR-6 | Semua pesan lintas chain idempoten | P0 |
| FR-7 | Script demo menjalankan skenario lengkap dan menulis `LOOP.md` | P0 |
| FR-8 | Runner menjalankan tiga strategi lewat guard | P1 |
| FR-9 | Web: set batas dan status penerapannya | P1 |
| FR-10 | Web: halaman Loop dengan tiga tx dan latensi | P1 |
| FR-11 | Indexer menyusun loop dari tiga chain dan menyajikan API | P1 |
| FR-12 | Web: halaman History dengan penjelasan pemotongan | P2 |
| FR-13 | Tema terang dan gelap | P2 |

## Kebutuhan non-fungsional

| Aspek | Kebutuhan |
| --- | --- |
| Kebenaran | Invarian `terisi + terbuka <= batas` lolos fuzz test, kecuali sesaat setelah batas diturunkan di bawah posisi terisi |
| Latensi | Median di bawah 5 detik, maksimum dilaporkan apa adanya |
| Ketahanan | Runner, indexer, dan web mati tidak mengubah perilaku kontrak |
| Biaya | Satu skenario demo penuh berjalan dengan saldo awal di Blueprint |
| Keterbacaan | Setiap fungsi publik punya NatSpec; README bisa diikuti dari nol |
| Keamanan | Lihat bagian 10; testnet saja, belum diaudit |

## Asumsi dan ketergantungan

- Reactive Lasna, Base Sepolia, dan Unichain Sepolia tersedia selama event.
- Library `reactive-lib-omni` sesuai dengan docs Omni.
- Panitia menerima modul baru di atas Monday; menunggu jawaban DM.

## Kriteria rilis (siap submit)

- [ ] Semua FR berprioritas P0 selesai dan teruji
- [ ] Minimal satu loop penuh per jalur dengan tx hash di `LOOP.md`
- [ ] 10 loop per jalur terukur, median dan maksimum di README
- [ ] Video di bawah 3 menit
- [ ] README memuat bagian karya lama dan batasan

## Pertanyaan terbuka

- Apakah panitia menyarankan jalur Reactive Meets AI untuk project ini?
- Apakah satu project boleh masuk dua jalur?

---

# 4. MVP

MVP adalah yang paling kecil yang masih dinilai juri: empat kontrak ter-deploy, satu script demo yang membuktikan empat alur on-chain, `LOOP.md`, README, dan video. Semua yang lain adalah lapisan di atasnya dan dipotong dari bawah jika waktu habis.

## Cakupan per prioritas

| Prioritas | Isi | Kenapa di tingkat ini |
| --- | --- | --- |
| P0 wajib | Empat kontrak, test Foundry, deploy ke tiga chain | Tanpa transaksi reactive dan callback, entry tidak dinilai |
| P0 wajib | `runner/demo.ts` dan `LOOP.md` | Menghasilkan tx hash dan angka latensi yang diminta |
| P0 wajib | README dan video di bawah 3 menit | Syarat submit |
| P1 penting | Runner dengan tiga strategi lewat guard | Menunjukkan kegunaan nyata untuk Monday |
| P1 penting | Halaman Limit dan Loop | Demo lebih mudah dipahami, menaikkan nilai Craft |
| P1 penting | Indexer + API + SQLite | Menyambung tiga kaki loop secara otomatis |
| P2 bonus | Halaman History ("kenapa dipotong") | Fitur pembeda, tapi bisa digantikan output script |
| P2 bonus | Tema terang, tampilan mobile, SSE | Polesan |
| P2 bonus | Pengerasan: `pause`, `withdraw`, minimum fill | Lihat bagian 10 |

## Definisi selesai untuk P0

| Item | Selesai jika |
| --- | --- |
| Kontrak | `forge build` bersih, semua test hijau, NatSpec lengkap |
| Deploy | Empat alamat di `deployments.json`, kontrak terverifikasi di explorer bila memungkinkan |
| Alur batas | `setLimit` sampai `LimitApplied`, tiga tx hash tercatat |
| Alur potong | `Reserved(requested=25, accepted=10)` tercatat |
| Alur fill | `OrderFilled` sampai `FillApplied`, tiga tx hash tercatat |
| Alur batas turun | `LimitApplied` dan `Released(reason=2)` dalam callback yang sama, runner dalam keadaan mati |
| Alur cancel venue | `venueCancel` sampai `Released(reason=3)` |
| Latensi | 10 loop jalur batas dan 10 loop jalur fill; median dan maksimum di README |
| README | Arsitektur, alamat, tx hash, cara menjalankan, karya lama, batasan |
| Video | Mengikuti alur video di bagian 1, di bawah 3 menit |

## Skenario terima MVP

Skenario ini dijalankan oleh `runner/demo.ts` dari awal sampai akhir tanpa campur tangan manual. Empat kolom terakhir adalah keadaan guard yang harus terbaca setelah tiap langkah.

| Langkah | Aksi | Batas | Terisi | Terbuka | Sisa |
| --- | --- | --- | --- | --- | --- |
| 0 | Deploy, belum ada batas | 0 | 0 | 0 | 0 |
| 1 | Agentic minta 10 sebelum batas ada: `Rejected` | 0 | 0 | 0 | 0 |
| 2 | `setLimit(100)`, tunggu `LimitApplied` | 100 | 0 | 0 | 100 |
| 3 | Agentic pasang 70, taker isi 70 | 100 | 70 | 0 | 30 |
| 4 | Market maker pasang 20 | 100 | 70 | 20 | 10 |
| 5 | TWAP minta 25, diterima 10 | 100 | 70 | 30 | 0 |
| 6 | Taker isi bid market maker 20 | 100 | 90 | 10 | 0 |
| 7 | Runner dimatikan, `setLimit(80)`, bid TWAP 10 dibatalkan | 80 | 90 | 0 | 0 |
| 8 | `setLimit(120)`, market maker pasang 20, admin `venueCancel` | 120 | 90 | 0 | 30 |

Langkah 7 sengaja berakhir dengan terisi di atas batas: guard tidak menjual posisi, hanya menolak order baru. Itu batasan yang ditulis di README, bukan bug.

## Urutan pemotongan jika waktu habis

1. Halaman History.
2. Tema terang dan tampilan mobile.
3. Indexer dan API; halaman Loop membaca dari `LOOP.md` yang di-commit.
4. Halaman Limit; batas diset lewat script.
5. Runner dengan strategi asli Monday; diganti strategi mini di script demo.

Yang tidak pernah dipotong: kontrak, deploy, script demo, `LOOP.md`, README, video.

## Yang sengaja tidak dibangun

| Tidak dibangun | Alasan | Tertulis di README sebagai |
| --- | --- | --- |
| Integrasi Perpl di Monad | Monad belum didukung Reactive | Roadmap |
| Sisi short dan batas neto | Menggandakan logika dan test | Roadmap |
| Penjualan otomatis posisi berlebih | Butuh venue dengan sisi ask dan harga | Batasan |
| Banyak trader per guard | Satu guard per trader cukup untuk pilot | Batasan |
| Governor AI di dalam loop | Hanya relevan untuk jalur Reactive Meets AI | Opsi lanjutan |
| Login, akun, email | Wallet sudah cukup sebagai identitas | Tidak disebut |

---

# 5. User flow

Ada enam alur: tiga dijalankan trader di web, dua dijalankan sistem tanpa manusia, dan satu untuk juri yang memverifikasi. Setiap alur mencatat pemicu, langkah, keadaan akhir, dan jalur gagalnya.

## Peta alur

| ID | Alur | Pelaku | Halaman | Prioritas |
| --- | --- | --- | --- | --- |
| F1 | Menetapkan batas pertama | Trader | Limit | P1 |
| F2 | Strategi memasang order | Runner dan guard | tidak ada | P0 |
| F3 | Fill dan cancel tercatat | Venue, Reactive, guard | tidak ada | P0 |
| F4 | Menurunkan batas | Trader, lalu Reactive dan guard | Limit | P0 |
| F5 | Melihat kenapa order dipotong | Trader | History | P2 |
| F6 | Memverifikasi loop | Juri | Loop | P1 |

## F1: menetapkan batas pertama

Pemicu: trader membuka halaman Limit untuk pertama kali. Keadaan awal: batas 0, semua order ditolak.

1. Trader membuka `/limit`. Halaman menampilkan "No limit yet. All orders are rejected."
2. Trader menekan Connect wallet dan memilih wallet.
3. Jika jaringan bukan Base Sepolia, tombol utama berubah menjadi "Switch to Base Sepolia".
4. Trader memilih market dan mengetik angka batas, misalnya 100.
5. Trader menekan "Set limit" dan menyetujui transaksi di wallet.
6. Halaman menampilkan langkah 1 dari 3 selesai (Base Sepolia), dengan tautan tx.
7. Halaman menunggu `LimitApplied` di guard. Status "Pending callback" dengan penghitung detik.
8. Saat event tiba, status menjadi "Applied in N s" dan ketiga langkah tercentang.

Keadaan akhir: batas di guard sama dengan batas di registry.

| Jalur gagal | Yang terjadi | Yang ditampilkan |
| --- | --- | --- |
| Wallet ditolak atau ditutup | Tidak ada transaksi | Form kembali ke keadaan semula, tanpa pesan error |
| Transaksi revert atau gas kurang | Batas tidak berubah | "Transaction failed. Your limit is unchanged." |
| Callback belum tiba setelah 60 detik | Batas lama masih berlaku di guard | "Still pending. The old limit applies until the callback lands." dan tautan ke halaman Loop |
| Angka tidak valid | Tombol nonaktif | "Enter a whole number of contracts." di bawah input |

## F2: strategi memasang order

Pemicu: salah satu strategi di runner ingin memasang bid. Tidak ada manusia di alur ini.

```mermaid
flowchart LR
  A[Strategi minta bid: MM, TWAP, Agentic] --> B[Guard hitung sisa = batas - terpakai]
  B --> C{Sisa jatah?}
  C -- cukup --> D[Diterima penuh: order masuk venue]
  C -- kurang --> E[Dipotong ke sisa: order masuk venue]
  C -- habis --> F[Ditolak: tanpa order di venue]
```

Guard memotong ke sisa jatah, dan hanya menolak jika sisa nol; ketiga hasil meninggalkan event on-chain.

1. Strategi memanggil `submit(strategy, price, qty)` di runner.
2. Runner mengirim `placeBid(market, strategy, price, qty)` dengan key operator.
3. Guard menghitung sisa, lalu memesan jatah dan memasang order di venue dalam transaksi yang sama.
4. Runner membaca `Reserved` atau `Rejected` dari receipt dan mengembalikan ukuran yang diterima ke strategi.
5. Strategi melanjutkan dengan ukuran yang diterima. TWAP mengurangi sisa target sebesar yang diterima, bukan yang diminta.

| Jalur gagal | Yang terjadi | Tindakan runner |
| --- | --- | --- |
| Batas belum diterapkan | `Rejected` dengan batas 0 | Catat, coba lagi pada siklus berikut |
| Bukan operator | Revert `NotOperator` | Berhenti, laporkan salah konfigurasi |
| RPC gagal atau timeout | Status tidak diketahui | Baca ulang receipt dari tx hash sebelum mengirim ulang |

## F3: fill dan cancel tercatat

Pemicu: taker mengisi order di venue, atau venue membatalkan order.

1. Venue mengeluarkan `OrderFilled` atau `OrderCancelled`.
2. Reactive menerima event, membuang yang basi atau ganda, lalu meminta callback.
3. Guard menerima `onFill` atau `onCancel`, memperbarui terisi dan terbuka.
4. Sisa jatah yang baru langsung berlaku untuk order berikutnya dari strategi mana pun.

Selama langkah 2 dan 3 berjalan, jumlah itu masih dihitung sebagai terbuka, jadi sisa jatah tidak pernah terlalu besar.

## F4: menurunkan batas

Pemicu: trader mengubah batas menjadi lebih kecil dari `terisi + terbuka`.

1. Trader mengetik batas baru di `/limit`. Halaman memberi tahu sebelum submit: "This will cancel up to N open contracts, newest first."
2. Trader menyetujui transaksi.
3. Reactive meneruskan batas baru ke guard.
4. Di dalam callback yang sama, guard membatalkan bid terbaru sampai `terisi + terbuka <= batas`.
5. Halaman menampilkan "Applied in N s" dan daftar order yang dibatalkan.

Jika posisi terisi sendiri sudah melebihi batas baru, halaman menampilkan "Filled size is above your limit. Guard will not sell it. New orders are rejected."

Alur ini tidak membutuhkan runner, indexer, atau web setelah langkah 2.

## F5: melihat kenapa order dipotong

1. Trader membuka `/history`.
2. Batang di atas menunjukkan terisi, terbuka, dan sisa terhadap batas.
3. Daftar di bawah menampilkan satu baris per keputusan, terbaru di atas.
4. Trader menekan baris yang dipotong. Panel detail menampilkan angka saat keputusan diambil dan tautan tx.

Contoh kalimat: "TWAP asked for 25. Guard accepted 10. Limit 100, filled 70, open 20, so 10 was left."

## F6: memverifikasi loop

1. Juri membuka `/loop` dari tautan di README, tanpa wallet.
2. Tabel menampilkan satu baris per loop: jenis, tx asal, tx reactive, tx callback, latensi.
3. Juri menekan satu tx. Explorer chain terkait terbuka di tab baru.
4. Ringkasan di atas tabel menampilkan jumlah loop, median, dan maksimum latensi per jalur.

Keadaan kosong: "No loops yet. Set a limit to create the first one." dengan tautan ke `/limit`.

---

# 6. UI UX

Web Monday Guard punya empat halaman dalam satu cangkang: Overview, Limit, History, Loop. Setiap halaman menjawab satu pertanyaan, dan angka eksposur yang sama (batas, terisi, terbuka, sisa) tampil dengan bentuk yang sama di semuanya.

Tampilan mengikuti repo Monday, bukan situs yang tayang: palet Dusk dengan aksen periwinkle, komponen dari `components/ui.tsx`, dan header aplikasi seperti `AppHeader` (56 px, latar `--canvas`, navigasi sebagai tab dalam satu track). Label tombol, navigasi, dan kepala kolom ditulis Title Case ("Set Limit", "Connect Wallet"); judul dan kalimat status tetap sentence case. Wireframe di bawah menunjukkan tata letak, bukan kapitalisasi akhir.

## Prinsip UX

1. **Angka dulu.** Batas, terisi, terbuka, dan sisa selalu terlihat tanpa menggulir.
2. **Status lintas chain selalu eksplisit.** Pengguna tidak pernah menebak apakah batas sudah diterapkan; ada Pending atau Applied dengan detiknya.
3. **Setiap klaim bisa dicek.** Angka dan status yang berasal dari chain punya tautan tx.
4. **Jujur soal batasan.** Halaman menyebut apa yang tidak dilakukan Guard di tempat hal itu relevan.
5. **Bisa dibaca tanpa wallet.** Hanya "Set limit" yang butuh wallet.

## Arsitektur informasi

| Rute | Pertanyaan yang dijawab | Butuh wallet | Prioritas |
| --- | --- | --- | --- |
| `/` | Berapa eksposur saya sekarang dan apakah batasnya aktif? | Tidak | P1 |
| `/limit` | Berapa batas saya, dan bagaimana mengubahnya? | Ya, untuk mengubah | P1 |
| `/history` | Kenapa order saya dipotong atau ditolak? | Tidak | P2 |
| `/loop` | Apakah loop on-chain benar terjadi, dan seberapa cepat? | Tidak | P1 |

## Cangkang

```text
+--------------------------------------------------------------------------+
| [logo] Monday  Guard     Overview  Limit  History  Loop                  |
|                              [BTC-PERP v]  [o Testnet]  [Connect wallet] |
+--------------------------------------------------------------------------+
|                               isi halaman                                |
+--------------------------------------------------------------------------+
| Testnet pilot. Unaudited.      Contracts  GitHub  Built on Reactive      |
+--------------------------------------------------------------------------+
```

- Header setinggi 56 px, latar `--canvas`, garis bawah `--line`. Tautan aktif berwarna `--fg`, lainnya `--fg-2`.
- Pemilih market adalah dropdown; versi pertama hanya berisi BTC-PERP.
- Pil jaringan menampilkan "Testnet" dengan titik `--bid-fg`; jika indexer tertinggal lebih dari 30 detik, titik menjadi `--warn` dan teks "Data delayed".
- Tombol wallet: "Connect wallet", lalu alamat dipendekkan. Menu berisi Copy address dan Disconnect.
- Footer memuat catatan testnet, tautan ke alamat kontrak, dan repo.

## Overview (`/`)

Tujuan: satu layar yang menunjukkan keadaan batas dan aktivitas terakhir.

```text
One limit. Three strategies. No keeper.
Guard holds every Monday strategy to one long limit, enforced on-chain.

+------------------------------------------------------------------------+
| EXPOSURE  BTC-PERP                                  [Applied in 2 s]   |
|                                                                        |
|  Limit        Filled       Open         Remaining                      |
|  100          70           20           10                             |
|                                                                        |
|  [##############################======....]|                          |
|   filled 70                     open 20  ^ limit 100                   |
+------------------------------------------------------------------------+

+--------------------------+  +--------------------------+  +------------+
| BY STRATEGY              |  | LAST DECISIONS           |  | LATENCY    |
| o Market maker   20 open |  | TWAP asked 25, got 10    |  | Limit  2 s |
| o TWAP           10 open |  | MM   asked 20, got 20    |  | Fill   2 s |
| o Agentic       70 filled|  | Agentic asked 70, got 70 |  | 24 loops   |
+--------------------------+  +--------------------------+  +------------+
```

| Wilayah | Isi | Data |
| --- | --- | --- |
| Hero | Baris pembuka dan satu kalimat penjelas | Statis |
| Kartu Exposure | Empat Stat, batang eksposur, pil status batas | `GET /markets/:market/exposure` |
| By strategy | Per strategi: terbuka dan terisi | `GET /markets/:market/exposure` (bagian `byStrategy`) |
| Last decisions | Lima keputusan terakhir, tautan ke History | `GET /markets/:market/events?limit=5` |
| Latency | Median per jalur dan jumlah loop, tautan ke Loop | `GET /stats/latency` |

| Keadaan | Tampilan |
| --- | --- |
| Memuat | Kerangka abu `--raised` berbentuk sama, tanpa spinner besar |
| Belum ada batas | Kartu Exposure menampilkan "No limit yet. All orders are rejected." dan tombol "Set limit" |
| Terisi di atas batas | Bagian batang melewati garis batas berwarna `--ask`; teks "Filled size is above your limit. Guard will not sell it." |
| API gagal | Pita di atas kartu: "Can't reach the indexer. Numbers may be stale." dan tombol Retry |

## Limit (`/limit`)

Tujuan: mengubah batas dan melihat penerapannya lintas chain.

```text
Limit
Set on Base Sepolia. Enforced on Unichain Sepolia.

+-------------------------------------+  +-------------------------------+
| MAX LONG  BTC-PERP                  |  | PROPAGATION                   |
|                                     |  |                               |
|  Current   100 contracts            |  |  (v) Origin    Base Sepolia   |
|                                     |  |      0x12ab...9f0e  [copy]    |
|  New limit                          |  |   |                           |
|  [                 80 ] contracts   |  |  (v) Reactive  Lasna          |
|                                     |  |      0x77c1...04aa  [copy]    |
|  This will cancel up to 10 open     |  |   |                           |
|  contracts, newest first.           |  |  (v) Callback  Unichain       |
|                                     |  |      0x9e02...b1c3  [copy]    |
|  [ Set limit ]                      |  |                               |
+-------------------------------------+  |  Applied in 2 s               |
                                         +-------------------------------+
```

| Unsur | Perilaku |
| --- | --- |
| Current | Batas yang berlaku di guard, bukan di registry. Jika berbeda, tampilkan keduanya dengan pil Pending |
| Input New limit | Hanya bilangan bulat tidak negatif. Rata kanan, kelas `.num` (Public Sans) |
| Pratinjau dampak | Dihitung di klien dari eksposur saat ini: naik, turun tanpa pembatalan, turun dengan pembatalan N, atau di bawah terisi |
| Tombol utama | "Connect wallet", "Switch to Base Sepolia", "Set limit", "Confirm in wallet...", "Setting limit..." sesuai keadaan |
| Panel Propagation | Loop stepper tegak tiga simpul. Simpul terisi satu per satu; penghitung detik berjalan sampai Callback selesai |
| Riwayat batas | Tabel di bawah: waktu, batas, nonce, latensi, tautan tx |

| Pratinjau dampak | Teks |
| --- | --- |
| Naik | "Adds N contracts of room." |
| Turun, masih muat | "No orders are cancelled." |
| Turun, perlu batal | "This will cancel up to N open contracts, newest first." |
| Di bawah terisi | "Filled size (N) is above this limit. Guard will not sell it. New orders are rejected." |
| Nol | "A limit of 0 rejects every order." |

## History (`/history`)

Tujuan: menjelaskan setiap keputusan guard dalam bahasa biasa.

```text
History
Every decision Guard made, newest first.

[All] [Trimmed] [Rejected] [Released] [Fills] [Limits]     [All strategies v]

+------------------------------------------------------------------------+
| 18:42:10  o TWAP     [Trimmed]   Asked 25, got 10          0x4e...1a > |
| 18:41:55  o MM       [Reserved]  Asked 20, got 20          0x8b...77 > |
| 18:41:31  o Agentic  [Fill]      70 of 70 filled           0xc0...5d > |
| 18:41:02    Limit    [Applied]   Limit set to 100 in 2 s   0x12...0e > |
+------------------------------------------------------------------------+
```

Menekan satu baris membuka panel detail di kanan (di mobile: lembar dari bawah).

```text
TWAP asked for 25. Guard accepted 10.

  Limit      100
  Filled      70
  Open        20
  Room left   10   <- accepted

[##############################======....]|

Transaction  0x4e21...9c1a  [copy] [open]
Order        #3 on DemoVenue
```

| Jenis baris | Kalimat |
| --- | --- |
| Reserved penuh | "{strategy} asked for {n}. Guard accepted all of it." |
| Trimmed | "{strategy} asked for {n}. Guard accepted {m}." |
| Rejected | "{strategy} asked for {n}. Guard rejected it: no room left." atau "...: no limit set yet." |
| Released, alasan 1 | "{strategy} cancelled order #{id}. {n} contracts freed." |
| Released, alasan 2 | "Limit dropped to {x}. Guard cancelled order #{id}. {n} contracts freed." |
| Released, alasan 3 | "The venue cancelled order #{id}. {n} contracts freed." |
| Fill | "Order #{id}: {m} of {n} filled." |
| Limit | "Limit set to {x} in {t} s." |

## Loop (`/loop`)

Tujuan: bukti untuk juri. Tidak ada aksi, hanya data dan tautan.

```text
Loop
Origin event -> Reactive -> callback. Every hop is a transaction you can open.

+----------------+  +----------------+  +----------------+
| LIMIT PATH     |  | FILL PATH      |  | CANCEL PATH    |
| 12 loops       |  | 31 loops       |  | 4 loops        |
| median 2 s     |  | median 2 s     |  | median 3 s     |
| max 5 s        |  | max 6 s        |  | max 4 s        |
+----------------+  +----------------+  +----------------+

[All] [Limit] [Fill] [Cancel]

 Time      Path    Origin           Reactive         Callback         Latency
 18:42:31  Fill    0x4e...1a (Uni)  0x77...aa (Las)  0x9e...c3 (Uni)  2 s
 18:41:02  Limit   0x12...0e (Base) 0x5c...31 (Las)  0xa4...09 (Uni)  2 s
 18:40:44  Limit   0x33...b2 (Base) pending          pending          14 s ...
```

- Angka di wireframe adalah contoh tata letak, bukan hasil ukur.
- Baris yang belum selesai menampilkan "pending" dan penghitung detik berjalan berwarna `--warn`.
- Setiap hash membuka explorer chain yang sesuai di tab baru.
- Latensi dihitung dari cap waktu on-chain; tooltip menjelaskan resolusinya satu detik.

## Responsif

| Lebar | Perubahan |
| --- | --- |
| 1024 px ke atas | Tata letak seperti wireframe |
| 640 sampai 1023 px | Kartu bertumpuk dua kolom; panel Propagation pindah ke bawah form |
| Di bawah 640 px | Satu kolom; navigasi menjadi bar bawah empat ikon berlabel; tabel Loop menjadi kartu per loop |

## Umpan balik dan error

| Kejadian | Umpan balik |
| --- | --- |
| Transaksi dikirim | Tombol berubah "Setting limit...", simpul Origin berjalan |
| Transaksi terkonfirmasi | Toast "Limit sent. Waiting for the callback." |
| Callback tiba | Toast "Limit applied in N s.", pil menjadi Applied |
| Transaksi gagal | Toast "Transaction failed. Your limit is unchanged." |
| Jaringan salah | Tombol "Switch to Base Sepolia"; tidak ada toast |
| Callback lebih dari 60 detik | Teks tetap di panel: "Still pending. The old limit applies until the callback lands." |

---

# 7. Design system

Monday Guard memakai design system Monday apa adanya dari repo `moudybk1/monday` (branch `main`): palet "Dusk" dengan permukaan biru-hitam dan satu aksen periwinkle `#a3b3ee`, huruf Host Grotesk untuk teks dan Public Sans untuk angka. Sumbernya tiga berkas di `apps/web`: `app/globals.css` (token dan kelas), `components/ui.tsx` (komponen dan logo), dan `app/layout.tsx` (huruf), dibaca 30 November 2026.

Situs mondaytrade.xyz masih menayangkan tampilan lama (aksen oranye, Manrope); repo adalah acuan.

## Prinsip (dari repo)

1. **Gelap dulu.** Hampir hitam, tidak pernah hitam murni, dengan empat tingkat permukaan yang berdekatan.
2. **Terbaca dulu.** 13 px adalah ukuran kerja dan tidak ada teks di bawah 12 px. Hierarki datang dari nada dan berat teks, bukan dari skala.
3. **Warna dijatah.** Hijau dan coral hanya berarti bid dan ask. Periwinkle berarti "ini milik Monday": brand, order, dan aksi Monday. Aksen tidak pernah menandai untung atau rugi. Sisanya abu.
4. **Panel bertepi tegas** dan menggulir di dalam dirinya; di desktop halaman tidak menggulir.
5. **Aturan bentuk:** panel 6 px, kontrol 4 px, tidak ada yang lebih bulat.
6. **Gerak hanya mengonfirmasi perubahan.** Tidak ada yang berulang kecuali satu indikator live.

## Brand

| Unsur | Aturan |
| --- | --- |
| Nama produk | Monday Guard. Di header: `Wordmark` Monday, lalu kata "Guard" berwarna `--fg-2` |
| Mark | "Dusk": matahari setengah terbenam di cakrawala dengan pantulan tiga batang yang memudar (opasitas 0,9, 0,6, 0,35) |
| Sumber logo | Komponen `Mark` dan `Wordmark` di `components/ui.tsx`. Pakai langsung dari submodule; jangan digambar ulang |
| Warna logo | Mark memakai `var(--accent)`; huruf wordmark mengikuti warna teks |
| Ukuran | Wordmark 24 px di header aplikasi (tinggi 56 px), 26 px di header situs (tinggi 64 px) |
| Favicon | `app/icon.svg`: mark `#A3B3EE` di atas kotak `#1C2029` bersudut 7 |
| Tema | Selalu gelap: `data-theme="dark"` dikunci di root layout. Token terang masih ada di CSS, tapi Guard gelap saja |
| Ikon | `@phosphor-icons/react` |
| Baris pembuka | "One limit. Three strategies. No keeper." |

CSS merujuk berkas `monday-tokens.css` dari brand kit, tetapi berkas itu tidak ada di repo. Jika brand kit memuat aturan lain, bagian ini perlu disesuaikan.

## Warna (token di `globals.css`)

| Token | Gelap (dipakai) | Terang (ada di CSS) | Dipakai untuk |
| --- | --- | --- | --- |
| `--void` | `#090a0e` | `#eceef3` | Latar halaman |
| `--canvas` | `#0e1015` | `#f5f6f9` | Panel, header aplikasi |
| `--raised` | `#151821` | `#ffffff` | Input, skeleton, track navigasi |
| `--raised-2` | `#1c2029` | `#e9ecf2` | Hover, item navigasi aktif, trek batang |
| `--line` | `#ffffff12` | `#171a2114` | Garis panel, pemisah |
| `--line-2` | `#ffffff21` | `#171a2129` | Garis kontrol |
| `--fg` | `#e7e9ee` | `#171a21` | Teks utama |
| `--fg-2` | `#a4abb9` | `#4a5160` | Teks sekunder |
| `--fg-3` | `#848b9b` | `#666d7d` | Label |
| `--accent` | `#a3b3ee` | `#4659a8` | Brand dan aksi utama saja |
| `--accent-fg` | `#0e1015` | `#ffffff` | Teks di atas aksen |
| `--bid` / `--bid-fg` | `#5dbb9c` / `#74cbae` | `#1a7a5f` / `#146650` | Sisi beli |
| `--ask` / `--ask-fg` | `#e3867b` / `#ec9a90` | `#b5463d` / `#9e3b33` | Sisi jual, penolakan |
| `--ask-deep` | `#b85a50` | `#96362f` | Hover tombol bahaya, notice kritis |
| `--warn` | `#e2c07d` | `#8f6312` | Menunggu, peringatan |
| `--cat-1` sampai `--cat-5` | `#7fa8e0`, `#d493b0`, `#c9b07a`, `#a99be0`, `#6db9c4` | `#3d6fb8`, `#b04b78`, `#866a1f`, `#6a55c2`, `#1f7f8c` | Seri pada grafik saja |

Aksen periwinkle di atas `--canvas` berkontras sekitar 9:1.

## Warna semantik Guard (diturunkan)

| Makna | Pakai | Alasan |
| --- | --- | --- |
| Terisi (filled) | `--bid` | Posisi long berasal dari bid |
| Terbuka (open) | `--accent` | Order terbuka adalah order milik Monday, sesuai makna aksen |
| Sisa (remaining) | `--raised-2` | Trek kosong |
| Di atas batas | `--ask` | Bagian batang yang melewati garis batas |
| Garis batas | `--fg` | Garis tegak 1 px dengan label angka |
| Applied | `Tag` tone `bid` | - |
| Pending | `Tag` tone `warn` dengan `.live-dot` | - |
| Rejected | `Tag` tone `ask` | - |
| Trimmed | `Tag` tone `accent` | Keputusan Guard sendiri |
| Reserved, Released, Fill | `Tag` tone `neutral` | Warna dijatah |
| Strategi | `Tag` tone `neutral` berisi nama | `--cat-*` hanya jika sebuah grafik memecah per strategi |

Warna tidak pernah menjadi satu-satunya pembawa makna: setiap tag memuat kata.

## Tipografi

Tiga huruf dari `next/font/google`: Host Grotesk untuk teks (`--font-text`), Public Sans untuk semua angka lewat kelas `.num` (`--font-numbers`, digit tabular, tanpa ligatur), dan Geist Mono 400/500 (`--font-figures`) hanya untuk hash, alamat, dan transaksi.

| Gaya | Ukuran | Berat | Catatan | Sumber |
| --- | --- | --- | --- | --- |
| `.display` | Per pemakaian | 550 | Jarak huruf -0.032em, tinggi baris 1.04, `text-wrap: balance`, gradasi teks ke kanan | Repo |
| Body | 14 px / 1.5 | 400 | Bawaan `body` | Repo |
| Ukuran kerja | 13 px | 400 sampai 600 | Tabel, panel, field, notice | Repo |
| Judul panel | 13 px | 600 | Header `Panel` | Repo |
| `.label` | 12 px / 1.2 | 500 | `--fg-3`, Title Case | Repo |
| Tag | 12 px | 500 | - | Repo |
| Tombol | 13, 13, 14, 15 px | 500 | Untuk ukuran `xs`, `sm`, `md`, `lg` | Repo |
| H1 halaman Guard | 28 px / 32 | 550 | Kelas `.display` | Diturunkan |
| Angka besar (Stat) | 28 px / 32 | 500 | Kelas `.num` | Diturunkan |

Tidak ada teks di bawah 12 px.

## Bentuk, ruang, gerak

| Hal | Nilai di repo |
| --- | --- |
| Sudut | Kontrol 4 px (`rounded-sm`), panel 6 px. Track navigasi header 8 px dengan item 6 px. Kaca landing (`.frost`, 24 px) hanya untuk landing |
| Garis | Panel 1 px `--line`; kontrol 1 px `--line-2` |
| Lebar konten | Maksimum 1320 px; padding sisi 16 px, 32 px mulai `sm` |
| Header aplikasi | 56 px, latar `--canvas`, garis bawah `--line`; navigasi sebagai tab dalam satu track `--raised`, item 36 px, teks 15 px / 500, yang aktif berlatar `--raised-2` |
| Fokus | Outline 2 px `--accent`, offset 1 px |
| Easing | `cubic-bezier(0.16, 1, 0.3, 1)` (`--ease-out-expo`) |
| Transisi kontrol | 150 ms |
| Baris berubah | Kelas `.flash`, 0,7 detik |
| Angka berubah | Kelas `.flash-num`, 0,9 detik |
| Indikator live | Kelas `.live-dot`, denyut 1,6 detik |
| Masuk bertahap | Kelas `.rise`, 0,6 detik, jeda 60 ms per item |
| Gerak dikurangi | Semua animasi hanya berjalan saat `prefers-reduced-motion: no-preference` |

## Komponen yang sudah ada di repo

Semua diekspor dari `apps/web/components/ui.tsx`. Pakai ulang lewat submodule atau salin berkasnya ke `web/` dan catat asalnya di README.

| Komponen | Spesifikasi |
| --- | --- |
| `Button`, `ButtonLink` | Varian `primary` (latar aksen, hover kecerahan 110%), `ghost` (garis `--line-2`, hover `--raised-2`), `quiet` (teks `--fg-2`, hover `--raised`), `danger` (garis ask, hover `--ask-deep`), `inverse`. Tinggi `xs` 24, `sm` 28, `md` 36, `lg` 44 px. Sudut 4 px, turun 1 px saat ditekan, opasitas 40% saat nonaktif |
| `Tag` | Tinggi 20 px, padding 6 px, 12 px / 500, sudut 4 px, bergaris, huruf awal kapital. Tone `neutral`, `accent`, `solid`, `bid`, `ask`, `warn` |
| `Panel` | Garis 1 px `--line`, sudut 6 px, latar `--canvas`; header 32 px dengan judul 13 px / 600 dan sisi kanan 13 px `--fg-3`; isi menggulir sendiri |
| `Field`, `INPUT` | Label 13 px / 500. Input 36 px, sudut 4 px, garis `--line-2`, latar `--raised`, teks 14 px, fokus bergaris aksen. Hint 13 px `--fg-3`; error 13 px `--ask-fg` dengan `role="alert"` |
| `Notice` | Pita 13 px bersudut 4 px. Tone `neutral`, `warn`, `ask` |
| `Skeleton` | Blok `--raised` bersudut 4 px, berdenyut hanya saat gerak diizinkan |
| `Mark`, `Wordmark` | Logo |
| Kelas utilitas | `.num`, `.label`, `.display`, `.panel`, `.scroll`, `.flash`, `.flash-num`, `.live-dot`, `.rise` |

## Komponen baru untuk Guard (diturunkan)

| Komponen | Spesifikasi |
| --- | --- |
| Stat | `.label` di atas, angka 28 px `.num` berat 500, satuan 13 px `--fg-2` |
| Exposure bar | Tinggi 12 px, sudut 4 px, trek `--raised-2`; segmen terisi `--bid` lalu terbuka `--accent`; garis batas 1 px `--fg`; legenda memakai `.label` |
| Loop stepper | Tiga simpul (Origin, Reactive, Callback) dengan garis `--line-2`; selesai `--bid-fg`, berjalan `--warn` dengan `.live-dot`, belum `--fg-3` |
| Tx link | Geist Mono 13 px, hash dipendekkan, ikon panah keluar Phosphor, `--fg-2` menjadi `--fg` saat hover; tombol salin `Button` varian `quiet` ukuran `xs` |
| Tabel | Di dalam `Panel`; kepala kolom `.label`; baris 13 px; angka `.num` rata kanan; pemisah `--line`; baris baru memakai `.flash` |
| Toast | `Notice` di kanan bawah, hilang setelah 5 detik |
| Empty state | Satu kalimat `--fg-2` dan satu `Button` varian `ghost` |

## Token sebagai CSS

Salin blok ini apa adanya dari `globals.css`, atau impor berkasnya dari submodule. Jangan mengetik ulang angkanya.

```css
:root,
[data-theme="dark"] {
  --void: #090a0e;
  --canvas: #0e1015;
  --raised: #151821;
  --raised-2: #1c2029;
  --line: #ffffff12;
  --line-2: #ffffff21;
  --fg: #e7e9ee;
  --fg-2: #a4abb9;
  --fg-3: #848b9b;
  --accent: #a3b3ee;
  --accent-fg: #0e1015;
  --bid: #5dbb9c;
  --ask: #e3867b;
  --ask-deep: #b85a50;
  --bid-fg: #74cbae;
  --ask-fg: #ec9a90;
  --warn: #e2c07d;
  --cat-1: #7fa8e0;
  --cat-2: #d493b0;
  --cat-3: #c9b07a;
  --cat-4: #a99be0;
  --cat-5: #6db9c4;
  color-scheme: dark;
}
```

```ts
// app/layout.tsx, sama seperti repo Monday
import { Geist_Mono, Host_Grotesk, Public_Sans } from 'next/font/google';

const sans = Host_Grotesk({ subsets: ['latin'], variable: '--font-text', display: 'swap' });
const numbers = Public_Sans({ subsets: ['latin'], variable: '--font-numbers', display: 'swap' });
const mono = Geist_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-figures', display: 'swap', preload: false });
// <html lang="en" data-theme="dark" className={`${sans.variable} ${numbers.variable} ${mono.variable}`}>
```

## Gaya tulisan

| Tempat | Aturan | Contoh |
| --- | --- | --- |
| Judul dan kalimat status | Sentence case, pendek, deklaratif | "No limit yet. All orders are rejected." |
| Navigasi, tombol, label, kepala kolom | Title Case, mengikuti repo | "Set Limit", "Connect Wallet", "Open Interest" |
| Tag | Huruf awal kapital | "Applied", "Trimmed" |
| Angka | Selalu dengan satuan | "10 contracts", "2 s" |

| Lakukan | Hindari |
| --- | --- |
| "Guard accepted 10 of 25." | "Oops! Your order couldn't be fully processed." |
| "Applied in 2 s" | "Successfully synchronized across chains" |
| "Guard will not sell filled size." | Janji keuntungan atau kata "safe" tanpa syarat |

Setiap halaman memuat catatan tetap: "Testnet pilot. Unaudited."

## Aksesibilitas

- Tidak ada teks di bawah 12 px; `--fg-3` hanya untuk label, bukan isi.
- Semua kontrol bisa dicapai dengan keyboard, dengan cincin fokus bawaan repo.
- Tag dan batang eksposur punya teks yang menyebut angkanya.
- Di mobile, aksi utama memakai tombol ukuran `lg` (44 px).

## Selisih dengan situs yang tayang

| Unsur | Repo (acuan) | mondaytrade.xyz saat dicek |
| --- | --- | --- |
| Aksen | Periwinkle `#a3b3ee` | Oranye `#ffa630` |
| Huruf teks | Host Grotesk | Manrope |
| Logo | Mark Dusk berwarna aksen | Mark lama berwarna `#FFA630` |
| Permukaan | Biru-hitam (`#0e1015`) | Hitam netral (`#0c0d10`) |

Situs tayang tertinggal dari repo. Web Monday Guard mengikuti repo.

---

# 8. API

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

---

# 9. Database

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

---

# 10. Security

Monday Guard adalah pilot testnet yang belum diaudit; tidak ada dana sungguhan yang boleh disentuhnya. Yang dilindungi di sini adalah kebenaran batas: tidak ada pihak selain trader yang bisa melonggarkannya, dan tidak ada pesan palsu yang bisa mengubah hitungan.

## Aset dan asumsi kepercayaan

| Aset | Kenapa penting |
| --- | --- |
| Batas di guard | Inti produk. Jika bisa dinaikkan pihak lain, produk gagal |
| Hitungan terisi dan terbuka | Jika bisa dimanipulasi turun, batas terlewati |
| Key owner, operator, deployer | Mengendalikan kontrak dan order |
| Saldo kontrak (lREACT, ETH testnet) | Jika habis, loop berhenti |
| Kepercayaan juri pada data UI | Angka yang salah merusak klaim |

| Pihak | Diasumsikan |
| --- | --- |
| Reactive Network | Mengantar event yang benar dan callback tepat waktu. Jika berhenti, lihat ancaman T10 |
| Callback proxy dan system contract | Alamat resmi dari docs Reactive |
| `DemoVenue` | Jujur, karena milik tim. Venue sungguhan butuh kontrol tambahan (T12) |
| RPC publik | Bisa lambat atau salah; angka penting dicek ulang ke chain |

## Model ancaman

| ID | Ancaman | Dampak | Kontrol | Status |
| --- | --- | --- | --- | --- |
| T1 | Siapa pun memanggil `onLimitSet`, `onFill`, `onCancel` langsung | Batas atau hitungan palsu | `onlyServiceProvider`: hanya callback proxy | Ada di kode |
| T2 | Kontrak reactive lain mengirim callback lewat proxy resmi | Sama | `onlyCallbackSender(reactive)`: alamat pengirim ditimpa proxy, dicocokkan dengan reactive milik sendiri | Ada di kode |
| T3 | Log palsu dikirim ke `react()` | Callback atas event yang tidak pernah terjadi | `onlySystem` | Ada di kode |
| T4 | Event dari kontrak atau chain lain | Batas dari registry palsu | Subscription dikunci ke alamat; `react()` memeriksa ulang `chainId` dan `contractAddress` | Ada di kode |
| T5 | Orang lain menetapkan batas untuk trader | Batas dilonggarkan | `setLimit` hanya untuk `msg.sender`; subscription memfilter `topic1 = trader` | Ada di kode |
| T6 | Duplikat, replay, urutan terbalik | Hitungan ganda atau batas lama menimpa yang baru | Nonce batas, total terisi kumulatif, `cancelForwarded`; diperiksa di reactive dan lagi di guard | Ada di kode |
| T7 | Key operator bocor | Penyerang memasang dan membatalkan bid | Operator tidak bisa mengubah batas atau menarik dana; kerusakan dibatasi oleh batas itu sendiri; owner mengganti lewat `setOperator` | Ada di kode |
| T8 | Key owner atau trader bocor | Batas dinaikkan, operator diganti | Wallet terpisah per peran; hardware wallet untuk produksi | Diterima di testnet |
| T9 | Banyak fill kecil lewat `fill()` yang terbuka | Tiap fill memicu satu transaksi reactive dan satu callback berbayar; saldo terkuras | Pantau saldo; ukuran fill minimum di venue | Pengerasan P2 |
| T10 | Saldo habis atau Reactive berhenti | Fill tidak tercatat (konservatif); penurunan batas tidak diterapkan (berbahaya) | `coverDebt()`, peringatan saldo di `/health`, saklar `pause()` lokal milik owner | Sebagian; `pause()` P2 |
| T11 | Callback batas kehabisan gas saat membatalkan banyak bid | Callback revert, batas baru tidak tersimpan | Batas pindai 60 dan batas pembatalan 8 per panggilan; `enforce(market)` terbuka untuk melanjutkan; ukur gas terburuk di test | Ada di kode; angka perlu diukur |
| T12 | Venue berbahaya memanggil balik guard | Hitungan rusak | Fungsi order hanya untuk operator, callback hanya untuk proxy; jatah dicatat sebelum panggilan keluar | Cukup untuk demo; `ReentrancyGuard` P2 |
| T13 | Jendela antara `LimitSet` dan `LimitApplied` | Selama beberapa detik batas lama masih berlaku; order bisa masuk di atas batas baru | Latensi diukur dan ditampilkan; penurunan batas membatalkan bid yang sempat masuk | Diterima, didokumentasikan |
| T14 | Alamat reactive salah saat deploy guard | Semua callback ditolak | Prediksi alamat, cek kesamaan setelah deploy, uji asap | Prosedur deploy |
| T15 | ETH di guard tidak bisa ditarik | Dana testnet terjebak | `withdraw(to, amount)` khusus owner | Pengerasan P2 |
| T16 | Aritmetika | Underflow menghentikan callback | Solidity 0.8 dengan pemeriksaan bawaan; `unchecked` hanya untuk penghitung loop; fuzz test invarian | Ada di kode; test wajib |
| T17 | `originTimestamp` dipalsukan | Angka latensi salah | Hanya dipakai untuk tampilan, tidak untuk logika | Ada di kode |

## Yang bisa dan tidak bisa dilakukan tiap peran

| Aksi | Trader/owner | Operator | Callback proxy + reactive | Publik |
| --- | --- | --- | --- | --- |
| Menetapkan batas | Ya | Tidak | Hanya meneruskan | Tidak |
| Memasang bid dalam batas | Ya | Ya | Tidak | Tidak |
| Membatalkan bid | Ya | Ya | Saat batas turun | Lewat `enforce`, hanya jika melebihi batas |
| Mencatat fill | Tidak | Tidak | Ya | Tidak |
| Mengganti operator | Ya | Tidak | Tidak | Tidak |
| Melunasi utang kontrak | Ya | Ya | Tidak | Ya (`coverDebt`) |

## Manajemen key

| Key | Dipakai untuk | Disimpan di | Saldo |
| --- | --- | --- | --- |
| Deployer/owner/trader | Deploy, `setLimit`, `setOperator` | Wallet testnet baru; `.env` lokal untuk script | ETH testnet secukupnya |
| Operator | `placeBid`, `cancelBid` | `.env` runner | Hanya ETH Unichain Sepolia untuk gas |
| Taker | `fill` | `.env` script taker | Hanya gas |
| Admin venue | `venueCancel` | Sama dengan deployer di demo | - |

- Tidak ada key mainnet Monday, key API Perpl, atau `.env` lama yang masuk ke repo atau mesin build ini.
- `.env` ada di `.gitignore` sejak commit pertama; repo memuat `.env.example` tanpa nilai.
- Jalankan pemindai rahasia (misalnya gitleaks) sebelum repo dibuat publik dan sebelum submit.
- Key yang pernah ter-commit dianggap bocor: ganti wallet, jangan hanya menghapus commit.

## Kontrak: daftar periksa

- [ ] Setiap fungsi callback memakai `onlyServiceProvider` dan `onlyCallbackSender`
- [ ] `react()` memakai `onlySystem` dan tidak pernah revert untuk input yang tidak cocok
- [ ] Argumen pertama setiap payload adalah `address(0)`
- [ ] Test: pemanggil bukan proxy ditolak; alamat reactive salah ditolak
- [ ] Test: nonce lama, fill ganda, fill terbalik tidak mengubah keadaan
- [ ] Fuzz: `terisi + terbuka <= batas` setelah urutan `placeBid`, `fill`, `cancel` apa pun
- [ ] Test gas terburuk untuk `onLimitSet` dengan 8 pembatalan di bawah gas limit callback
- [ ] Alamat proxy dan system contract dicocokkan dengan docs Reactive saat deploy
- [ ] Alamat reactive hasil deploy sama dengan yang tertanam di guard
- [ ] Kontrak diverifikasi di explorer agar juri bisa membaca sumbernya

## Web, API, dan indexer

| Area | Kontrol |
| --- | --- |
| Wallet | Web hanya meminta satu jenis transaksi: `setLimit` ke alamat registry yang ditampilkan. Tidak ada `approve`, tidak ada tanda tangan pesan |
| Jaringan | Tombol aksi nonaktif sampai wallet berada di Base Sepolia |
| Angka penting | Halaman Limit membaca batas langsung dari chain, bukan dari indexer |
| API | Hanya `GET`; validasi skema; batas laju 60 per menit per IP; CORS hanya origin sendiri |
| Database | Query berparameter; hanya indexer yang menulis; tidak ada data pribadi |
| Error | Pesan tanpa jejak tumpukan atau jalur berkas |
| Rahasia di klien | Tidak ada. Variabel `NEXT_PUBLIC_*` hanya berisi alamat publik dan URL |
| Header | `Content-Security-Policy` membatasi skrip ke origin sendiri; `X-Frame-Options: DENY`; HTTPS wajib |
| Tautan keluar | Hanya ke explorer resmi tiga chain, dengan `rel="noopener noreferrer"` |
| Data tertinggal | Pil "Data delayed" saat indexer tertinggal lebih dari 30 detik; rekonsiliasi dengan chain tiap 30 detik |

## Rantai pasok

- `reactive-lib-omni` di-pin ke satu commit; perubahan versi lewat commit tersendiri.
- Lockfile di-commit; instalasi di CI memakai mode lockfile beku.
- Dependensi sesedikit mungkin: viem, wagmi, Hono, driver SQLite, Next.js, Tailwind.
- Submodule `vendor/monday` di-pin; tidak ada skrip pasca-instal dari submodule yang dijalankan.

## Pengerasan P2 (spesifikasi singkat)

| Fitur | Perilaku |
| --- | --- |
| `pause()` / `unpause()` di guard | Khusus owner. Saat pause, `placeBid` selalu `Rejected`. Callback tetap diterima. Saklar ini tidak bergantung pada Reactive |
| `withdraw(address to, uint256 amount)` di guard | Khusus owner; menarik ETH yang tidak terpakai |
| Ukuran fill minimum di venue | `fill()` menolak jumlah di bawah ambang, kecuali menghabiskan sisa order |
| `ReentrancyGuard` | Pada `placeBid`, `cancelBid`, dan ketiga callback |
| Jeda minimum antar perubahan batas | Registry menolak `setLimit` kedua dalam N detik, memakai `block.timestamp` |

## Batasan yang ditulis terus terang di README

- Testnet saja, belum diaudit, bukan nasihat keuangan.
- Guard tidak menjual posisi yang sudah terisi.
- Ada jendela beberapa detik sebelum batas baru berlaku.
- Jika saldo kontrak habis atau Reactive berhenti, penurunan batas tidak diterapkan sampai pulih.
- Hanya 8 bid yang dibatalkan per callback; sisanya lewat `enforce(market)`.

## Sebelum submit

- [ ] Pemindai rahasia bersih di seluruh riwayat git
- [ ] Tidak ada key atau `.env` di repo, video, atau tangkapan layar
- [ ] Saldo kedua kontrak di atas 50% saldo awal sebelum merekam
- [ ] Semua alamat di README cocok dengan `deployments.json`
- [ ] Catatan "Testnet pilot. Unaudited." tampil di web dan README

---

# 11. Lampiran: kode kontrak

Draf kontrak versi terbaru. Belum di-compile: jalankan `forge build` dan cocokkan nama dengan `reactive-lib-omni` yang di-pin.

## contracts/src/LimitRegistry.sol

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title LimitRegistry (Base Sepolia, origin)
/// @notice A trader publishes one shared long limit per market. Every change emits
///         LimitSet, which ExposureReactive on Reactive Lasna subscribes to.
contract LimitRegistry {
    struct Limit {
        uint256 maxLong;
        uint256 nonce;
        uint256 updatedAt;
    }

    /// trader => market => limit
    mapping(address => mapping(bytes32 => Limit)) public limits;

    /// @dev topic1 = trader, topic2 = market. data = (maxLong, nonce, timestamp).
    ///      The timestamp travels in data because Reactive's LogRecord has no timestamp field.
    event LimitSet(
        address indexed trader,
        bytes32 indexed market,
        uint256 maxLong,
        uint256 nonce,
        uint256 timestamp
    );

    function setLimit(bytes32 market, uint256 maxLong) external {
        Limit storage l = limits[msg.sender][market];
        l.maxLong = maxLong;
        l.nonce += 1;
        l.updatedAt = block.timestamp;
        emit LimitSet(msg.sender, market, maxLong, l.nonce, block.timestamp);
    }
}
```

## contracts/src/DemoVenue.sol

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title DemoVenue (Unichain Sepolia)
/// @notice Minimal bid book standing in for a third-party perp venue. It knows nothing
///         about ExposureGuard: it only records orders and emits events, the way a real
///         venue would. Fills come from a demo taker script calling fill().
contract DemoVenue {
    struct Order {
        address maker;
        bytes32 market;
        uint256 price;
        uint256 qty;
        uint256 filled;
        bool open;
    }

    uint256 public nextOrderId = 1;
    mapping(uint256 => Order) public orders;

    event OrderPlaced(
        uint256 indexed orderId,
        address indexed maker,
        bytes32 indexed market,
        uint256 price,
        uint256 qty,
        uint256 timestamp
    );

    /// @dev topic1 = orderId, topic2 = maker. data = (fillQty, filledTotal, timestamp).
    ///      filledTotal is cumulative so consumers stay correct under duplicates or reordering.
    event OrderFilled(
        uint256 indexed orderId,
        address indexed maker,
        uint256 fillQty,
        uint256 filledTotal,
        uint256 timestamp
    );

    /// @dev topic1 = orderId, topic2 = maker. data = (filledTotal, timestamp).
    event OrderCancelled(
        uint256 indexed orderId,
        address indexed maker,
        uint256 filledTotal,
        uint256 timestamp
    );

    address public immutable admin;

    error NotMaker();
    error NotAdmin();
    error NotOpen();
    error ZeroQty();

    constructor() {
        admin = msg.sender;
    }

    function placeBid(bytes32 market, uint256 price, uint256 qty) external returns (uint256 orderId) {
        if (qty == 0) revert ZeroQty();
        orderId = nextOrderId++;
        orders[orderId] = Order({maker: msg.sender, market: market, price: price, qty: qty, filled: 0, open: true});
        emit OrderPlaced(orderId, msg.sender, market, price, qty, block.timestamp);
    }

    /// @notice Demo taker: fills up to `qty` of an open bid. Anyone can call it.
    function fill(uint256 orderId, uint256 qty) external returns (uint256 filledTotal) {
        Order storage o = orders[orderId];
        if (!o.open) revert NotOpen();
        if (qty == 0) revert ZeroQty();
        uint256 remaining = o.qty - o.filled;
        uint256 fillQty = qty > remaining ? remaining : qty;
        o.filled += fillQty;
        if (o.filled == o.qty) o.open = false;
        emit OrderFilled(orderId, o.maker, fillQty, o.filled, block.timestamp);
        return o.filled;
    }

    /// @notice Maker cancels the unfilled remainder. Idempotent: calling it on an order
    ///         that is already closed returns the final filled total and emits nothing.
    function cancel(uint256 orderId) external returns (uint256 filledTotal) {
        Order storage o = orders[orderId];
        if (o.maker != msg.sender) revert NotMaker();
        if (o.open) {
            o.open = false;
            emit OrderCancelled(orderId, msg.sender, o.filled, block.timestamp);
        }
        return o.filled;
    }

    /// @notice Venue-side cancel (stands in for expiry or a post-only reject on a real venue).
    ///         The maker is not involved, so the guard only learns about it from the event,
    ///         delivered by Reactive.
    function venueCancel(uint256 orderId) external {
        if (msg.sender != admin) revert NotAdmin();
        Order storage o = orders[orderId];
        if (!o.open) revert NotOpen();
        o.open = false;
        emit OrderCancelled(orderId, o.maker, o.filled, block.timestamp);
    }
}
```

## contracts/src/ExposureGuard.sol

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";

interface IDemoVenue {
    function placeBid(bytes32 market, uint256 price, uint256 qty) external returns (uint256 orderId);
    function cancel(uint256 orderId) external returns (uint256 filledTotal);
}

/// @title ExposureGuard (Unichain Sepolia, destination)
/// @notice The execution account. All three Monday strategies place bids through it, so
///         one shared long limit applies across them: filled + open <= limit.
///         - Reservation is synchronous: room is reserved in the same tx that places the order.
///         - The limit, fills and venue-side cancels arrive as Reactive callbacks.
///         - Until a limit callback arrives the limit is 0, so every order is rejected (fail closed).
/// @dev NOT COMPILED YET. Written against the Reactive Omni docs (reactive-lib-omni):
///      AbstractCallback(IPayable callbackProxy, address callbackSender), onlyServiceProvider,
///      onlyCallbackSender(address), _coverDebt(). Check names against the pinned library version.
contract ExposureGuard is AbstractCallback {
    uint8 public constant STRATEGY_MM = 1;
    uint8 public constant STRATEGY_TWAP = 2;
    uint8 public constant STRATEGY_AGENTIC = 3;

    uint8 internal constant REASON_OPERATOR = 1;
    uint8 internal constant REASON_LIMIT_LOWERED = 2;
    uint8 internal constant REASON_VENUE = 3;

    /// @dev Bound gas in the limit callback: scan at most 60 of the newest orders and cancel
    ///      at most 8 per call. enforce() is public so anyone can continue if more remain.
    ///      Measure the worst case with `forge test --gas-report` against the callback gas limit.
    uint256 public constant MAX_ENFORCE_SCAN = 60;
    uint256 public constant MAX_ENFORCE_CANCELS = 8;

    struct Book {
        uint256 limit;
        uint256 limitNonce;
        uint256 filled;
        uint256 open;
    }

    struct Reservation {
        bytes32 market;
        uint8 strategy;
        uint256 reserved;
        uint256 filledSeen;
        bool live;
    }

    address public immutable owner;
    IDemoVenue public immutable venue;
    address public operator;

    mapping(bytes32 => Book) public books;
    mapping(uint256 => Reservation) public reservations;
    mapping(bytes32 => uint256[]) internal _orderIds;

    /// @dev accepted < requested means the order was trimmed to the remaining room.
    event Reserved(
        bytes32 indexed market,
        uint8 indexed strategy,
        uint256 indexed orderId,
        uint256 requested,
        uint256 accepted,
        uint256 remainingAfter,
        uint256 timestamp
    );
    event Rejected(
        bytes32 indexed market,
        uint8 indexed strategy,
        uint256 requested,
        uint256 limit,
        uint256 filled,
        uint256 open,
        uint256 timestamp
    );
    event LimitApplied(
        bytes32 indexed market, uint256 maxLong, uint256 nonce, uint256 originTimestamp, uint256 timestamp
    );
    event FillApplied(
        uint256 indexed orderId, bytes32 indexed market, uint256 filledTotal, uint256 originTimestamp, uint256 timestamp
    );
    event Released(
        uint256 indexed orderId, bytes32 indexed market, uint256 releasedQty, uint8 reason, uint256 timestamp
    );

    error NotOwner();
    error NotOperator();
    error UnknownOrder();
    error ZeroQty();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (msg.sender != operator && msg.sender != owner) revert NotOperator();
        _;
    }

    /// @param callbackProxy_ Reactive callback proxy on this chain (Unichain Sepolia).
    /// @param callbackSender_ ExposureReactive address on Lasna (predicted before deploy).
    constructor(IPayable callbackProxy_, address callbackSender_, IDemoVenue venue_, address operator_)
        payable
        AbstractCallback(callbackProxy_, callbackSender_)
    {
        owner = msg.sender;
        venue = venue_;
        operator = operator_;
    }

    // ------------------------------------------------------------------
    // Strategy entry points (called by the Monday runner)
    // ------------------------------------------------------------------

    /// @notice Reserve room under the shared limit and place the bid on the venue.
    ///         Never reverts for lack of room: it trims or rejects and emits an event,
    ///         so the "why was my slice cut?" page can answer from on-chain history.
    function placeBid(bytes32 market, uint8 strategy, uint256 price, uint256 qty)
        external
        onlyOperator
        returns (uint256 orderId, uint256 accepted)
    {
        if (qty == 0) revert ZeroQty();
        Book storage b = books[market];
        uint256 used = b.filled + b.open;
        uint256 room = b.limit > used ? b.limit - used : 0;
        accepted = qty > room ? room : qty;

        if (accepted == 0) {
            emit Rejected(market, strategy, qty, b.limit, b.filled, b.open, block.timestamp);
            return (0, 0);
        }

        b.open += accepted;
        orderId = venue.placeBid(market, price, accepted);
        reservations[orderId] =
            Reservation({market: market, strategy: strategy, reserved: accepted, filledSeen: 0, live: true});
        _orderIds[market].push(orderId);

        emit Reserved(market, strategy, orderId, qty, accepted, room - accepted, block.timestamp);
    }

    /// @notice Strategy cancels its own bid. Settles from the venue's return value in the same tx.
    function cancelBid(uint256 orderId) external onlyOperator {
        if (reservations[orderId].reserved == 0) revert UnknownOrder();
        _cancelOnVenue(orderId, REASON_OPERATOR);
    }

    // ------------------------------------------------------------------
    // Reactive callbacks (delivered by the callback proxy)
    // The first argument is overwritten by the proxy with the reactive contract's address.
    // Callbacks never revert on stale or unknown input: a revert is still billed.
    // ------------------------------------------------------------------

    function onLimitSet(address reactive_, bytes32 market, uint256 maxLong, uint256 nonce, uint256 originTimestamp)
        external
        onlyServiceProvider
        onlyCallbackSender(reactive_)
    {
        Book storage b = books[market];
        if (nonce <= b.limitNonce) return; // stale or duplicate
        b.limit = maxLong;
        b.limitNonce = nonce;
        emit LimitApplied(market, maxLong, nonce, originTimestamp, block.timestamp);
        _enforce(market);
    }

    function onFill(address reactive_, uint256 orderId, uint256 filledTotal, uint256 originTimestamp)
        external
        onlyServiceProvider
        onlyCallbackSender(reactive_)
    {
        Reservation storage r = reservations[orderId];
        if (r.reserved == 0) return; // not our order
        if (_settle(orderId, filledTotal)) {
            emit FillApplied(orderId, r.market, r.filledSeen, originTimestamp, block.timestamp);
        }
    }

    function onCancel(address reactive_, uint256 orderId, uint256 filledTotal, uint256 originTimestamp)
        external
        onlyServiceProvider
        onlyCallbackSender(reactive_)
    {
        Reservation storage r = reservations[orderId];
        if (r.reserved == 0) return; // not our order
        if (_settle(orderId, filledTotal)) {
            emit FillApplied(orderId, r.market, r.filledSeen, originTimestamp, block.timestamp);
        }
        if (r.live) _release(orderId, REASON_VENUE);
    }

    // ------------------------------------------------------------------
    // Admin
    // ------------------------------------------------------------------

    function setOperator(address operator_) external onlyOwner {
        operator = operator_;
    }

    /// @notice Continues cancelling bids while filled + open is above the limit.
    ///         Permissionless: it can only cancel when the book is over its limit.
    function enforce(bytes32 market) external {
        _enforce(market);
    }

    /// @notice Settles callback debt from this contract's balance. Callbacks are billed
    ///         to this contract in the destination chain's native token.
    function coverDebt() external {
        _coverDebt();
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function remaining(bytes32 market) external view returns (uint256) {
        Book storage b = books[market];
        uint256 used = b.filled + b.open;
        return b.limit > used ? b.limit - used : 0;
    }

    function orderCount(bytes32 market) external view returns (uint256) {
        return _orderIds[market].length;
    }

    function orderIdAt(bytes32 market, uint256 index) external view returns (uint256) {
        return _orderIds[market][index];
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    /// @dev Moves newly seen fills from open to filled. Idempotent: uses the cumulative
    ///      total, so duplicates and out-of-order deliveries are no-ops.
    function _settle(uint256 orderId, uint256 filledTotal) internal returns (bool changed) {
        Reservation storage r = reservations[orderId];
        if (filledTotal > r.reserved) filledTotal = r.reserved;
        if (filledTotal <= r.filledSeen) return false;

        uint256 delta = filledTotal - r.filledSeen;
        r.filledSeen = filledTotal;
        if (r.live) {
            Book storage b = books[r.market];
            b.open -= delta;
            b.filled += delta;
            if (r.filledSeen == r.reserved) r.live = false;
        }
        return true;
    }

    /// @dev Frees the unfilled remainder of a live reservation.
    function _release(uint256 orderId, uint8 reason) internal {
        Reservation storage r = reservations[orderId];
        uint256 releasedQty = r.reserved - r.filledSeen;
        r.live = false;
        books[r.market].open -= releasedQty;
        emit Released(orderId, r.market, releasedQty, reason, block.timestamp);
    }

    function _cancelOnVenue(uint256 orderId, uint8 reason) internal {
        Reservation storage r = reservations[orderId];
        if (!r.live) return;
        uint256 filledTotal = venue.cancel(orderId);
        _settle(orderId, filledTotal);
        if (r.live) _release(orderId, reason);
    }

    /// @dev Cancels the newest live bids until filled + open <= limit. Filled size is never sold.
    function _enforce(bytes32 market) internal {
        Book storage b = books[market];
        uint256[] storage ids = _orderIds[market];
        uint256 i = ids.length;
        uint256 scanned;
        uint256 cancelled;
        while (
            b.filled + b.open > b.limit && i > 0 && scanned < MAX_ENFORCE_SCAN && cancelled < MAX_ENFORCE_CANCELS
        ) {
            unchecked {
                --i;
                ++scanned;
            }
            uint256 id = ids[i];
            if (reservations[id].live) {
                _cancelOnVenue(id, REASON_LIMIT_LOWERED);
                unchecked {
                    ++cancelled;
                }
            }
        }
    }
}
```

## contracts/src/ExposureReactive.sol

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";

/// @title ExposureReactive (Reactive Lasna)
/// @notice Subscribes to three events on two chains and turns each into one callback to
///         ExposureGuard on Unichain Sepolia. No keeper, no relayer.
///           LimitSet        (LimitRegistry, Base Sepolia)   -> onLimitSet
///           OrderFilled     (DemoVenue, Unichain Sepolia)   -> onFill
///           OrderCancelled  (DemoVenue, Unichain Sepolia)   -> onCancel
///         It keeps persistent state (last nonce per market, last filled total per order)
///         so stale or duplicate events never cost a callback.
/// @dev NOT COMPILED YET. Written against the Reactive Omni docs (reactive-lib-omni):
///      AbstractReactive gives SYSTEM, REACTIVE_IGNORE, onlySystem; LogRecord fields are
///      chainId, contractAddress, topic0..3, data, blockNumber, opCode, blockHash, txHash, logIndex.
///      Check names against the pinned library version.
contract ExposureReactive is AbstractReactive {
    uint256 internal constant LIMIT_SET_TOPIC_0 =
        uint256(keccak256("LimitSet(address,bytes32,uint256,uint256,uint256)"));
    uint256 internal constant ORDER_FILLED_TOPIC_0 =
        uint256(keccak256("OrderFilled(uint256,address,uint256,uint256,uint256)"));
    uint256 internal constant ORDER_CANCELLED_TOPIC_0 =
        uint256(keccak256("OrderCancelled(uint256,address,uint256,uint256)"));

    /// @dev onLimitSet may cancel several bids on the venue, so it gets more gas.
    uint64 internal constant LIMIT_CALLBACK_GAS = 1_000_000;
    uint64 internal constant ORDER_CALLBACK_GAS = 300_000;

    uint256 public immutable registryChainId;
    address public immutable registry;
    uint256 public immutable venueChainId;
    address public immutable venue;
    address public immutable guard;
    address public immutable trader;

    /// market => last limit nonce forwarded
    mapping(bytes32 => uint256) public lastLimitNonce;
    /// orderId => last cumulative filled total forwarded
    mapping(uint256 => uint256) public lastFilledTotal;
    /// orderId => cancel already forwarded
    mapping(uint256 => bool) public cancelForwarded;

    uint256 public reactions;
    uint256 public callbacksRequested;

    uint8 internal constant KIND_LIMIT = 1;
    uint8 internal constant KIND_FILL = 2;
    uint8 internal constant KIND_CANCEL = 3;

    /// @notice Emitted once per callback request so an indexer can join the three legs of a loop.
    /// @param kind 1 limit, 2 fill, 3 cancel
    /// @param ref market (as uint256) for kind 1, orderId for kinds 2 and 3
    /// @param value limit nonce for kind 1, cumulative filled total for kinds 2 and 3
    /// @param originTxHash tx hash of the origin event (LogRecord.txHash)
    event Forwarded(uint8 indexed kind, uint256 indexed ref, uint256 value, uint256 originChainId, uint256 originTxHash);

    /// @param registryChainId_ Base Sepolia (84532)
    /// @param venueChainId_ Unichain Sepolia (1301); the guard lives on the same chain
    /// @param trader_ only this trader's LimitSet events are forwarded
    constructor(
        uint256 registryChainId_,
        address registry_,
        uint256 venueChainId_,
        address venue_,
        address guard_,
        address trader_
    ) payable {
        registryChainId = registryChainId_;
        registry = registry_;
        venueChainId = venueChainId_;
        venue = venue_;
        guard = guard_;
        trader = trader_;

        // LimitSet(address indexed trader, bytes32 indexed market, ...): topic1 = trader
        SYSTEM.subscribe(
            registryChainId_, registry_, LIMIT_SET_TOPIC_0, uint256(uint160(trader_)), REACTIVE_IGNORE, REACTIVE_IGNORE
        );
        // OrderFilled(uint256 indexed orderId, address indexed maker, ...): topic2 = maker = guard
        SYSTEM.subscribe(
            venueChainId_, venue_, ORDER_FILLED_TOPIC_0, REACTIVE_IGNORE, uint256(uint160(guard_)), REACTIVE_IGNORE
        );
        // OrderCancelled(uint256 indexed orderId, address indexed maker, ...): topic2 = maker = guard
        SYSTEM.subscribe(
            venueChainId_, venue_, ORDER_CANCELLED_TOPIC_0, REACTIVE_IGNORE, uint256(uint160(guard_)), REACTIVE_IGNORE
        );
    }

    /// @inheritdoc IReactive
    /// @dev Never reverts on input it does not want: a reverting react() is still billed.
    function react(LogRecord memory log_) external onlySystem {
        reactions += 1;

        if (
            log_.chainId == registryChainId && log_.contractAddress == registry
                && log_.topic0 == LIMIT_SET_TOPIC_0
        ) {
            _onLimitSet(log_);
        } else if (log_.chainId == venueChainId && log_.contractAddress == venue) {
            if (log_.topic0 == ORDER_FILLED_TOPIC_0) {
                _onOrderFilled(log_);
            } else if (log_.topic0 == ORDER_CANCELLED_TOPIC_0) {
                _onOrderCancelled(log_);
            }
        }
    }

    /// @notice Settles outstanding debt from this contract's balance (lREACT / REACT).
    function coverDebt() external {
        _coverDebt();
    }

    function _onLimitSet(LogRecord memory log_) internal {
        bytes32 market = bytes32(log_.topic2);
        (uint256 maxLong, uint256 nonce, uint256 originTimestamp) =
            abi.decode(log_.data, (uint256, uint256, uint256));

        if (nonce <= lastLimitNonce[market]) return; // stale or duplicate
        lastLimitNonce[market] = nonce;
        emit Forwarded(KIND_LIMIT, uint256(market), nonce, log_.chainId, log_.txHash);

        _requestCallback(
            abi.encodeWithSignature(
                "onLimitSet(address,bytes32,uint256,uint256,uint256)",
                address(0), // overwritten with this contract's address by Reactive
                market,
                maxLong,
                nonce,
                originTimestamp
            ),
            LIMIT_CALLBACK_GAS
        );
    }

    function _onOrderFilled(LogRecord memory log_) internal {
        uint256 orderId = log_.topic1;
        (, uint256 filledTotal, uint256 originTimestamp) = abi.decode(log_.data, (uint256, uint256, uint256));

        if (filledTotal <= lastFilledTotal[orderId]) return; // stale or duplicate
        lastFilledTotal[orderId] = filledTotal;
        emit Forwarded(KIND_FILL, orderId, filledTotal, log_.chainId, log_.txHash);

        _requestCallback(
            abi.encodeWithSignature(
                "onFill(address,uint256,uint256,uint256)", address(0), orderId, filledTotal, originTimestamp
            ),
            ORDER_CALLBACK_GAS
        );
    }

    function _onOrderCancelled(LogRecord memory log_) internal {
        uint256 orderId = log_.topic1;
        if (cancelForwarded[orderId]) return; // duplicate
        cancelForwarded[orderId] = true;

        (uint256 filledTotal, uint256 originTimestamp) = abi.decode(log_.data, (uint256, uint256));
        if (filledTotal > lastFilledTotal[orderId]) lastFilledTotal[orderId] = filledTotal;
        emit Forwarded(KIND_CANCEL, orderId, filledTotal, log_.chainId, log_.txHash);

        _requestCallback(
            abi.encodeWithSignature(
                "onCancel(address,uint256,uint256,uint256)", address(0), orderId, filledTotal, originTimestamp
            ),
            ORDER_CALLBACK_GAS
        );
    }

    function _requestCallback(bytes memory payload, uint64 gasLimit) internal {
        callbacksRequested += 1;
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: venueChainId,
                recipient: guard,
                gasLimit: gasLimit,
                payload: payload
            })
        );
    }
}
```

## contracts/foundry.toml

```toml
[profile.default]
src = "src"
out = "out"
libs = ["lib"]
solc = "0.8.29"
optimizer = true
optimizer_runs = 200
remappings = [
    "@reactive/=lib/reactive-lib-omni/",
    "forge-std/=lib/forge-std/src/",
]

[rpc_endpoints]
base_sepolia = "${BASE_SEPOLIA_RPC}"
unichain_sepolia = "${UNICHAIN_SEPOLIA_RPC}"
lasna = "https://lasna-rpc.rnk.dev/"
```
