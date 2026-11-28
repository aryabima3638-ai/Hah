// ============================================================
//  FLUTTER SC BUILDER  -  index.js (menu utama)
// ============================================================
const fs = require('fs');
const path = require('path');
const { Telegraf } = require('telegraf');
const cfg = require('./setting');
const { Store } = require('./lib/db');
const { createGithub } = require('./lib/github');
const { createBuilder, MAINT_TEXT } = require('./lib/builder');
const { createMtproto } = require('./lib/mtproto');
const { createNetlify } = require('./lib/netlify');
const { createMediafire } = require('./lib/mediafire');
const { createPages } = require('./lib/pages');
const { esc, fmtBytes, fmtDur, sleep } = require('./lib/util');

// ---------- cek konfigurasi ----------
const bad = [];
if (!cfg.botToken || cfg.botToken.startsWith('ISI_')) bad.push('botToken');
if (!cfg.owners.length || cfg.owners.includes(123456789)) bad.push('owners (telegram.js)');
if (!cfg.github.token || cfg.github.token.startsWith('ISI_')) bad.push('github.token');
if (cfg.github.owner.startsWith('ISI_') || cfg.github.repo.startsWith('ISI_')) bad.push('github.owner / github.repo');
if (bad.length) { console.error('❌ Isi dulu setting.js / telegram.js:', bad.join(', ')); process.exit(1); }
if (typeof fetch !== 'function') { console.error('❌ Butuh Node.js 18 ke atas. Ganti versi Node di panel.'); process.exit(1); }

const bot = new Telegraf(cfg.botToken, { telegram: { apiRoot: cfg.telegramApiRoot }, handlerTimeout: 600000 });
const db = new Store(cfg.dbFile, cfg);
const gh = createGithub(cfg);
const mt = createMtproto(cfg);
const pages = createPages({ db, cfg, tg: bot.telegram, mt });
const netlify = createNetlify(cfg);
const mf = createMediafire(cfg);
const builder = createBuilder({ tg: bot.telegram, db, cfg, gh, mt, netlify, mf });
const pending = new Map(); // userId -> { target, mode, at }

const isRoot = (id) => db.isRoot(id);
const roleOf = (id) => db.role(id);
const ROLE = { member: '👤 MEMBER', reseller: '💼 RESELLER', owner: '👑 OWNER' };
const b = (t, d) => ({ text: t, callback_data: d });
const WARN_ABOVE_MEMBER = '⚠️ <b>WARNING!</b>\nHanya role di atas member (RESELLER / OWNER) yang bisa memakai command ini!';
const WARN_OWNER = '⚠️ <b>WARNING!</b>\nHanya role OWNER yang bisa memakai command ini!';
const creditEmpty = () => `❌ <b>CREDIT ANDA SUDAH HABIS!!!</b>\nSILAHKAN BELI CREDIT/TUNGGU 1 HARI LAGI UNTUK MENDAPATKAN CREDIT ANDA KEMBALI\n\n👤 OWNER : ${esc(cfg.ownerUsername)}`;
const SITE_COST = cfg.siteCost || 2;
const creditShort = (uid, need) => (db.stub(uid).credits <= 0 ? creditEmpty()
  : `❌ <b>CREDIT TIDAK CUKUP!</b>\nFitur ini butuh <b>${need} credit</b>, saldo kamu <b>${esc(db.creditText(uid))}</b>.\nSILAHKAN BELI CREDIT ke ${esc(cfg.ownerUsername)} atau tukar kode di menu 🎟 Redeem Code.`);
const maintOn = () => !!db.d.settings.maintenance;
const newId = () => 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const userLink = (u) => (u.username ? `@${esc(u.username)}` : esc(u.name));

// ---------- kirim kartu (foto + caption) ----------
async function sendCard(chatId, text, rows) {
  const extra = { caption: text.slice(0, 1024), parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } };
  try {
    const cache = (db.d.settings.photoCache ||= {});
    const m = await bot.telegram.sendPhoto(chatId, cache[cfg.photoUrl] || cfg.photoUrl, extra);
    if (!cache[cfg.photoUrl] && m.photo?.length) { cache[cfg.photoUrl] = m.photo[m.photo.length - 1].file_id; db.save(); }
    return m;
  } catch (e) {
    return bot.telegram.sendMessage(chatId, text, { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } });
  }
}
// ganti isi kartu yang sedang tampil (caption jika foto, teks jika tidak)
async function screen(ctx, text, rows) {
  const m = ctx.callbackQuery?.message;
  const extra = { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } };
  try {
    if (m?.photo) await ctx.editMessageCaption(text.slice(0, 1024), extra);
    else if (m) await ctx.editMessageText(text, extra);
    else await sendCard(ctx.chat.id, text, rows);
  } catch (e) {
    if (!/not modified/i.test(e.message)) { await ctx.deleteMessage().catch(() => {}); await sendCard(ctx.chat.id, text, rows); }
  }
}
async function notifyChannel(text) {
  if (!cfg.channel.id) return;
  try {
    const cache = (db.d.settings.photoCache ||= {});
    await bot.telegram.sendPhoto(cfg.channel.id, cache[cfg.photoUrl] || cfg.photoUrl, { caption: text.slice(0, 1024), parse_mode: 'HTML' });
  } catch {
    await bot.telegram.sendMessage(cfg.channel.id, text, { parse_mode: 'HTML' }).catch((e) => console.error('[channel]', e.message));
  }
}

// ---------- channel ----------
async function isJoined(userId) {
  if (!cfg.channel.id) return true;
  const m = await bot.telegram.getChatMember(cfg.channel.id, userId);
  if (m.status === 'restricted') return m.is_member !== false;
  return ['creator', 'administrator', 'member'].includes(m.status);
}
const joinRows = () => [
  [{ text: '📢 Join Channel', url: cfg.channel.url }],
  [b('✅ Verifikasi', 'verify')],
];
const joinText = () => `🤖 <b>FLUTTER SC BUILDER</b>\n━━━━━━━━━━━━━━\nSelamat datang! Ubah project Flutter (ZIP) jadi <b>APK / Web</b> otomatis.\n\n⚠️ Untuk memakai bot, <b>wajib join channel</b> dulu, lalu tekan <b>Verifikasi</b>.`;

// ---------- menu ----------
function menuText(uid) {
  const u = db.stub(uid);
  return `🤖 <b>FLUTTER SC BUILDER</b>\n━━━━━━━━━━━━━━\n👤 Nama: <b>${esc(u.name)}</b>\n🆔 ID: <code>${u.id}</code>\n🎖 Role: <b>${ROLE[roleOf(uid)]}</b>\n💳 Credit: <b>${esc(db.creditText(uid))}</b>\n━━━━━━━━━━━━━━\n${maintOn() ? `🔧 <b>MAINTENANCE AKTIF</b>\n` : ''}Pilih menu di bawah 👇`;
}
function menuRows(uid) {
  const r = [
    [b('🌐 Build Web', 'b:web'), b('🐦 Build Flutter', 'b:flutter')],
    [b('💳 Credit Saya', 'credit'), b('👤 Profil', 'profile')],
    [b(`🌍 Web (URL) • ${SITE_COST} credit`, 'site'), b('🎟 Redeem Code', 'redeem')],
    [b('📜 Riwayat Build', 'history'), b('📊 Status Bot', 'status')],
    [{ text: '📢 Channel', url: cfg.channel.url }, b('ℹ️ Bantuan', 'help')],
  ];
  if (pages.list(uid).length) r.splice(3, 0, [b('📄 Halaman Saya', 'mypages')]);
  const role = roleOf(uid);
  if (role !== 'member') r.push([b('💼 Panel Reseller', 'reseller')]);
  if (role === 'owner') r.push([b('👑 Panel Owner', 'owner')]);
  return r;
}
const back = [[b('⬅️ Menu Utama', 'menu')]];
const sendMenu = (chatId, uid) => sendCard(chatId, menuText(uid), menuRows(uid));

