# 🤖 Flutter SC Builder (Telegram → APK / Web)

Bot Telegram yang menerima ZIP project Flutter lalu membuild **APK (Release/Debug)** atau **Web**.
Bot berjalan di **panel (Pterodactyl)**, proses compile dikerjakan **GitHub Actions (ubuntu-latest)**.

> Panel hanya menjalankan bot (ringan). Flutter/Android SDK TIDAK perlu ada di panel.

## Alur kerja
`ZIP (file/link, s/d 2GB)` → validasi aman → upload ke **GitHub Release** (asset maks 2GB) → workflow build → hasil APK/ZIP diambil → dikirim ke user → release & file sementara dihapus.

## File
| File | Fungsi |
|---|---|
| `index.js` | Menu utama, role, credit, maintenance, command |
| `package.json` | Dependency & `npm start` untuk panel |
| `telegram.js` | **ID owner Telegram** (hanya ID ini yang boleh maintenance) |
| `setting.js` | Token bot, foto URL, channel, GitHub, limit |
| `lib/builder.js` | Siklus job, progres nyata, log error, refund, anti-stuck |
| `lib/github.js` | Release, upload 2GB, dispatch, polling Actions |
| `lib/mtproto.js` | Unduh ZIP besar via MTProto (api_id/api_hash) |
| `lib/mediafire.js` | Upload hasil build ke MediaFire → link |
| `lib/netlify.js` | Deploy situs web ke Netlify |
| `lib/pages.js` | Server halaman download privat (token per ID Telegram) |
| `lib/zip.js` | Validasi ZIP (zip-slip, symlink, enkripsi, ukuran) |
| `lib/db.js` | Database JSON atomik (user, role, credit) |
| `.github/workflows/build.yml` | Workflow build (di-push otomatis ke repo oleh bot) |

## Instalasi
1. **Buat bot** di @BotFather → salin token.
2. **Buat channel**, jadikan bot **admin** channel.
3. **Buat repo GitHub** (boleh private) dan isi minimal 1 commit (mis. README).
4. **Buat token GitHub**: Classic PAT scope `repo` + `workflow` (atau fine-grained: Contents, Actions, Workflows = Read & Write).
5. Edit **`telegram.js`** → ID Telegram owner. Edit **`setting.js`** → token bot, `photoUrl`, `channel`, `github`.
6. Upload semua file ke panel. Egg **Node.js 18 atau lebih baru**. Startup: `npm install && node index.js` (atau `npm start`).
7. Saat start, bot otomatis memasang/memperbarui `build.yml` di repo. Cek log: `[GitHub] build.yml dibuat`.

## Role & Command
| Role | Hak |
|---|---|
| 👤 Member | Semua fitur build, **5 credit gratis**; habis → reset 24 jam |
| 💼 Reseller | Build **unlimited** + `/addcredit` |
| 👑 Owner | Semua + `/address`, `/addowner`, maintenance, broadcast |

- `/addcredit ID [jumlah]` — reseller & owner (default 5; reseller maks 100/command)
- `/address ID` — owner: naikkan member → reseller
- `/addowner ID` — owner: jadikan owner
- `/gencode`, `/codes`, `/delcode`, `/redeem`
- `/delreseller ID`, `/broadcast teks`, `/maintenance on|off`, `/id`, `/menu`, `/cancel`
- User biasa yang memakai command terlarang mendapat teks **WARNING**.

## Maintenance
Dinyalakan dari **Panel Owner** atau `/maintenance on` — **hanya ID di `telegram.js`**. Semua build yang sedang jalan dihentikan (run GitHub dibatalkan), credit dikembalikan, user melihat:
`MAAF BOT SEDANG DITUTUP OLEH OWNER DIKARENAKAN ADA SEDIKIT MASALAH`
Build baru ditolak sampai maintenance dimatikan.

## 🔗 Link MediaFire otomatis
Setelah build selesai, hasil (APK / ZIP web) otomatis di-upload ke **MediaFire** dan dikirim sebagai **link** + tombol ⬇️ Download. Bila hasil kecil, file juga tetap dikirim langsung di Telegram; bila besar (> batas Telegram), user menerima link saja.
- Isi `mediafire.email`, `mediafire.password`, `mediafire.appId` (+ `apiKey` jika ada, + `folderKey` opsional) di `setting.js`. Kosongkan/biarkan `ISI_...` untuk menonaktifkan.
- Jika upload MediaFire gagal: file tetap dikirim lewat Telegram (atau link GitHub jika terlalu besar) disertai alasan gagalnya.
- Password hanya dipakai di panel kamu dan otomatis disamarkan dari pesan error/log.

## 📄 Halaman Download Privat (khusus OWNER)
Owner membuat halaman HTML (+ file untuk didownload) yang **tidak bisa dibuka siapa pun** kecuali ID Telegram pilihan owner. Halaman tidak punya URL publik: hanya terbuka lewat link bertoken yang dibuat bot.

**Setup:** di `setting.js` blok `web`: `enabled: true`, `publicUrl` = alamat yang bisa dibuka dari internet (mis. `http://IP_PANEL:PORT`, port dari alokasi panel), lalu restart.

**Membuat halaman:** Panel Owner → 📄 Halaman Download → ➕ Buat Halaman
1. Nama halaman (mis. `rilis-v1`)
2. HTML: kirim file `.html`, tempel kode, atau `/default` (template bawaan)
3. File download (APK/ZIP/dll, file atau link direct sampai 2GB) atau `/skip`
4. ID Telegram yang boleh akses (pisah spasi/koma) atau `/skip` (hanya owner)

