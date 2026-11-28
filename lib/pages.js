const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { esc, fmtBytes, download } = require('./util');

const SLUG = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;

const DEFAULT_HTML = `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>{{TITLE}}</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1220;color:#e8eaf6;font-family:system-ui,sans-serif;padding:20px}
.card{width:100%;max-width:420px;background:#171b2f;border:1px solid #2a3050;border-radius:20px;padding:28px;text-align:center;box-shadow:0 10px 40px #0008}
h1{margin:0 0 6px;font-size:22px}p{margin:6px 0;color:#9aa3c7;font-size:14px}.meta{margin:18px 0;padding:12px;border-radius:12px;background:#0f1220;font-size:14px}
a.btn{display:block;margin-top:18px;padding:14px;border-radius:12px;background:linear-gradient(135deg,#6c5ce7,#00b894);color:#fff;text-decoration:none;font-weight:700}
small{display:block;margin-top:16px;color:#6b7399}
</style></head><body><div class="card">
<h1>📦 {{TITLE}}</h1><p>Halo, <b>{{USER_NAME}}</b></p>
<div class="meta">{{FILE_NAME}}<br>{{FILE_SIZE}}</div>
<a class="btn" href="{{DOWNLOAD_URL}}">⬇️ Download</a>
<small>Halaman privat • ID {{USER_ID}} • {{DATE}}</small>
</div></body></html>`;