// ---------- middleware ----------
bot.use(async (ctx, next) => {
  if (ctx.chat?.type !== 'private') return;
  if (ctx.from && !ctx.from.is_bot) db.ensure(ctx.from);
  return next();
});

// ---------- /start ----------
bot.start(async (ctx) => {
  const u = db.ensure(ctx.from);
  if (!u.startNotified) {
    u.startNotified = true; db.save();
    notifyChannel(`🆕 <b>USER MEMULAI BOT</b>\n━━━━━━━━━━━━━━\n👤 ${esc(u.name)} (${userLink(u)})\n🆔 <code>${u.id}</code>\n🕒 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`);
  }
  let joined = u.verified;
  if (joined) { try { joined = await isJoined(ctx.from.id); } catch { joined = true; } }
  if (!joined) { u.verified = false; db.save(); return sendCard(ctx.chat.id, joinText(), joinRows()); }
  return sendMenu(ctx.chat.id, ctx.from.id);
});
bot.command('menu', async (ctx) => {
  const u = db.ensure(ctx.from);
  if (!u.verified) return sendCard(ctx.chat.id, joinText(), joinRows());
  return sendMenu(ctx.chat.id, ctx.from.id);
});
bot.command('id', (ctx) => ctx.reply(`🆔 ID kamu: ${ctx.from.id}`));

bot.action('verify', async (ctx) => {
  let ok;
  try { ok = await isJoined(ctx.from.id); }
  catch (e) {
    console.error('[verify]', e.message);
    await ctx.answerCbQuery('Bot gagal mengecek channel.', { show_alert: true }).catch(() => {});
    return ctx.reply('⚠️ Bot gagal mengecek keanggotaan channel. Pastikan <b>bot sudah jadi admin di channel</b> dan channel.id di setting.js benar. Hubungi owner ' + esc(cfg.ownerUsername), { parse_mode: 'HTML' });
  }
  if (!ok) return ctx.answerCbQuery('❌ Kamu belum join channel!', { show_alert: true }).catch(() => {});
  const u = db.ensure(ctx.from);
  const first = !u.verified;
  u.verified = true; db.save();
  await ctx.answerCbQuery('✅ Verifikasi berhasil!').catch(() => {});
  if (first) notifyChannel(`✅ <b>USER BARU TERVERIFIKASI</b>\n━━━━━━━━━━━━━━\n👤 ${esc(u.name)} (${userLink(u)})\n🆔 <code>${u.id}</code>\n🎖 Role: ${ROLE[roleOf(u.id)]}\n💳 Credit awal: ${cfg.freeCredits}\n🕒 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`);
  await ctx.deleteMessage().catch(() => {});
  return sendMenu(ctx.chat.id, ctx.from.id);
});

// gerbang: wajib verified
const guard = (fn) => async (ctx) => {
  const u = db.ensure(ctx.from);
  if (!u.verified) { await ctx.answerCbQuery().catch(() => {}); return screen(ctx, joinText(), joinRows()); }
  try { return await fn(ctx, u); }
  finally { ctx.answerCbQuery().catch(() => {}); } // no-op jika handler sudah menjawab (mis. alert)
};
const ownerOnly = (fn) => guard(async (ctx, u) => {
  if (roleOf(u.id) !== 'owner') return ctx.answerCbQuery('Khusus OWNER!', { show_alert: true }).catch(() => {});
  return fn(ctx, u);
});

bot.action('menu', guard((ctx) => { pending.delete(ctx.from.id); return screen(ctx, menuText(ctx.from.id), menuRows(ctx.from.id)); }));

// ---------- build ----------
bot.action('b:flutter', guard((ctx) => screen(ctx, '🐦 <b>BUILD FLUTTER (APK)</b>\n━━━━━━━━━━━━━━\nPilih jenis build:\n\n🚀 <b>Release</b> — APK siap pakai, ukuran kecil\n🐞 <b>Debug</b> — untuk testing', [[b('🚀 Release', 'bm:apk:release'), b('🐞 Debug', 'bm:apk:debug')], [b('⬅️ Kembali', 'menu')]])));
bot.action('b:web', guard((ctx) => askZip(ctx, 'web', 'release')));
bot.action(/^bm:(apk):(release|debug)$/, guard((ctx) => askZip(ctx, ctx.match[1], ctx.match[2])));

async function askZip(ctx, target, mode) {
  if (maintOn() && !isRoot(ctx.from.id)) return screen(ctx, `🔧 <b>${MAINT_TEXT}</b>`, back);
  if (!db.hasCredit(ctx.from.id)) return screen(ctx, creditEmpty(), back);
  pending.set(ctx.from.id, { target, mode, at: Date.now() });
  const lim = cfg.localBotApi || mt.ready ? 'sampai 2GB' : 'maks 20MB';
  return screen(ctx, `📤 <b>KIRIM PROJECT</b>\n━━━━━━━━━━━━━━\nMode: <b>${target === 'web' ? '🌐 Web' : mode === 'debug' ? '🐞 APK Debug' : '🚀 APK Release'}</b>\n\n1️⃣ Kirim file <b>.zip</b> project Flutter (${lim} lewat Telegram)\n2️⃣ Untuk ZIP lebih besar (sampai <b>2GB</b>) kirim <b>link direct download</b> (http/https)\n\nBot menunggu 10 menit.`, [[b('❌ Batal', 'menu')]]);
}

async function accept(ctx, source) {
  const uid = ctx.from.id;
  const p = pending.get(uid);
  if (!p || Date.now() - p.at > 600000) { pending.delete(uid); return ctx.reply('Pilih menu <b>Build</b> dulu lewat /menu, baru kirim ZIP-nya.', { parse_mode: 'HTML' }); }
  if (['name', 'redeem'].includes(p.step)) return ctx.reply('Kirim dulu <b>teks</b> yang diminta (nama situs / kode), baru kirim ZIP-nya.', { parse_mode: 'HTML' });
  const need = p.site ? SITE_COST : 1;
  if (maintOn() && !isRoot(uid)) { pending.delete(uid); return ctx.reply(`🔧 ${MAINT_TEXT}`); }
  try { if (!(await isJoined(uid))) { db.d.users[uid].verified = false; db.save(); return sendCard(ctx.chat.id, joinText(), joinRows()); } } catch {}
  if (builder.userActive(uid)) return ctx.reply('⚠️ Kamu masih punya build yang berjalan. Tunggu selesai atau batalkan dulu.');
  if (builder.count() >= cfg.maxConcurrentBuilds) return ctx.reply('⏳ Antrian build sedang penuh. Coba lagi 1–2 menit lagi.');
  if (!db.hasCredit(uid, need)) { pending.delete(uid); return ctx.reply(creditShort(uid, need), { parse_mode: 'HTML' }); }

  const msg = await ctx.reply('⏳ Menyiapkan build...');
  const job = { id: newId(), userId: uid, chatId: ctx.chat.id, msgId: msg.message_id, target: p.target, mode: p.mode, source, siteName: p.site ? p.name : undefined };
  if (!db.charge(job.id, uid, need)) return ctx.reply(creditShort(uid, need), { parse_mode: 'HTML' });
  pending.delete(uid);
  try { builder.start(job); }
  catch (e) { db.refund(job.id); console.error(e); return ctx.reply('❌ Gagal memulai build: ' + e.message + '\n💳 Credit dikembalikan.'); }
}