Penanda di HTML (diganti otomatis): `{{DOWNLOAD_URL}} {{FILE_NAME}} {{FILE_SIZE}} {{TITLE}} {{USER_NAME}} {{USER_ID}} {{DATE}} {{OWNER}}`

**Cara user yang diizinkan membuka:** menu **📄 Halaman Saya** (atau `/page nama`) → bot memberi link pribadi.

**Keamanan:**
- Link ditandatangani (HMAC), terikat ke **ID Telegram** penerima, berlaku `tokenMinutes` (15 menit), dan hanya sah dari **IP yang pertama membukanya** (`bindIp`).
- Akses dicabut = langsung tertutup, walau link lama belum kedaluwarsa.
- Semua kegagalan (link salah/kedaluwarsa/tidak berhak) dijawab sama: `404`, tanpa membocorkan apakah halaman ada. Ada pembatasan percobaan per IP.
- Halaman diberi header `noindex` dan `no-store`.
- Link bersifat *bearer*: siapa pun yang memegangnya (dari IP yang sama) bisa membuka selama berlaku. Jangan dibagikan.
- Untuk HTTPS, pasang reverse proxy / Cloudflare Tunnel lalu isi `publicUrl` dengan `https://...` dan set `trustProxy: true`.

**Command owner:** `/pages`, `/pageallow nama ID...`, `/pagedeny nama ID...`, `/pagedel nama`. User: `/page nama`.

## ZIP besar (sampai 2GB)
- **Upload langsung di Telegram** (butuh `api_id` + `api_hash`): isi `mtproto.apiId` & `mtproto.apiHash` di `setting.js` (ambil di https://my.telegram.org → API development tools). Bot login lewat MTProto (GramJS) dan mengunduh file sampai 2GB. Session tersimpan di `data/mtproto.session`.
- **Link direct download** (http/https): sampai ~2GB, tanpa setup tambahan.
- Tanpa `api_id/api_hash`, Bot API biasa hanya bisa mengunduh **20MB** (tetap bisa pakai link).
- Hasil APK > 49MB dikirim sebagai **link MediaFire** (jika diaktifkan), selain itu link GitHub (butuh repo public).

## 🌍 Web (URL) — untuk semua user
Menu **Web (URL)** (semua role, biaya **2 credit** per publish, reseller/owner gratis; atur `siteCost` di `setting.js`): project Flutter (ZIP/link) dibuild jadi **Flutter Web**, lalu dipublish ke **Netlify** dengan **nama situs custom**. Tidak memakai GitHub Pages, jadi repo GitHub boleh private.
1. Menu → 🌍 Ubah ke Web (URL) → 🆕 Buat / Perbarui Situs
2. Ketik nama situs (huruf kecil, angka, strip; 3–30 karakter), mis. `toko-saya`
3. Kirim ZIP atau link direct download
4. Bot membalas URL: `https://toko-saya.netlify.app`

**Setup:** buat token di Netlify → User settings → Applications → *Personal access tokens*, lalu isi `netlify.token` di `setting.js`.

- Nama situs milik user yang membuatnya: user lain tidak bisa menimpa (owner bisa). Nama yang sama = situs diperbarui (URL tetap). Nama harus unik di seluruh Netlify; kalau sudah dipakai orang lain, bot meminta nama lain.
- Routing SPA otomatis (`_redirects`), jadi refresh halaman tidak 404.
- Batas deploy ZIP Netlify: hasil web maks 300MB.
- Menghapus situs: lewat dashboard Netlify.

## 🎟 Kode Redeem
Owner membuat kode credit, user menukarnya:
- `/gencode <credit> [maks_pemakaian=1] [KODE_CUSTOM]` — owner. Contoh `/gencode 10 5` → kode acak `CR-XXXX-XXXX`; `/gencode 20 100 PROMO2026` → kode custom.
- `/codes` (daftar & sisa pemakaian), `/delcode KODE` — owner.
- `/redeem KODE` atau menu **🎟 Redeem Code** — semua user. 1 user hanya bisa memakai 1 kode sekali; 5 kode salah → tunggu 10 menit. Reseller/owner (sudah unlimited) tidak perlu redeem.

## Versi Flutter
Satu versi untuk semua build, diatur di `setting.js` → `flutterVersion` (default `3.38.x`; isi `latest` untuk stable terbaru). Tidak ada fallback ke versi lain; retry otomatis hanya untuk jaringan, R8, minSdk, dan validasi Gradle.

## Jika build gagal
Bot mengirim: tahap yang gagal, **penyebab (potongan error Gradle/Flutter)**, dan file **log lengkap** (4000 baris terakhir). Token disamarkan otomatis. Credit dikembalikan (atur `refundOnBuildError`).

## Troubleshooting
| Gejala | Solusi |
|---|---|
| `401 Bad credentials` | Token GitHub salah / kedaluwarsa |
| `404` saat dispatch | Repo kosong, nama repo salah, atau token tanpa scope `workflow` |
| Verifikasi gagal | Bot belum admin di channel / `channel.id` salah |
| Workflow tidak muncul | Aktifkan Actions di repo (Settings → Actions) |
| `Gradle` / `compileSdk` error | Lihat log; sering karena dependency project lama vs Flutter stable terbaru |
| Bot tidak jalan | Pastikan Node ≥ 18 dan `npm install` sukses |
