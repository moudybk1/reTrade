# Spesifikasi build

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
