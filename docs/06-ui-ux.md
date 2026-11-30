# UI UX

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