function createPages({ db, cfg, tg, mt }) {
  const w = cfg.web || {};
  const enabled = !!(w.enabled && w.publicUrl && !String(w.publicUrl).includes('ISI_'));
  const ttl = (Number(w.tokenMinutes) || 15) * 60e3;
  const base = String(w.publicUrl || '').replace(/\/+$/, '');
  const root = path.resolve(__dirname, '..', 'data', 'pages');
  const tmpDir = path.join(root, '_tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  for (const f of fs.readdirSync(tmpDir)) fs.rmSync(path.join(tmpDir, f), { recursive: true, force: true });

  db.d.pages ||= {};
  if (!db.d.settings.webSecret) { db.d.settings.webSecret = crypto.randomBytes(32).toString('hex'); db.save(); }
  const secret = db.d.settings.webSecret;

  const dirOf = (slug) => {
    if (!SLUG.test(slug)) throw new Error('slug tidak valid');
    return path.join(root, slug);
  };
  const canAccess = (uid, page) => !!page && (db.role(uid) === 'owner' || (page.allowed || []).includes(Number(uid)));
  const list = (uid) => Object.values(db.d.pages).filter((p) => canAccess(uid, p));

  // ---------- token (terikat ID Telegram + kedaluwarsa) ----------
  const hmac = (body) => crypto.createHmac('sha256', secret).update(body).digest('base64url');
  function makeToken(slug, uid) {
    const body = Buffer.from(JSON.stringify({ p: slug, u: Number(uid), e: Date.now() + ttl })).toString('base64url');
    return `${body}.${hmac(body)}`;
  }
  function verify(tok) {
    const [body, sig] = String(tok).split('.');
    if (!body || !sig) return null;
    const a = Buffer.from(sig), b = Buffer.from(hmac(body));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    let t; try { t = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
    return t && t.e > Date.now() && SLUG.test(t.p) ? { ...t, sig } : null;
  }
  const makeUrl = (slug, uid) => `${base}/p/${makeToken(slug, uid)}`;

  // ---------- simpan / hapus ----------
  function moveFile(src, dest) {
    try { fs.renameSync(src, dest); } catch { fs.copyFileSync(src, dest); fs.rmSync(src, { force: true }); }
  }
  function commit({ slug, html, tmpFile, fileName, fileSize, allowed, by }) {
    const d = dirOf(slug);
    fs.mkdirSync(d, { recursive: true });
    const old = db.d.pages[slug];
    if (html) fs.writeFileSync(path.join(d, 'index.html'), html);
    if (tmpFile) moveFile(tmpFile, path.join(d, 'file.bin'));
    db.d.pages[slug] = {
      slug, by: old?.by || by, at: Date.now(),
      allowed: allowed ?? old?.allowed ?? [],
      hasFile: tmpFile ? true : !!old?.hasFile,
      fileName: tmpFile ? fileName : old?.fileName || null,
      fileSize: tmpFile ? fileSize : old?.fileSize || 0,
      log: old?.log || [],
    };
    db.save();
    return db.d.pages[slug];
  }
  function remove(slug) {
    if (!db.d.pages[slug]) return false;
    fs.rmSync(dirOf(slug), { recursive: true, force: true });
    delete db.d.pages[slug];
    db.save();
    return true;
  }

  // ---------- ambil file dari Telegram (kecil/besar) atau link ----------
  async function fetchInto(source, dest, signal) {
    const maxBytes = cfg.limits.maxZipBytes;
    if (source.type === 'url') return download(source.url, dest, { maxBytes, signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (source.type === 'mt') return mt.download(source.key, dest, { signal });
    const f = await tg.getFile(source.fileId);
    if (path.isAbsolute(f.file_path)) { fs.copyFileSync(f.file_path, dest); return fs.statSync(dest).size; }
    return download(`${cfg.telegramApiRoot.replace(/\/$/, '')}/file/bot${cfg.botToken}/${f.file_path}`, dest, { maxBytes, signal });
  }

  // ---------- server web ----------
  const fails = new Map(); // ip -> [ts]
  const boundIp = new Map(); // sig -> ip
  const notFound = (res, code = 404) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(code === 429 ? 'Too many requests' : 'Not found'); };
  const clientIp = (req) => {
    if (w.trustProxy) {
      const h = req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (h) return h;
    }
    return req.socket.remoteAddress || '';
  };
  const secHeaders = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

  function render(page, t, tok) {
    const dir = dirOf(page.slug);
    let html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    const user = db.d.users[String(t.u)];
    const vars = {
      TITLE: esc(page.slug), USER_NAME: esc(user?.name || 'User'), USER_ID: String(t.u),
      FILE_NAME: esc(page.fileName || ''), FILE_SIZE: page.hasFile ? fmtBytes(page.fileSize) : '',
      DATE: new Date().toLocaleDateString('id-ID'), OWNER: esc(cfg.ownerUsername),
      DOWNLOAD_URL: page.hasFile ? `${base}/f/${tok}` : '#',
    };
    return html.replace(/\{\{\s*([A-Z_]+)\s*\}\}/g, (_, k) => vars[k] ?? '');
  }

  function sendFile(req, res, file, name) {
    const st = fs.statSync(file);
    let start = 0, end = st.size - 1, code = 200;
    const r = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (r) {
      if (r[1] === '') start = Math.max(0, st.size - Number(r[2] || 0));
      else { start = Number(r[1]); if (r[2] !== '') end = Math.min(end, Number(r[2])); }
      if (!(start <= end) || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      code = 206;
    }
    const type = /\.apk$/i.test(name) ? 'application/vnd.android.package-archive' : /\.zip$/i.test(name) ? 'application/zip' : 'application/octet-stream';
    res.writeHead(code, {
      ...secHeaders, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      ...(code === 206 ? { 'Content-Range': `bytes ${start}-${end}/${st.size}` } : {}),
    });
    if (req.method === 'HEAD') return res.end();
    const rs = fs.createReadStream(file, { start, end });
    rs.on('error', () => res.destroy());
    res.on('close', () => rs.destroy());
    rs.pipe(res);
  }

  function handle(req, res) {
    const ip = clientIp(req);
    const recent = (fails.get(ip) || []).filter((x) => Date.now() - x < 60e3);
    if (recent.length >= 30) return notFound(res, 429);
    const deny = () => { recent.push(Date.now()); fails.set(ip, recent); return notFound(res); };
    try {
      const m = /^\/(p|f)\/([A-Za-z0-9_.-]{20,600})$/.exec(new URL(req.url, 'http://x').pathname);
      if (!m || !['GET', 'HEAD'].includes(req.method)) return deny();
      const t = verify(m[2]);
      if (!t) return deny();
      const page = db.d.pages[t.p];
      if (!page || !canAccess(t.u, page)) return deny(); // akses dicabut = langsung tertutup
      if (w.bindIp !== false) { // token hanya boleh dipakai dari 1 IP (yang pertama membuka)
        const prev = boundIp.get(t.sig);
        if (prev && prev !== ip) return deny();
        if (!prev) boundIp.set(t.sig, ip);
      }
      if (m[1] === 'f') {
        if (!page.hasFile) return deny();
        return sendFile(req, res, path.join(dirOf(page.slug), 'file.bin'), page.fileName || 'download.bin');
      }
      const html = render(page, t, m[2]);
      page.log = [...(page.log || []).slice(-19), { u: t.u, at: Date.now() }];
      db.save();
      res.writeHead(200, { ...secHeaders, 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(req.method === 'HEAD' ? undefined : html);
    } catch (e) {
      console.error('[pages]', e.message);
      return notFound(res, 500);
    }
  }

  let server = null;
  function start() {
    if (!enabled) return;
    const port = Number(w.port) || Number(process.env.SERVER_PORT) || 8080;
    server = http.createServer(handle);
    server.on('error', (e) => console.error('[pages] ❌ server:', e.message));
    server.listen(port, w.host || '0.0.0.0', () => console.log(`[pages] server halaman privat aktif di port ${port} → ${base}`));
    setInterval(() => { // bersihkan memori
      for (const [k, v] of fails) if (!v.some((x) => Date.now() - x < 60e3)) fails.delete(k);
      if (boundIp.size > 5000) boundIp.clear();
    }, 120e3).unref();
  }
  const stop = () => { try { server?.close(); } catch {} };

  return { enabled, ttlMinutes: ttl / 60e3, tmpDir, SLUG, DEFAULT_HTML, canAccess, list, makeUrl, commit, remove, fetchInto, start, stop };
}

module.exports = { createPages };
