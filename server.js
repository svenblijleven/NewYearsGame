// Scorebord oudejaarsfeest: kleine server zonder extra pakketten.
// /          gasten (QR-code)
// /gastheer  bediening, met wachtwoord uit HOST_PASSWORD
// /tv        groot scherm
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 10000, PASS = process.env.HOST_PASSWORD || '';
const BOOT = crypto.randomUUID();
const TOKEN = crypto.createHmac('sha256', 'oudejaarsfeest:' + PASS).update('gastheer').digest('hex');
const docs = new Map(), clients = new Set();
const file = n => fs.readFileSync(path.join(__dirname, n));
const STATIC = { '/client.js': ['text/javascript', file('client.js')], '/qrcode.js': ['text/javascript', file('qrcode.js')] };
const PAGE = file('index.html');
const safeEq = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
const cookie = req => (/(?:^|;\s*)gastheer=([a-f0-9]+)/.exec(req.headers.cookie || '') || [])[1] || '';
const isHost = req => !!PASS && safeEq(cookie(req), TOKEN);
const VALID = /^(party\/(tv|state)|(avatars|guesses|signups)\/[A-Za-z0-9_-]{1,120})$/;
const SEES = { guest: /^(party\/state|guesses\/)/, tv: /^(party\/tv|avatars\/|guesses\/)/, host: /^/ };

function send(res, code, body, type = 'application/json', extra = {}) {
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function change(p, data) {
  if (data === null) docs.delete(p); else docs.set(p, data);
  const msg = 'event: change\ndata: ' + JSON.stringify({ p, d: data }) + '\n\n';
  for (const c of clients) if (SEES[c.role].test(p)) c.res.write(msg);
}
function read(req, max = 700000) {
  return new Promise((ok, no) => {
    let n = 0; const parts = [];
    req.on('data', b => { n += b.length; if (n > max) { no(new Error('te groot')); req.destroy(); } else parts.push(b); });
    req.on('end', () => ok(Buffer.concat(parts).toString('utf8'))); req.on('error', no);
  });
}
// Wat een gast mag opslaan: zichzelf aanmelden en per wijn één antwoord geven.
function guestDoc(p, d) {
  const st = docs.get('party/state');
  if (!d || typeof d !== 'object') return null;
  if (p.startsWith('signups/')) {
    const id = p.slice(8), n = String(d.n || '').trim().slice(0, 30), img = String(d.img || '');
    if (!n || (st && st.players.some(q => q.id === id))) return null;
    if (!docs.has(p) && [...docs.keys()].filter(k => k.startsWith('signups/')).length >= 200) return null;
    if (img && (img.length > 400000 || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(img))) return null;
    return { n, t: d.t === 1 ? 1 : 0, img };
  }
  if (p.startsWith('guesses/')) {
    if (!st || !st.wine || st.revealed || docs.has(p) || d.round !== st.rid || p !== 'guesses/' + d.round + '-' + d.p) return null;
    if (!st.players.some(q => q.id === d.p) || !Array.isArray(d.a) || d.a.length !== 3) return null;
    return { round: d.round, p: d.p, a: d.a.map(v => String(v).slice(0, 40)) };
  }
  return null;
}
const login = msg => `<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gastheer</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;background:#14132b;color:#f7f1e3;font:18px system-ui,sans-serif;padding:16px}h1{color:#e8cf8e;font-family:Georgia,serif}input,button{font:inherit;padding:10px 14px;border-radius:8px;border:1px solid #6b5f8f;background:#221d40;color:inherit}button{background:#e8cf8e;color:#14132b;cursor:pointer}a{color:#e8cf8e}</style>
<h1>Oudejaarsfeest</h1><p>${msg}</p>${PASS ? '<form method="post" action="/login"><label>Wachtwoord van de gastheer<br><input id="pw" name="pw" type="password" autocomplete="current-password" required autofocus></label> <button>Inloggen</button></form>' : ''}<p><a href="/">Ik ben een gast</a></p></html>`;
let fails = 0; setInterval(() => { fails = 0; }, 60000).unref();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'), p = url.pathname, html = 'text/html';
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (p === '/' || p === '/tv') return send(res, 200, PAGE, html);
      if (p === '/gastheer') return isHost(req) ? send(res, 200, PAGE, html) : send(res, 200, login(PASS ? '' : 'Stel eerst HOST_PASSWORD in bij Environment op Render.'), html);
      if (STATIC[p]) return send(res, 200, STATIC[p][1], STATIC[p][0]);
      if (p === '/ping') return send(res, 200, 'ok', 'text/plain');
      if (p === '/db') {
        const k = url.searchParams.get('path') || '';
        if (!VALID.test(k) || !(isHost(req) || SEES.guest.test(k))) return send(res, 403, {});
        return send(res, 200, { d: docs.get(k) || null });
      }
      if (p === '/events') {
        let role = url.searchParams.get('role'); if (!SEES[role]) role = 'guest';
        if (role === 'host' && !isHost(req)) return send(res, 403, {});
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
        const all = {}; for (const [k, v] of docs) if (SEES[role].test(k)) all[k] = v;
        res.write('retry: 2000\nevent: init\ndata: ' + JSON.stringify({ boot: BOOT, all }) + '\n\n');
        const c = { role, res }; clients.add(c); req.on('close', () => clients.delete(c)); return;
      }
      return send(res, 404, 'Niet gevonden', 'text/plain');
    }
    if (p === '/login' && req.method === 'POST') {
      const pw = new URLSearchParams(await read(req, 2000)).get('pw') || '';
      if (!PASS || fails >= 20 || !safeEq(pw, PASS)) { fails++; await new Promise(k => setTimeout(k, 700)); return send(res, 401, login(fails >= 20 ? 'Te veel pogingen. Wacht een minuut.' : 'Dat wachtwoord klopt niet.'), html); }
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return send(res, 303, '', 'text/plain', { Location: '/gastheer', 'Set-Cookie': `gastheer=${TOKEN}; HttpOnly; SameSite=Strict; Path=/; Max-Age=1209600${secure}` });
    }
    if (p === '/db' && req.method === 'POST' && /^application\/json/.test(req.headers['content-type'] || '')) {
      const { path: k, data } = JSON.parse(await read(req)), host = isHost(req);
      if (typeof k !== 'string' || !VALID.test(k)) return send(res, 400, {});
      if (host && url.searchParams.has('absent') && docs.has(k)) return send(res, 200, {});
      if (data === null) { if (!host) return send(res, 403, {}); change(k, null); return send(res, 200, {}); }
      const d = host && !url.searchParams.has('guest') ? (typeof data === 'object' ? data : null) : guestDoc(k, data);
      if (!d) return send(res, 409, {});
      change(k, d); return send(res, 200, {});
    }
    send(res, 405, {});
  } catch (e) { if (!res.headersSent) send(res, 400, {}); else res.end(); }
});
setInterval(() => { for (const c of clients) c.res.write(': leeft\n\n'); }, 20000).unref();
server.listen(PORT, '0.0.0.0', () => console.log('Scorebord draait op poort ' + PORT + (PASS ? '' : '. LET OP: HOST_PASSWORD ontbreekt.')));
