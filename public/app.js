const $ = s => document.querySelector(s);
const store = {
  get() { try { return localStorage.getItem('phantom'); } catch { return null; } },
  set(v) { try { v ? localStorage.setItem('phantom', v) : localStorage.removeItem('phantom'); } catch {} }
};
document.querySelectorAll('.ghost-slot').forEach(s => s.append($('#ghostTpl').content.cloneNode(true)));

let token = store.get(), me, name = '', source;
let chats = new Map(), online = [], current = null, filterUser = null;
const unread = new Set();

// ---------- onboarding ----------
let step = 1;
async function join(code) {
  $('#gateError').textContent = '';
  try {
    const r = await fetch('/api/join', { method: 'POST', body: JSON.stringify({ name, code }) });
    const d = await r.json();
    if (!r.ok) return $('#gateError').textContent = d.error;
    token = d.token; store.set(token);
    $('#gate').classList.add('leave');
    setTimeout(start, 400);
  } catch { $('#gateError').textContent = "Couldn't connect. Try again."; }
}
$('#gateForm').onsubmit = e => {
  e.preventDefault();
  const v = $('#gateInput').value;
  if (step === 2) return join(v);
  name = v.trim();
  if (!name) return;
  step = 2;
  $('#gateTitle').textContent = 'Enter an invite code if you have one';
  Object.assign($('#gateInput'), { value: '', placeholder: 'Invite code', type: 'password' });
  $('#skip').hidden = false;
  const f = $('#gateForm'); f.style.animation = 'none'; f.offsetHeight; f.style.animation = '';
};
$('#skip').onclick = () => join('');

// ---------- live connection ----------
function start() {
  $('#gate').hidden = true;
  $('#app').hidden = false;
  source = new EventSource('/api/events?token=' + token);
  const on = (ev, fn) => source.addEventListener(ev, e => fn(JSON.parse(e.data)));
  on('init', d => {
    me = d.me; online = d.online;
    chats = new Map(d.chats.map(c => [c.id, c]));
    $('#adminPanel').hidden = !me.admin;
    $('#effort').classList.remove('open');
    $('#effortBtn').hidden = $('#newChat').hidden = me.admin;
    $('#listTitle').textContent = me.admin ? 'All chats' : 'Recents';
    $('#hello').textContent = me.admin ? 'Welcome back, Phantom' : `What can I help with, ${me.name}?`;
    renderList(); renderChat();
  });
  on('presence', list => { online = list; renderList(); });
  on('message', ({ chat, msg }) => {
    const c = chats.get(chat.id) || { ...chat, messages: [] };
    Object.assign(c, chat);
    if (!c.messages.some(m => m.id === msg.id)) c.messages.push(msg);
    chats.set(c.id, c);
    const incoming = me.admin ? msg.from === 'user' : msg.from === 'ai';
    if (incoming && (current !== c.id || document.hidden)) {
      unread.add(c.id);
      notify(me.admin ? `${c.userName}: ${msg.text || '📎 file'}` : 'Phantom replied', c.id);
    }
    renderList();
    if (current === c.id) renderChat();
  });
  on('reveal', () => $('#revealScreen').hidden = false);
  source.onerror = () => { if (source.readyState === EventSource.CLOSED) { store.set(null); location.reload(); } };
}

// ---------- rendering ----------
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text || '' });
function item(label, cls, click) {
  const li = el('li'), b = el('button', cls, label);
  b.onclick = click; li.append(b); return li;
}
function open(chatId) {
  current = chatId; unread.delete(chatId); drawer(false); renderList(); renderChat();
}
function renderList() {
  const all = [...chats.values()].sort((a, b) => b.messages.at(-1).at - a.messages.at(-1).at);
  const shown = filterUser ? all.filter(c => c.userId === filterUser) : all;
  $('#chatList').replaceChildren(...shown.map(c => item(
    me.admin ? `${c.userName} · ${c.title}` : c.title,
    (c.id === current ? 'active ' : '') + (unread.has(c.id) ? 'unread' : ''),
    () => open(c.id))));
  $('#count').textContent = online.length;
  $('#online').replaceChildren(...online.map(u => item(u.name, u.id === filterUser ? 'active' : '', () => {
    filterUser = filterUser === u.id ? null : u.id;
    const latest = all.find(c => c.userId === u.id);
    if (filterUser && latest) open(latest.id);
    else { if (filterUser) toast(`${u.name} hasn't sent anything yet`); renderList(); }
  })));
}
function renderChat() {
  const c = chats.get(current);
  $('#home').hidden = !!c;
  $('#title').textContent = c ? (me.admin ? c.userName : c.title) : '';
  $('#composer').hidden = me.admin && !c;
  const box = $('#messages');
  if (!c) return box.replaceChildren();
  if (box.dataset.chat !== c.id) { box.replaceChildren(); box.dataset.chat = c.id; }
  box.querySelector('.thinking')?.remove();
  for (const m of c.messages) {
    if (box.querySelector(`[data-id="${m.id}"]`)) continue;
    const mine = (m.from === 'ai') === me.admin;
    const d = el('div', 'msg ' + (mine ? 'mine' : 'theirs'), m.text);
    d.dataset.id = m.id;
    if (m.file) {
      const url = `/api/file/${m.file.id}?token=${token}`;
      if (/^image\/(png|jpeg|gif|webp)$/.test(m.file.type)) d.append(Object.assign(el('img'), { src: url, alt: m.file.name, onload: toBottom }));
      d.append(el('br'), Object.assign(el('a', '', '📎 ' + m.file.name), { href: url, download: m.file.name }));
    }
    if (me.admin && m.effort) d.append(el('div', 'meta', m.effort));
    box.append(d);
  }
  if (!me.admin && c.waiting) {
    const t = el('div', 'thinking'); t.append(el('i'), el('i'), el('i')); box.append(t);
  }
  toBottom();
}
const toBottom = () => $('#scroll').scrollTo({ top: $('#scroll').scrollHeight, behavior: 'smooth' });