bot.on('document', async (ctx) => {
  const d = ctx.message.document;
  const pp = pending.get(ctx.from.id);
  if (pp && String(pp.step || '').startsWith('page_')) return pageDoc(ctx, pp, d);
  if (!pending.has(ctx.from.id)) return ctx.reply('Pilih menu <b>Build</b> dulu lewat /menu.', { parse_mode: 'HTML' });
  if (['name', 'redeem'].includes(pending.get(ctx.from.id).step)) return ctx.reply('Kirim dulu <b>teks</b> yang diminta (nama situs / kode), baru kirim ZIP-nya.', { parse_mode: 'HTML' });
  if (!/\.zip$/i.test(d.file_name || '') && !/zip/.test(d.mime_type || '')) return ctx.reply('❌ File harus berformat <b>.zip</b>', { parse_mode: 'HTML' });
  if (d.file_size > cfg.limits.maxZipBytes) return ctx.reply(`❌ ZIP ${fmtBytes(d.file_size)} melebihi batas ${fmtBytes(cfg.limits.maxZipBytes)}.`);
  if (d.file_size > 20 * 1024 * 1024 && !cfg.localBotApi) {
    if (!mt.ready) {
      return ctx.reply(`⚠️ ZIP ${fmtBytes(d.file_size)} terlalu besar untuk diunduh lewat Telegram Bot API (batas 20MB).

Kirim <b>link direct download</b> (sampai 2GB), atau minta owner mengisi <b>api_id/api_hash</b> di setting.js.`, { parse_mode: 'HTML' });
    }
    const key = `${ctx.from.id}:${ctx.message.message_id}`;
    if (!(await mt.waitMessage(key, 12000))) return ctx.reply('⚠️ Bot belum menerima file lewat jalur MTProto. Kirim ulang ZIP-nya, atau pakai link direct download.');
    return accept(ctx, { type: 'mt', key, size: d.file_size });
  }
  return accept(ctx, { type: 'tg', fileId: d.file_id, size: d.file_size });
});

bot.on('text', async (ctx, next) => {
  const t = ctx.message.text.trim();
  const p = pending.get(ctx.from.id);
  if (!p) return next();
  if (String(p.step || '').startsWith('page_')) return pageText(ctx, p, t);
  if (p.step === 'redeem') { pending.delete(ctx.from.id); return doRedeem(ctx, t); }
  if (p.step === 'name') { // nama situs custom
    const name = t.toLowerCase().replace(/\s+/g, '-');
    if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(name)) return ctx.reply('❌ Nama tidak valid. Pakai huruf kecil, angka, dan strip (-), 3–30 karakter, tidak diawali/diakhiri strip.\nContoh: toko-saya');
    const prev = db.d.sites[name];
    if (prev && prev.userId !== ctx.from.id && roleOf(ctx.from.id) !== 'owner') return ctx.reply('❌ Nama situs itu sudah dipakai user lain. Coba nama lain.');
    p.name = name; p.step = 'zip'; p.at = Date.now();
    const exists = prev ? '\n⚠️ Nama ini sudah ada — situs lama akan <b>diperbarui</b>.' : '';
    const guess = `https://${name}.netlify.app`;
    return ctx.reply(`✅ Nama situs: <b>${esc(name)}</b>\n🔗 <code>${esc(guess)}</code>${exists}\n\nSekarang kirim <b>ZIP project Flutter</b> (atau link direct download).`, { parse_mode: 'HTML' });
  }
  if (!/^https?:\/\/\S+$/i.test(t)) return ctx.reply('Kirim file ZIP atau link direct download (diawali http:// atau https://).');
  return accept(ctx, { type: 'url', url: t });
});

bot.action(/^cancel:(.+)$/, async (ctx) => {
  const job = builder.get(ctx.match[1]);
  if (!job) return ctx.answerCbQuery('Build sudah selesai.').catch(() => {});
  if (job.userId !== ctx.from.id && roleOf(ctx.from.id) !== 'owner') return ctx.answerCbQuery('Bukan build kamu!', { show_alert: true }).catch(() => {});
  builder.abort(job.id, 'user');
  return ctx.answerCbQuery('Membatalkan build...').catch(() => {});
});

// ---------- OWNER: ubah ke web (URL) dengan nama custom ----------
const siteRows = [[b('🆕 Buat / Perbarui Situs', 'site:new'), b('📋 Daftar Situs', 'site:list')], [b('⬅️ Menu Utama', 'menu')]];
bot.action('site', guard((ctx) => screen(ctx, `🌍 <b>UBAH KE WEB (URL)</b>\n━━━━━━━━━━━━━━\nProject Flutter (ZIP) → dibuild jadi <b>Flutter Web</b> → dipublish ke <b>Netlify</b> dengan nama yang kamu tentukan.\n\n1️⃣ Tentukan nama situs\n2️⃣ Kirim ZIP / link\n3️⃣ Dapat URL: <code>nama.netlify.app</code>\n\n💳 Biaya: <b>${SITE_COST} credit</b> per publish (reseller/owner gratis).\nNama yang sama = situs milikmu diperbarui.${netlify.enabled ? '' : '\n\n⚠️ <b>netlify.token belum diisi</b> di setting.js.'}`, siteRows)));
bot.action('site:new', guard((ctx) => {
  if (!netlify.enabled) return screen(ctx, '⚠️ <b>netlify.token belum diisi</b> di setting.js. Isi token Netlify lalu restart bot.', [[b('⬅️ Kembali', 'site')]]);
  if (maintOn() && !isRoot(ctx.from.id)) return screen(ctx, `🔧 <b>${MAINT_TEXT}</b>`, back);
  if (!db.hasCredit(ctx.from.id, SITE_COST)) return screen(ctx, creditShort(ctx.from.id, SITE_COST), back);
  pending.set(ctx.from.id, { target: 'web', mode: 'release', site: true, step: 'name', at: Date.now() });
  return screen(ctx, '✏️ <b>NAMA SITUS</b>\n━━━━━━━━━━━━━━\nKetik nama situs (huruf kecil, angka, strip; 3–30 karakter).\nContoh: <code>toko-saya</code>', [[b('❌ Batal', 'site')]]);
}));
bot.action('site:list', guard((ctx) => {
  const mine = roleOf(ctx.from.id) === 'owner' ? Object.entries(db.d.sites) : Object.entries(db.d.sites).filter(([, s]) => s.userId === ctx.from.id);
  const rows = mine.slice(-15).reverse().map(([n, s]) => `🌍 <b>${esc(n)}</b>\n<code>${esc(s.url)}</code>`);
  return screen(ctx, `📋 <b>DAFTAR SITUS</b>\n━━━━━━━━━━━━━━\n${rows.join('\n') || 'Belum ada situs.'}`.slice(0, 1000), [[b('⬅️ Kembali', 'site')]]);
}));

