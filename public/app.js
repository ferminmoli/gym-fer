'use strict';
/* Gym Fer · SPA vanilla. Router por hash, render por vista, guardado automático. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = $('#app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const WD_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const TRACK_LABEL = { weight: 'Peso externo', bodyweight: 'Peso corporal (+ lastre)', assisted: 'Asistida (kg de asistencia)', time: 'Por tiempo', reps: 'Solo repeticiones' };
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

function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast show${err ? ' err' : ''}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.className = 'toast'), 2200);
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
  root.innerHTML = `<div class="backdrop" data-a="close-sheet"></div><div class="sheet" role="dialog"><div class="grab"></div>${html}</div>`;
  root._onClose = onClose;
  return $('.sheet', root);
}
function closeSheet() {
  const root = $('#sheet-root');
  if (root.innerHTML && root._onClose) root._onClose();
  root._onClose = null;
  root.innerHTML = '';
}
function menu(items) {
  const sheet = openSheet(`<div class="menu">${items.map((it, i) => `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${esc(it.label)}</button>`).join('')}</div>
    <button class="btn block" style="margin-top:10px" data-a="close-sheet">Cancelar</button>`);
  $$('.menu button', sheet).forEach((b) => b.addEventListener('click', () => { closeSheet(); items[+b.dataset.i].run(); }));
}
function confirmSheet(text, okLabel, fn, danger = true) {
  const sheet = openSheet(`<h2>${esc(text)}</h2><button class="btn block lg ${danger ? 'danger' : 'primary'}" id="ok">${esc(okLabel)}</button>
    <button class="btn block" style="margin-top:10px" data-a="close-sheet">Cancelar</button>`);
  $('#ok', sheet).onclick = () => { closeSheet(); fn(); };
}

// Selector de ejercicios con búsqueda y alta rápida.
async function pickExercise(onPick) {
  await ensureMeta();
  const list = (await loadExercises()).filter((e) => !e.archived);
  const sheet = openSheet(`<h2>Agregar ejercicio</h2><input class="input" id="q" placeholder="Buscar…" autocomplete="off" /><div id="pl"></div>`);
  const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const draw = () => {
    const q = norm($('#q', sheet).value.trim());
    const items = list.filter((e) => !q || norm(e.name).includes(q) || norm(e.muscle_group).includes(q));
    const groups = groupBy(items);
    $('#pl', sheet).innerHTML =
      Object.entries(groups).map(([g, xs]) => `<div class="picker-group">${esc(g)}</div><div class="menu">${xs.map((e) =>
        `<button data-id="${e.id}"><span class="grow">${esc(e.name)}${e.shoulder_caution ? ' <span class="warn small">· hombro</span>' : ''}</span><span class="muted small">${e.per_dumbbell ? 'mancuernas' : e.tracking !== 'weight' ? esc(TRACK_LABEL[e.tracking].split(' (')[0]) : ''}</span></button>`).join('')}</div>`).join('') +
      `<button class="btn block ghost" style="margin-top:14px" id="newex">+ Crear ejercicio${q ? ` “${esc($('#q', sheet).value.trim())}”` : ''}</button>`;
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
    <button class="btn primary block lg" style="margin-top:16px" id="save">Guardar</button>
    ${ex ? `<button class="btn danger block" style="margin-top:10px" id="del">${ex.uses ? 'Archivar' : 'Eliminar'}</button>` : ''}`);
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
          if (e.status === 404 || e.status === 400) { delete this.pending[id]; if (e.status === 400) toast(e.message, true); }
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
      <div class="row"><button class="icon-btn" data-a="rest-add" data-d="-15">−15</button><button class="icon-btn" data-a="rest-add" data-d="15">+15</button>
      <button class="btn sm primary" data-a="rest-stop">${left > 0 ? 'Saltar' : 'Listo'}</button></div></div>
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

async function route() {
  closeSheet();
  S.charts.forEach((c) => c.destroy());
  S.charts = [];
  if (S.wkMode === 'live') keepAwake(false);
  S.wkMode = null;
  const h = location.hash || '#/';
  const tab = h.startsWith('#/routine') ? 'routines' : h.startsWith('#/history') || h.startsWith('#/edit') ? 'history' : h.startsWith('#/stats') ? 'stats' : /^#\/(more|exercises|format|import)/.test(h) ? 'more' : 'home';
  $$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  const noNav = h === '#/workout' || h.startsWith('#/edit/');
  document.body.classList.toggle('no-nav', noNav);
  $('#nav').classList.toggle('hidden', noNav);
  $('.live-pill') && $('.live-pill').remove();
  document.body.classList.remove('has-pill');
  app.innerHTML = '<div class="spinner"></div>';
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
      app.innerHTML = `<div class="empty"><p>No se pudo cargar.</p><p class="small">${esc(e.message)}</p><button class="btn primary" data-a="reload">Reintentar</button></div>`;
    }
  }
}
window.addEventListener('hashchange', route);

function livePill(active) {
  if (!active || location.hash === '#/workout') return;
  const el = document.createElement('a');
  el.className = 'live-pill';
  el.href = '#/workout';
  el.innerHTML = `<span class="row"><span class="dot"></span> ${esc(active.name)}</span><span class="row"><span data-clock="${active.started_at}">${clock((Date.now() - new Date(active.started_at)) / 1000)}</span> ›</span>`;
  document.body.appendChild(el);
  document.body.classList.add('has-pill');
}

// ---------- Login ----------
function renderLogin() {
  $('#nav').classList.add('hidden');
  document.body.classList.add('no-nav');
  app.innerHTML = `<form class="login" id="lf">
    <img src="/icons/icon-192.png" class="logo" alt="" />
    <h1>Gym Fer</h1><p class="muted">Ingresá tu contraseña para entrenar.</p>
    <input class="input" type="password" id="pw" autocomplete="current-password" placeholder="Contraseña" style="margin-top:16px" />
    <button class="btn primary block lg" style="margin-top:12px">Entrar</button></form>`;
  $('#lf').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await POST('/api/login', { password: $('#pw').value });
      route();
    } catch (err) { toast(err.message, true); }
  };
}

// ---------- Inicio ----------
async function renderHome() {
  const d = await GET('/api/home');
  S.profile = d.profile;
  const now = new Date();
  const hour = now.getHours();
  const greet = hour < 12 ? 'Buen día' : hour < 20 ? 'Buenas tardes' : 'Buenas noches';
  const w = d.week;
  const todayIdx = (now.getDay() + 6) % 7;
  const sug = d.suggested;
  const bw = d.body_weight;
  const diff = bw && d.body_weight_prev ? bw.weight_kg - d.body_weight_prev.weight_kg : null;

  let hero;
  if (d.active) {
    const m = d.active.metrics;
    hero = `<div class="hero"><div class="eyebrow lime">En curso</div><h2>${esc(d.active.name)}</h2>
      <div class="muted"><span data-clock="${d.active.started_at}"></span> · ${m.sets_done}/${m.sets_total} series</div>
      <div class="progress"><i style="width:${Math.round(m.progress * 100)}%"></i></div>
      <a class="btn primary block lg" style="margin-top:16px" href="#/workout">Continuar entrenamiento</a></div>`;
  } else if (sug) {
    const main = sug.exercises.slice(0, 6).map((e) => `<span class="chip">${esc(e.name)}</span>`).join('');
    hero = `<div class="hero"><div class="eyebrow lime">Entrenamiento del día · ${esc(d.suggested_reason || '')}</div><h2>${esc(sug.name)}</h2>
      <div class="muted small">${sug.exercises.length} ejercicios${sug.last_done ? ` · última vez ${dShort(sug.last_done)}` : ''}</div>
      <div class="chips">${main}${sug.exercises.length > 6 ? `<span class="chip">+${sug.exercises.length - 6}</span>` : ''}</div>
      <button class="btn primary block lg" style="margin-top:16px" data-a="start" data-id="${sug.id}">Comenzar entrenamiento</button>
      <div class="btn-row"><a class="btn sm" href="#/routines">Otra rutina</a><button class="btn sm" data-a="start" data-id="">Libre</button></div></div>`;
  } else {
    hero = `<div class="hero"><h2>Sin rutinas</h2><p class="muted">Creá una rutina o importala desde JSON.</p><a class="btn primary block" href="#/routines">Ir a rutinas</a></div>`;
  }

  app.innerHTML = `<div class="top"><div><div class="eyebrow">${esc(dLong(now.toISOString()))}</div><h1>${greet}, ${esc(d.profile.name)}</h1></div></div>
    ${hero}
    <h2>Esta semana</h2>
    <div class="card"><div class="row between"><div><b style="font-size:28px">${w.workouts}</b><span class="muted"> / ${w.target} entrenamientos</span></div>
      <span class="chip ${w.workouts >= w.target ? 'lime' : ''}">${w.workouts >= w.target ? 'Objetivo cumplido' : `Faltan ${w.target - w.workouts}`}</span></div>
      <div class="week-dots">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((l, i) => `<div class="${w.days[i] ? 'on' : ''} ${i === todayIdx ? 'today' : ''}"><i></i>${l}</div>`).join('')}</div></div>
    <div class="stats" style="margin-top:10px">
      <div class="stat"><b>${statKg(w.volume)}</b><span>Volumen</span></div>
      <div class="stat"><b>${w.working_sets}</b><span>Series efectivas</span></div>
      <div class="stat"><b>${w.minutes ? `${w.minutes}′` : '—'}</b><span>Tiempo</span></div></div>
    <h2>Peso corporal</h2>
    <div class="card row between"><div><b style="font-size:28px">${bw ? nf(bw.weight_kg) : '—'}</b> <span class="muted">kg</span>
      <div class="small muted">${bw ? `Registrado ${dShort(bw.date + 'T12:00:00')}` : 'Sin registros'}${diff != null ? ` · ${diff > 0 ? '+' : ''}${nf(diff)} kg` : ''}</div></div>
      <button class="btn sm" data-a="bw-add">Registrar</button></div>
    <div class="row between"><h2>Últimos entrenamientos</h2><a href="#/history" class="small">Ver todo</a></div>
    ${d.recent.length ? `<div>${d.recent.map(workoutListItem).join('')}</div>` : '<div class="empty">Todavía no hay entrenamientos.</div>'}`;
  if (!d.active) $$('[data-clock]', app).forEach((x) => x.removeAttribute('data-clock'));
  livePill(d.active);
}

function workoutListItem(w) {
  const d = new Date(w.started_at);
  const m = w.metrics;
  const bits = [m.exercises + ' ejercicios'];
  if (m.sets_total) bits.push(`${m.working_done} series`);
  if (m.volume) bits.push(bigKg(m.volume));
  if (m.duration_sec) bits.push(dur(m.duration_sec));
  return `<a class="list-item" href="#/history/${w.id}"><div class="badge-date"><span>${WD_SHORT[d.getDay()]}</span><b>${d.getDate()}</b></div>
    <div class="grow"><h3>${esc(w.name)}${w.status === 'active' ? ' <span class="chip lime">en curso</span>' : ''}</h3><div class="small muted">${esc(bits.join(' · '))}</div></div><span class="muted">›</span></a>`;
}

async function startWorkout(routineId) {
  try {
    await POST('/api/workouts', routineId ? { routine_id: routineId } : {});
    location.hash = '#/workout';
  } catch (e) {
    if (e.status === 409) {
      confirmSheet('Ya tenés un entrenamiento en curso', 'Continuarlo', () => (location.hash = '#/workout'), false);
    } else toast(e.message, true);
  }
}

function bodyWeightSheet(after) {
  const sheet = openSheet(`<h2>Peso corporal</h2>
    <label class="field"><span>Fecha</span><input class="input" type="date" id="d" value="${todayStr()}" /></label>
    <label class="field"><span>Peso (kg)</span><input class="input" id="w" inputmode="decimal" placeholder="72,0" /></label>
    <button class="btn primary block lg" style="margin-top:16px" id="ok">Guardar</button>`);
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
    { label: 'Comenzar', run: () => startWorkout(id) },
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

// ---------- Entrenamiento (activo o edición) ----------
async function renderWorkout(id, mode) {
  await ensureMeta();
  S.profile = await GET('/api/profile');
  await Q.flush();
  const w = mode === 'live' ? await GET('/api/workouts/active') : await GET(`/api/workouts/${id}`);
  if (!w) {
    app.innerHTML = `<div class="empty"><h2>No hay entrenamiento en curso</h2><p>Elegí una rutina para empezar.</p>
      <a class="btn primary" href="#/">Ir al inicio</a></div>`;
    document.body.classList.remove('no-nav');
    $('#nav').classList.remove('hidden');
    return;
  }
  if (mode === 'live' && w.status !== 'active') { location.hash = `#/history/${w.id}`; return; }
  S.wk = w;
  S.wkMode = mode;
  applyPendingToState();
  drawWorkout();
  if (mode === 'live') keepAwake(true);
}

// Si hay cambios sin enviar (offline), se reflejan en pantalla.
function applyPendingToState() {
  for (const ex of S.wk.exercises) for (const s of ex.sets) if (Q.pending[s.id]) Object.assign(s, Q.pending[s.id]);
}

function localMetrics() {
  let total = 0, done = 0;
  S.wk.exercises.forEach((e) => e.sets.forEach((s) => { total++; if (s.done) done++; }));
  return { total, done, pct: total ? Math.round((done / total) * 100) : 0 };
}
function updateProgress() {
  const m = localMetrics();
  const bar = $('#wk-progress');
  if (bar) bar.style.width = `${m.pct}%`;
  const t = $('#wk-count');
  if (t) t.textContent = `${m.done}/${m.total} series`;
}

function prevLabel(p, tracking) {
  if (!p) return '';
  if (tracking === 'time') return p.duration_sec != null ? `${p.duration_sec}s` : 's/d';
  if (tracking === 'reps') return p.reps != null ? `${p.reps} reps` : 's/d';
  if (p.weight == null && p.reps == null) return 's/d';
  const w = p.weight == null ? '?' : nf(p.weight);
  return `${tracking === 'bodyweight' && w !== '?' ? '+' : ''}${w}×${p.reps ?? '?'}`;
}

function exerciseCard(e, ei) {
  const cols = setCols(e.tracking);
  const t2 = cols.length === 1 ? 't2' : '';
  const prev = e.previous ? e.previous.sets : [];
  let n = 0;
  const live = S.wkMode === 'live';
  return `<div class="ex" data-we="${e.id}">
    <div class="ex-title"><div class="grow"><h3>${esc(e.name)}</h3>
      <div class="ex-meta">${esc(e.muscle_group)}${e.per_dumbbell && e.tracking === 'weight' ? ' · <b>kg por mancuerna</b>' : ''}${live ? ` · descanso ${e.rest_sec ?? S.profile.default_rest_sec}s` : ''}${e.shoulder_caution ? ' · <span class="warn">cuidado hombro</span>' : ''}</div>
      ${e.previous ? `<div class="ex-meta">Anterior: ${dShort(e.previous.date)}</div>` : ''}</div>
      <button class="icon-btn" data-a="we-menu" data-i="${ei}" aria-label="Opciones">${ICON.more}</button></div>
    ${e.notes ? `<div class="ex-note">${esc(e.notes)}</div>` : ''}
    <div class="sets"><div class="set-h ${t2}"><span>Serie</span><span>Anterior</span>${cols.map((c) => `<span>${c.h}</span>`).join('')}<span>✓</span></div>
    ${e.sets.map((s, si) => {
      const p = prev[si];
      return `<div class="set-r ${t2} ${s.done ? 'done' : ''}" data-set="${s.id}">
        <button class="set-n ${s.kind === 'warmup' ? 'w' : ''}" data-a="set-menu" data-i="${ei}" data-si="${si}">${s.kind === 'warmup' ? 'C' : ++n}</button>
        <button class="prev ${p ? '' : 'none'}" data-a="copy-prev" data-i="${ei}" data-si="${si}">${p ? esc(prevLabel(p, e.tracking)) : '—'}</button>
        ${cols.map((c) => `<input class="num" inputmode="${c.mode}" enterkeyhint="done" data-f="${c.f}" data-i="${ei}" data-si="${si}" value="${s[c.f] != null ? String(s[c.f]).replace('.', ',') : ''}" placeholder="${p && p[c.f] != null ? String(p[c.f]).replace('.', ',') : '—'}">`).join('')}
        <button class="check" data-a="toggle-set" data-i="${ei}" data-si="${si}" aria-label="Completar serie">${ICON.check}</button></div>`;
    }).join('')}</div>
    <button class="add-set" data-a="add-set" data-i="${ei}">+ Agregar serie</button></div>`;
}

function drawWorkout() {
  const w = S.wk;
  const m = localMetrics();
  const live = S.wkMode === 'live';
  const head = live
    ? `<div class="wk-head"><div class="row between">
        <button class="icon-btn" data-a="wk-menu" aria-label="Opciones">${ICON.more}</button>
        <div class="center"><div class="clock" data-clock="${w.started_at}">${clock((Date.now() - new Date(w.started_at)) / 1000)}</div><div class="small muted" id="wk-count">${m.done}/${m.total} series</div></div>
        <button class="btn sm primary" data-a="finish">Finalizar</button></div>
        <div class="row between" style="margin-top:6px"><span class="small muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(w.name)}</span><span class="save-state" id="save-state">${Object.keys(Q.pending).length ? 'Pendiente' : 'Guardado ✓'}</span></div>
        <div class="progress"><i id="wk-progress" style="width:${m.pct}%"></i></div></div>`
    : `<div class="wk-head"><div class="row between"><a class="icon-btn" href="#/history/${w.id}" aria-label="Volver">${ICON.back}</a>
        <div class="center"><div style="font-weight:800">Editar entrenamiento</div><div class="small muted" id="wk-count">${m.done}/${m.total} series</div></div>
        <a class="btn sm primary" href="#/history/${w.id}">Listo</a></div>
        <div class="row between" style="margin-top:6px"><span></span><span class="save-state" id="save-state">Guardado ✓</span></div>
        <div class="progress"><i id="wk-progress" style="width:${m.pct}%"></i></div></div>`;
  const editMeta = live ? '' : `<div class="card" style="margin-bottom:14px">
      <label class="field" style="margin-top:0"><span>Nombre</span><input class="input" data-wf="name" value="${esc(w.name)}"></label>
      <div class="row"><label class="field grow"><span>Fecha y hora</span><input class="input" type="datetime-local" data-wf="started_at" value="${toLocalInput(w.started_at)}"></label>
      <label class="field" style="width:110px"><span>Duración (min)</span><input class="input" inputmode="numeric" data-wf="duration_min" value="${w.duration_sec != null ? Math.round(w.duration_sec / 60) : ''}" placeholder="s/d"></label></div>
      ${feedbackFields(w)}
      <button class="btn primary block" style="margin-top:14px" data-a="save-meta">Guardar datos del entrenamiento</button></div>`;
  app.innerHTML = `${head}${editMeta}
    ${w.exercises.map(exerciseCard).join('') || '<div class="empty">Agregá un ejercicio para empezar.</div>'}
    <button class="btn block lg" data-a="add-ex">+ Agregar ejercicio</button>
    ${live ? `<button class="btn block primary lg" style="margin-top:12px" data-a="finish">Finalizar entrenamiento</button>` : ''}`;
}

const toLocalInput = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function scaleHtml(name, val, from = 0, pain = false) {
  const nums = Array.from({ length: 11 - from }, (_, i) => i + from);
  return `<div class="scale ${from ? 'from1' : ''} ${pain ? 'pain' : ''}" data-scale="${name}" data-val="${val ?? ''}">${nums.map((n) => `<button type="button" class="${val === n ? 'on' : ''}" data-n="${n}">${n}</button>`).join('')}</div>`;
}
function feedbackFields(w) {
  return `<label class="field"><span>Energía (1 = nada, 10 = a full)</span></label>${scaleHtml('energy', w.energy, 1)}
    <label class="field"><span>Fatiga (1 = fresco, 10 = destruido)</span></label>${scaleHtml('fatigue', w.fatigue, 1)}
    <label class="field"><span>Molestia de hombro derecho (0 = nada, 10 = máxima)</span></label>${scaleHtml('shoulder_pain', w.shoulder_pain, 0, true)}
    <label class="field"><span>Otras molestias</span><input class="input" data-fb="discomfort" value="${esc(w.discomfort || '')}" placeholder="Ej.: rodilla, codo…"></label>
    <label class="field"><span>Notas</span><textarea class="input" data-fb="notes" placeholder="Cómo te sentiste, ajustes para la próxima…">${esc(w.notes || '')}</textarea></label>
    <p class="small muted">Tocá de nuevo un número para dejarlo sin registrar.</p>`;
}
function readFeedback(root) {
  const out = {};
  $$('[data-scale]', root).forEach((el) => (out[el.dataset.scale] = el.dataset.val === '' ? null : +el.dataset.val));
  $$('[data-fb]', root).forEach((el) => (out[el.dataset.fb] = el.value));
  return out;
}

async function reloadWorkout(fresh) {
  S.wk = fresh || (await GET(`/api/workouts/${S.wk.id}`));
  applyPendingToState();
  const y = window.scrollY;
  drawWorkout();
  window.scrollTo(0, y);
}

function weMenu(ei) {
  const e = S.wk.exercises[ei];
  const ids = S.wk.exercises.map((x) => x.id);
  const move = async (d) => {
    const j = ei + d;
    if (j < 0 || j >= ids.length) return;
    [ids[ei], ids[j]] = [ids[j], ids[ei]];
    await Q.flush();
    reloadWorkout(await POST(`/api/workouts/${S.wk.id}/exercises/order`, { ids }));
  };
  const items = [
    { label: 'Mover arriba', run: () => move(-1) },
    { label: 'Mover abajo', run: () => move(1) },
    { label: `Descanso: ${e.rest_sec ?? S.profile.default_rest_sec} s`, run: () => numberSheet('Descanso (segundos)', e.rest_sec ?? S.profile.default_rest_sec, async (v) => reloadWorkout(await PATCH(`/api/workout-exercises/${e.id}`, { rest_sec: v }))) },
    { label: e.per_dumbbell ? 'Peso total (no por mancuerna)' : 'Peso por mancuerna', run: async () => reloadWorkout(await PATCH(`/api/workout-exercises/${e.id}`, { per_dumbbell: !e.per_dumbbell })) },
    { label: e.notes ? 'Editar nota' : 'Agregar nota', run: () => textSheet('Nota del ejercicio', e.notes || '', async (v) => reloadWorkout(await PATCH(`/api/workout-exercises/${e.id}`, { notes: v }))) },
    { label: 'Agregar serie de calentamiento', run: async () => { await Q.flush(); reloadWorkout(await POST(`/api/workout-exercises/${e.id}/sets`, { kind: 'warmup' })); } },
    { label: 'Quitar ejercicio', danger: true, run: () => confirmSheet(`¿Quitar ${e.name} de este entrenamiento?`, 'Quitar', async () => { await Q.flush(); reloadWorkout(await DEL(`/api/workout-exercises/${e.id}`)); }) },
  ];
  if (e.tracking === 'weight' && !e.per_dumbbell) items.splice(3, 1, { label: 'Peso por mancuerna', run: async () => reloadWorkout(await PATCH(`/api/workout-exercises/${e.id}`, { per_dumbbell: true })) });
  menu(items);
}

function setMenu(ei, si) {
  const e = S.wk.exercises[ei];
  const s = e.sets[si];
  menu([
    { label: s.kind === 'warmup' ? 'Marcar como serie efectiva' : 'Marcar como calentamiento', run: () => { s.kind = s.kind === 'warmup' ? 'working' : 'warmup'; Q.add(s.id, { kind: s.kind }, 0); reloadWorkout(S.wk); } },
    { label: 'Eliminar serie', danger: true, run: async () => { delete Q.pending[s.id]; Q.persist(); await Q.flush(); reloadWorkout(await DEL(`/api/sets/${s.id}`)); } },
  ]);
}

function numberSheet(title, val, fn) {
  const sheet = openSheet(`<h2>${esc(title)}</h2><input class="input" id="v" inputmode="numeric" value="${esc(val ?? '')}"><button class="btn primary block lg" style="margin-top:12px" id="ok">Guardar</button>`);
  $('#ok', sheet).onclick = () => { const v = $('#v', sheet).value; closeSheet(); fn(v === '' ? null : +v); };
}
function textSheet(title, val, fn) {
  const sheet = openSheet(`<h2>${esc(title)}</h2><textarea class="input" id="v">${esc(val)}</textarea><button class="btn primary block lg" style="margin-top:12px" id="ok">Guardar</button>`);
  $('#ok', sheet).onclick = () => { const v = $('#v', sheet).value; closeSheet(); fn(v); };
}

function wkMenu() {
  const w = S.wk;
  menu([
    { label: 'Renombrar', run: () => textSheet('Nombre del entrenamiento', w.name, async (v) => { S.wk = await PATCH(`/api/workouts/${w.id}`, { name: v }); reloadWorkout(S.wk); }) },
    { label: 'Copiar en texto', run: async () => { await Q.flush(); copyText((await GET(`/api/workouts/${w.id}/text`)).text); } },
    { label: 'Ir al inicio (sigue en curso)', run: () => (location.hash = '#/') },
    { label: 'Descartar entrenamiento', danger: true, run: () => confirmSheet('¿Descartar este entrenamiento? Se borra todo lo registrado hoy.', 'Descartar', async () => { Q.pending = {}; Q.persist(); Rest.stop(); await DEL(`/api/workouts/${w.id}`); toast('Entrenamiento descartado'); location.hash = '#/'; }) },
  ]);
}

function finishSheet() {
  const m = localMetrics();
  const sheet = openSheet(`<h2>Finalizar entrenamiento</h2>
    ${m.done < m.total ? `<p class="warn small">Quedan ${m.total - m.done} series sin marcar. Se guardan como no completadas.</p>` : '<p class="lime small">Todas las series completadas. ¡Bien ahí!</p>'}
    ${feedbackFields(S.wk)}
    <button class="btn primary block lg" style="margin-top:16px" id="ok">Guardar y finalizar</button>
    <button class="btn block" style="margin-top:10px" data-a="close-sheet">Seguir entrenando</button>`);
  $('#ok', sheet).onclick = async () => {
    try {
      await Q.flush();
      if (Object.keys(Q.pending).length) return toast('Hay cambios sin guardar. Revisá la conexión.', true);
      const done = await POST(`/api/workouts/${S.wk.id}/finish`, readFeedback(sheet));
      sessionStorage.setItem(`prs.${done.id}`, JSON.stringify(done.prs || []));
      Rest.stop();
      closeSheet();
      location.hash = `#/summary/${done.id}`;
    } catch (e) { toast(e.message, true); }
  };
}

// ---------- Resumen ----------
async function renderSummary(id) {
  const w = await GET(`/api/workouts/${id}`);
  const m = w.metrics;
  const prs = JSON.parse(sessionStorage.getItem(`prs.${id}`) || '[]');
  app.innerHTML = `<div class="hero center" style="margin-top:20px"><div style="font-size:54px">💪</div><div class="eyebrow lime">Entrenamiento completado</div><h2>${esc(w.name)}</h2><div class="muted">${esc(dLong(w.started_at))}</div></div>
    <div class="stats" style="margin-top:12px">
      <div class="stat"><b>${dur(m.duration_sec)}</b><span>Duración</span></div>
      <div class="stat"><b>${statKg(m.volume)}</b><span>Volumen</span></div>
      <div class="stat"><b>${m.working_done}/${m.working_total}</b><span>Efectivas</span></div></div>
    ${prs.length ? `<h2>🏆 Récords nuevos</h2><div class="card">${prs.map((p) => `<div class="pr-row"><span>${esc(p.name)}<div class="small muted">${esc(p.type)}</div></span><b class="lime">${nf(p.value)} kg <span class="small muted">(antes ${nf(p.previous)})</span></b></div>`).join('')}</div>` : ''}
    <h2>Ejercicios</h2>${detailExercises(w)}
    <button class="btn primary block lg" style="margin-top:16px" data-a="copy-workout" data-id="${w.id}">${ICON.copy} Copiar para ChatGPT</button>
    <div class="btn-row"><a class="btn" href="#/history/${w.id}">Ver detalle</a><a class="btn" href="#/">Inicio</a></div>`;
}

function setText(s, e) {
  if (e.tracking === 'time') return s.duration_sec != null ? `${s.duration_sec} s` : 's/d';
  if (e.tracking === 'reps') return s.reps != null ? `${s.reps} reps` : 's/d';
  if (s.weight == null && s.reps == null) return 's/d';
  const w = s.weight == null ? 's/d' : e.tracking === 'assisted' ? `asist. ${nf(s.weight)} kg` : e.tracking === 'bodyweight' ? (s.weight ? `PC +${nf(s.weight)} kg` : 'PC') : `${nf(s.weight)} kg`;
  return `${w} × ${s.reps ?? 's/d'}`;
}
function detailExercises(w) {
  return w.exercises.map((e) => {
    let n = 0;
    return `<div class="card"><div class="row between"><h3>${esc(e.name)}</h3><span class="small muted">${esc(e.muscle_group)}</span></div>
      ${e.per_dumbbell && e.tracking === 'weight' ? '<div class="small muted">Peso por mancuerna</div>' : ''}
      ${e.notes ? `<div class="ex-note" style="margin:8px 0 0">${esc(e.notes)}</div>` : ''}
      <div style="margin-top:8px">${e.sets.length ? e.sets.map((s) => `<div class="detail-set"><span class="${s.kind === 'warmup' ? 'tag-w' : 'muted'}">${s.kind === 'warmup' ? 'Calentamiento' : `Serie ${++n}`}</span><span>${esc(setText(s, e))}${s.done ? '' : ' <span class="muted small">(no hecha)</span>'}</span></div>`).join('') : '<div class="small muted">Sin series registradas</div>'}</div></div>`;
  }).join('');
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
    <div class="card"><div class="row between" style="margin-bottom:10px"><button class="icon-btn" data-a="month" data-d="-1">‹</button>
      <h3 style="text-transform:capitalize">${MONTHS[mo - 1]} ${y}</h3><button class="icon-btn" data-a="month" data-d="1">›</button></div>
      <div class="cal">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => `<div class="h">${d}</div>`).join('')}${cells.join('')}</div></div>
    <div class="stats" style="margin-top:10px"><div class="stat"><b>${done.length}</b><span>Entrenamientos</span></div>
      <div class="stat"><b>${statKg(vol)}</b><span>Volumen</span></div>
      <div class="stat"><b>${done.reduce((a, w) => a + w.metrics.working_done, 0)}</b><span>Series efectivas</span></div></div>
    <h2>Entrenamientos</h2>
    ${list.length ? `<div>${list.map(workoutListItem).join('')}</div>` : '<div class="empty">Sin entrenamientos este mes.</div>'}
    <button class="btn block" style="margin-top:14px" data-a="copy-week">${ICON.copy} Copiar semana actual en texto</button>`;
  livePill(active);
}

async function renderDetail(id) {
  const w = await GET(`/api/workouts/${id}`);
  const m = w.metrics;
  const scale = (v) => (v == null ? 's/d' : `${v}/10`);
  app.innerHTML = `<div class="top"><a class="icon-btn" href="#/history">${ICON.back}</a>
      <button class="icon-btn" data-a="detail-menu" data-id="${w.id}">${ICON.more}</button></div>
    <div class="eyebrow">${esc(dLong(w.started_at))} · ${new Date(w.started_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}</div>
    <h1>${esc(w.name)}</h1>
    ${w.status === 'active' ? '<a class="btn primary block" style="margin-top:12px" href="#/workout">Continuar entrenamiento</a>' : ''}
    <div class="stats" style="margin-top:14px">
      <div class="stat"><b>${dur(m.duration_sec)}</b><span>Duración</span></div>
      <div class="stat"><b>${statKg(m.volume)}</b><span>Volumen</span></div>
      <div class="stat"><b>${m.sets_done}/${m.sets_total}</b><span>Series hechas</span></div></div>
    <div class="card" style="margin-top:12px"><div class="row between"><span class="muted">Energía</span><b>${scale(w.energy)}</b></div>
      <div class="row between" style="margin-top:6px"><span class="muted">Fatiga</span><b>${scale(w.fatigue)}</b></div>
      <div class="row between" style="margin-top:6px"><span class="muted">Molestia hombro</span><b class="${w.shoulder_pain >= 5 ? 'warn' : ''}">${scale(w.shoulder_pain)}</b></div>
      ${w.discomfort ? `<div style="margin-top:10px"><span class="muted small">Molestias</span><div>${esc(w.discomfort)}</div></div>` : ''}
      ${w.notes ? `<div style="margin-top:10px"><span class="muted small">Notas</span><div style="white-space:pre-wrap">${esc(w.notes)}</div></div>` : ''}
      ${m.unknown_sets ? `<div class="small muted" style="margin-top:10px">${m.unknown_sets} series sin peso ni reps registrados (s/d).</div>` : ''}</div>
    <h2>Ejercicios</h2>${detailExercises(w) || '<div class="empty">Sin ejercicios</div>'}
    <div class="btn-row"><a class="btn" href="#/edit/${w.id}">Editar</a><button class="btn primary" data-a="copy-workout" data-id="${w.id}">${ICON.copy} Copiar</button></div>`;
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
  const [ov, exs, prs, profile] = await Promise.all([GET('/api/stats/overview?weeks=12'), GET('/api/stats/exercises'), GET('/api/stats/prs'), GET('/api/profile'), loadChart()]);
  S.profile = profile;
  chartDefaults();
  const t = ov.totals;
  const freqAvg = ov.weekly.slice(-4).reduce((a, w) => a + w.workouts, 0) / 4;
  app.innerHTML = `<div class="top"><div><div class="eyebrow">Estadísticas</div><h1>Progreso</h1></div></div>
    <div class="stats"><div class="stat"><b>${t.workouts}</b><span>Entrenamientos</span></div>
      <div class="stat"><b>${nf(freqAvg)}</b><span>Por semana (4 sem)</span></div>
      <div class="stat"><b>${t.avg_minutes != null ? `${t.avg_minutes}′` : '—'}</b><span>Duración media</span></div></div>
    <h2>Evolución por ejercicio</h2>
    <div class="card">${exs.length ? `<select class="input" id="exsel">${exs.map((e) => `<option value="${e.id}">${esc(e.name)} (${e.sessions})</option>`).join('')}</select>
      <div class="chart-box" style="margin-top:12px"><canvas id="c-ex"></canvas></div><div id="ex-prs" style="margin-top:10px"></div>` : '<div class="empty">Todavía no hay series con peso registrado.</div>'}</div>
    <h2>Volumen semanal</h2><div class="card"><div class="chart-box"><canvas id="c-vol"></canvas></div><p class="small muted">Series efectivas completadas. Mancuernas: se suman ambas.</p></div>
    <h2>Frecuencia</h2><div class="card"><div class="chart-box" style="height:180px"><canvas id="c-freq"></canvas></div><p class="small muted">Entrenamientos por semana · objetivo ${S.profile ? S.profile.frequency_per_week : 3}.</p></div>
    <h2>Series por grupo muscular</h2><div class="card">${ov.muscle_sets_4w.length ? `<div class="chart-box" style="height:${Math.max(160, ov.muscle_sets_4w.length * 34)}px"><canvas id="c-mus"></canvas></div>` : '<div class="empty">Sin datos</div>'}<p class="small muted">Series efectivas completadas en las últimas 4 semanas.</p></div>
    <div class="row between"><h2>Peso corporal</h2><button class="btn sm" data-a="bw-add">Registrar</button></div>
    <div class="card">${ov.body_weights.length ? `<div class="chart-box" style="height:180px"><canvas id="c-bw"></canvas></div>` : '<div class="empty">Sin registros</div>'}</div>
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

// ---------- Más ----------
async function renderMore() {
  await ensureMeta();
  const [p, bws] = await Promise.all([GET('/api/profile'), GET('/api/bodyweights')]);
  S.profile = p;
  const f = (k, label, extra = '') => `<label class="field"><span>${label}</span><input class="input" data-p="${k}" value="${esc(p[k] ?? '')}" ${extra}></label>`;
  app.innerHTML = `<div class="top"><div><div class="eyebrow">Ajustes</div><h1>Más</h1></div></div>
    <h2>Entrenamiento</h2>
    <div class="card"><label class="switch"><span>Descanso automático al completar serie</span><input type="checkbox" id="autorest" ${p.auto_rest ? 'checked' : ''}></label>
      ${f('default_rest_sec', 'Descanso por defecto (segundos)', 'inputmode="numeric"')}
      <p class="small muted">Cada ejercicio puede tener su propio descanso (en la rutina o desde ⋯ durante el entrenamiento).</p></div>
    <h2>Datos</h2>
    <div class="menu">
      <button data-a="go" data-to="#/import">Importar rutinas desde JSON</button>
      <button data-a="go" data-to="#/format">Formato JSON para ChatGPT</button>
      <button data-a="download" data-url="/api/export">Exportar todos los datos (JSON)</button>
      <button data-a="download" data-url="/api/export/routines">Exportar rutinas (JSON)</button>
      <button data-a="copy-week">Copiar semana actual en texto</button>
    </div>
    <h2>Catálogo</h2>
    <div class="menu"><button data-a="go" data-to="#/exercises">Ejercicios por grupo muscular</button></div>
    <div class="row between"><h2>Peso corporal</h2><button class="btn sm" data-a="bw-add">Registrar</button></div>
    <div>${bws.length ? bws.slice(0, 8).map((b) => `<div class="list-item"><span class="grow">${b.date.split('-').reverse().join('/')}</span><b>${nf(b.weight_kg)} kg</b><button class="icon-btn" data-a="bw-del" data-id="${b.id}" aria-label="Borrar">✕</button></div>`).join('') : '<div class="empty">Sin registros</div>'}</div>
    <h2>Perfil</h2>
    <div class="card">
      ${f('name', 'Nombre')}
      <div class="row">${f('age', 'Edad', 'inputmode="numeric"').replace('class="field"', 'class="field grow"')}${f('height_cm', 'Altura (cm)', 'inputmode="decimal"').replace('class="field"', 'class="field grow"')}</div>
      ${f('goal', 'Objetivo')}
      <div class="row">${f('frequency_per_week', 'Días por semana', 'inputmode="numeric"').replace('class="field"', 'class="field grow"')}${f('session_minutes', 'Duración (min)').replace('class="field"', 'class="field grow"')}</div>
      ${f('schedule', 'Horario')}
      ${f('complementary', 'Actividad complementaria')}
      ${f('injuries', 'Lesiones')}
      ${f('restrictions', 'Restricciones')}
      <label class="field"><span>Notas</span><textarea class="input" data-p="notes">${esc(p.notes || '')}</textarea></label>
      <button class="btn primary block" style="margin-top:14px" data-a="save-profile">Guardar perfil</button></div>
    <button class="btn danger block" style="margin-top:24px" data-a="logout">Cerrar sesión</button>
    <p class="small muted center">Gym Fer · datos en SQLite en tu servidor.</p>`;
  livePill(await GET('/api/workouts/active'));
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
  start: (el) => startWorkout(el.dataset.id ? +el.dataset.id : null),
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

  'toggle-set': (el) => {
    Rest.unlockAudio();
    const e = S.wk.exercises[+el.dataset.i];
    const s = e.sets[+el.dataset.si];
    // Tomar lo que está escrito (incluye valores sin blur todavía).
    const row = el.closest('.set-r');
    $$('.num', row).forEach((inp) => (s[inp.dataset.f] = parseNum(inp.value)));
    s.done = s.done ? 0 : 1;
    row.classList.toggle('done', !!s.done);
    Q.add(s.id, { done: !!s.done, weight: s.weight, reps: s.reps, duration_sec: s.duration_sec }, 0);
    updateProgress();
    vibrate(15);
    if (s.done && S.wkMode === 'live' && S.profile.auto_rest) {
      Rest.start(e.rest_sec ?? S.profile.default_rest_sec, e.name);
    }
  },
  'copy-prev': (el) => {
    const e = S.wk.exercises[+el.dataset.i];
    const si = +el.dataset.si;
    const p = e.previous && e.previous.sets[si];
    if (!p) return;
    const s = e.sets[si];
    const fields = {};
    ['weight', 'reps', 'duration_sec'].forEach((f) => { if (p[f] != null) { s[f] = p[f]; fields[f] = p[f]; } });
    if (!Object.keys(fields).length) return;
    const row = el.closest('.set-r');
    $$('.num', row).forEach((inp) => (inp.value = s[inp.dataset.f] != null ? String(s[inp.dataset.f]).replace('.', ',') : ''));
    Q.add(s.id, fields, 0);
    vibrate(8);
  },
  'set-menu': (el) => setMenu(+el.dataset.i, +el.dataset.si),
  'add-set': async (el) => { await Q.flush(); reloadWorkout(await POST(`/api/workout-exercises/${S.wk.exercises[+el.dataset.i].id}/sets`)); },
  'we-menu': (el) => weMenu(+el.dataset.i),
  'add-ex': () => pickExercise(async (id) => {
    await Q.flush();
    await reloadWorkout(await POST(`/api/workouts/${S.wk.id}/exercises`, { exercise_id: id }));
    setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 50);
  }),
  'wk-menu': () => wkMenu(),
  finish: () => finishSheet(),
  'save-meta': async () => {
    const body = readFeedback(app);
    $$('[data-wf]', app).forEach((el) => {
      if (el.dataset.wf === 'duration_min') body.duration_sec = el.value === '' ? null : Math.round(parseNum(el.value) * 60);
      else if (el.dataset.wf === 'started_at') body.started_at = el.value ? new Date(el.value).toISOString() : undefined;
      else body[el.dataset.wf] = el.value;
    });
    try { await Q.flush(); S.wk = await PATCH(`/api/workouts/${S.wk.id}`, body); toast('Guardado'); } catch (e) { toast(e.message, true); }
  },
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
      { label: 'Eliminar entrenamiento', danger: true, run: () => confirmSheet('¿Eliminar este entrenamiento del historial? No se puede deshacer.', 'Eliminar', async () => { await DEL(`/api/workouts/${id}`); toast('Eliminado'); location.hash = '#/history'; }) },
    ]);
  },
  go: (el) => (location.hash = el.dataset.to),
  download: (el) => { const a = document.createElement('a'); a.href = el.dataset.url; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); },
  'save-profile': async () => {
    const body = {};
    $$('[data-p]', app).forEach((el) => (body[el.dataset.p] = el.value));
    body.auto_rest = $('#autorest').checked;
    try { S.profile = await PUT('/api/profile', body); toast('Perfil guardado'); } catch (e) { toast(e.message, true); }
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
  // Series del entrenamiento: guardado automático.
  if (el.matches('.num[data-f]') && S.wk) {
    const s = S.wk.exercises[+el.dataset.i].sets[+el.dataset.si];
    const v = parseNum(el.value);
    s[el.dataset.f] = el.dataset.f === 'weight' ? v : v == null ? null : Math.round(v);
    Q.add(s.id, { [el.dataset.f]: s[el.dataset.f] });
    return;
  }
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
(async function boot() {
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
    if (e.message !== 'No autenticado') app.innerHTML = `<div class="empty"><p>Sin conexión con el servidor.</p><button class="btn primary" data-a="reload">Reintentar</button></div>`;
  }
})();
