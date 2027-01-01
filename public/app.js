const $ = s => document.querySelector(s);
const store = {
  get() { try { return localStorage.getItem('phantom'); } catch { return null; } },
  set(v) { try { v ? localStorage.setItem('phantom', v) : localStorage.removeItem('phantom'); } catch {} }
};
document.querySelectorAll('.ghost-slot').forEach(s => s.append($('#ghostTpl').content.cloneNode(true)));

let token = store.get(), me, name = '', source;
let chats = new Map(), online = [], current = null, filterUser = null;
const unread = new Set();
let aiUsers = new Set();

// ---------- warning ----------
let left = 3;
const countdown = setInterval(() => {
  left--;
  $('#warnOk').textContent = left ? `Wait ${left}` : 'I understand';
  if (!left) { $('#warnOk').disabled = false; clearInterval(countdown); }
}, 1000);
$('#gate').inert = $('#app').inert = true;
$('#warnOk').onclick = () => { $('#warning').hidden = true; $('#gate').inert = $('#app').inert = false; };

// ---------- settings ----------
const defaults = { accent: '#a78bfa', size: '16px', sound: true, motion: true, presets: ['Ran command', 'Reading files', 'Thinking...', 'Searching the web', 'Writing code', 'Checking my work'] };
let prefs = { ...defaults };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('phantomPrefs'))); } catch {}
function applyPrefs() {
  try { localStorage.setItem('phantomPrefs', JSON.stringify(prefs)); } catch {}
  document.documentElement.style.setProperty('--accent', prefs.accent);
  document.documentElement.style.fontSize = prefs.size;
  document.body.style.fontSize = '1rem';
  document.body.classList.toggle('still', !prefs.motion);
  $('#accent').value = prefs.accent; $('#size').value = prefs.size;
  $('#sound').checked = prefs.sound; $('#motion').checked = prefs.motion;
  renderPresets();
}
$('#accent').oninput = e => { prefs.accent = e.target.value; applyPrefs(); };
$('#size').onchange = e => { prefs.size = e.target.value; applyPrefs(); };
$('#sound').onchange = e => { prefs.sound = e.target.checked; applyPrefs(); };
$('#motion').onchange = e => { prefs.motion = e.target.checked; applyPrefs(); };
$('#openSettings').onclick = () => { drawer(false); $('#nameInput').value = me.name; $('#nameRow').hidden = me.admin; $('#settings').showModal(); };
$('#closeSettings').onclick = () => $('#settings').close();
const done = msg => { $('#settings').close(); toast(msg); };
$('#saveName').onclick = () => post('/api/rename', { name: $('#nameInput').value }).then(() => done('Username changed')).catch(e => done(e.message));
$('#saveAccount').onclick = async () => {
  try {
    const data = await post('/api/export', { settings: prefs });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)]));
    a.download = me.name.replace(/[^\p{L}\p{N}]+/gu, '-') + '.phantom';
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    done('Account saved');
  } catch (e) { done(e.message); }
};
$('#loadFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    let body;
    try { body = JSON.parse(await f.text()); } catch { throw new Error('That is not a .phantom file'); }
    const d = await post('/api/import', body);
    Object.assign(prefs, d.settings); applyPrefs();
    done(`Loaded ${d.added} messages`);
  } catch (err) { done(err.message); }
};
$('#logout').onclick = () => {
  if (!confirm('Log out? Save your account first if you want to keep your chats.')) return;
  store.set(null); location.reload();
};