// ---------- REDEEM CODE ----------
const redeemFails = new Map(); // uid -> [timestamp gagal]
async function doRedeem(ctx, raw) {
  const uid = ctx.from.id;
  const u = db.ensure(ctx.from);
  if (!u.verified) return sendCard(ctx.chat.id, joinText(), joinRows());
  const fails = (redeemFails.get(uid) || []).filter((t) => Date.now() - t < 600000);
  if (fails.length >= 5) return ctx.reply('⏳ Terlalu banyak kode salah. Coba lagi 10 menit lagi.');
  if (db.unlimited(uid)) return ctx.reply('ℹ️ Role kamu sudah <b>UNLIMITED</b>, kode tidak perlu dipakai.', { parse_mode: 'HTML' });
  const code = String(raw || '').trim().toUpperCase();
  const r = /^[A-Z0-9-]{4,24}$/.test(code) ? db.redeem(code, uid) : { err: 'Format kode tidak valid.' };
  if (r.err) { fails.push(Date.now()); redeemFails.set(uid, fails); return ctx.reply('❌ ' + r.err); }
  redeemFails.delete(uid);
  return ctx.reply(`🎉 <b>REDEEM BERHASIL!</b>\n+${r.credits} credit\n💳 Saldo sekarang: <b>${r.total}</b>`, { parse_mode: 'HTML' });
}
bot.action('redeem', guard((ctx) => {
  pending.set(ctx.from.id, { step: 'redeem', at: Date.now() });
  return screen(ctx, '🎟 <b>REDEEM CODE</b>\n━━━━━━━━━━━━━━\nKetik kode dari owner/reseller di chat ini.\nContoh: <code>CR-AB12-CD34</code>\n\nAtau pakai: <code>/redeem KODE</code>', [[b('❌ Batal', 'menu')]]);
}));
bot.command('redeem', (ctx) => {
  pending.delete(ctx.from.id);
  const code = ctx.message.text.trim().split(/\s+/)[1];
  if (!code) return ctx.reply('Pakai: /redeem KODE');
  return doRedeem(ctx, code);
});

const genCode = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (n) => Array.from(require('crypto').randomBytes(n), (x) => A[x % A.length]).join('');
  return `CR-${pick(4)}-${pick(4)}`;
};
bot.command('gencode', (ctx) => {
  if (roleOf(ctx.from.id) !== 'owner') return ctx.reply(WARN_OWNER, { parse_mode: 'HTML' });
  const [, cS, mS, custom] = ctx.message.text.trim().split(/\s+/);
  const credits = Number(cS), maxUses = mS === undefined ? 1 : Number(mS);
  if (!Number.isInteger(credits) || credits < 1 || credits > 100000 || !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100000) {
    return ctx.reply('Pakai: /gencode <credit> [maks_pemakaian=1] [KODE_CUSTOM]\nContoh: /gencode 10 5\nContoh custom: /gencode 20 100 PROMO2026');
  }
  let code = custom ? custom.toUpperCase() : genCode();
  if (!/^[A-Z0-9-]{4,24}$/.test(code)) return ctx.reply('❌ Kode custom hanya huruf/angka/strip, 4–24 karakter.');
  for (let i = 0; i < 5 && !custom && db.d.codes[code]; i++) code = genCode();
  if (!db.createCode(code, credits, maxUses, ctx.from.id)) return ctx.reply('❌ Kode itu sudah ada.');
  return ctx.reply(`🎟 <b>KODE DIBUAT</b>\n<code>${code}</code>\n💳 ${credits} credit • bisa dipakai ${maxUses}x (1x per user)\n\nUser menukar lewat menu 🎟 Redeem Code atau <code>/redeem ${code}</code>`, { parse_mode: 'HTML' });
});
bot.command('delcode', (ctx) => {
  if (roleOf(ctx.from.id) !== 'owner') return ctx.reply(WARN_OWNER, { parse_mode: 'HTML' });
  const code = (ctx.message.text.trim().split(/\s+/)[1] || '').toUpperCase();
  if (!code) return ctx.reply('Pakai: /delcode KODE');
  return ctx.reply(db.deleteCode(code) ? `✅ Kode ${code} dihapus.` : '❌ Kode tidak ditemukan.');
});
const codeList = () => {
  const rows = Object.entries(db.d.codes).slice(-20).reverse().map(([k, c]) => `<code>${k}</code> • ${c.credits}cr • ${c.used}/${c.maxUses}`);
  return `🎟 <b>DAFTAR KODE</b>\n━━━━━━━━━━━━━━\n${rows.join('\n') || 'Belum ada kode.'}\n\n/gencode credit [maks] [KODE]\n/delcode KODE`;
};
bot.command('codes', (ctx) => (roleOf(ctx.from.id) !== 'owner' ? ctx.reply(WARN_OWNER, { parse_mode: 'HTML' }) : ctx.reply(codeList(), { parse_mode: 'HTML' })));
bot.action('own:codes', ownerOnly((ctx) => screen(ctx, codeList().slice(0, 1000), [[b('⬅️ Panel Owner', 'owner')]])));

// ---------- HALAMAN DOWNLOAD PRIVAT (owner membuat, akses per ID Telegram) ----------
const MB = 1024 * 1024;
const parseIds = (t) => [...new Set((String(t).match(/\d{5,15}/g) || []).map(Number))];
const pageOwner = (ctx) => {
  if (roleOf(ctx.from.id) === 'owner') return true;
  pending.delete(ctx.from.id);
  ctx.reply(WARN_OWNER, { parse_mode: 'HTML' });
  return false;
};
const pagesOff = () => (pages.enabled ? '' : '\n\n⚠️ <b>Server halaman belum aktif.</b> Isi <code>web.enabled: true</code> dan <code>web.publicUrl</code> di setting.js lalu restart.');