// ---------- notifications ----------
let toastTimer, toastChat;
function toast(text, chatId) {
  toastChat = chatId;
  $('#toast').textContent = text.slice(0, 90);
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 3500);
}
$('#toast').onclick = () => { if (toastChat) open(toastChat); $('#toast').classList.remove('show'); };
function notify(text, chatId) {
  toast(text, chatId);
  navigator.vibrate?.(120);
  if (document.hidden && window.Notification?.permission === 'granted') {
    try { new Notification('PhantomAI', { body: text }); } catch {}
  }
}

// ---------- composer ----------
function drawer(on) { $('#drawer').classList.toggle('open', on); $('#scrim').classList.toggle('open', on); }
$('#menu').onclick = () => { drawer(true); if (me?.admin) window.Notification?.requestPermission?.(); };
$('#scrim').onclick = () => drawer(false);
$('#newChat').onclick = () => open(null);
$('#reveal').onclick = () => { if (confirm('Tell everyone online it was a prank?')) post('/api/reveal', {}); };
$('#closeReveal').onclick = () => $('#revealScreen').hidden = true;

const levels = [['Instant', '#a78bfa', 'M50 78q10 9 20 0'], ['Balanced', '#818cf8', 'M47 76q13 13 26 0'], ['High', '#38bdf8', 'M46 75q14 20 28 0z'], ['Max', '#2dd4bf', 'M52 80q8-12 16 0q-8 12-16 0']];
$('#effortBtn').onclick = () => $('#effort').classList.toggle('open');
$('#range').oninput = e => {
  const i = +e.target.value, [label, hue, mouth] = levels[i];
  $('#effortName').textContent = $('#effortBtn').textContent = label;
  $('#composer').style.setProperty('--hue', hue);
  $('.fill').style.width = i === 0 ? '38px' : `calc(${i / 3 * 100}% - ${i / 3 * 44 - 38}px)`;
  document.querySelectorAll('.mouth').forEach(m => m.setAttribute('d', mouth));
};

const text = $('#text');
text.oninput = () => { text.style.height = 'auto'; text.style.height = text.scrollHeight + 'px'; };
text.onfocus = () => $('#effort').classList.remove('open');
text.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
$('#file').onchange = e => {
  const f = e.target.files[0];
  if (f && f.size > 5 * 1024 * 1024) { e.target.value = ''; toast('Files must be under 5 MB'); }
  const ok = e.target.files[0];
  $('#chip').hidden = !ok;
  $('#chip').textContent = ok ? `📎 ${ok.name} (tap to remove)` : '';
};
$('#chip').onclick = () => { $('#file').value = ''; $('#chip').hidden = true; };

async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'x-token': token }, body: JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}
let sending = false;
async function send() {
  const f = $('#file').files[0], value = text.value.trim();
  if (sending || (!value && !f)) return;
  sending = true;
  const from = current;
  try {
    const file = f && { name: f.name, type: f.type, data: await new Promise((res, rej) => {
      const r = new FileReader(); r.onload = () => res(r.result.split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(f);
    }) };
    const { chatId } = await post('/api/send', { chatId: from, text: value, file, effort: levels[$('#range').value][0] });
    text.value = ''; text.style.height = 'auto'; $('#file').value = ''; $('#chip').hidden = true;
    if (current === from) open(chatId);
  } catch (e) { toast(e.message || "Couldn't send"); }
  sending = false;
}
$('#send').onclick = send;

if (token) start();
