# Design system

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
