// ============================================================
//  setting.js  -  SEMUA PENGATURAN BOT (isi sebelum start)
// ============================================================
const path = require('path');
const { owners } = require('./telegram.js');

module.exports = {
  // ---- Telegram ----
  botToken: 'ISI_TOKEN_BOT_DARI_BOTFATHER',
  owners, // diambil dari telegram.js
  ownerUsername: '@polisiband', // tampil di pesan credit habis

  // Foto/logo: tampil saat /start, setelah user berhasil join channel,
  // dan dikirim ke channel saat ada user baru. Isi URL gambar langsung (jpg/png).
  photoUrl: 'https://example.com/logo.jpg',

  // Channel wajib join. Bot HARUS jadi admin di channel ini.
  // id: '@usernamechannel' atau '-100xxxxxxxxxx'
  channel: {
    id: '@usernamechannel',
    url: 'https://t.me/usernamechannel',
  },

  // ---- GitHub Actions (tempat build sebenarnya) ----
  // Buat repo (boleh private), isi minimal 1 commit (mis. README).
  // Token: Classic PAT scope "repo" + "workflow"
  //   atau Fine-grained: Contents RW, Actions RW, Workflows RW.
  github: {
    token: 'ISI_GITHUB_TOKEN',
    owner: 'ISI_USERNAME_GITHUB',
    repo: 'ISI_NAMA_REPO',
    branch: 'main',
    workflow: 'build.yml',
  },

  // ---- Netlify (hosting URL untuk fitur "Ubah ke Web", khusus owner) ----
  // Token: Netlify -> User settings -> Applications -> Personal access tokens.
  netlify: {
    token: 'ISI_NETLIFY_TOKEN',
  },

  // ---- MediaFire: hasil build otomatis di-upload & dikirim sebagai link ----
  // Kosongkan email untuk menonaktifkan. appId (+ apiKey jika ada) dari halaman developer MediaFire.
  mediafire: {
    email: 'ISI_EMAIL_MEDIAFIRE',
    password: 'ISI_PASSWORD_MEDIAFIRE',
    appId: '',
    apiKey: '',
    folderKey: '', // opsional: key folder tujuan (kosong = folder utama)
  },

  // ---- Halaman download PRIVAT (khusus owner yang membuat; akses per ID Telegram) ----
  // Bot menjalankan server web kecil. Halaman tidak punya URL publik: hanya bisa dibuka lewat
  // link bertoken yang dibuat bot untuk ID Telegram yang diizinkan (berlaku singkat, 1 IP).
  // Di panel: pakai port yang dialokasikan (SERVER_PORT) lalu isi publicUrl dengan IP/domain:port.
  web: {
    enabled: false,
    port: Number(process.env.SERVER_PORT) || 8080,
    host: '0.0.0.0',
    publicUrl: 'http://ISI_IP_ATAU_DOMAIN:PORT', // alamat yang bisa dibuka dari internet
    tokenMinutes: 15, // masa berlaku link
    bindIp: true, // link hanya sah dari IP yang pertama membukanya
    trustProxy: false, // true jika di belakang Cloudflare/nginx (baca IP dari header)
  },

  // ---- MTProto (api_id + api_hash) -> terima ZIP besar langsung di Telegram (sampai 2GB) ----
  // Ambil dari https://my.telegram.org -> API development tools. Kosongkan jika tidak dipakai.
  mtproto: {
    apiId: 0, // contoh: 1234567
    apiHash: 'ISI_API_HASH',
    sessionFile: path.resolve(__dirname, 'data', 'mtproto.session'),
  },

  // ---- Versi Flutter (SATU versi untuk semua build) ----
  // Contoh: '3.38.x' | '3.35.x' | 'latest' (stable terbaru)
  flutterVersion: '3.38.x',

  // ---- Telegram Bot API ----
  // Bawaan: https://api.telegram.org  (download file maks 20MB, upload hasil maks ~49MB)
  // Jika kamu punya Local Bot API Server (--local), isi URL-nya & set localBotApi: true
  // supaya ZIP sampai 2GB bisa dikirim langsung lewat Telegram.
  telegramApiRoot: 'https://api.telegram.org',
  localBotApi: false,

  // ---- Credit / Role ----
  freeCredits: 5, // credit gratis member
  creditResetHours: 24, // credit habis -> reset setelah X jam
  resellerMaxPerCommand: 100, // batas credit per /addcredit untuk reseller
  defaultAddCredit: 5, // jumlah jika /addcredit tanpa angka
  siteCost: 2, // credit untuk fitur Web (URL); reseller/owner gratis
  refundOnBuildError: true, // credit dikembalikan juga jika build gagal karena kode project

  // ---- Build ----
  maxConcurrentBuilds: 3,
  buildTimeoutMinutes: 85,
  retainHours: 24, // release GitHub lama dibersihkan otomatis
  limits: {
    maxZipBytes: 2 * 1024 * 1024 * 1024 - 8 * 1024 * 1024, // batas asset GitHub = 2GB
    maxEntries: 300000,
    maxUncompressedBytes: 10 * 1024 * 1024 * 1024,
  },

  // ---- Path (absolut) ----
  workspaceRoot: path.resolve(__dirname, 'builds'),
  dbFile: path.resolve(__dirname, 'data', 'db.json'),
};