function pageAskHtml(ctx, p) {
  p.step = 'page_html'; p.at = Date.now();
  return ctx.reply(`🧾 <b>HTML halaman</b> <code>${esc(p.draft.slug)}</code>\n\nKirim <b>file .html</b> atau tempel kode HTML sebagai teks.\nKetik /default untuk memakai template bawaan.\n\nPenanda yang diganti otomatis:\n<code>{{DOWNLOAD_URL}} {{FILE_NAME}} {{FILE_SIZE}} {{TITLE}} {{USER_NAME}} {{USER_ID}} {{DATE}} {{OWNER}}</code>`, { parse_mode: 'HTML' });
}
function pageAskFile(ctx, p) {
  p.step = 'page_file'; p.at = Date.now();
  const keep = p.draft.old?.hasFile ? ' (file lama dipertahankan)' : '';
  return ctx.reply(`📎 <b>File untuk didownload</b>\n\nKirim <b>file</b> (APK/ZIP/dll) atau <b>link direct</b> (sampai 2GB).\nAtau /skip jika halaman tanpa file${keep}.`, { parse_mode: 'HTML' });
}
function pageAskAllow(ctx, p) {
  p.step = 'page_allow'; p.at = Date.now();
  return ctx.reply('👥 <b>Siapa yang boleh akses?</b>\n\nKirim <b>ID Telegram</b> (pisah spasi/koma/baris).\nContoh: <code>123456789 987654321</code>\nAtau /skip (hanya owner).', { parse_mode: 'HTML' });
}
async function pageFinish(ctx, p, allowed) {
  const d = p.draft, before = new Set(db.d.pages[d.slug]?.allowed || []);
  const page = pages.commit({ slug: d.slug, html: d.html, tmpFile: d.tmpFile, fileName: d.fileName, fileSize: d.fileSize, allowed, by: ctx.from.id });
  pending.delete(ctx.from.id);
  for (const id of page.allowed) if (!before.has(id)) tryDm(id, `📄 Kamu diberi akses ke halaman privat <b>${esc(page.slug)}</b>.\nBuka lewat menu <b>📄 Halaman Saya</b> (/menu).`);
  return ctx.reply(`✅ <b>Halaman siap</b>\n🧾 Nama: <b>${esc(page.slug)}</b>\n📎 File: ${page.hasFile ? esc(page.fileName) + ' (' + fmtBytes(page.fileSize) + ')' : '-'}\n👥 Akses: ${page.allowed.length ? page.allowed.map((i) => `<code>${i}</code>`).join(', ') : 'hanya owner'}${pagesOff()}`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[b('📄 Kelola Halaman', 'pg:m:' + page.slug)]] } });
}
async function pageFetchFile(ctx, p, source, name) {
  p.step = 'page_busy'; p.at = Date.now() + 3600e3;
  const m = await ctx.reply('⏳ Mengunduh file...');
  const tmp = path.join(pages.tmpDir, `${ctx.from.id}-${Date.now()}.bin`);
  try {
    const size = await pages.fetchInto(source, tmp);
    p.draft.tmpFile = tmp; p.draft.fileName = name; p.draft.fileSize = size;
    await ctx.telegram.editMessageText(ctx.chat.id, m.message_id, undefined, `✅ File diterima: ${esc(name)} (${fmtBytes(size)})`, { parse_mode: 'HTML' }).catch(() => {});
    return pageAskAllow(ctx, p);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    p.step = 'page_file'; p.at = Date.now();
    return ctx.reply(`❌ Gagal mengunduh: ${esc(e.message)}\nKirim ulang file/link, atau /skip.`, { parse_mode: 'HTML' });
  }
}
async function pageText(ctx, p, t) {
  if (!pageOwner(ctx)) return;
  if (p.step === 'page_busy') return ctx.reply('⏳ Tunggu sebentar, file sedang diproses...');
  if (p.step === 'page_slug') {
    const slug = t.toLowerCase().replace(/\s+/g, '-');
    if (!pages.SLUG.test(slug)) return ctx.reply('❌ Nama tidak valid. Pakai huruf kecil, angka, strip; 3–30 karakter.\nContoh: <code>rilis-v1</code>', { parse_mode: 'HTML' });
    p.draft = { slug, old: db.d.pages[slug] };
    if (p.draft.old) await ctx.reply('⚠️ Nama itu sudah ada — halaman lama akan <b>diperbarui</b>.', { parse_mode: 'HTML' });
    return pageAskHtml(ctx, p);
  }
  if (p.step === 'page_html') {
    const html = t === '/default' ? pages.DEFAULT_HTML : t;
    if (!/<[a-z!][\s\S]*>/i.test(html)) return ctx.reply('❌ Itu bukan HTML. Kirim file .html, tempel kodenya, atau /default.');
    if (Buffer.byteLength(html) > 2 * MB) return ctx.reply('❌ HTML terlalu besar (maks 2MB).');
    p.draft.html = Buffer.from(html);
    return pageAskFile(ctx, p);
  }
  if (p.step === 'page_file') {
    if (t === '/skip') return pageAskAllow(ctx, p);
    if (!/^https?:\/\/\S+$/i.test(t)) return ctx.reply('Kirim file, link direct (http/https), atau /skip.');
    let name = 'download.bin';
    try { name = decodeURIComponent(path.basename(new URL(t).pathname)) || name; } catch {}
    return pageFetchFile(ctx, p, { type: 'url', url: t }, name.slice(0, 80));
  }
  if (p.step === 'page_allow') {
    if (t === '/skip') return pageFinish(ctx, p, undefined);
    const ids = parseIds(t);
    if (!ids.length) return ctx.reply('❌ Tidak ada ID valid. Contoh: <code>123456789 987654321</code> atau /skip', { parse_mode: 'HTML' });
    return pageFinish(ctx, p, ids);
  }
  if (p.step === 'page_allow_edit') {
    const ids = parseIds(t);
    const page = db.d.pages[p.slug];
    if (!page) { pending.delete(ctx.from.id); return ctx.reply('❌ Halaman tidak ditemukan.'); }
    const before = new Set(page.allowed);
    page.allowed = t.trim() === '/kosong' ? [] : ids;
    db.save(); pending.delete(ctx.from.id);
    for (const id of page.allowed) if (!before.has(id)) tryDm(id, `📄 Kamu diberi akses ke halaman privat <b>${esc(page.slug)}</b>.\nBuka lewat menu <b>📄 Halaman Saya</b> (/menu).`);
    return ctx.reply(`✅ Akses <b>${esc(page.slug)}</b>: ${page.allowed.length ? page.allowed.map((i) => `<code>${i}</code>`).join(', ') : 'hanya owner'}`, { parse_mode: 'HTML' });
  }
}
async function pageDoc(ctx, p, d) {
  if (!pageOwner(ctx)) return;
  if (p.step === 'page_html') {
    if (!/\.html?$/i.test(d.file_name || '') && !/html/.test(d.mime_type || '')) return ctx.reply('❌ Kirim file berekstensi .html (atau tempel kodenya).');
    if (d.file_size > 2 * MB) return ctx.reply('❌ HTML terlalu besar (maks 2MB).');
    const tmp = path.join(pages.tmpDir, `${ctx.from.id}-${Date.now()}.html`);
    try { await pages.fetchInto({ type: 'tg', fileId: d.file_id }, tmp); p.draft.html = fs.readFileSync(tmp); }
    catch (e) { return ctx.reply('❌ Gagal membaca file: ' + esc(e.message)); }
    finally { fs.rmSync(tmp, { force: true }); }
    return pageAskFile(ctx, p);
  }
  if (p.step === 'page_file') {
    let source = { type: 'tg', fileId: d.file_id };
    if (d.file_size > 20 * MB && !cfg.localBotApi) {
      if (!mt.ready) return ctx.reply('⚠️ File > 20MB: kirim <b>link direct</b> atau aktifkan api_id/api_hash di setting.js.', { parse_mode: 'HTML' });
      const key = `${ctx.from.id}:${ctx.message.message_id}`;
      if (!(await mt.waitMessage(key, 12000))) return ctx.reply('⚠️ File belum diterima jalur MTProto. Kirim ulang atau pakai link.');
      source = { type: 'mt', key };
    }
    return pageFetchFile(ctx, p, source, (d.file_name || 'download.bin').slice(0, 80));
  }
  return ctx.reply('Ikuti instruksi sebelumnya (kirim teks).');
}

