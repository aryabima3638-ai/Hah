const fs = require('fs');
const path = require('path');

// Klien MTProto (GramJS) yang login sebagai BOT memakai api_id + api_hash.
// Gunanya: mengunduh file Telegram > 20MB (sampai 2GB), yang tidak bisa lewat Bot API biasa.
// Cara kerja: klien ini ikut menerima pesan masuk & menyimpan pesan yang berisi dokumen;
// saat user mengirim ZIP besar, builder mengunduhnya dari pesan tersebut.
function createMtproto(cfg) {
  const m = cfg.mtproto || {};
  const enabled = Number(m.apiId) > 0 && !!m.apiHash && !String(m.apiHash).startsWith('ISI_');
  let client = null, ready = false;
  const cache = new Map(); // "userId:messageId" -> { msg, size, at }

  const prune = () => {
    const now = Date.now();
    for (const [k, v] of cache) if (now - v.at > 30 * 60e3) cache.delete(k);
    while (cache.size > 300) cache.delete(cache.keys().next().value);
  };

  async function start() {
    if (!enabled) return;
    let TelegramClient, StringSession, NewMessage;
    try {
      ({ TelegramClient } = require('telegram'));
      ({ StringSession } = require('telegram/sessions'));
      ({ NewMessage } = require('telegram/events'));
    } catch (e) {
      console.error('[MTProto] paket "telegram" belum terpasang. Jalankan: npm install →', e.message);
      return;
    }
    let saved = '';
    try { saved = fs.readFileSync(m.sessionFile, 'utf8').trim(); } catch {}
    client = new TelegramClient(new StringSession(saved), Number(m.apiId), String(m.apiHash), { connectionRetries: 10 });
    try { client.setLogLevel('error'); } catch {}
    await client.start({ botAuthToken: cfg.botToken });
    try {
      fs.mkdirSync(path.dirname(m.sessionFile), { recursive: true });
      fs.writeFileSync(m.sessionFile, client.session.save());
    } catch {}
    client.addEventHandler((ev) => {
      try {
        const msg = ev.message;
        if (!msg || !msg.document || !msg.senderId) return;
        cache.set(`${msg.senderId.toString()}:${msg.id}`, { msg, size: Number(msg.document.size), at: Date.now() });
        prune();
      } catch {}
    }, new NewMessage({ incoming: true }));
    ready = true;
    console.log('[MTProto] aktif: ZIP besar lewat Telegram didukung (sampai 2GB)');
  }

  async function waitMessage(key, ms = 10000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (cache.has(key)) return true;
      await new Promise((r) => setTimeout(r, 300));
    }
    return cache.has(key);
  }

  async function download(key, dest, { onProgress, signal } = {}) {
    const e = cache.get(key);
    if (!client || !ready) throw new Error('MTProto belum aktif.');
    if (!e) throw new Error('Pesan ZIP tidak ditemukan di sesi MTProto. Kirim ulang ZIP-nya atau pakai link.');
    const check = () => { if (signal?.aborted) throw new Error('Dibatalkan'); };
    check();
    await Promise.race([
      client.downloadMedia(e.msg, {
        outputFile: dest,
        progressCallback: (got, total) => { check(); if (onProgress) onProgress(Number(got), Number(total) || e.size); },
      }),
      new Promise((_, rej) => signal && signal.addEventListener('abort', () => rej(new Error('Dibatalkan')), { once: true })),
    ]);
    const size = fs.statSync(dest).size;
    if (e.size && size !== e.size) throw new Error(`Unduhan MTProto tidak lengkap (${size} dari ${e.size} byte).`);
    return size;
  }

  return { enabled, start, waitMessage, download, get ready() { return ready; } };
}

module.exports = { createMtproto };
