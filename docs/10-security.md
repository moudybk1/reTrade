# Security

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