async function giveLink(ctx, slug) {
  const page = db.d.pages[slug];
  if (!page || !pages.canAccess(ctx.from.id, page)) return ctx.reply('⛔ Kamu tidak punya akses ke halaman ini.');
  if (!pages.enabled) return ctx.reply('⚠️ Server halaman belum aktif. Hubungi owner ' + cfg.ownerUsername);
  const url = pages.makeUrl(slug, ctx.from.id);
  const text = `📄 <b>${esc(page.slug)}</b>\n🔗 <a href="${esc(url)}">Buka halaman</a>\n\n⏳ Berlaku <b>${pages.ttlMinutes} menit</b>, khusus akunmu (ID <code>${ctx.from.id}</code>) dan hanya sah dari perangkat/IP yang pertama membukanya. Jangan dibagikan.`;
  try { return await ctx.reply(text, { parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: [[{ text: '🌐 Buka Halaman', url }]] } }); }
  catch { return ctx.reply(text, { parse_mode: 'HTML', disable_web_page_preview: true }); }
}
bot.action(/^pg:go:([a-z0-9-]+)$/, guard((ctx) => giveLink(ctx, ctx.match[1])));
bot.action('mypages', guard((ctx) => {
  const ls = pages.list(ctx.from.id);
  return screen(ctx, `📄 <b>HALAMAN SAYA</b>\n━━━━━━━━━━━━━━\n${ls.length ? 'Pilih halaman untuk mendapat link akses pribadi:' : 'Belum ada halaman untukmu.'}`, [...ls.slice(0, 10).map((x) => [b('📄 ' + x.slug, 'pg:go:' + x.slug)]), [b('⬅️ Menu Utama', 'menu')]]);
}));
bot.command('page', guard2((ctx) => {
  const slug = (ctx.message.text.trim().split(/\s+/)[1] || '').toLowerCase();
  return slug ? giveLink(ctx, slug) : ctx.reply('Pakai: /page <nama-halaman>  atau buka menu 📄 Halaman Saya');
}));
function guard2(fn) { return async (ctx) => { const u = db.ensure(ctx.from); if (!u.verified) return sendCard(ctx.chat.id, joinText(), joinRows()); return fn(ctx, u); }; }

// panel owner
const pgBack = [[b('⬅️ Halaman Download', 'pg')]];
bot.action('pg', ownerOnly((ctx) => {
  pending.delete(ctx.from.id);
  const all = Object.values(db.d.pages);
  const t = all.slice(-10).map((x) => `📄 <b>${esc(x.slug)}</b> • 👥 ${x.allowed.length} • ${x.hasFile ? '📎' : '—'}`).join('\n');
  return screen(ctx, `📄 <b>HALAMAN DOWNLOAD PRIVAT</b>\n━━━━━━━━━━━━━━\nHalaman HTML yang hanya bisa dibuka ID Telegram pilihan owner.\n\n${t || 'Belum ada halaman.'}${pagesOff()}`.slice(0, 1000),
    [[b('➕ Buat Halaman', 'pg:new')], ...all.slice(-8).map((x) => [b('⚙️ ' + x.slug, 'pg:m:' + x.slug)]), [b('⬅️ Panel Owner', 'owner')]]);
}));
bot.action('pg:new', ownerOnly((ctx) => {
  pending.set(ctx.from.id, { step: 'page_slug', at: Date.now() });
  return screen(ctx, '✏️ <b>NAMA HALAMAN</b>\n━━━━━━━━━━━━━━\nKetik nama halaman (huruf kecil, angka, strip; 3–30 karakter).\nContoh: <code>rilis-v1</code>\nNama yang sudah ada = diperbarui.', [[b('❌ Batal', 'pg')]]);
}));
bot.action(/^pg:m:([a-z0-9-]+)$/, ownerOnly((ctx) => {
  const x = db.d.pages[ctx.match[1]];
  if (!x) return screen(ctx, '❌ Halaman tidak ditemukan.', pgBack);
  const logs = (x.log || []).slice(-3).reverse().map((l) => `• <code>${l.u}</code> ${new Date(l.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`).join('\n');
  return screen(ctx, `⚙️ <b>${esc(x.slug)}</b>\n📎 ${x.hasFile ? esc(x.fileName) + ' (' + fmtBytes(x.fileSize) + ')' : 'tanpa file'}\n👥 ${x.allowed.length ? x.allowed.map((i) => `<code>${i}</code>`).join(', ') : 'hanya owner'}\n\n<b>Akses terakhir:</b>\n${logs || '-'}`,
    [[b('🔗 Buka (link saya)', 'pg:go:' + x.slug), b('👥 Atur Akses', 'pg:allow:' + x.slug)], [b('🗑 Hapus', 'pg:del:' + x.slug)], ...pgBack]);
}));
bot.action(/^pg:allow:([a-z0-9-]+)$/, ownerOnly((ctx) => {
  pending.set(ctx.from.id, { step: 'page_allow_edit', slug: ctx.match[1], at: Date.now() });
  return screen(ctx, '👥 <b>ATUR AKSES</b>\nKirim daftar <b>ID Telegram</b> baru (menggantikan daftar lama).\nKetik /kosong untuk hanya owner.', [[b('❌ Batal', 'pg:m:' + ctx.match[1])]]);
}));
bot.action(/^pg:del:([a-z0-9-]+)$/, ownerOnly((ctx) => screen(ctx, `🗑 Hapus halaman <b>${esc(ctx.match[1])}</b> beserta filenya?`, [[b('✅ Ya, hapus', 'pg:delok:' + ctx.match[1]), b('❌ Batal', 'pg:m:' + ctx.match[1])]])));
bot.action(/^pg:delok:([a-z0-9-]+)$/, ownerOnly((ctx) => { pages.remove(ctx.match[1]); return screen(ctx, '✅ Halaman dihapus.', pgBack); }));

// command owner
const ownerCmd = (fn) => (ctx) => (roleOf(ctx.from.id) !== 'owner' ? ctx.reply(WARN_OWNER, { parse_mode: 'HTML' }) : fn(ctx));
bot.command('pages', ownerCmd((ctx) => {
  const t = Object.values(db.d.pages).map((x) => `📄 <code>${esc(x.slug)}</code> • 👥 ${x.allowed.map((i) => i).join(',') || '-'}`).join('\n');
  return ctx.reply(`📄 <b>HALAMAN PRIVAT</b>\n${t || 'Belum ada.'}\n\n/pageallow nama ID [ID...]\n/pagedeny nama ID [ID...]\n/pagedel nama`, { parse_mode: 'HTML' });
}));
bot.command('pageallow', ownerCmd((ctx) => {
  const [, slug, ...rest] = ctx.message.text.trim().split(/\s+/);
  const page = db.d.pages[(slug || '').toLowerCase()], ids = parseIds(rest.join(' '));
  if (!page || !ids.length) return ctx.reply('Pakai: /pageallow <nama> <ID> [ID...]');
  for (const id of ids) if (!page.allowed.includes(id)) { page.allowed.push(id); tryDm(id, `📄 Kamu diberi akses ke halaman privat <b>${esc(page.slug)}</b>.\nBuka lewat menu <b>📄 Halaman Saya</b> (/menu).`); }
  db.save();
  return ctx.reply(`✅ Akses ${esc(page.slug)}: ${page.allowed.join(', ')}`, { parse_mode: 'HTML' });
}));
bot.command('pagedeny', ownerCmd((ctx) => {
  const [, slug, ...rest] = ctx.message.text.trim().split(/\s+/);
  const page = db.d.pages[(slug || '').toLowerCase()], ids = parseIds(rest.join(' '));
  if (!page || !ids.length) return ctx.reply('Pakai: /pagedeny <nama> <ID> [ID...]');
  page.allowed = page.allowed.filter((i) => !ids.includes(i)); db.save();
  return ctx.reply(`✅ Akses dicabut. Sekarang: ${page.allowed.join(', ') || 'hanya owner'}`);
}));
bot.command('pagedel', ownerCmd((ctx) => {
  const slug = (ctx.message.text.trim().split(/\s+/)[1] || '').toLowerCase();
  return ctx.reply(pages.remove(slug) ? '✅ Halaman dihapus.' : '❌ Halaman tidak ditemukan.');
}));