// ---------- work mode (Phantom only) ----------
let working = false, kind = 'step';
$('#workBtn').onclick = () => {
  working = !working;
  $('#work').hidden = !working;
  $('#workBtn').classList.toggle('on', working);
  $('#text').placeholder = working ? 'What are you "doing"? (line 2+ = hidden details)' : 'Ask Phantom...';
};
for (const k of ['step', 'note']) {
  const b = $(k === 'step' ? '#kindStep' : '#kindNote');
  b.onclick = () => { kind = k; $('#kindStep').classList.toggle('on', k === 'step'); $('#kindNote').classList.toggle('on', k === 'note'); };
}
function renderPresets() {
  $('#presets').replaceChildren(...prefs.presets.map(p => {
    const b = el('button', 'pill', p);
    b.onclick = () => current && post('/api/send', { chatId: current, text: p, kind: 'step' }).catch(e => toast(e.message));
    b.oncontextmenu = e => { e.preventDefault(); if (confirm(`Remove "${p}"?`)) { prefs.presets = prefs.presets.filter(x => x !== p); applyPrefs(); } };
    return b;
  }));
}
$('#savePreset').onclick = () => {
  const v = $('#text').value.trim();
  if (!v) return toast('Type the button text first');
  prefs.presets = [...new Set([...prefs.presets, v.slice(0, 60)])]; applyPrefs();
};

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
    me = d.me; online = d.online; aiUsers = new Set(d.aiUsers);
    chats = new Map(d.chats.map(c => [c.id, c]));
    $('#adminPanel').hidden = !me.admin;
    $('#effort').classList.remove('open');
    $('#effortBtn').hidden = $('#newChat').hidden = me.admin;
    $('#workBtn').hidden = !me.admin;
    $('#messages').dataset.chat = '';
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
    if (incoming && !msg.kind && (current !== c.id || document.hidden)) {
      unread.add(c.id);
      notify(me.admin ? `${c.userName}: ${msg.text || '📎 file'}` : 'Phantom replied', c.id);
    }
    renderList();
    if (current === c.id) renderChat();
  });
  on('ai', list => { aiUsers = new Set(list); renderChat(); });
  on('nudge', ({ chatId, text, userName }) => { if (me.admin) notify(`${userName}: ${text}`, chatId); });
  on('aierror', text => toast(text));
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
  const ai = !!c && aiUsers.has(c.userId);
  $('#aiBtn').hidden = !(me.admin && c);
  $('#aiBtn').textContent = ai ? 'Real AI: On' : 'Real AI: Off';
  $('#aiBtn').classList.toggle('on', ai);
  const box = $('#messages');
  const nudgeBar = $('#nudgeBar');
  if (nudgeBar) nudgeBar.hidden = !c || me.admin || !c.waiting;
  if (!c) return box.replaceChildren();
  if (box.dataset.chat !== c.id) { box.replaceChildren(); box.dataset.chat = c.id; }
  box.querySelector('.thinking')?.remove();
  for (const m of c.messages) {
    if (box.querySelector(`[data-id="${m.id}"]`)) continue;
    const mine = (m.from === 'ai') === me.admin;
    const d = el('div', 'msg ' + (mine ? 'mine' : 'theirs') + (m.kind ? ' ' + m.kind : ''), m.kind === 'step' ? '' : m.text);
    if (m.kind === 'step') {
      const [head, ...rest] = m.text.split('\n');
      const box2 = el(rest.length ? 'details' : 'div');
      box2.append(el(rest.length ? 'summary' : 'span', 'head', head));
      if (rest.length) box2.append(el('pre', '', rest.join('\n')));
      d.append(box2);
    }
    d.dataset.id = m.id;
    if (m.file?.missing) d.append(el('div', 'meta', `📎 ${m.file.name} (not stored in the save)`));
    else if (m.file) {
      const url = `/api/file/${m.file.id}?token=${token}`;
      if (/^image\/(png|jpeg|gif|webp)$/.test(m.file.type)) d.append(Object.assign(el('img'), { src: url, alt: m.file.name, onload: toBottom }));
      if (m.text) d.append(el('br'));
      d.append(Object.assign(el('a', '', '📎 ' + m.file.name), { href: url, download: m.file.name }));
    }
    if (me.admin && m.effort) d.append(el('div', 'meta', m.effort));
    if (me.admin && m.auto) d.append(el('div', 'meta', 'Sent by Real AI'));
    if (m.loaded) d.append(el('div', 'meta', 'This message was loaded in'));
    box.append(d);
  }
  box.querySelector('.live')?.classList.remove('live');
  if (c.waiting && c.messages.at(-1).kind === 'step') box.lastElementChild.classList.add('live');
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
let audio;
function beep() {
  try {
    audio ||= new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 740; g.gain.setValueAtTime(.08, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .25);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + .25);
  } catch {}
}
function notify(text, chatId) {
  toast(text, chatId);
  if (prefs.sound) beep();
  navigator.vibrate?.(120);
  if (document.hidden && window.Notification?.permission === 'granted') {
    try { new Notification('PhantomAI', { body: text }); } catch {}
  }
}

// ---------- composer ----------
function drawer(on) { $('#drawer').classList.toggle('open', on); $('#scrim').classList.toggle('open', on); }
$('#menu').onclick = () => { drawer(true); if (me?.admin) window.Notification?.requestPermission?.(); };
$('#scrim').onclick = () => drawer(false);
$('#aiBtn').onclick = () => {
  const c = chats.get(current);
  post('/api/ai', { userId: c.userId, on: !aiUsers.has(c.userId) }).catch(e => toast(e.message));
};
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
    const { chatId } = await post('/api/send', { chatId: from, text: value, file, effort: levels[$('#range').value][0], kind: working ? kind : undefined });
    text.value = ''; text.style.height = 'auto'; $('#file').value = ''; $('#chip').hidden = true;
    if (current === from) open(chatId);
  } catch (e) { toast(e.message || "Couldn't send"); }
  sending = false;
}
$('#send').onclick = send;
$('#nudgeSend').onclick = async () => {
  const value = $('#nudgeText').value.trim();
  if (!value || !current) return;
  $('#nudgeSend').disabled = true;
  try { await post('/api/nudge', { chatId: current, text: value }); $('#nudgeText').value = ''; toast('Phantom heard you 👀'); }
  catch (e) { toast(e.message || "Couldn't send that"); }
  finally { $('#nudgeSend').disabled = false; }
};
$('#nudgeText').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#nudgeSend').click(); } };
document.querySelectorAll('[data-nudge]').forEach(b => b.onclick = () => { $('#nudgeText').value = b.dataset.nudge; $('#nudgeSend').click(); });

applyPrefs();
if (token) start();
