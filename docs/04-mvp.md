# MVP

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