// ---------- info ----------
bot.action('credit', guard((ctx) => {
  const role = roleOf(ctx.from.id);
  const note = role === 'member' ? `\n\nMember dapat <b>${cfg.freeCredits} credit gratis</b>. Setiap build memakai 1 credit. Jika habis, tunggu ${cfg.creditResetHours} jam atau beli ke ${esc(cfg.ownerUsername)}.` : '\n\nRole kamu: build <b>UNLIMITED</b> 🎉';
  return screen(ctx, `💳 <b>CREDIT SAYA</b>\n━━━━━━━━━━━━━━\nSaldo: <b>${esc(db.creditText(ctx.from.id))}</b>${note}`, back);
}));
bot.action('profile', guard((ctx, u) => screen(ctx, `👤 <b>PROFIL</b>\n━━━━━━━━━━━━━━\nNama: <b>${esc(u.name)}</b>\nUsername: ${u.username ? '@' + esc(u.username) : '-'}\nID: <code>${u.id}</code>\nRole: <b>${ROLE[roleOf(u.id)]}</b>\nCredit: <b>${esc(db.creditText(u.id))}</b>\nTotal build sukses: <b>${u.builds || 0}</b>\nBergabung: ${new Date(u.joinedAt).toLocaleDateString('id-ID')}`, back)));
bot.action('history', guard((ctx) => {
  const h = db.d.history.filter((x) => x.userId === ctx.from.id).slice(-8).reverse();
  const lines = h.map((x) => `${x.state === 'success' ? '✅' : x.state === 'failed' ? '❌' : '🚫'} ${x.target === 'web' ? 'Web' : 'APK ' + x.mode} • ${fmtDur(x.dur)} • ${new Date(x.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`);
  return screen(ctx, `📜 <b>RIWAYAT BUILD</b>\n━━━━━━━━━━━━━━\n${lines.join('\n') || 'Belum ada build.'}`, back);
}));
bot.action('status', guard((ctx) => screen(ctx, `📊 <b>STATUS BOT</b>\n━━━━━━━━━━━━━━\nStatus: ${maintOn() ? '🔧 MAINTENANCE' : '🟢 ONLINE'}\nBuild berjalan: <b>${builder.count()} / ${cfg.maxConcurrentBuilds}</b>\nUptime: ${fmtDur(process.uptime() * 1000)}\nMesin build: GitHub Actions (ubuntu-latest)\nLink hasil: ${mf.enabled ? 'MediaFire ✅' : 'Telegram'}\nFlutter: ${esc(cfg.flutterVersion)}`, back)));
bot.action('help', guard((ctx) => screen(ctx, `ℹ️ <b>BANTUAN</b>\n━━━━━━━━━━━━━━\n1. Menu <b>Build Flutter</b> → Release/Debug (APK)\n2. Menu <b>Build Web</b> → hasil ZIP web\n3. Kirim ZIP project (atau link direct sampai 2GB)\n4. Tunggu progres, hasil dikirim otomatis\n\nJika gagal, bot kirim <b>penyebab + log lengkap</b>.\nCommand: /menu /id /cancel\nOwner: ${esc(cfg.ownerUsername)}`, back)));
bot.command('cancel', (ctx) => { pending.delete(ctx.from.id); return ctx.reply('✅ Dibatalkan.'); });

// ---------- panel reseller & owner ----------
bot.action('reseller', guard((ctx) => {
  if (roleOf(ctx.from.id) === 'member') return ctx.answerCbQuery('Khusus RESELLER/OWNER!', { show_alert: true }).catch(() => {});
  return screen(ctx, `💼 <b>PANEL RESELLER</b>\n━━━━━━━━━━━━━━\nBuild UNLIMITED + jual credit.\n\n<code>/addcredit ID_USER [jumlah]</code>\nTambah credit user (default ${cfg.defaultAddCredit}, maks ${cfg.resellerMaxPerCommand}/command).\n\nUser harus pernah /start bot agar menerima notifikasi.`, back);
}));

const ownerRows = () => [
  [b(maintOn() ? '🟢 Matikan Maintenance' : '🔧 Nyalakan Maintenance', 'own:maint')],
  [b('📊 Statistik', 'own:stats'), b('👥 Daftar User', 'own:users')],
  [b('🎟 Kelola Code', 'own:codes'), b('📄 Halaman Download', 'pg')],
  [b('🧹 Bersihkan GitHub', 'own:sweep')],
  [b('📣 Cara Broadcast', 'own:bc')],
  [b('⬅️ Menu Utama', 'menu')],
];
const ownerText = () => `👑 <b>PANEL OWNER</b>\n━━━━━━━━━━━━━━\nMaintenance: ${maintOn() ? '🔧 <b>AKTIF</b>' : '🟢 mati'}\nBuild berjalan: ${builder.count()}\n\n<b>Command:</b>\n/addcredit ID [jumlah]\n/address ID — jadikan RESELLER\n/addowner ID — jadikan OWNER\n/delreseller ID\n/gencode credit [maks] [KODE]\n/delcode KODE • /codes\n/pages • /pageallow • /pagedeny • /pagedel\n/maintenance on|off\n/broadcast teks`;
bot.action('owner', ownerOnly((ctx) => screen(ctx, ownerText(), ownerRows())));

async function setMaintenance(ctx, on) {
  if (!isRoot(ctx.from.id)) return false; // hanya ID di telegram.js
  db.d.settings.maintenance = on;
  db.d.settings.maintenanceBy = ctx.from.id;
  db.d.settings.maintenanceAt = Date.now();
  db.save();
  return on ? builder.abortAll('maintenance') : 0;
}
bot.action('own:maint', ownerOnly(async (ctx) => {
  if (!isRoot(ctx.from.id)) return ctx.answerCbQuery('Maintenance hanya untuk owner utama (telegram.js).', { show_alert: true }).catch(() => {});
  const n = await setMaintenance(ctx, !maintOn());
  await screen(ctx, ownerText() + (maintOn() ? `\n\n🔧 Maintenance <b>DINYALAKAN</b>. ${n} build aktif dihentikan & credit dikembalikan.` : '\n\n🟢 Maintenance <b>DIMATIKAN</b>.'), ownerRows());
}));
bot.command('maintenance', async (ctx) => {
  if (!isRoot(ctx.from.id)) return ctx.reply(WARN_OWNER, { parse_mode: 'HTML' });
  const a = (ctx.message.text.split(/\s+/)[1] || '').toLowerCase();
  if (!['on', 'off'].includes(a)) return ctx.reply('Pakai: /maintenance on  atau  /maintenance off');
  const n = await setMaintenance(ctx, a === 'on');
  return ctx.reply(a === 'on' ? `🔧 Maintenance AKTIF. ${n} build dihentikan.` : '🟢 Maintenance dimatikan.');
});
bot.action('own:stats', ownerOnly((ctx) => {
  const us = Object.values(db.d.users);
  const c = (r) => us.filter((u) => roleOf(u.id) === r).length;
  const h = db.d.history;
  return screen(ctx, `📊 <b>STATISTIK</b>\n━━━━━━━━━━━━━━\nTotal user: <b>${us.length}</b>\nTerverifikasi: ${us.filter((u) => u.verified).length}\nMember: ${c('member')} • Reseller: ${c('reseller')} • Owner: ${c('owner')}\n\nBuild (500 terakhir): ${h.length}\n✅ ${h.filter((x) => x.state === 'success').length} • ❌ ${h.filter((x) => x.state === 'failed').length} • 🚫 ${h.filter((x) => x.state === 'aborted').length}\nBuild berjalan: ${builder.count()}`, [[b('⬅️ Panel Owner', 'owner')]]);
}));
bot.action('own:users', ownerOnly(async (ctx) => {
  const us = Object.values(db.d.users).slice(-25).reverse();
  const t = us.map((u) => `${ROLE[roleOf(u.id)].split(' ')[0]} <code>${u.id}</code> ${esc(u.name)} • 💳${u.role === 'member' ? u.credits : '∞'}`).join('\n');
  await ctx.reply(`👥 <b>25 USER TERBARU</b>\n${t || '-'}`, { parse_mode: 'HTML' });
}));
bot.action('own:sweep', ownerOnly(async (ctx) => {
  let t;
  try { t = `🧹 ${await gh.sweep(0, builder.activeTags())} release lama dihapus dari GitHub.`; } catch (e) { t = '❌ ' + e.message; }
  await ctx.reply(t);
}));
bot.action('own:bc', ownerOnly((ctx) => ctx.reply('📣 Pakai: /broadcast teks pesan kamu')));

