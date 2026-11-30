# PRD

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
