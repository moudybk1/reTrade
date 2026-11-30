# User flow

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