bot.command('broadcast', async (ctx) => {
  if (roleOf(ctx.from.id) !== 'owner') return ctx.reply(WARN_OWNER, { parse_mode: 'HTML' });
  const text = ctx.message.text.replace(/^\/broadcast(@\w+)?\s*/i, '').trim();
  if (!text) return ctx.reply('Pakai: /broadcast teks pesan');
  const ids = Object.values(db.d.users).filter((u) => u.verified).map((u) => u.id);
  await ctx.reply(`📣 Mengirim ke ${ids.length} user...`);
  let ok = 0;
  for (const id of ids) { try { await bot.telegram.sendMessage(id, `📣 <b>PENGUMUMAN</b>\n\n${esc(text)}`, { parse_mode: 'HTML' }); ok++; } catch {} await sleep(60); }
  return ctx.reply(`✅ Terkirim ${ok}/${ids.length}`);
});

// ---------- command role & credit ----------
const parseId = (s) => (/^\d{5,15}$/.test(s || '') ? Number(s) : null);
const tryDm = (id, text) => bot.telegram.sendMessage(id, text, { parse_mode: 'HTML' }).catch(() => {});

bot.command('addcredit', async (ctx) => {
  if (roleOf(ctx.from.id) === 'member') return ctx.reply(WARN_ABOVE_MEMBER, { parse_mode: 'HTML' });
  const [, idS, nS] = ctx.message.text.trim().split(/\s+/);
  const id = parseId(idS);
  if (!id) return ctx.reply('Pakai: /addcredit <ID user Telegram> [jumlah]\nContoh: /addcredit 123456789 10');
  let n = nS === undefined ? cfg.defaultAddCredit : Number(nS);
  if (!Number.isInteger(n) || n < 1) return ctx.reply('❌ Jumlah credit harus angka bulat ≥ 1.');
  if (roleOf(ctx.from.id) === 'reseller' && n > cfg.resellerMaxPerCommand) return ctx.reply(`❌ Reseller maksimal ${cfg.resellerMaxPerCommand} credit per command.`);
  if (n > 100000) return ctx.reply('❌ Jumlah terlalu besar.');
  const total = db.addCredit(id, n);
  tryDm(id, `🎁 Kamu mendapat <b>+${n} credit</b> dari ${esc(ctx.from.first_name || 'admin')}.\n💳 Saldo sekarang: <b>${total}</b>`);
  return ctx.reply(`✅ Berhasil menambah <b>${n} credit</b> ke <code>${id}</code>.\nSaldo user: ${total}`, { parse_mode: 'HTML' });
});
bot.command('address', async (ctx) => {
  if (roleOf(ctx.from.id) !== 'owner') return ctx.reply(WARN_OWNER, { parse_mode: 'HTML' });
  const id = parseId(ctx.message.text.trim().split(/\s+/)[1]);
  if (!id) return ctx.reply('Pakai: /address <ID user Telegram>');
  if (roleOf(id) === 'owner') return ctx.reply('ℹ️ User itu sudah OWNER.');
  db.setRole(id, 'reseller');
  tryDm(id, '🎉 Selamat! Role kamu naik menjadi <b>💼 RESELLER</b>.\nBuild UNLIMITED + bisa /addcredit. Ketik /menu');
  return ctx.reply(`✅ <code>${id}</code> sekarang <b>RESELLER</b>.`, { parse_mode: 'HTML' });
});
bot.command('delreseller', async (ctx) => {
  if (roleOf(ctx.from.id) !== 'owner') return ctx.reply(WARN_OWNER, { parse_mode: 'HTML' });
  const id = parseId(ctx.message.text.trim().split(/\s+/)[1]);
  if (!id) return ctx.reply('Pakai: /delreseller <ID user Telegram>');
  if (roleOf(id) !== 'reseller') return ctx.reply('ℹ️ User itu bukan reseller.');
  db.setRole(id, 'member');
  return ctx.reply(`✅ <code>${id}</code> dikembalikan menjadi MEMBER.`, { parse_mode: 'HTML' });
});
bot.command('addowner', async (ctx) => {
  if (roleOf(ctx.from.id) !== 'owner') return ctx.reply(WARN_OWNER, { parse_mode: 'HTML' });
  const id = parseId(ctx.message.text.trim().split(/\s+/)[1]);
  if (!id) return ctx.reply('Pakai: /addowner <ID user Telegram>');
  db.setRole(id, 'owner');
  tryDm(id, '👑 Kamu sekarang <b>OWNER</b> bot ini. Ketik /menu');
  return ctx.reply(`✅ <code>${id}</code> sekarang <b>OWNER</b>.\n<i>Catatan: maintenance tetap hanya untuk ID di telegram.js.</i>`, { parse_mode: 'HTML' });
});

bot.catch((e, ctx) => console.error(`[bot error] ${ctx?.updateType}:`, e.message));
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
process.on('uncaughtException', (e) => console.error('[uncaughtException]', e));

// ---------- start ----------
(async () => {
  // pulihkan credit job yang terputus karena restart/crash
  const stale = Object.keys(db.d.active);
  for (const id of stale) {
    const uid = db.d.active[id].userId;
    if (db.refund(id)) tryDm(uid, '♻️ Bot sempat restart saat build kamu berjalan. <b>Credit sudah dikembalikan</b>, silakan build ulang.');
  }
  pages.start();
  mt.start().catch((e) => console.error('[MTProto] ❌ gagal login:', e.message));
  try { console.log('[GitHub] build.yml', await gh.ensureWorkflow()); }
  catch (e) { console.error('[GitHub] ❌', e.message); }
  const sweepOld = () => gh.sweep(cfg.retainHours, builder.activeTags()).catch((e) => console.error('[sweep]', e.message));
  sweepOld(); setInterval(sweepOld, 3600e3);
  setInterval(() => { for (const [k, v] of pending) if (Date.now() - v.at > 600000) pending.delete(k); }, 60e3);

  bot.launch({ dropPendingUpdates: true }, () => console.log('✅ Bot aktif sebagai @' + bot.botInfo.username)).catch((e) => { console.error('❌ Gagal start bot:', e.message); process.exit(1); });
})();

let stopping = false;
async function shutdown(sig) {
  if (stopping) return; stopping = true;
  console.log(`\n${sig}: menghentikan bot...`);
  builder.abortAll('shutdown');
  await sleep(2500);
  db.flush();
  try { bot.stop(sig); } catch {}
  process.exit(0);
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
