'use strict';
/* Gym Fer · SPA vanilla. Router por hash, render por vista, guardado automático. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = $('#app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const WD_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const TRACK_LABEL = { weight: 'Peso externo', bodyweight: 'Peso corporal (+ lastre)', assisted: 'Asistida (kg de asistencia)', time: 'Por tiempo', reps: 'Solo repeticiones', band: 'Banda elástica', none: 'Sin peso registrado' };
const ICON = {
  check: '<svg viewBox="0 0 24 24"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path d="M5 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4m7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4m7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15.4 4.6 14 3.2 5.2 12l8.8 8.8 1.4-1.4L8 12z"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><path d="M8 3h11a2 2 0 0 1 2 2v11h-2V5H8zm-3 4h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2m0 2v10h10V9z"/></svg>',
};

const S = {
  profile: null,
  meta: null,
  exercises: null,
  wk: null, // entrenamiento en edición
  wkMode: null, // 'live' | 'edit'
  routine: null,
  historyMonth: null,
  chartLoaded: false,
  charts: [],
};

// ---------- Utilidades ----------
const nf = (n, d = 1) => (n == null ? '—' : Number(n).toLocaleString('es-AR', { maximumFractionDigits: d }));
const kg = (n) => (n == null ? '—' : `${nf(n)} kg`);
const bigKg = (n) => (n == null ? '—' : n >= 10000 ? `${nf(n / 1000, 1)} t` : `${nf(Math.round(n), 0)} kg`);
const statKg = (n) => (n == null ? '—' : n >= 10000 ? `${nf(n / 1000, 1)}<small> t</small>` : `${nf(Math.round(n), 0)}<small> kg</small>`);
const pad = (n) => String(n).padStart(2, '0');
function clock(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
const dur = (sec) => (sec == null ? 's/d' : sec >= 3600 ? `${Math.floor(sec / 3600)} h ${pad(Math.round((sec % 3600) / 60))}` : `${Math.round(sec / 60)} min`);
const dLong = (iso) => { const d = new Date(iso); return `${WEEKDAYS[d.getDay()]} ${d.getDate()} de ${MONTHS[d.getMonth()]}`; };
const dShort = (iso) => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
const todayStr = () => new Date().toLocaleDateString('sv-SE');
const vibrate = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };

// toast(msg) · toast(msg, true) = error · toast(msg, { action: 'Deshacer', run }) = con acción.
function toast(msg, opt = {}) {
  if (typeof opt === 'boolean') opt = { error: opt };
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${opt.action ? `<button type="button" class="toast-act">${esc(opt.action)}</button>` : ''}`;
  t.className = `toast${opt.action ? ' bottom' : ''}${opt.error ? ' err' : ''}`;
  void t.offsetWidth;
  t.classList.add('show');
  if (opt.action) $('.toast-act', t).onclick = () => { t.className = 'toast'; opt.run(); };
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.className = 'toast'), opt.action ? 6000 : opt.error ? 4000 : 2200);
}

class ApiError extends Error {}
async function api(method, url, body) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  if (res.status === 401 && !url.endsWith('/login')) {
    renderLogin();
    throw new ApiError('No autenticado');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new ApiError(data.error || `Error ${res.status}`);
    e.status = res.status;
    e.data = data;
    throw e;
  }
  return data;
}
const GET = (u) => api('GET', u);
const POST = (u, b = {}) => api('POST', u, b);
const PUT = (u, b) => api('PUT', u, b);
const PATCH = (u, b) => api('PATCH', u, b);
const DEL = (u) => api('DELETE', u);

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('Copiado al portapapeles');
}
async function shareText(text, title) {
  if (navigator.share) {
    try { await navigator.share({ title, text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  copyText(text);
}

function groupBy(list) {
  const order = (S.meta && S.meta.muscle_groups) || [];
  const groups = {};
  [...list].sort((a, b) => (order.indexOf(a.muscle_group) - order.indexOf(b.muscle_group)) || a.name.localeCompare(b.name, 'es'))
    .forEach((e) => (groups[e.muscle_group] = groups[e.muscle_group] || []).push(e));
  return groups;
}

async function ensureMeta() {
  if (!S.meta) S.meta = await GET('/api/meta');
  if (!S.profile) S.profile = await GET('/api/profile');
}
async function loadExercises(force) {
  if (!S.exercises || force) S.exercises = await GET('/api/exercises');
  return S.exercises;
}

// ---------- Hojas modales ----------
function openSheet(html, { onClose } = {}) {
  closeSheet();
  const root = $('#sheet-root');
  root.innerHTML = `<div class="backdrop" data-a="close-sheet"></div><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div><button type="button" class="sheet-x" data-a="close-sheet" aria-label="Cerrar">✕</button>${html}</div>`;
  root._onClose = onClose;
  return $('.sheet', root);
}
function closeSheet() {
  const root = $('#sheet-root');
  if (root.innerHTML && root._onClose) root._onClose();
  root._onClose = null;
  root.innerHTML = '';
}
function menu(items, { title } = {}) {
  const sheet = openSheet(`${title ? `<h2 class="menu-title">${esc(title)}</h2>` : ''}<div class="menu" role="menu">${items.map((it, i) => `<button type="button" role="menuitem" data-i="${i}" class="${it.danger ? 'danger' : ''}">${esc(it.label)}</button>`).join('')}</div>
    <button type="button" class="btn block" style="margin-top:10px" data-a="close-sheet">Cancelar</button>`);
  $$('.menu button', sheet).forEach((b) => b.addEventListener('click', () => { closeSheet(); items[+b.dataset.i].run(); }));
}
function confirmSheet(text, okLabel, fn, danger = true) {
  const sheet = openSheet(`<h2>${esc(text)}</h2><button type="button" class="btn block lg ${danger ? 'danger' : 'primary'}" id="ok">${esc(okLabel)}</button>
    <button type="button" class="btn block" style="margin-top:10px" data-a="close-sheet">Cancelar</button>`);
  $('#ok', sheet).onclick = () => { closeSheet(); fn(); };
}

// Selector de ejercicios con búsqueda y alta rápida.
async function pickExercise(onPick, { title = 'Agregar ejercicio' } = {}) {
  await ensureMeta();
  const list = (await loadExercises()).filter((e) => !e.archived);
  const sheet = openSheet(`<h2>${esc(title)}</h2><label class="field" style="margin-top:0"><span class="sr-only">Buscar ejercicio</span><input class="input" id="q" type="search" placeholder="Buscar ejercicio…" autocomplete="off" /></label><div id="pl"></div>`);
  const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const draw = () => {
    const q = norm($('#q', sheet).value.trim());
    const items = list.filter((e) => !q || norm(e.name).includes(q) || norm(e.muscle_group).includes(q));
    const groups = groupBy(items);
    $('#pl', sheet).innerHTML =
      Object.entries(groups).map(([g, xs]) => `<div class="picker-group">${esc(g)}</div><div class="menu">${xs.map((e) =>
        `<button type="button" data-id="${e.id}"><span class="grow">${esc(e.name)}${e.shoulder_caution ? ' <span class="warn small">· hombro</span>' : ''}</span><span class="muted small">${e.per_dumbbell ? 'mancuernas' : e.tracking !== 'weight' ? esc(TRACK_LABEL[e.tracking].split(' (')[0]) : ''}</span></button>`).join('')}</div>`).join('') +
      `<button type="button" class="btn block ghost" style="margin-top:14px" id="newex">+ Crear ejercicio${q ? ` “${esc($('#q', sheet).value.trim())}”` : ''}</button>`;
    $$('#pl [data-id]', sheet).forEach((b) => (b.onclick = () => { closeSheet(); onPick(+b.dataset.id); }));
    $('#newex', sheet).onclick = () => exerciseForm(null, $('#q', sheet).value.trim(), (ex) => onPick(ex.id));
  };
  $('#q', sheet).addEventListener('input', draw);
  draw();
}

async function exerciseForm(ex, presetName, onSaved) {
  await ensureMeta();
  const e = ex || { name: presetName || '', muscle_group: 'Otro', tracking: 'weight', per_dumbbell: 0, shoulder_caution: 0, notes: '' };
  const sheet = openSheet(`<h2>${ex ? 'Editar ejercicio' : 'Nuevo ejercicio'}</h2>
    <label class="field"><span>Nombre</span><input class="input" id="n" value="${esc(e.name)}" /></label>
    <label class="field"><span>Grupo muscular</span><select class="input" id="g">${S.meta.muscle_groups.map((g) => `<option ${g === e.muscle_group ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
    <label class="field"><span>Tipo de registro</span><select class="input" id="t">${S.meta.trackings.map((t) => `<option value="${t}" ${t === e.tracking ? 'selected' : ''}>${esc(TRACK_LABEL[t])}</option>`).join('')}</select></label>
    <label class="switch"><span>Peso por mancuerna</span><input type="checkbox" id="pd" ${e.per_dumbbell ? 'checked' : ''}></label>
    <label class="switch"><span>Precaución hombro (SLAP)</span><input type="checkbox" id="sc" ${e.shoulder_caution ? 'checked' : ''}></label>
    <label class="field"><span>Notas</span><input class="input" id="no" value="${esc(e.notes || '')}" /></label>
    <button type="button" class="btn primary block lg" style="margin-top:16px" id="save">Guardar</button>
    ${ex ? `<button type="button" class="btn danger block" style="margin-top:10px" id="del">${ex.uses ? 'Archivar' : 'Eliminar'}</button>` : ''}`);
  $('#save', sheet).onclick = async () => {
    const body = { name: $('#n', sheet).value, muscle_group: $('#g', sheet).value, tracking: $('#t', sheet).value, per_dumbbell: $('#pd', sheet).checked, shoulder_caution: $('#sc', sheet).checked, notes: $('#no', sheet).value };
    try {
      const saved = ex ? await PUT(`/api/exercises/${ex.id}`, body) : await POST('/api/exercises', body);
      await loadExercises(true);
      closeSheet();
      toast('Ejercicio guardado');
      onSaved && onSaved(saved);
    } catch (err) { toast(err.message, true); }
  };
  if (ex) $('#del', sheet).onclick = async () => {
    await DEL(`/api/exercises/${ex.id}`);
    await loadExercises(true);
    closeSheet();
    onSaved && onSaved(null);
  };
}

// ---------- Guardado automático de series (cola persistente) ----------
const Q = {
  pending: JSON.parse(localStorage.getItem('gym.pending') || '{}'),
  timer: null,
  busy: false,
  failed: false,
  persist() { localStorage.setItem('gym.pending', JSON.stringify(this.pending)); },
  add(id, fields, delay = 450) {
    this.pending[id] = { ...(this.pending[id] || {}), ...fields };
    this.persist();
    this.ui('Guardando…');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), delay);
  },
  async flush() {
    clearTimeout(this.timer);
    if (this.busy) { await new Promise((r) => setTimeout(r, 120)); return this.flush(); }
    this.busy = true;
    try {
      for (const id of Object.keys(this.pending)) {
        const fields = this.pending[id];
        try {
          await PATCH(`/api/sets/${id}`, fields);
          if (this.pending[id] === fields) delete this.pending[id];
          this.failed = false;
        } catch (e) {
          if (e.status === 404 || e.status === 400 || e.status === 409) { delete this.pending[id]; if (e.status === 400 || e.status === 409) toast(e.message, true); }
          else { this.failed = true; break; }
        }
      }
      this.persist();
    } finally { this.busy = false; }
    if (Object.keys(this.pending).length) {
      this.ui('Sin conexión · reintentando', true);
      this.timer = setTimeout(() => this.flush(), 4000);
    } else this.ui('Guardado ✓');
  },
  ui(text, err) {
    const el = $('#save-state');
    if (el) { el.textContent = text; el.classList.toggle('err', !!err); }
  },
};
window.addEventListener('online', () => Q.flush());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') Q.flush(); });

// ---------- Descanso ----------
const Rest = {
  st: JSON.parse(localStorage.getItem('gym.rest') || 'null'),
  audio: null,
  save() { localStorage.setItem('gym.rest', JSON.stringify(this.st)); },
  start(sec, label) {
    if (!sec || sec <= 0) return;
    this.unlockAudio();
    this.st = { end: Date.now() + sec * 1000, total: sec, label, alerted: false };
    this.save();
    this.tick();
  },
  add(d) {
    if (!this.st) return;
    this.st.end += d * 1000;
    this.st.total = Math.max(5, this.st.total + d);
    if (this.st.end > Date.now()) this.st.alerted = false;
    this.save();
    this.tick();
  },
  stop() { this.st = null; this.save(); this.tick(); },
  unlockAudio() {
    try {
      if (!this.audio) this.audio = new (window.AudioContext || window.webkitAudioContext)();
      if (this.audio.state === 'suspended') this.audio.resume();
    } catch {}
  },
  beep() {
    vibrate([300, 120, 300, 120, 300]);
    if (!this.audio) return;
    const t0 = this.audio.currentTime;
    [0, 0.25, 0.5].forEach((o, i) => {
      const osc = this.audio.createOscillator(), g = this.audio.createGain();
      osc.frequency.value = i === 2 ? 1320 : 880;
      g.gain.setValueAtTime(0.0001, t0 + o);
      g.gain.exponentialRampToValueAtTime(0.4, t0 + o + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + o + 0.18);
      osc.connect(g).connect(this.audio.destination);
      osc.start(t0 + o);
      osc.stop(t0 + o + 0.2);
    });
  },
  tick() {
    const el = $('#rest');
    if (!this.st) { el.classList.add('hidden'); document.body.classList.remove('resting'); return; }
    const left = (this.st.end - Date.now()) / 1000;
    if (left <= 0 && !this.st.alerted) { this.st.alerted = true; this.save(); this.beep(); }
    if (left < -45) return this.stop();
    document.body.classList.add('resting');
    el.classList.remove('hidden');
    el.classList.toggle('over', left <= 0);
    const pct = Math.max(0, Math.min(100, (left / this.st.total) * 100));
    el.innerHTML = `<div class="row between"><div><div class="small muted">${left > 0 ? 'Descanso' : '¡A la próxima serie!'} · ${esc(this.st.label || '')}</div>
      <div class="t">${left > 0 ? clock(Math.ceil(left)) : `+${clock(-left)}`}</div></div>
      <div class="row"><button type="button" class="icon-btn" data-a="rest-add" data-d="-15" aria-label="Restar 15 segundos">−15</button><button type="button" class="icon-btn" data-a="rest-add" data-d="15" aria-label="Sumar 15 segundos">+15</button>
      <button type="button" class="btn sm primary" data-a="rest-stop">${left > 0 ? 'Saltar' : 'Listo'}</button></div></div>
      <div class="bar"><i style="width:${pct}%"></i></div>`;
  },
};

// Reloj global: cronómetro del entrenamiento, pill en curso y descanso.
setInterval(() => {
  $$('[data-clock]').forEach((el) => (el.textContent = clock((Date.now() - new Date(el.dataset.clock)) / 1000)));
  Rest.tick();
}, 1000);

// Mantener la pantalla encendida durante el entrenamiento.
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.wkMode === 'live') keepAwake(true); });

// ---------- Router ----------
// Cada sección tiene su URL (útil también para un agente de navegador).
const routes = [
  [/^#?\/?$/, () => renderHome()],
  [/^#\/routines$/, () => renderRoutines()],
  [/^#\/routine\/(\d+)$/, (m) => renderRoutineEdit(+m[1])],
  [/^#\/workout$/, () => renderWorkout(null, 'live')],
  [/^#\/edit\/(\d+)$/, (m) => renderWorkout(+m[1], 'edit')],
  [/^#\/summary\/(\d+)$/, (m) => renderSummary(+m[1])],
  [/^#\/history$/, () => renderHistory()],
  [/^#\/history\/(\d+)$/, (m) => renderDetail(+m[1])],
  [/^#\/stats$/, () => renderStats()],
  [/^#\/more$/, () => renderMore()],
  [/^#\/exercises$/, () => renderExercises()],
  [/^#\/format$/, () => renderFormat()],
  [/^#\/import$/, () => renderImport()],
];
const TABS = [
  ['plan', /^#\/(plan|plans|pw)\b/],
  ['history', /^#\/(history|edit|summary)\b/],
  ['stats', /^#\/stats\b/],
  ['more', /^#\/(more|exercises|format|import|routines?|ai|profile)\b/],
];

async function route() {
  closeSheet();
  S.charts.forEach((c) => c.destroy());
  S.charts = [];
  if (S.wkMode === 'live') keepAwake(false);
  S.wkMode = null;
  S.routine = null;
  S.pwe = null;
  app.oninput = null;
  app.onchange = null;
  document.body.classList.remove('has-finish');
  const h = location.hash || '#/';
  const tab = (TABS.find(([, re]) => re.test(h)) || ['home'])[0];
  $$('#nav a').forEach((a) => { a.classList.toggle('on', a.dataset.tab === tab); a.toggleAttribute('aria-current', a.dataset.tab === tab); });
  const noNav = h === '#/workout' || h.startsWith('#/edit/');
  document.body.classList.toggle('no-nav', noNav);
  $('#nav').classList.toggle('hidden', noNav);
  $('.live-pill') && $('.live-pill').remove();
  document.body.classList.remove('has-pill');
  app.innerHTML = '<div class="spinner" role="progressbar" aria-label="Cargando"></div>';
  window.scrollTo(0, 0);
  try {
    for (const [re, fn] of routes) {
      const m = h.match(re);
      if (m) return await fn(m);
    }
    location.hash = '#/';
  } catch (e) {
    if (!(e instanceof ApiError && e.message === 'No autenticado')) {
      console.error(e);
      app.innerHTML = `<div class="empty" role="alert"><p>No se pudo cargar.</p><p class="small">${esc(e.message)}</p><button type="button" class="btn primary" data-a="reload">Reintentar</button></div>`;
    }
  }
}
window.addEventListener('hashchange', route);

function livePill(active) {
  if (!active || location.hash === '#/workout') return;
  const el = document.createElement('a');
  el.className = 'live-pill';
  el.href = '#/workout';
  el.setAttribute('aria-label', `Volver al entrenamiento en curso: ${active.name}`);
  el.innerHTML = `<span class="row"><span class="dot"></span> ${esc(active.name)}</span><span class="row"><span data-clock="${active.started_at}">${clock((Date.now() - new Date(active.started_at)) / 1000)}</span> ›</span>`;
  document.body.appendChild(el);
  document.body.classList.add('has-pill');
}

// ---------- Login ----------
function renderLogin() {
  $('#nav').classList.add('hidden');
  document.body.classList.add('no-nav');
  app.innerHTML = `<form class="login" id="lf" aria-label="Ingreso">
    <img src="/icons/icon-192.png" class="logo" alt="" />
    <h1>Gym Fer</h1><p class="muted">Ingresá tu contraseña para entrenar.</p>
    <label class="field"><span class="sr-only">Contraseña</span><input class="input" type="password" id="pw" name="password" autocomplete="current-password" placeholder="Contraseña" style="margin-top:16px" /></label>
    <button type="submit" class="btn primary block lg" style="margin-top:12px">Entrar</button></form>`;
  $('#lf').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await POST('/api/login', { password: $('#pw').value });
      $('#nav').classList.remove('hidden');
      document.body.classList.remove('no-nav');
      route();
    } catch (err) { toast(err.message, true); }
  };
}

// ---------- Inicio: lo que toca hoy ----------
const pwLine = (pw) => [`${pw.counts.exercises} ejercicios`, `${pw.counts.sets} series`, pw.estimated_minutes ? `${pw.estimated_minutes} min` : null].filter(Boolean).join(' · ');
const fmtDate = (d) => (d ? `${WD_SHORT[new Date(`${d}T12:00:00`).getDay()]} ${d.slice(8, 10)}/${d.slice(5, 7)}` : '');

async function renderHome() {
  const d = await GET('/api/home');
  S.profile = d.profile;
  const now = new Date();
  const hour = now.getHours();
  const greet = hour < 12 ? 'Buen día' : hour < 20 ? 'Buenas tardes' : 'Buenas noches';
  const w = d.week;
  const todayIdx = (now.getDay() + 6) % 7;
  const plan = d.plan;
  const next = d.next;
  const doneToday = d.today_done && d.today_done.length ? d.today_done[0] : null;

  let hero = '';
  if (d.active) {
    const a = d.active;
    hero = `<section class="hero" aria-label="Entrenamiento en curso"><div class="eyebrow lime">En curso</div><h2>${esc(a.name)}</h2>
      <div class="muted"><span data-clock="${a.started_at}">${clock((Date.now() - new Date(a.started_at)) / 1000)}</span> · ${a.preview.exercises_done} ejercicios · ${a.preview.sets_done} series previstas${a.preview.sets_skipped ? ` · ${a.preview.sets_skipped} omitidas` : ''}</div>
      <a class="btn primary block lg" style="margin-top:16px" href="#/workout">Continuar entrenamiento</a></section>`;
  } else if (next) {
    const late = next.suggested_date && next.suggested_date < d.today;
    hero = `<section class="hero" aria-label="Próximo entrenamiento">
      ${doneToday ? `<div class="done-today">✓ Hoy: <a href="#/history/${doneToday.id}">${esc(doneToday.name)}</a> · ${doneToday.metrics.sets_done} series</div>` : ''}
      <div class="eyebrow lime">${doneToday ? 'Próximo (no hace falta hoy)' : 'Próximo entrenamiento'}</div>
      <h2>Día ${next.day} — ${esc(next.name)}</h2>
      <div class="muted small">Semana ${next.week} · ${pwLine(next)}${next.suggested_date ? ` · sugerido ${fmtDate(next.suggested_date)}${late ? ' (pendiente)' : ''}` : ''}</div>
      <div class="chips">${next.exercises.slice(0, 5).map((e) => `<span class="chip">${esc(e.name)}</span>`).join('')}${next.exercises.length > 5 ? `<span class="chip">+${next.exercises.length - 5}</span>` : ''}</div>
      ${plan.paused ? '<p class="warn small">Plan en pausa. Podés entrenar igual o reanudarlo desde el plan.</p>' : ''}
      <button type="button" class="btn primary block lg" style="margin-top:14px" data-a="start-pw" data-id="${next.id}">Comenzar entrenamiento</button>
      <div class="btn-row"><a class="btn sm" href="#/pw/${next.id}">Ver entrenamiento</a><button type="button" class="btn sm" data-a="start" data-id="">Entrenamiento libre</button></div></section>`;
  } else if (plan) {
    hero = `<section class="hero"><div class="eyebrow lime">Plan al día</div><h2>No quedan entrenamientos pendientes</h2>
      <p class="muted">Importá o creá el próximo plan.</p><div class="btn-row"><a class="btn primary" href="#/plans/import">Importar plan</a><button type="button" class="btn" data-a="start" data-id="">Entrenamiento libre</button></div></section>`;
  } else if (d.suggested) {
    const sug = d.suggested;
    hero = `<section class="hero"><div class="eyebrow lime">Sin plan activo · ${esc(d.suggested_reason || 'rutina')}</div><h2>${esc(sug.name)}</h2>
      <div class="muted small">${sug.exercises.length} ejercicios${sug.last_done ? ` · última vez ${dShort(sug.last_done)}` : ''}</div>
      <button type="button" class="btn primary block lg" style="margin-top:14px" data-a="start" data-id="${sug.id}">Comenzar entrenamiento</button>
      <div class="btn-row"><a class="btn sm" href="#/plans">Planes</a><a class="btn sm" href="#/routines">Otra rutina</a><button type="button" class="btn sm" data-a="start" data-id="">Libre</button></div></section>`;
  } else {
    hero = `<section class="hero"><h2>Sin plan</h2><p class="muted">Importá un plan desde JSON o creá uno.</p><div class="btn-row"><a class="btn primary" href="#/plans/import">Importar plan</a><button type="button" class="btn" data-a="start" data-id="">Entrenamiento libre</button></div></section>`;
  }

  const planCard = plan ? `<a class="card plan-card" href="#/plan" aria-label="Ver plan completo: ${esc(plan.name)}">
      <div class="row between"><div class="grow"><div class="eyebrow">Plan${plan.paused ? ' · en pausa' : ''}</div><h3>${esc(plan.name)}</h3>
      <div class="small muted">Semana ${plan.current_week} de ${plan.duration_weeks} · ${plan.counts.done} de ${plan.counts.total - plan.counts.replaced} entrenamientos completados</div></div><span class="muted">›</span></div>
      <div class="progress" aria-hidden="true"><i style="width:${Math.round((plan.counts.done / Math.max(1, plan.counts.total - plan.counts.replaced)) * 100)}%"></i></div></a>` : '';

  const upcoming = d.upcoming && d.upcoming.length ? `<h2>Próximos</h2><div>${d.upcoming.map((u) => `<a class="list-item" href="#/pw/${u.id}"><div class="badge-date"><span>S${u.week}</span><b>D${u.day}</b></div>
      <div class="grow"><h3>${esc(u.name)}</h3><div class="small muted">${u.counts.exercises} ejercicios · ${u.counts.sets} series${u.suggested_date ? ` · ${fmtDate(u.suggested_date)}` : ''}</div></div><span class="muted">›</span></a>`).join('')}</div>` : '';

  const last = d.recent[0];
  app.innerHTML = `<header class="top"><div><div class="eyebrow">${esc(dLong(now.toISOString()))}</div><h1>${greet}, ${esc(d.profile.name)}</h1></div></header>
    ${planCard}
    ${hero}
    <h2>Esta semana</h2>
    <div class="card"><div class="row between"><div><b style="font-size:28px">${w.workouts}</b><span class="muted"> / ${w.target} entrenamientos</span></div>
      <span class="chip ${w.workouts >= w.target ? 'lime' : ''}">${w.workouts >= w.target ? 'Objetivo cumplido' : `Faltan ${w.target - w.workouts}`}</span></div>
      <div class="week-dots" aria-label="Días entrenados esta semana">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((l, i) => `<div class="${w.days[i] ? 'on' : ''} ${i === todayIdx ? 'today' : ''}"><i></i>${l}</div>`).join('')}</div></div>
    ${upcoming}
    ${last ? `<div class="row between"><h2>Último entrenamiento</h2><a href="#/history" class="small">Historial</a></div>${workoutListItem(last)}` : ''}
    <div class="btn-row" style="margin-top:16px"><a class="btn" href="#/plan">Plan completo</a><a class="btn" href="#/ai">Análisis con IA</a></div>`;
  livePill(d.active);
}

function workoutListItem(w) {
  const d = new Date(w.started_at);
  const m = w.metrics;
  const bits = [m.exercises + ' ejercicios'];
  if (m.sets_total) bits.push(`${m.sets_done} series`);
  if (m.sets_skipped && w.status === 'done') bits.push(`${m.sets_skipped} omitidas`);
  if (m.volume) bits.push(bigKg(m.volume));
  if (m.duration_sec) bits.push(dur(m.duration_sec));
  const tag = w.plan ? `S${w.plan.week} · D${w.plan.day} · ` : '';
  return `<a class="list-item" href="#/history/${w.id}"><div class="badge-date"><span>${WD_SHORT[d.getDay()]}</span><b>${d.getDate()}</b></div>
    <div class="grow"><h3>${esc(w.name)}${w.status === 'active' ? ' <span class="chip lime">en curso</span>' : ''}</h3><div class="small muted">${esc(tag + bits.join(' · '))}</div></div><span class="muted">›</span></a>`;
}

// Comenzar: no registra nada como realizado. Solo crea la sesión con lo planificado.
async function startWorkout(body) {
  try {
    await POST('/api/workouts', body);
    location.hash = '#/workout';
  } catch (e) {
    if (e.status === 409 && /curso/.test(e.message)) confirmSheet('Ya tenés un entrenamiento en curso', 'Continuarlo', () => (location.hash = '#/workout'), false);
    else toast(e.message, true);
  }
}

function bodyWeightSheet(after) {
  const sheet = openSheet(`<h2>Peso corporal</h2>
    <label class="field"><span>Fecha</span><input class="input" type="date" id="d" value="${todayStr()}" /></label>
    <label class="field"><span>Peso (kg)</span><input class="input" id="w" inputmode="decimal" placeholder="72,0" /></label>
    <button type="button" class="btn primary block lg" style="margin-top:16px" id="ok">Guardar</button>`);
  setTimeout(() => $('#w', sheet).focus(), 250);
  $('#ok', sheet).onclick = async () => {
    try {
      await POST('/api/bodyweights', { date: $('#d', sheet).value, weight_kg: $('#w', sheet).value.replace(',', '.') });
      closeSheet();
      toast('Peso registrado');
      after ? after() : route();
    } catch (e) { toast(e.message, true); }
  };
}

// ---------- Rutinas ----------
async function renderRoutines() {
  const [routines, active] = await Promise.all([GET('/api/routines'), GET('/api/workouts/active')]);
  app.innerHTML = `<div class="top"><div><div class="eyebrow">Plantillas</div><h1>Rutinas</h1></div>
      <button class="icon-btn" data-a="routine-new" aria-label="Nueva rutina">${ICON.plus}</button></div>
    ${routines.length ? routines.map((r) => `<div class="card">
      <div class="row between"><div class="grow"><div class="eyebrow">${r.weekday != null ? WEEKDAYS[r.weekday] : 'Sin día fijo'}</div>
        <h3 style="font-size:20px;margin-top:2px">${esc(r.name)}</h3></div>
        <button class="icon-btn" data-a="routine-menu" data-id="${r.id}" aria-label="Opciones">${ICON.more}</button></div>
      ${r.notes ? `<div class="small muted" style="margin-top:6px">${esc(r.notes)}</div>` : ''}
      <div class="chips">${r.exercises.map((e) => `<span class="chip">${esc(e.name)}${e.sets.length ? ` · ${e.sets.length}` : ''}</span>`).join('')}</div>
      <div class="small muted" style="margin-top:10px">${r.exercises.length} ejercicios · ${r.last_done ? `última vez ${dLong(r.last_done)}` : 'sin realizar todavía'}</div>
      <div class="btn-row"><a class="btn sm" href="#/routine/${r.id}">Editar</a><button class="btn sm primary" data-a="start" data-id="${r.id}">Comenzar</button></div>
    </div>`).join('') : '<div class="empty">No hay rutinas. Creá una o importala.</div>'}
    <div class="btn-row"><button class="btn" data-a="routine-new">Nueva rutina</button><a class="btn" href="#/import">Importar JSON</a></div>`;
  S.routines = routines;
  livePill(active);
}

async function routineMenu(id) {
  const routines = S.routines || [];
  const idx = routines.findIndex((r) => r.id === id);
  const r = routines[idx];
  const move = async (d) => {
    const ids = routines.map((x) => x.id);
    const j = idx + d;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    await POST('/api/routines/order', { ids });
    route();
  };
  menu([
    { label: 'Comenzar', run: () => startWorkout({ routine_id: id }) },
    { label: 'Editar', run: () => (location.hash = `#/routine/${id}`) },
    { label: 'Duplicar', run: async () => { const c = await POST(`/api/routines/${id}/duplicate`); toast('Rutina duplicada'); location.hash = `#/routine/${c.id}`; } },
    { label: 'Mover arriba', run: () => move(-1) },
    { label: 'Mover abajo', run: () => move(1) },
    { label: 'Eliminar', danger: true, run: () => confirmSheet(`¿Eliminar “${r.name}”? El historial se conserva.`, 'Eliminar rutina', async () => { await DEL(`/api/routines/${id}`); toast('Rutina eliminada'); route(); }) },
  ]);
}

async function routineNew() {
  const r = await POST('/api/routines', { name: 'Nueva rutina', exercises: [] });
  location.hash = `#/routine/${r.id}`;
}

// Editor de plantilla con guardado automático.
async function renderRoutineEdit(id) {
  await Promise.all([ensureMeta(), loadExercises()]);
  S.routine = await GET(`/api/routines/${id}`);
  drawRoutine();
}

function routineSaveSoon() {
  const el = $('#rsave');
  if (el) el.textContent = 'Guardando…';
  clearTimeout(routineSaveSoon.t);
  routineSaveSoon.t = setTimeout(saveRoutine, 600);
}
async function saveRoutine() {
  clearTimeout(routineSaveSoon.t);
  const r = S.routine;
  if (!r) return;
  try {
    await PUT(`/api/routines/${r.id}`, {
      name: r.name, weekday: r.weekday, notes: r.notes,
      exercises: r.exercises.map((e) => ({ exercise_id: e.exercise_id, rest_sec: e.rest_sec, per_dumbbell: !!e.per_dumbbell, notes: e.notes, sets: e.sets })),
    });
    const el = $('#rsave');
    if (el) { el.textContent = 'Guardado ✓'; el.classList.remove('err'); }
  } catch (e) {
    const el = $('#rsave');
    if (el) { el.textContent = e.message; el.classList.add('err'); }
  }
}

function setCols(tracking) {
  if (tracking === 'time') return [{ f: 'duration_sec', h: 'Seg', mode: 'numeric' }];
  if (tracking === 'reps') return [{ f: 'reps', h: 'Reps', mode: 'numeric' }];
  const wh = tracking === 'assisted' ? 'Asist' : tracking === 'bodyweight' ? '+Kg' : 'Kg';
  return [{ f: 'weight', h: wh, mode: 'decimal' }, { f: 'reps', h: 'Reps', mode: 'numeric' }];
}

function drawRoutine() {
  const r = S.routine;
  app.innerHTML = `<div class="top"><a class="icon-btn" href="#/routines" aria-label="Volver">${ICON.back}</a>
      <span class="save-state" id="rsave">Cambios automáticos</span>
      <button class="btn sm primary" data-a="start" data-id="${r.id}">Comenzar</button></div>
    <input class="input" data-r="name" value="${esc(r.name)}" style="font-size:24px;font-weight:800" aria-label="Nombre" />
    <label class="field"><span>Día de la semana</span><select class="input" data-r="weekday">
      <option value="">Sin día fijo (rotación)</option>${WEEKDAYS.map((d, i) => `<option value="${i}" ${r.weekday === i ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
    <label class="field"><span>Notas</span><input class="input" data-r="notes" value="${esc(r.notes || '')}" placeholder="Opcional" /></label>
    <h2>Ejercicios</h2>
    ${r.exercises.map((e, i) => {
      const cols = setCols(e.tracking);
      let n = 0;
      return `<div class="ex" data-rx="${i}">
        <div class="ex-title"><div class="grow"><h3>${esc(e.name)}</h3><div class="ex-meta">${esc(e.muscle_group)}${e.per_dumbbell ? ' · peso por mancuerna' : ''}${e.shoulder_caution ? ' · <span class="warn">precaución hombro</span>' : ''}</div></div>
          <button class="icon-btn" data-a="rx-menu" data-i="${i}">${ICON.more}</button></div>
        <div class="row" style="margin:10px 4px 0"><label class="row small muted grow">Descanso <input class="num" style="width:76px;height:38px;font-size:16px" inputmode="numeric" data-rx-f="rest_sec" data-i="${i}" value="${e.rest_sec ?? ''}" placeholder="${S.profile.default_rest_sec}"> s</label></div>
        ${e.notes ? `<div class="ex-note">${esc(e.notes)}</div>` : ''}
        <div class="sets"><div class="set-h ${cols.length === 1 ? 't2' : ''}"><span>Serie</span><span>Tipo</span>${cols.map((c) => `<span>${c.h}</span>`).join('')}<span></span></div>
        ${e.sets.map((s, si) => `<div class="set-r ${cols.length === 1 ? 't2' : ''}">
          <button class="set-n ${s.kind === 'warmup' ? 'w' : ''}" data-a="rs-kind" data-i="${i}" data-si="${si}">${s.kind === 'warmup' ? 'C' : ++n}</button>
          <span class="small muted">${s.kind === 'warmup' ? 'Calentamiento' : 'Efectiva'}</span>
          ${cols.map((c) => `<input class="num" inputmode="${c.mode}" data-rs="${c.f}" data-i="${i}" data-si="${si}" value="${s[c.f] ?? ''}" placeholder="—">`).join('')}
          <button class="check" data-a="rs-del" data-i="${i}" data-si="${si}" aria-label="Eliminar serie">✕</button></div>`).join('')}
        </div><button class="add-set" data-a="rs-add" data-i="${i}">+ Agregar serie</button></div>`;
    }).join('') || '<div class="empty">Sin ejercicios todavía.</div>'}
    <button class="btn block lg" data-a="rx-add">+ Agregar ejercicio</button>
    <p class="small muted center" style="margin-top:16px">Los cambios en la plantilla no modifican entrenamientos ya registrados. Peso vacío = se completa con lo de la última vez.</p>`;
}

// ---------- Formularios compartidos ----------
const toLocalInput = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function scaleHtml(name, val, from = 0, pain = false, label = '') {
  const nums = Array.from({ length: 11 - from }, (_, i) => i + from);
  return `<div class="scale ${from ? 'from1' : ''} ${pain ? 'pain' : ''}" data-scale="${name}" data-val="${val ?? ''}" role="group" aria-label="${esc(label)}">${nums.map((n) => `<button type="button" class="${val === n ? 'on' : ''}" data-n="${n}" aria-pressed="${val === n}" aria-label="${esc(label)} ${n}">${n}</button>`).join('')}</div>`;
}
function feedbackFields(w) {
  return `<div class="field"><span>Energía (1 = nada, 10 = a full)</span></div>${scaleHtml('energy', w.energy, 1, false, 'Energía')}
    <div class="field"><span>Fatiga (1 = fresco, 10 = destruido)</span></div>${scaleHtml('fatigue', w.fatigue, 1, false, 'Fatiga')}
    <div class="field"><span>Molestia de hombro derecho (0 = nada, 10 = máxima)</span></div>${scaleHtml('shoulder_pain', w.shoulder_pain, 0, true, 'Molestia de hombro')}
    <label class="field"><span>Otras molestias</span><input class="input" data-fb="discomfort" value="${esc(w.discomfort || '')}" placeholder="Ej.: rodilla, codo…"></label>
    <label class="field"><span>Observaciones generales</span><textarea class="input" data-fb="notes" placeholder="Cómo te sentiste, ajustes para la próxima…">${esc(w.notes || '')}</textarea></label>
    <p class="small muted">Todo opcional. Tocá de nuevo un número para dejarlo sin registrar.</p>`;
}
function readFeedback(root) {
  const out = {};
  $$('[data-scale]', root).forEach((el) => (out[el.dataset.scale] = el.dataset.val === '' ? null : +el.dataset.val));
  $$('[data-fb]', root).forEach((el) => (out[el.dataset.fb] = el.value));
  return out;
}
function numberSheet(title, val, fn) {
  const sheet = openSheet(`<h2>${esc(title)}</h2><label class="field"><span>${esc(title)}</span><input class="input" id="v" inputmode="numeric" value="${esc(val ?? '')}"></label><button type="button" class="btn primary block lg" style="margin-top:12px" id="ok">Guardar</button>`);
  $('#ok', sheet).onclick = () => { const v = $('#v', sheet).value; closeSheet(); fn(v === '' ? null : +v); };
}
function textSheet(title, val, fn) {
  const sheet = openSheet(`<h2>${esc(title)}</h2><label class="field"><span>${esc(title)}</span><textarea class="input" id="v">${esc(val)}</textarea></label><button type="button" class="btn primary block lg" style="margin-top:12px" id="ok">Guardar</button>`);
  $('#ok', sheet).onclick = () => { const v = $('#v', sheet).value; closeSheet(); fn(v); };
}

// ---------- Historial ----------
async function renderHistory() {
  const now = new Date();
  if (!S.historyMonth) S.historyMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const [y, mo] = S.historyMonth.split('-').map(Number);
  const [list, active] = await Promise.all([GET(`/api/workouts?month=${S.historyMonth}`), GET('/api/workouts/active')]);
  const first = new Date(y, mo - 1, 1);
  const days = new Date(y, mo, 0).getDate();
  const offset = (first.getDay() + 6) % 7;
  const byDay = {};
  list.forEach((w) => { const d = new Date(w.started_at).getDate(); (byDay[d] = byDay[d] || []).push(w); });
  const today = new Date();
  const cells = [];
  for (let i = 0; i < offset; i++) cells.push('<div class="d out"></div>');
  for (let d = 1; d <= days; d++) {
    const isToday = today.getFullYear() === y && today.getMonth() === mo - 1 && today.getDate() === d;
    cells.push(`<div class="d ${byDay[d] ? 'has' : ''} ${isToday ? 'today' : ''}" ${byDay[d] ? `data-a="open-w" data-id="${byDay[d][0].id}"` : ''}>${d}</div>`);
  }
  const done = list.filter((w) => w.status === 'done');
  const vol = done.reduce((a, w) => a + w.metrics.volume, 0);
  app.innerHTML = `<div class="top"><div><div class="eyebrow">Registro</div><h1>Historial</h1></div></div>
    <div class="card"><div class="row between" style="margin-bottom:10px"><button type="button" class="icon-btn" data-a="month" data-d="-1" aria-label="Mes anterior">‹</button>
      <h3 style="text-transform:capitalize">${MONTHS[mo - 1]} ${y}</h3><button type="button" class="icon-btn" data-a="month" data-d="1" aria-label="Mes siguiente">›</button></div>
      <div class="cal">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => `<div class="h">${d}</div>`).join('')}${cells.join('')}</div></div>
    <div class="stats" style="margin-top:10px"><div class="stat"><b>${done.length}</b><span>Entrenamientos</span></div>
      <div class="stat"><b>${statKg(vol)}</b><span>Volumen</span></div>
      <div class="stat"><b>${done.reduce((a, w) => a + w.metrics.working_done, 0)}</b><span>Series efectivas</span></div></div>
    <p class="small muted">Solo cuentan entrenamientos finalizados.</p>
    <h2>Entrenamientos</h2>
    ${list.length ? `<div>${list.map(workoutListItem).join('')}</div>` : '<div class="empty">Sin entrenamientos este mes.</div>'}
    <button class="btn block" style="margin-top:14px" data-a="copy-week">${ICON.copy} Copiar semana actual en texto</button>`;
  livePill(active);
}

async function renderDetail(id) {
  const w = await GET(`/api/workouts/${id}`);
  const m = w.metrics;
  const scale = (v) => (v == null ? 's/d' : `${v}/10`);
  app.innerHTML = `<div class="top"><a class="icon-btn" href="#/history" aria-label="Volver al historial">${ICON.back}</a>
      <button type="button" class="icon-btn" data-a="detail-menu" data-id="${w.id}" aria-label="Opciones del entrenamiento">${ICON.more}</button></div>
    <div class="eyebrow">${esc(dLong(w.started_at))} · ${new Date(w.started_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}</div>
    <h1>${esc(w.name)}</h1>
    ${w.plan ? `<div class="small muted">${esc(w.plan.plan_name)} · Semana ${w.plan.week} · Día ${w.plan.day}</div>` : w.source === 'seed' ? '<div class="small muted">Registro histórico (sin planificación asociada)</div>' : ''}
    ${w.status === 'active' ? '<p class="small muted">En curso: todavía no cuenta como realizado.</p><a class="btn primary block" style="margin-top:12px" href="#/workout">Continuar entrenamiento</a>' : ''}
    <div class="stats" style="margin-top:14px">
      <div class="stat"><b>${dur(m.duration_sec)}</b><span>Duración</span></div>
      <div class="stat"><b>${statKg(m.volume)}</b><span>Volumen</span></div>
      <div class="stat"><b>${w.status === 'done' ? m.sets_done : '—'}</b><span>Series realizadas${m.sets_skipped && w.status === 'done' ? ` · ${m.sets_skipped} omitidas` : ''}</span></div></div>
    ${w.changes && w.changes.length ? `<h2>Cambios respecto al plan</h2><div class="card"><ul class="plain">${w.changes.map((c) => `<li>${esc(c.text)}</li>`).join('')}</ul></div>` : ''}
    <div class="card" style="margin-top:12px"><div class="row between"><span class="muted">Energía</span><b>${scale(w.energy)}</b></div>
      <div class="row between" style="margin-top:6px"><span class="muted">Fatiga</span><b>${scale(w.fatigue)}</b></div>
      <div class="row between" style="margin-top:6px"><span class="muted">Molestia hombro</span><b class="${w.shoulder_pain >= 5 ? 'warn' : ''}">${scale(w.shoulder_pain)}</b></div>
      ${w.discomfort ? `<div style="margin-top:10px"><span class="muted small">Molestias</span><div>${esc(w.discomfort)}</div></div>` : ''}
      ${w.notes ? `<div style="margin-top:10px"><span class="muted small">Notas</span><div style="white-space:pre-wrap">${esc(w.notes)}</div></div>` : ''}
      ${m.unknown_sets ? `<div class="small muted" style="margin-top:10px">${m.unknown_sets} series sin peso ni reps registrados (s/d).</div>` : ''}</div>
    <h2>Ejercicios</h2>${detailExercises(w) || '<div class="empty">Sin ejercicios</div>'}
    <div class="btn-row"><a class="btn" href="#/edit/${w.id}">Editar</a><button type="button" class="btn primary" data-a="copy-workout" data-id="${w.id}">${ICON.copy} Copiar</button></div>`;
}

// ---------- Estadísticas ----------
function loadChart() {
  if (window.Chart) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = '/vendor/chart.umd.js?v=4.5';
    s.onload = res;
    s.onerror = rej;
    document.head.appendChild(s);
  });
}
function chartDefaults() {
  Chart.defaults.color = '#6e6e73';
  Chart.defaults.borderColor = 'rgba(0,0,0,0.06)';
  Chart.defaults.font.family = '-apple-system, BlinkMacSystemFont, sans-serif';
  Chart.defaults.plugins.legend.display = false;
  Chart.defaults.maintainAspectRatio = false;
}
const LIME = '#8cc414';
function mkChart(el, cfg) {
  if (!el) return;
  S.charts.push(new Chart(el, cfg));
}

async function renderStats() {
  const [ov, exs, prs, profile, ps] = await Promise.all([GET('/api/stats/overview?weeks=12'), GET('/api/stats/exercises'), GET('/api/stats/prs'), GET('/api/profile'), GET('/api/stats/plan?weeks=8'), loadChart()]);
  S.profile = profile;
  chartDefaults();
  const t = ov.totals;
  const freqAvg = ov.weekly.slice(-4).reduce((a, w) => a + w.workouts, 0) / 4;
  app.innerHTML = `<div class="top"><div><div class="eyebrow">Estadísticas</div><h1>Progreso</h1></div></div>
    <div class="stats"><div class="stat"><b>${t.workouts}</b><span>Entrenamientos</span></div>
      <div class="stat"><b>${nf(freqAvg)}</b><span>Por semana (4 sem)</span></div>
      <div class="stat"><b>${t.avg_minutes != null ? `${t.avg_minutes}′` : '—'}</b><span>Duración media</span></div></div>
    ${planStatsHtml(ps)}
    <h2>Evolución por ejercicio</h2>
    <div class="card">${exs.length ? `<select class="input" id="exsel">${exs.map((e) => `<option value="${e.id}">${esc(e.name)} (${e.sessions})</option>`).join('')}</select>
      <div class="chart-box" style="margin-top:12px"><canvas id="c-ex"></canvas></div><div id="ex-prs" style="margin-top:10px"></div>` : '<div class="empty">Todavía no hay series con peso registrado.</div>'}</div>
    <h2>Volumen semanal</h2><div class="card"><div class="chart-box"><canvas id="c-vol"></canvas></div><p class="small muted">Series efectivas completadas. Mancuernas: se suman ambas.</p></div>
    <h2>Frecuencia</h2><div class="card"><div class="chart-box" style="height:180px"><canvas id="c-freq"></canvas></div><p class="small muted">Entrenamientos por semana · objetivo ${S.profile ? S.profile.frequency_per_week : 3}.</p></div>
    <h2>Series por grupo muscular</h2><div class="card">${ov.muscle_sets_4w.length ? `<div class="chart-box" style="height:${Math.max(160, ov.muscle_sets_4w.length * 34)}px"><canvas id="c-mus"></canvas></div>` : '<div class="empty">Sin datos</div>'}<p class="small muted">Series efectivas completadas en las últimas 4 semanas.</p></div>
    <div class="row between"><h2>Peso corporal</h2><button class="btn sm" data-a="bw-add">Registrar</button></div>
    <div class="card">${ov.body_weights.length ? `<div class="chart-box" style="height:180px"><canvas id="c-bw"></canvas></div>` : '<div class="empty">Sin registros</div>'}</div>
    <h2>Energía, fatiga y hombro</h2><div class="card">${ps.wellbeing.length ? '<div class="chart-box" style="height:200px"><canvas id="c-well"></canvas></div>' : '<div class="empty">Sin registros</div>'}<p class="small muted">Valores opcionales al finalizar cada entrenamiento.</p></div>
    <h2>Comparación entre semanas</h2>${weeklyTable(ps.weekly)}
    <h2>Récords personales</h2>
    <div class="card">${prs.length ? prs.map((p) => `<div class="pr-row"><span>${esc(p.name)}<div class="small muted">${esc(p.muscle_group)}${p.per_dumbbell ? ' · por mancuerna' : ''}</div></span>
      <span style="text-align:right">${p.max_weight ? `<b class="lime">${nf(p.max_weight.value)} kg × ${p.max_weight.reps ?? '?'}</b><div class="small muted">1RM est. ${p.e1rm ? nf(p.e1rm.value) : '—'} · ${dShort(p.max_weight.date)}</div>` : p.max_duration ? `<b class="lime">${p.max_duration.value} s</b>` : p.max_reps ? `<b class="lime">${p.max_reps.value} reps</b>` : '—'}</span></div>`).join('') : '<div class="empty">Sin récords todavía</div>'}</div>`;

  mkChart($('#c-vol'), { type: 'bar', data: { labels: ov.weekly.map((w) => w.label), datasets: [{ data: ov.weekly.map((w) => w.volume), backgroundColor: LIME, borderRadius: 6 }] }, options: { scales: { y: { beginAtZero: true } } } });
  const target = S.profile ? S.profile.frequency_per_week : 3;
  mkChart($('#c-freq'), { type: 'bar', data: { labels: ov.weekly.map((w) => w.label), datasets: [
    { data: ov.weekly.map((w) => w.workouts), backgroundColor: ov.weekly.map((w) => (w.workouts >= target ? LIME : '#c7c7cc')), borderRadius: 6 },
  ] }, options: { scales: { y: { beginAtZero: true, suggestedMax: target + 1, ticks: { stepSize: 1 } } } } });
  mkChart($('#c-mus'), { type: 'bar', data: { labels: ov.muscle_sets_4w.map((m) => m.group), datasets: [{ data: ov.muscle_sets_4w.map((m) => m.sets), backgroundColor: LIME, borderRadius: 6 }] }, options: { indexAxis: 'y', scales: { x: { beginAtZero: true, ticks: { stepSize: 1 } } } } });
  mkChart($('#c-bw'), { type: 'line', data: { labels: ov.body_weights.map((b) => dShort(b.date + 'T12:00:00')), datasets: [{ data: ov.body_weights.map((b) => b.weight_kg), borderColor: LIME, backgroundColor: LIME, tension: 0.3, pointRadius: 4 }] }, options: { scales: { y: { suggestedMin: Math.min(...ov.body_weights.map((b) => b.weight_kg)) - 2, suggestedMax: Math.max(...ov.body_weights.map((b) => b.weight_kg)) + 2 } } } });

  const wb = ps.wellbeing.slice(-30);
  mkChart($('#c-well'), { type: 'line', data: { labels: wb.map((x) => dShort(x.date + 'T12:00:00')), datasets: [
    { label: 'Energía', data: wb.map((x) => x.energy), borderColor: LIME, backgroundColor: LIME },
    { label: 'Fatiga', data: wb.map((x) => x.fatigue), borderColor: '#0a84ff', backgroundColor: '#0a84ff' },
    { label: 'Hombro', data: wb.map((x) => x.shoulder_pain), borderColor: '#ff6b35', backgroundColor: '#ff6b35' },
  ].map((d) => ({ ...d, tension: 0.3, pointRadius: 3, spanGaps: true })) }, options: { plugins: { legend: { display: true, labels: { boxWidth: 10 } } }, scales: { y: { min: 0, max: 10 } } } });

  const sel = $('#exsel');
  if (sel) {
    const drawEx = async () => {
      const h = await GET(`/api/stats/exercise/${sel.value}`);
      const old = S.charts.find((c) => c.canvas.id === 'c-ex');
      if (old) { old.destroy(); S.charts = S.charts.filter((c) => c !== old); }
      const tr = h.exercise.tracking;
      const labels = h.sessions.map((s) => dShort(s.date));
      const ds = tr === 'time'
        ? [{ label: 'Segundos', data: h.sessions.map((s) => s.max_duration), borderColor: LIME, backgroundColor: LIME }]
        : tr === 'reps' || (tr === 'bodyweight' && !h.sessions.some((s) => s.top_weight))
          ? [{ label: 'Reps máx.', data: h.sessions.map((s) => s.max_reps), borderColor: LIME, backgroundColor: LIME }]
          : [{ label: 'Peso máx.', data: h.sessions.map((s) => s.top_weight), borderColor: LIME, backgroundColor: LIME },
             { label: '1RM estimado', data: h.sessions.map((s) => s.e1rm), borderColor: '#0a84ff', backgroundColor: '#0a84ff', borderDash: [5, 4] }];
      mkChart($('#c-ex'), { type: 'line', data: { labels, datasets: ds.map((d) => ({ ...d, tension: 0.3, pointRadius: 5, spanGaps: true })) }, options: { plugins: { legend: { display: ds.length > 1, labels: { boxWidth: 10 } } } } });
      const p = h.prs;
      $('#ex-prs').innerHTML = [
        p.max_weight && `<div class="pr-row"><span class="muted">Peso máximo${h.exercise.per_dumbbell ? ' (por mancuerna)' : ''}</span><b>${nf(p.max_weight.value)} kg × ${p.max_weight.reps ?? '?'}</b></div>`,
        p.e1rm && `<div class="pr-row"><span class="muted">1RM estimado (Epley)</span><b>${nf(p.e1rm.value)} kg</b></div>`,
        p.volume && p.volume.value ? `<div class="pr-row"><span class="muted">Mayor volumen en una sesión</span><b>${nf(p.volume.value, 0)} kg</b></div>` : '',
        p.max_reps && `<div class="pr-row"><span class="muted">Más repeticiones</span><b>${p.max_reps.value}</b></div>`,
        p.max_duration && `<div class="pr-row"><span class="muted">Mayor tiempo</span><b>${p.max_duration.value} s</b></div>`,
      ].filter(Boolean).join('');
    };
    sel.onchange = drawEx;
    drawEx();
  }
}

// Bloques de estadísticas del plan (solo entrenamientos finalizados).
function planStatsHtml(ps) {
  const ap = ps.active_plan;
  const sv = ps.sets_vs_planned;
  const list = (rows, fmt) => rows.length ? rows.map(fmt).join('') : '<div class="small muted">Nada para mostrar todavía.</div>';
  return `<h2>Cumplimiento del plan</h2>
    ${ap ? `<div class="card"><div class="row between"><h3>${esc(ap.name)}</h3><span class="chip">${esc({ active: 'Activo', completed: 'Completado', archived: 'Archivado', draft: 'Borrador' }[ap.status] || ap.status)}</span></div>
      <div class="stats tight" style="margin-top:8px"><div class="stat"><b>${ap.completed}/${ap.planned_workouts - ap.replaced}</b><span>Completados</span></div>
      <div class="stat"><b>${ap.skipped}</b><span>Saltados</span></div><div class="stat"><b>${ap.compliance_pct != null ? `${ap.compliance_pct}%` : '—'}</b><span>Cumplimiento</span></div></div>
      <div class="progress"><i style="width:${ap.progress_pct}%"></i></div></div>` : '<div class="card muted">Todavía no hay un plan activo.</div>'}
    <div class="card" style="margin-top:10px"><div class="pr-row"><span class="muted">Series planificadas realizadas</span><b>${sv.planned ? `${sv.planned_done}/${sv.planned} (${sv.pct}%)` : '—'}</b></div>
      <div class="pr-row"><span class="muted">Series planificadas omitidas</span><b>${sv.planned_skipped}</b></div>
      <div class="pr-row"><span class="muted">Series agregadas fuera del plan</span><b>${sv.added_done}</b></div></div>
    <h2>Omitidos con frecuencia</h2><div class="card">${list(ps.frequently_skipped, (x) => `<div class="pr-row"><span>${esc(x.name)}</span><span class="muted small">${x.full ? `${x.full} completo · ` : ''}${x.skipped_sets} series</span></div>`)}</div>
    <h2>Extras frecuentes</h2><div class="card">${list(ps.frequent_extras, (x) => `<div class="pr-row"><span>${esc(x.name)}</span><b>${x.times}×</b></div>`)}</div>
    <h2>Planificado vs. realizado (carga)</h2><div class="card">${list(ps.planned_vs_actual.slice(0, 10), (x) => `<div class="pr-row"><span>${esc(x.name)}<div class="small muted">${x.sets} series · ${x.above} arriba · ${x.equal} igual · ${x.below} abajo</div></span><b class="${x.avg_diff_kg > 0 ? 'accent' : x.avg_diff_kg < 0 ? 'warn' : ''}">${x.avg_diff_kg > 0 ? '+' : ''}${nf(x.avg_diff_kg)} kg</b></div>`)}</div>
    <h2>Volumen por grupo muscular <span class="small muted">(${ps.weeks} sem)</span></h2><div class="card">${list(ps.muscle_volume, (x) => `<div class="pr-row"><span>${esc(x.group)}</span><span><b>${x.working_sets}</b> <span class="small muted">series · ${bigKg(x.volume)}</span></span></div>`)}</div>`;
}
function weeklyTable(weeks) {
  const rows = weeks.filter((w) => w.workouts || w.volume);
  if (!rows.length) return '<div class="card muted">Sin datos.</div>';
  const v = (x) => (x == null ? '—' : nf(x));
  return `<div class="card table-wrap"><table class="tbl"><caption class="sr-only">Comparación entre semanas</caption><thead><tr><th scope="col">Semana</th><th scope="col">Entr.</th><th scope="col">Series</th><th scope="col">Omit.</th><th scope="col">Volumen</th><th scope="col">En.</th><th scope="col">Fat.</th><th scope="col">Hom.</th></tr></thead>
    <tbody>${rows.map((w) => `<tr><th scope="row">${w.label}</th><td>${w.workouts}</td><td>${w.working_sets}</td><td>${w.skipped_sets}</td><td>${bigKg(w.volume)}</td><td>${v(w.energy_avg)}</td><td>${v(w.fatigue_avg)}</td><td>${v(w.shoulder_pain_avg)}</td></tr>`).join('')}</tbody></table></div>`;
}

// ---------- Más ----------
async function renderMore() {
  await ensureMeta();
  const [p, bws, active] = await Promise.all([GET('/api/profile'), GET('/api/bodyweights'), GET('/api/workouts/active')]);
  S.profile = p;
  app.innerHTML = `<header class="top"><div><div class="eyebrow">Ajustes y datos</div><h1>Más</h1></div></header>
    <nav class="menu" aria-label="Secciones">
      <a href="#/plans">Planes</a>
      <a href="#/ai"><b>Análisis con IA</b> <span class="muted small">· copiar contexto para ChatGPT</span></a>
      <a href="#/profile">Perfil deportivo</a>
      <a href="#/routines">Rutinas (plantillas)</a>
      <a href="#/exercises">Catálogo de ejercicios</a>
    </nav>
    <h2>Entrenamiento</h2>
    <div class="card"><label class="field" style="margin-top:0"><span>Descanso por defecto (segundos)</span><input class="input" id="defrest" inputmode="numeric" value="${esc(p.default_rest_sec ?? '')}"></label>
      <p class="small muted">El temporizador es opcional: se inicia solo si tocás “Descanso” en un ejercicio.</p>
      <button type="button" class="btn block" data-a="save-rest">Guardar</button></div>
    <h2>Datos</h2>
    <div class="menu">
      <a href="#/plans/import">Importar plan (JSON)</a>
      <a href="#/import">Importar rutinas (formato anterior)</a>
      <a href="#/format">Formato JSON de rutinas</a>
      <button type="button" data-a="download" data-url="/api/export">Backup completo (JSON)</button>
      <button type="button" data-a="download" data-url="/api/export/routines">Exportar rutinas (JSON)</button>
      <button type="button" data-a="copy-week">Copiar semana actual en texto</button>
    </div>
    <div class="row between"><h2>Peso corporal</h2><button type="button" class="btn sm" data-a="bw-add">Registrar</button></div>
    <div>${bws.length ? bws.slice(0, 8).map((b) => `<div class="list-item"><span class="grow">${b.date.split('-').reverse().join('/')}</span><b>${nf(b.weight_kg)} kg</b><button type="button" class="icon-btn" data-a="bw-del" data-id="${b.id}" aria-label="Borrar registro del ${b.date}">✕</button></div>`).join('') : '<div class="empty">Sin registros</div>'}</div>
    <button type="button" class="btn danger block" style="margin-top:24px" data-a="logout">Cerrar sesión</button>
    <p class="small muted center">Gym Fer · datos en SQLite en tu servidor · hora de Argentina.</p>`;
  livePill(active);
}

async function renderExercises() {
  await ensureMeta();
  const list = await loadExercises(true);
  const groups = groupBy(list);
  app.innerHTML = `<div class="top"><a class="icon-btn" href="#/more">${ICON.back}</a><h3>Ejercicios</h3><button class="icon-btn" data-a="ex-new">${ICON.plus}</button></div>
    ${Object.entries(groups).map(([g, xs]) => `<div class="picker-group">${esc(g)}</div><div class="menu">${xs.map((e) => `<button data-a="ex-edit" data-id="${e.id}"><span class="grow">${esc(e.name)}${e.archived ? ' <span class="muted small">(archivado)</span>' : ''}${e.shoulder_caution ? ' <span class="warn small">· hombro</span>' : ''}</span><span class="muted small">${esc(TRACK_LABEL[e.tracking].split(' (')[0])}${e.per_dumbbell ? ' · mancuernas' : ''}</span></button>`).join('')}</div>`).join('')}`;
}

async function renderFormat() {
  const md = await fetch('/formato-rutinas.md').then((r) => r.text());
  app.innerHTML = `<div class="top"><a class="icon-btn" href="#/more">${ICON.back}</a><h3>Formato JSON</h3><span style="width:44px"></span></div>
    <p class="muted">Copiá este texto y pegalo en ChatGPT junto con lo que quieras pedirle. La respuesta en JSON se importa en “Importar rutinas”.</p>
    <button class="btn primary block lg" data-a="copy-format">${ICON.copy} Copiar instrucciones para ChatGPT</button>
    <pre class="out" style="margin-top:14px">${esc(md)}</pre>`;
  S.formatText = md;
}

async function renderImport() {
  app.innerHTML = `<div class="top"><a class="icon-btn" href="#/more">${ICON.back}</a><h3>Importar rutinas</h3><span style="width:44px"></span></div>
    <p class="muted">Pegá el JSON (por ejemplo, el que te generó ChatGPT) o elegí un archivo. Primero se valida y te muestra qué va a crear.</p>
    <textarea class="input" id="json" style="min-height:200px;font-family:ui-monospace,Menlo,monospace;font-size:13px" placeholder='{"format": "gym-fer.routines.v1", "routines": [...]}'></textarea>
    <div class="btn-row"><label class="btn">Elegir archivo<input type="file" id="file" accept=".json,application/json" hidden></label><button class="btn primary" data-a="import-check">Validar</button></div>
    <label class="field"><span>Si ya existe una rutina con el mismo nombre</span><select class="input" id="mode"><option value="create">Crear una nueva (con otro nombre)</option><option value="replace">Reemplazar la plantilla existente</option></select></label>
    <div id="import-out" style="margin-top:14px"></div>
    <a class="btn ghost block" href="#/format">Ver formato JSON</a>`;
  $('#file').onchange = async (e) => { const f = e.target.files[0]; if (f) $('#json').value = await f.text(); };
}

async function importRun(dry) {
  const out = $('#import-out');
  let body;
  try { body = JSON.parse($('#json').value); } catch (e) { out.innerHTML = `<div class="card"><b class="warn">JSON inválido</b><p class="small muted">${esc(e.message)}</p></div>`; return; }
  const mode = $('#mode').value;
  try {
    const r = await POST(`/api/import/routines?mode=${mode}${dry ? '&dry_run=1' : ''}`, body);
    if (dry) {
      out.innerHTML = `<div class="card"><b class="lime">JSON válido</b>
        ${r.summary.routines.map((x) => `<div class="pr-row"><span>${esc(x.name)}${x.exists ? ' <span class="warn small">(ya existe)</span>' : ''}</span><span class="muted">${x.exercises} ej. · ${x.sets} series</span></div>`).join('')}
        ${r.summary.new_exercises ? `<p class="small">Ejercicios nuevos al catálogo: ${r.summary.new_exercises}</p>` : ''}
        ${r.warnings.length ? `<ul class="err-list">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
        <button class="btn primary block lg" style="margin-top:12px" data-a="import-go">Importar</button></div>`;
    } else {
      S.exercises = null;
      toast(`Importadas ${r.routines.length} rutinas`);
      location.hash = '#/routines';
    }
  } catch (e) {
    const errs = (e.data && e.data.errors) || [e.message];
    out.innerHTML = `<div class="card"><b class="warn">No se puede importar</b><ul class="err-list">${errs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
  }
}

// ---------- Eventos delegados ----------
const actions = {
  'close-sheet': () => closeSheet(),
  reload: () => location.reload(),
  start: (el) => startWorkout(el.dataset.id ? { routine_id: +el.dataset.id } : {}),
  'start-pw': (el) => startWorkout({ plan_workout_id: +el.dataset.id }),
  'bw-add': () => bodyWeightSheet(),
  'bw-del': async (el) => { await DEL(`/api/bodyweights/${el.dataset.id}`); route(); },
  'routine-new': () => routineNew(),
  'routine-menu': (el) => routineMenu(+el.dataset.id),
  'rx-add': () => pickExercise((id) => {
    const ex = S.exercises.find((e) => e.id === id);
    S.routine.exercises.push({ exercise_id: id, name: ex.name, muscle_group: ex.muscle_group, tracking: ex.tracking, shoulder_caution: ex.shoulder_caution, per_dumbbell: ex.per_dumbbell, rest_sec: null, notes: null,
      sets: [{ kind: 'warmup', weight: null, reps: null, duration_sec: null }, { kind: 'working', weight: null, reps: null, duration_sec: null }, { kind: 'working', weight: null, reps: null, duration_sec: null }] });
    drawRoutine(); routineSaveSoon();
    setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 50);
  }),
  'rx-menu': (el) => {
    const i = +el.dataset.i, xs = S.routine.exercises, e = xs[i];
    const mv = (d) => { const j = i + d; if (j < 0 || j >= xs.length) return; [xs[i], xs[j]] = [xs[j], xs[i]]; drawRoutine(); routineSaveSoon(); };
    menu([
      { label: 'Mover arriba', run: () => mv(-1) },
      { label: 'Mover abajo', run: () => mv(1) },
      { label: e.per_dumbbell ? 'Peso total (no por mancuerna)' : 'Peso por mancuerna', run: () => { e.per_dumbbell = e.per_dumbbell ? 0 : 1; drawRoutine(); routineSaveSoon(); } },
      { label: e.notes ? 'Editar nota' : 'Agregar nota', run: () => textSheet('Nota', e.notes || '', (v) => { e.notes = v || null; drawRoutine(); routineSaveSoon(); }) },
      { label: 'Quitar ejercicio', danger: true, run: () => { xs.splice(i, 1); drawRoutine(); routineSaveSoon(); } },
    ]);
  },
  'rs-add': (el) => {
    const sets = S.routine.exercises[+el.dataset.i].sets;
    const last = sets[sets.length - 1];
    sets.push(last ? { ...last, kind: 'working' } : { kind: 'working', weight: null, reps: null, duration_sec: null });
    drawRoutine(); routineSaveSoon();
  },
  'rs-del': (el) => { S.routine.exercises[+el.dataset.i].sets.splice(+el.dataset.si, 1); drawRoutine(); routineSaveSoon(); },
  'rs-kind': (el) => { const s = S.routine.exercises[+el.dataset.i].sets[+el.dataset.si]; s.kind = s.kind === 'warmup' ? 'working' : 'warmup'; drawRoutine(); routineSaveSoon(); },

  'rest-add': (el) => Rest.add(+el.dataset.d),
  'rest-stop': () => Rest.stop(),
  'copy-workout': async (el) => { const { text } = await GET(`/api/workouts/${el.dataset.id}/text`); shareOrCopy(text, 'Entrenamiento'); },
  'copy-week': async () => { const { text } = await GET(`/api/export/week-text?date=${todayStr()}`); shareOrCopy(text, 'Semana'); },
  'copy-format': () => copyText(S.formatText || ''),
  'open-w': (el) => (location.hash = `#/history/${el.dataset.id}`),
  month: (el) => {
    const [y, m] = S.historyMonth.split('-').map(Number);
    const d = new Date(y, m - 1 + +el.dataset.d, 1);
    S.historyMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    route();
  },
  'detail-menu': (el) => {
    const id = el.dataset.id;
    menu([
      { label: 'Editar entrenamiento', run: () => (location.hash = `#/edit/${id}`) },
      { label: 'Copiar en texto', run: async () => copyText((await GET(`/api/workouts/${id}/text`)).text) },
      { label: 'Eliminar entrenamiento', danger: true, run: () => confirmSheet('¿Eliminar este entrenamiento del historial? No se puede deshacer. Si era de un plan, vuelve a quedar pendiente.', 'Eliminar', async () => { await DEL(`/api/workouts/${id}`); toast('Eliminado'); location.hash = '#/history'; }) },
    ]);
  },
  go: (el) => (location.hash = el.dataset.to),
  download: (el) => { const a = document.createElement('a'); a.href = el.dataset.url; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); },
  'save-rest': async () => {
    try { S.profile = await PUT('/api/profile', { default_rest_sec: $('#defrest').value }); toast('Guardado'); } catch (e) { toast(e.message, true); }
  },
  logout: async () => { await POST('/api/logout'); renderLogin(); },
  'ex-new': () => exerciseForm(null, '', () => renderExercises()),
  'ex-edit': (el) => exerciseForm(S.exercises.find((e) => e.id === +el.dataset.id), '', () => renderExercises()),
  'import-check': () => importRun(true),
  'import-go': () => importRun(false),
};

function shareOrCopy(text, title) {
  const sheet = openSheet(`<h2>${esc(title)} en texto</h2><pre class="out">${esc(text)}</pre>
    <button class="btn primary block lg" id="cp">${ICON.copy} Copiar</button>
    ${navigator.share ? '<button class="btn block" style="margin-top:10px" id="sh">Compartir…</button>' : ''}`);
  $('#cp', sheet).onclick = () => { copyText(text); closeSheet(); };
  if ($('#sh', sheet)) $('#sh', sheet).onclick = () => shareText(text, title);
}

const parseNum = (v) => {
  const t = String(v).trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-a]');
  if (!el) return;
  const fn = actions[el.dataset.a];
  if (!fn) return;
  ev.preventDefault();
  Promise.resolve(fn(el, ev)).catch((e) => { if (e.message !== 'No autenticado') toast(e.message, true); });
});

// Todos los formularios se manejan con JS: un Enter nunca recarga la página.
document.addEventListener('submit', (ev) => ev.preventDefault());

// Escalas 0-10: tocar selecciona, tocar de nuevo deja sin registrar.
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-scale] button');
  if (!b) return;
  const box = b.parentElement;
  const n = b.dataset.n;
  box.dataset.val = box.dataset.val === n ? '' : n;
  $$('button', box).forEach((x) => x.classList.toggle('on', x.dataset.n === box.dataset.val));
});

document.addEventListener('input', (ev) => {
  const el = ev.target;
  // Editor de rutina.
  if (S.routine && location.hash.startsWith('#/routine/')) {
    if (el.dataset.r) {
      S.routine[el.dataset.r] = el.dataset.r === 'weekday' ? (el.value === '' ? null : +el.value) : el.value;
      routineSaveSoon();
    } else if (el.dataset.rs) {
      const s = S.routine.exercises[+el.dataset.i].sets[+el.dataset.si];
      const v = parseNum(el.value);
      s[el.dataset.rs] = el.dataset.rs === 'weight' ? v : v == null ? null : Math.round(v);
      routineSaveSoon();
    } else if (el.dataset.rxF) {
      S.routine.exercises[+el.dataset.i][el.dataset.rxF] = parseNum(el.value);
      routineSaveSoon();
    }
  }
});
document.addEventListener('change', (ev) => {
  if (ev.target.matches('select[data-r]')) ev.target.dispatchEvent(new Event('input', { bubbles: true }));
});
// Enter en un input numérico: pasa al siguiente.
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' || !ev.target.matches('.num')) return;
  ev.preventDefault();
  const all = $$('.num', app);
  const i = all.indexOf(ev.target);
  if (all[i + 1]) all[i + 1].focus();
  else ev.target.blur();
});

// ---------- Arranque ----------
document.addEventListener('DOMContentLoaded', async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  try {
    const me = await GET('/api/me');
    if (!me.authed) return renderLogin();
    $('#nav').classList.remove('hidden');
    document.body.classList.remove('no-nav');
    Q.flush();
    Rest.tick();
    // Si hay un entrenamiento en curso y abrís la app, te lleva directo.
    if (!location.hash || location.hash === '#/') {
      const active = await GET('/api/workouts/active');
      if (active) { location.hash = '#/workout'; return; }
    }
    route();
  } catch (e) {
    if (e.message !== 'No autenticado') app.innerHTML = `<div class="empty" role="alert"><p>Sin conexión con el servidor.</p><button type="button" class="btn primary" data-a="reload">Reintentar</button></div>`;
  }
});
