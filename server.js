const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_CODE = process.env.ADMIN_CODE || '';
const MAX_FILE = 5 * 1024 * 1024;
const MAX_STORE = 100 * 1024 * 1024;

const users = new Map();   // token -> {id,name,admin,streams:Set}
const chats = new Map();   // chatId -> {id,userId,userName,title,messages,waiting}
const files = new Map();   // fileId -> {chatId,name,type,buf}
const attempts = new Map();
let stored = 0;

const id = () => crypto.randomBytes(16).toString('hex');
const hash = s => crypto.createHash('sha256').update(s).digest();
const isCode = s => !!ADMIN_CODE && crypto.timingSafeEqual(hash(s), hash(ADMIN_CODE));

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_FILE * 1.4 + 20000) { reject(new Error('Too large')); req.destroy(); }
      else parts.push(c);
    });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts) || '{}') || {}); } catch (e) { reject(e); } });
  });
}
const emit = (u, event, data) => {
  for (const r of u.streams) r.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
};
const canSee = (u, chat) => u.admin || chat.userId === u.id;
const broadcast = (chat, event, data) => {
  for (const u of users.values()) if (canSee(u, chat)) emit(u, event, data);
};
const online = () => [...users.values()].filter(u => !u.admin && u.streams.size).map(u => ({ id: u.id, name: u.name }));
const pushPresence = () => {
  for (const u of users.values()) if (u.admin) emit(u, 'presence', online());
};

async function api(req, res, url) {
  const route = url.pathname;
  const token = req.headers['x-token'] || url.searchParams.get('token');
  const me = users.get(token);

  if (route === '/api/join' && req.method === 'POST') {
    const b = await readBody(req);
    const name = String(b.name || '').trim().slice(0, 24);
    if (!name) return json(res, 400, { error: 'Enter a name' });
    const code = String(b.code || '');
    if (code) {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();
      const a = attempts.get(ip) || { n: 0, t: Date.now() };
      if (Date.now() - a.t > 600000) { a.n = 0; a.t = Date.now(); }
      if (a.n >= 10) return json(res, 429, { error: 'Too many tries. Skip for now.' });
      if (!isCode(code)) { a.n++; attempts.set(ip, a); return json(res, 403, { error: "That code isn't valid" }); }
    }
    if (users.size >= 500) return json(res, 503, { error: 'Phantom is full right now' });
    const t = id();
    users.set(t, { id: id(), name: code ? 'Phantom' : name, admin: !!code, streams: new Set() });
    return json(res, 200, { token: t });
  }

  if (!me) return json(res, 401, { error: 'Session expired' });

  if (route === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    me.streams.add(res);
    emit(me, 'init', {
      me: { id: me.id, name: me.name, admin: me.admin },
      chats: [...chats.values()].filter(c => canSee(me, c)),
      online: me.admin ? online() : []
    });
    pushPresence();
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { clearInterval(ping); me.streams.delete(res); pushPresence(); });
    return;
  }

  if (route.startsWith('/api/file/')) {
    const f = files.get(route.slice(10));
    if (!f || !canSee(me, chats.get(f.chatId))) return json(res, 404, { error: 'Not found' });
    const image = /^image\/(png|jpeg|gif|webp)$/.test(f.type);
    res.writeHead(200, {
      'Content-Type': image ? f.type : 'application/octet-stream',
      'Content-Disposition': `${image ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name.toWellFormed ? f.name.toWellFormed() : f.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private'
    });
    return res.end(f.buf);
  }

  if (route === '/api/send' && req.method === 'POST') {
    const b = await readBody(req);
    const text = String(b.text || '').trim().slice(0, 4000);
    if (!text && !b.file) return json(res, 400, { error: 'Empty message' });
    let chat = chats.get(b.chatId);
    if (chat && !canSee(me, chat)) return json(res, 404, { error: 'Not found' });
    if (!chat && (me.admin || chats.size >= 2000)) return json(res, 400, { error: 'No chat selected' });
    let buf;
    if (b.file) {
      buf = Buffer.from(String(b.file.data || ''), 'base64');
      if (buf.length > MAX_FILE) return json(res, 413, { error: 'Files must be under 5 MB' });
      if (stored + buf.length > MAX_STORE) return json(res, 507, { error: 'File storage is full' });
    }
    if (chat && chat.messages.length >= 500) return json(res, 400, { error: 'Start a new chat' });
    if (!chat) {
      chat = { id: id(), userId: me.id, userName: me.name, title: (text || String(b.file.name)).slice(0, 40), messages: [], waiting: false };
      chats.set(chat.id, chat);
    }
    const msg = { id: id(), from: me.admin ? 'ai' : 'user', text, at: Date.now() };
    if (!me.admin) msg.effort = ['Instant', 'Balanced', 'High', 'Max'].includes(b.effort) ? b.effort : 'Instant';
    if (buf) {
      const fid = id();
      const name = String(b.file.name || 'file').slice(0, 120);
      files.set(fid, { chatId: chat.id, name, type: String(b.file.type || ''), buf });
      stored += buf.length;
      msg.file = { id: fid, name, type: String(b.file.type || '') };
    }
    chat.messages.push(msg);
    chat.waiting = !me.admin;
    const { messages, ...meta } = chat;
    broadcast(chat, 'message', { chat: meta, msg });
    return json(res, 200, { chatId: chat.id });
  }

  if (route === '/api/reveal' && req.method === 'POST' && me.admin) {
    for (const u of users.values()) if (!u.admin) emit(u, 'reveal', {});
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'Not found' });
}

const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    return api(req, res, url).catch(() => { if (!res.headersSent) json(res, 400, { error: 'Bad request' }); });
  }
  const name = url.pathname === '/' ? 'index.html' : path.basename(url.pathname);
  fs.readFile(path.join(__dirname, 'public', name), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(name)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, () => console.log('PhantomAI on ' + PORT));
