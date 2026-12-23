'use strict';
/* Gym Fer · Sesión de entrenamiento por excepción.
   Todo arranca con lo planificado. Durante la sesión solo se registra lo que
   cambia: una serie modificada, una omitida, un ejercicio extra. Al finalizar,
   lo que no se omitió queda como realizado. Sin checks por serie. */

const MODE_SHORT = { total: '', per_dumbbell: 'kg por mancuerna', bodyweight: 'peso corporal', assisted: 'asistida', time: 'por tiempo', reps: 'solo reps', band: 'banda elástica', none: 'sin peso' };
const SECTION_LABEL = { warmup: 'Calentamiento', strength: 'Fuerza', accessory: 'Complementarios', extra: 'Extras', core: 'Core', mobility: 'Movilidad', shoulder: 'Hombro' };

// Texto legible de una serie según el modo de carga. null = desconocido (—).
function fmtSet(s, mode, src = s) {
  const w = src.weight, r = src.reps, d = src.duration_sec;
  if (mode === 'time' || (d != null && r == null && (w == null || w === 0))) return d != null ? `${d} s` : '— s';
  let wp = null;
  if (mode === 'total' || mode === 'per_dumbbell') wp = w != null ? `${nf(w)} kg` : '— kg';
  else if (mode === 'assisted') wp = w != null ? `asist. ${nf(w)} kg` : 'asist. —';
  else if (mode === 'bodyweight') wp = w ? `PC +${nf(w)} kg` : null;
  else if (w) wp = `${nf(w)} kg`;
  const rp = r != null ? (wp ? `× ${r}` : `${r} reps`) : wp ? '× —' : null;
  const dp = d != null ? `${d} s` : null;
  return [wp, rp, dp].filter(Boolean).join(' ') || '—';
}
const plannedOf = (s) => ({ weight: s.planned_weight, reps: s.planned_reps, duration_sec: s.planned_duration_sec });
const setLabel = (s, n) => (s.kind === 'warmup' ? 'Calentamiento' : `Serie ${n}`);

// Filas legibles (botones) de las series. Sin inputs.
function setRowsHtml(e, ei, { interactive }) {
  let n = 0;
  return `<ul class="setlist">${e.sets.map((s, si) => {
    const num = s.kind === 'warmup' ? n : ++n;
    const skipped = s.status === 'skipped';
    const cls = `setrow${skipped ? ' skipped' : ''}${s.modified && !skipped ? ' modified' : ''}${s.kind === 'warmup' ? ' warm' : ''}`;
    const extra = s.modified && !skipped ? `<span class="was" aria-label="Planificado">plan ${esc(fmtSet(s, e.weight_mode, plannedOf(s)))}</span>` : '';
    const label = `${setLabel(s, num)}`;
    const val = skipped ? `<s>${esc(fmtSet(s, e.weight_mode))}</s> <span class="tag">no realizada</span>` : esc(fmtSet(s, e.weight_mode));
    const inner = `<span class="lbl">${label}</span><span class="val">${val}${extra}</span>`;
    return `<li>${interactive ? `<button type="button" class="${cls}" data-a="set-open" data-i="${ei}" data-si="${si}" aria-label="${esc(`${e.name}, ${label}: ${skipped ? 'no realizada' : fmtSet(s, e.weight_mode)}. Tocar para editar`)}">${inner}</button>` : `<div class="${cls}">${inner}</div>`}</li>`;
  }).join('')}</ul>`;
}

function exMetaLine(e, { rest = true } = {}) {
  const bits = [esc(e.muscle_group)];
  if (MODE_SHORT[e.weight_mode]) bits.push(`<b>${esc(MODE_SHORT[e.weight_mode])}</b>`);
  if (rest && e.rest_sec != null) bits.push(`Descanso ${e.rest_sec} s`);
  if (e.section && e.section !== 'strength' && e.section !== 'extra') bits.push(esc(SECTION_LABEL[e.section] || e.section));
  if (e.shoulder_caution) bits.push('<span class="warn">cuidado hombro</span>');
  return bits.join(' · ');
}

// ---------- Vista de sesión (en curso o edición del historial) ----------
async function renderWorkout(id, mode) {
  await ensureMeta();
  await Q.flush();
  const w = mode === 'live' ? await GET('/api/workouts/active') : await GET(`/api/workouts/${id}`);
  if (!w) {
    app.innerHTML = `<div class="empty"><h2>No hay entrenamiento en curso</h2><p>Empezá uno desde el inicio.</p><a class="btn primary" href="#/">Ir al inicio</a></div>`;
    document.body.classList.remove('no-nav');
    $('#nav').classList.remove('hidden');
    return;
  }
  if (mode === 'live' && w.status !== 'active') { location.hash = `#/history/${w.id}`; return; }
  S.wk = Notes.seen(w);
  S.wkMode = mode;
  applyPendingToState();
  drawWorkout();
  if (mode === 'live') keepAwake(true);
}

function applyPendingToState() {
  for (const ex of S.wk.exercises) for (const s of ex.sets) if (Q.pending[s.id]) { Object.assign(s, Q.pending[s.id]); recomputeSet(s, ex); }
}

// Estado y "modificada" del lado del cliente (iguales a las reglas del servidor).
function recomputeSet(s, ex) {
  if (S.wk.status === 'done') {
    // En el historial, realizada y omitida son complementarias.
    if ('skipped' in s && Q.pending[s.id] && 'skipped' in Q.pending[s.id]) s.done = s.skipped ? 0 : 1;
    s.status = s.done ? 'done' : 'skipped';
  } else s.status = ex.skipped || s.skipped ? 'skipped' : 'planned';
  s.modified = !!s.has_plan && (s.weight !== s.planned_weight || s.reps !== s.planned_reps || s.duration_sec !== s.planned_duration_sec || (s.planned_kind && s.kind !== s.planned_kind));
}

function liveCounts() {
  let ex = 0, sets = 0, mod = 0, skip = 0;
  S.wk.exercises.forEach((e) => {
    let any = false;
    e.sets.forEach((s) => {
      if (s.status === 'skipped') skip++;
      else { sets++; any = true; if (s.modified) mod++; }
    });
    if (any) ex++;
  });
  return { ex, sets, mod, skip };
}
function countsLine() {
  const c = liveCounts();
  const bits = [`${c.ex} ejercicios`, `${c.sets} series previstas`];
  bits.push(c.mod ? `<b class="accent">${c.mod} ${c.mod === 1 ? 'cambio' : 'cambios'}</b>` : '0 cambios');
  bits.push(c.skip ? `<b class="warn">${c.skip} ${c.skip === 1 ? 'omitida' : 'omitidas'}</b>` : '0 omitidas');
  return bits.join(' · ');
}
function updateCounts() {
  const el = $('#wk-counts');
  if (el) el.innerHTML = countsLine();
}

function exerciseCardHtml(e, ei) {
  const live = S.wkMode === 'live';
  const skippedAll = e.skipped || (e.sets.length && e.sets.every((s) => s.status === 'skipped'));
  const replaced = e.planned_exercise_id && e.planned_exercise_id !== e.exercise_id;
  const tags = [];
  if (e.origin === 'extra') tags.push('<span class="chip lime">extra</span>');
  if (replaced) tags.push(`<span class="chip">reemplaza a ${esc(e.planned_name || '')}</span>`);
  if (skippedAll) tags.push('<span class="chip warn">omitido</span>');
  return `<section class="excard${skippedAll ? ' skipped' : ''}" data-we="${e.id}" aria-label="${esc(e.name)}">
    <header class="exhead"><div class="grow"><h3>${esc(e.name)}</h3><div class="exmeta">${exMetaLine(e)}</div>${tags.length ? `<div class="chips tight">${tags.join('')}</div>` : ''}</div>
      <button type="button" class="icon-btn sm" data-a="we-menu" data-i="${ei}" aria-label="Opciones de ${esc(e.name)}">${ICON.more}</button></header>
    ${e.notes ? `<div class="exnote">${esc(e.notes)}</div>` : ''}
    ${!e.skipped && e.sets.some((s) => s.status !== 'skipped' && s.weight == null && s.reps == null && s.duration_sec == null) ? '<p class="small muted" style="margin:6px 0 0">Sin valores: tocá cada serie para cargar lo que hiciste (si no, queda sin dato).</p>' : ''}
    ${e.sets.length ? setRowsHtml(e, ei, { interactive: true }) : '<p class="small muted">Sin series.</p>'}
    ${live && !skippedAll && e.rest_sec ? `<button type="button" class="restbtn" data-a="rest-start" data-i="${ei}" aria-label="Iniciar descanso de ${e.rest_sec} segundos">⏱ Descanso ${e.rest_sec} s</button>` : ''}
    ${skippedAll ? `<button type="button" class="btn sm ghost" data-a="we-unskip" data-i="${ei}">Deshacer omisión</button>` : ''}
  </section>`;
}

function drawWorkout() {
  const w = S.wk;
  const live = S.wkMode === 'live';
  const planTag = w.plan ? `Semana ${w.plan.week} · Día ${w.plan.day}` : w.routine_id ? 'Rutina' : 'Entrenamiento libre';
  const head = live
    ? `<div class="wk-head" role="banner"><div class="row between">
        <button type="button" class="icon-btn" data-a="wk-menu" aria-label="Opciones del entrenamiento">${ICON.more}</button>
        <div class="center grow" style="min-width:0"><div class="wk-title">${esc(w.name)}</div><div class="small muted">${esc(planTag)}</div></div>
        <div class="clock" data-clock="${w.started_at}" aria-label="Tiempo transcurrido">${clock((Date.now() - new Date(w.started_at)) / 1000)}</div></div>
        <div class="row between" style="margin-top:6px"><span class="small muted" id="wk-counts">${countsLine()}</span><span class="save-state" id="save-state" role="status">${Object.keys(Q.pending).length ? 'Pendiente' : 'Guardado ✓'}</span></div></div>`
    : `<div class="wk-head"><div class="row between"><a class="icon-btn" href="#/history/${w.id}" aria-label="Volver al detalle">${ICON.back}</a>
        <div class="center grow"><div class="wk-title">Editar entrenamiento</div><div class="small muted" id="wk-counts">${countsLine()}</div></div>
        <a class="btn sm primary" href="#/history/${w.id}">Listo</a></div>
        <div class="row between" style="margin-top:6px"><span class="small muted">Tocá una serie para corregirla</span><span class="save-state" id="save-state" role="status">Guardado ✓</span></div></div>`;
  const editMeta = live ? '' : `<div class="card" style="margin-bottom:12px">
      <label class="field" style="margin-top:0"><span>Nombre</span><input class="input" data-wf="name" value="${esc(w.name)}"></label>
      <div class="row"><label class="field grow"><span>Fecha y hora</span><input class="input" type="datetime-local" data-wf="started_at" value="${toLocalInput(w.started_at)}"></label>
      <label class="field" style="width:110px"><span>Duración (min)</span><input class="input" inputmode="numeric" data-wf="duration_min" value="${w.duration_sec != null ? Math.round(w.duration_sec / 60) : ''}" placeholder="s/d"></label></div>
      ${feedbackFields(w)}
      ${notesField(w.id)}
      <button type="button" class="btn primary block" style="margin-top:14px" data-a="save-meta">Guardar datos del entrenamiento</button></div>`;
  app.innerHTML = `${head}${editMeta}
    <div class="exlist">${w.exercises.map(exerciseCardHtml).join('') || '<div class="empty">Agregá un ejercicio para empezar.</div>'}</div>
    <button type="button" class="btn block" data-a="add-ex">${ICON.plus} Agregar ejercicio extra</button>
    ${live ? `<div class="finish-bar">${notesFabHtml(w.id)}<button type="button" class="btn extra-btn" data-a="add-ex" aria-label="Agregar ejercicio extra">${ICON.plus}<span class="wide-only"> Extra</span></button><button type="button" class="btn primary grow" data-a="finish" aria-label="Finalizar entrenamiento">Finalizar<span class="wide-only"> entrenamiento</span></button></div>` : ''}`;
  document.body.classList.toggle('has-finish', live);
}

function redrawCard(ei) {
  const e = S.wk.exercises[ei];
  const el = $(`[data-we="${e.id}"]`);
  if (el) el.outerHTML = exerciseCardHtml(e, ei);
  updateCounts();
}

async function reloadWorkout(fresh) {
  S.wk = Notes.seen(fresh || (await GET(`/api/workouts/${S.wk.id}`)));
  applyPendingToState();
  const y = window.scrollY;
  drawWorkout();
  window.scrollTo(0, y);
}

// ---------- Editor de una serie (hoja) ----------
function stepFor(field, mode) {
  if (field === 'reps') return 1;
  if (field === 'duration_sec') return 5;
  return mode === 'per_dumbbell' ? 1 : 2.5;
}
function fieldsFor(e, s) {
  const mode = e.weight_mode;
  const f = [];
  const weighted = ['total', 'per_dumbbell', 'bodyweight', 'assisted'].includes(mode);
  if (weighted || s.weight != null || s.planned_weight != null) f.push(['weight', mode === 'assisted' ? 'Asistencia (kg)' : mode === 'bodyweight' ? 'Lastre (kg)' : mode === 'per_dumbbell' ? 'Peso por mancuerna (kg)' : 'Peso (kg)']);
  if (mode !== 'time' || s.reps != null) f.push(['reps', 'Repeticiones']);
  if (mode === 'time' || s.duration_sec != null || s.planned_duration_sec != null) f.push(['duration_sec', 'Duración (s)']);
  return f;
}

function openSetSheet(ei, si) {
  const e = S.wk.exercises[ei];
  const s = e.sets[si];
  const n = e.sets.slice(0, si + 1).filter((x) => x.kind !== 'warmup').length;
  const label = setLabel(s, n);
  const live = S.wkMode === 'live';
  const draw = () => {
    const skipped = s.status === 'skipped';
    const fields = fieldsFor(e, s);
    const sheet = openSheet(`<h2>${esc(e.name)}</h2><p class="muted" style="margin-top:-6px">${esc(label)}${s.has_plan ? ` · planificado <b>${esc(fmtSet(s, e.weight_mode, plannedOf(s)))}</b>` : ''}</p>
      ${skipped ? '<p class="warn"><b>No realizada.</b></p>' : ''}
      <form id="setform">
      ${fields.map(([f, l]) => `<div class="stepper"><label for="sf-${f}">${l}</label><div class="row">
        <button type="button" class="icon-btn lg" data-step="${f}" data-d="-1" aria-label="Restar ${l}">−</button>
        <input class="input num-lg" id="sf-${f}" name="${f}" aria-label="${l}" inputmode="${f === 'weight' ? 'decimal' : 'numeric'}" value="${s[f] != null ? String(s[f]).replace('.', ',') : ''}" placeholder="—" autocomplete="off">
        <button type="button" class="icon-btn lg" data-step="${f}" data-d="1" aria-label="Sumar ${l}">+</button></div></div>`).join('')}
      </form>
      <div class="btn-row">
        ${skipped ? '<button type="button" class="btn primary" id="sk-undo">Marcar realizada</button>' : '<button type="button" class="btn" id="sk">No realizada</button>'}
        ${s.has_plan && (s.modified || skipped) ? '<button type="button" class="btn" id="restore">Restaurar plan</button>' : `<button type="button" class="btn" id="kind">${s.kind === 'warmup' ? 'Pasar a efectiva' : 'Pasar a calentamiento'}</button>`}
      </div>
      ${live && S.wk.plan_workout_id && s.has_plan && s.modified && !skipped ? '<button type="button" class="btn block ghost" id="fwd" style="margin-top:8px">Aplicar también a próximos entrenamientos…</button>' : ''}
      ${!s.has_plan || !live ? '<button type="button" class="btn block ghost danger-text" id="del" style="margin-top:8px">Eliminar serie</button>' : ''}
      <button type="button" class="btn primary block lg" style="margin-top:12px" data-a="close-sheet">Listo</button>`, { onClose: () => redrawCard(ei) });
    const save = (fields) => { Object.assign(s, fields); Q.add(s.id, fields); recomputeSet(s, e); };
    $$('input', sheet).forEach((inp) => inp.addEventListener('input', () => {
      const v = parseNum(inp.value);
      save({ [inp.name]: inp.name === 'weight' ? v : v == null ? null : Math.round(v) });
    }));
    $$('[data-step]', sheet).forEach((b) => b.addEventListener('click', () => {
      const f = b.dataset.step;
      const step = stepFor(f, e.weight_mode) * +b.dataset.d;
      const base = s[f] ?? (f === 'weight' ? s.planned_weight : f === 'reps' ? s.planned_reps : s.planned_duration_sec) ?? 0;
      const v = Math.max(0, Math.round((base + step) * 100) / 100);
      $(`#sf-${f}`, sheet).value = String(v).replace('.', ',');
      const wasModified = s.modified;
      save({ [f]: v });
      vibrate(8);
      if (wasModified !== s.modified) draw(); // muestra u oculta "Restaurar plan" y "Aplicar a próximos"
    }));
    const close = () => closeSheet();
    if ($('#sk', sheet)) $('#sk', sheet).onclick = () => {
      save({ skipped: true });
      close();
      toast(`${e.name} · ${label}: no realizada`, { action: 'Deshacer', run: () => { save({ skipped: false }); redrawCard(ei); } });
    };
    if ($('#sk-undo', sheet)) $('#sk-undo', sheet).onclick = () => { save({ skipped: false }); draw(); };
    if ($('#restore', sheet)) $('#restore', sheet).onclick = () => {
      const fields = { weight: s.planned_weight, reps: s.planned_reps, duration_sec: s.planned_duration_sec, kind: s.planned_kind || s.kind, skipped: false };
      Q.pending[s.id] = {};
      Object.assign(s, fields); Q.add(s.id, fields, 0); recomputeSet(s, e);
      draw();
    };
    if ($('#kind', sheet)) $('#kind', sheet).onclick = () => { save({ kind: s.kind === 'warmup' ? 'working' : 'warmup' }); draw(); };
    if ($('#fwd', sheet)) $('#fwd', sheet).onclick = () => applyForwardSheet(ei, si);
    if ($('#del', sheet)) $('#del', sheet).onclick = async () => {
      delete Q.pending[s.id]; Q.persist(); await Q.flush();
      reloadWorkout(await DEL(`/api/sets/${s.id}`));
      closeSheet();
    };
  };
  draw();
}

// "Aplicar a futuros": siempre con previsualización y confirmación explícita.
async function applyForwardSheet(ei, si) {
  const e = S.wk.exercises[ei];
  const s = e.sets[si];
  await Q.flush();
  const [next, all] = await Promise.all([
    POST(`/api/sets/${s.id}/apply-forward`, { scope: 'next', dry_run: true }),
    POST(`/api/sets/${s.id}/apply-forward`, { scope: 'all', dry_run: true }),
  ]);
  const d = all.delta;
  const deltaTxt = [d.weight ? `${d.weight > 0 ? '+' : ''}${nf(d.weight)} kg` : '', d.reps ? `${d.reps > 0 ? '+' : ''}${d.reps} reps` : '', d.duration_sec ? `${d.duration_sec > 0 ? '+' : ''}${d.duration_sec} s` : ''].filter(Boolean).join(', ');
  const list = all.changes.map((c) => `<li>Semana ${c.week} · ${esc(c.name)}: ${esc(fmtSet(c.before, e.weight_mode))} → <b>${esc(fmtSet(c.after, e.weight_mode))}</b></li>`).join('');
  const sheet = openSheet(`<h2>Aplicar a próximos</h2>
    <p>Suma <b>${esc(deltaTxt)}</b> a esta misma serie de ${esc(e.name)} en los próximos entrenamientos equivalentes del plan (mismo día de la rotación). Respeta la progresión planificada: suma, no reemplaza.</p>
    ${all.changes.length ? `<ul class="plain">${list}</ul>` : '<p class="muted">No hay entrenamientos futuros equivalentes con esa serie.</p>'}
    ${next.changes.length ? '<button type="button" class="btn block" id="f-next">Solo al próximo</button>' : ''}
    ${all.changes.length > 1 ? `<button type="button" class="btn primary block" id="f-all" style="margin-top:8px">A los ${all.changes.length} próximos</button>` : ''}
    <button type="button" class="btn block ghost" style="margin-top:8px" data-a="close-sheet">Solo esta sesión</button>`, { onClose: () => redrawCard(ei) });
  const go = async (scope) => {
    const r = await POST(`/api/sets/${s.id}/apply-forward`, { scope, dry_run: false });
    closeSheet();
    toast(`Plan actualizado en ${r.changes.length} ${r.changes.length === 1 ? 'entrenamiento' : 'entrenamientos'}`);
  };
  if ($('#f-next', sheet)) $('#f-next', sheet).onclick = () => go('next');
  if ($('#f-all', sheet)) $('#f-all', sheet).onclick = () => go('all');
}

// ---------- Opciones de un ejercicio ----------
function weMenu(ei) {
  const e = S.wk.exercises[ei];
  const ids = S.wk.exercises.map((x) => x.id);
  const skippedAll = e.skipped || e.sets.every((s) => s.status === 'skipped');
  const replaced = e.planned_exercise_id && e.planned_exercise_id !== e.exercise_id;
  const changed = replaced || skippedAll || e.sets.some((s) => s.modified || s.status === 'skipped' || !s.has_plan);
  const move = async (d) => {
    const j = ei + d;
    if (j < 0 || j >= ids.length) return;
    [ids[ei], ids[j]] = [ids[j], ids[ei]];
    await Q.flush();
    reloadWorkout(await POST(`/api/workouts/${S.wk.id}/exercises/order`, { ids }));
  };
  const planned = e.origin === 'plan' || e.origin === 'routine';
  const items = [
    { label: 'Editar ejercicio', run: () => editExerciseSheet(ei) },
    { label: 'Agregar serie', run: async () => { await Q.flush(); reloadWorkout(await POST(`/api/workout-exercises/${e.id}/sets`, {})); } },
    skippedAll
      ? { label: 'Deshacer omisión', run: () => unskipExercise(ei) }
      : { label: 'Omitir ejercicio completo', run: () => skipExercise(ei) },
    { label: 'Reemplazar ejercicio', run: () => pickExercise(async (id) => { await Q.flush(); reloadWorkout(await POST(`/api/workout-exercises/${e.id}/replace`, { exercise_id: id })); toast('Ejercicio reemplazado'); }, { title: `Reemplazar ${e.name}` }) },
    { label: e.notes ? 'Editar observación' : 'Agregar observación', run: () => textSheet('Observación', e.notes || '', async (v) => reloadWorkout(await PATCH(`/api/workout-exercises/${e.id}`, { notes: v }))) },
    { label: 'Mover arriba', run: () => move(-1) },
    { label: 'Mover abajo', run: () => move(1) },
  ];
  if (planned && changed) items.push({ label: 'Restaurar ejercicio (volver al plan)', run: async () => { Object.keys(Q.pending).forEach((k) => { if (e.sets.some((s) => String(s.id) === k)) delete Q.pending[k]; }); Q.persist(); await Q.flush(); reloadWorkout(await POST(`/api/workout-exercises/${e.id}/restore`)); toast('Ejercicio restaurado'); } });
  if (e.previous) items.push({ label: `Ver la vez anterior (${dShort(e.previous.date)})`, run: () => previousSheet(e) });
  if (!planned) items.push({ label: 'Quitar ejercicio', danger: true, run: () => confirmSheet(`¿Quitar ${e.name}?`, 'Quitar', async () => { await Q.flush(); reloadWorkout(await DEL(`/api/workout-exercises/${e.id}`)); }) });
  menu(items, { title: e.name });
}

async function skipExercise(ei) {
  const e = S.wk.exercises[ei];
  await Q.flush();
  await reloadWorkout(await PATCH(`/api/workout-exercises/${e.id}`, { skipped: true }));
  toast(`${e.name} · omitido`, { action: 'Deshacer', run: () => unskipExercise(ei) });
}
async function unskipExercise(ei) {
  const e = S.wk.exercises[ei];
  await Q.flush();
  reloadWorkout(await PATCH(`/api/workout-exercises/${e.id}`, { skipped: false }));
}

function editExerciseSheet(ei) {
  const e = S.wk.exercises[ei];
  const modes = S.meta.weight_modes;
  const sheet = openSheet(`<h2>${esc(e.name)}</h2>
    <label class="field"><span>Descanso sugerido (segundos)</span><input class="input" id="rest" inputmode="numeric" value="${e.rest_sec ?? ''}" placeholder="${S.profile.default_rest_sec}"></label>
    <label class="field"><span>Tipo de carga</span><select class="input" id="mode">${modes.map((m) => `<option value="${m}" ${m === e.weight_mode ? 'selected' : ''}>${esc(S.meta.mode_labels[m])}</option>`).join('')}</select></label>
    <label class="field"><span>Observación</span><textarea class="input" id="note">${esc(e.notes || '')}</textarea></label>
    <button type="button" class="btn primary block lg" style="margin-top:14px" id="ok">Guardar</button>`);
  $('#ok', sheet).onclick = async () => {
    const r = $('#rest', sheet).value;
    closeSheet();
    await Q.flush();
    reloadWorkout(await PATCH(`/api/workout-exercises/${e.id}`, { rest_sec: r === '' ? null : +r, weight_mode: $('#mode', sheet).value, notes: $('#note', sheet).value }));
    toast('Ejercicio actualizado');
  };
}

function previousSheet(e) {
  const p = e.previous;
  const fake = { ...e, sets: p.sets.map((s) => ({ ...s, status: s.done ? 'done' : 'skipped', modified: false })) };
  openSheet(`<h2>${esc(e.name)}</h2><p class="muted">${esc(dLong(p.date))}</p>${setRowsHtml(fake, 0, { interactive: false })}
    <button type="button" class="btn block" style="margin-top:12px" data-a="close-sheet">Cerrar</button>`);
}

function wkMenu() {
  const w = S.wk;
  menu([
    { label: 'Renombrar', run: () => textSheet('Nombre del entrenamiento', w.name, async (v) => reloadWorkout(await PATCH(`/api/workouts/${w.id}`, { name: v }))) },
    { label: 'Copiar en texto', run: async () => { await Q.flush(); copyText((await GET(`/api/workouts/${w.id}/text`)).text); } },
    { label: 'Ir al inicio (sigue en curso)', run: () => (location.hash = '#/') },
    { label: 'Abandonar entrenamiento', danger: true, run: () => confirmSheet(`¿Abandonar este entrenamiento? No se registra nada${Notes.has(w.id) ? ', se descartan sus notas' : ''} y el entrenamiento del plan sigue pendiente.`, 'Abandonar', async () => { Q.pending = {}; Q.persist(); Rest.stop(); await DEL(`/api/workouts/${w.id}`); Notes.drop(w.id); toast('Entrenamiento abandonado. Sigue pendiente.'); location.hash = '#/'; }) },
  ], { title: w.name });
}

// ---------- Finalizar ----------
async function finishSheet() {
  await Q.flush();
  if (Object.keys(Q.pending).length) return toast('Hay cambios sin guardar. Revisá la conexión.', { error: true });
  const w = Notes.seen(await GET(`/api/workouts/${S.wk.id}`));
  S.wk = w;
  applyPendingToState();
  const p = w.preview;
  const noteNow = Notes.text(w.id).trim();
  const dur = Math.round((Date.now() - new Date(w.started_at)) / 60000);
  const changes = w.changes || [];
  const sheet = openSheet(`<h2>Finalizar entrenamiento</h2>
    <div class="sumgrid">
      <div><b>${dur} min</b><span>Duración</span></div>
      <div><b>${p.exercises_done}</b><span>Ejercicios</span></div>
      <div><b>${p.sets_done}</b><span>Series realizadas</span></div>
      <div><b class="${p.sets_skipped ? 'warn' : ''}">${p.sets_skipped}</b><span>Omitidas</span></div>
      <div><b>${bigKg(p.volume)}</b><span>Volumen</span></div>
      <div><b>${p.exercises_extra}</b><span>Extras</span></div>
    </div>
    ${p.sets_done === 0 ? '<p class="warn small">No queda ninguna serie como realizada.</p>' : ''}
    ${changes.length ? `<details class="changes" ${changes.length <= 4 ? 'open' : ''}><summary>${changes.length} ${changes.length === 1 ? 'cambio' : 'cambios'} respecto al plan</summary><ul class="plain">${changes.map((c) => `<li>${esc(c.text)}</li>`).join('')}</ul></details>` : '<p class="small muted">Sin cambios respecto al plan.</p>'}
    ${noteNow ? `<div class="notes-preview"><b>${ICON_NOTE} Tus notas</b><div class="notes-text clamp">${esc(noteNow)}</div><button type="button" class="linkbtn small" data-a="notes-focus" data-id="${w.id}">Ver o editar abajo</button></div>` : ''}
    <button type="button" class="btn primary block lg" id="ok" style="margin-top:12px">Finalizar</button>
    <h3 style="margin-top:20px">¿Cómo te sentiste? <span class="muted small">(opcional)</span></h3>
    ${feedbackFields(w)}
    ${notesField(w.id)}
    <button type="button" class="btn primary block lg" id="ok2" style="margin-top:14px">Finalizar con estos datos</button>
    <button type="button" class="btn block" style="margin-top:10px" data-a="close-sheet">Seguir entrenando</button>`);
  const go = async (btn) => {
    if (go.busy) return;
    go.busy = true;
    $$('#ok,#ok2', sheet).forEach((b) => (b.disabled = true));
    try {
      await Notes.send(S.wk.id); // si no hay señal, quedan en el teléfono y se envían después
      const done = await POST(`/api/workouts/${S.wk.id}/finish`, readFeedback(sheet));
      sessionStorage.setItem(`prs.${done.id}`, JSON.stringify(done.prs || []));
      Rest.stop();
      closeSheet();
      location.hash = `#/summary/${done.id}`;
    } catch (e) {
      go.busy = false;
      $$('#ok,#ok2', sheet).forEach((b) => (b.disabled = false));
      if (e.status === 409) { closeSheet(); toast('Este entrenamiento ya estaba finalizado'); location.hash = `#/summary/${S.wk.id}`; }
      else toast(e.message, { error: true });
    }
  };
  $('#ok', sheet).onclick = () => go();
  $('#ok2', sheet).onclick = () => go();
}

// ---------- Resumen ----------
async function renderSummary(id) {
  const [w, home] = await Promise.all([GET(`/api/workouts/${id}`), GET('/api/home')]);
  Notes.seen(w);
  const m = w.metrics;
  const prs = JSON.parse(sessionStorage.getItem(`prs.${id}`) || '[]');
  const changes = w.changes || [];
  const next = home.next;
  app.innerHTML = `<div class="hero center" style="margin-top:12px"><div class="okmark" aria-hidden="true">✓</div><div class="eyebrow accent">Entrenamiento completado</div><h1 style="font-size:28px">${esc(w.name)}</h1><div class="muted">${esc(dLong(w.started_at))}${w.plan ? ` · Semana ${w.plan.week} · Día ${w.plan.day}` : ''}</div></div>
    <div class="sumgrid" style="margin-top:12px">
      <div><b>${dur(m.duration_sec)}</b><span>Duración</span></div>
      <div><b>${m.exercises_done}</b><span>Ejercicios</span></div>
      <div><b>${m.sets_done}</b><span>Series realizadas</span></div>
      <div><b class="${m.sets_skipped ? 'warn' : ''}">${m.sets_skipped}</b><span>Omitidas</span></div>
      <div><b>${bigKg(m.volume)}</b><span>Volumen real</span></div>
      <div><b>${m.exercises_extra}</b><span>Extras</span></div>
    </div>
    <h2>Cambios respecto al plan</h2>
    ${changes.length ? `<div class="card"><ul class="plain">${changes.map((c) => `<li>${esc(c.text)}</li>`).join('')}</ul></div>` : '<div class="card muted">Todo según lo planificado.</div>'}
    <div style="margin-top:14px">${notesCardHtml(w.id)}</div>
    ${prs.length ? `<h2>Récords nuevos</h2><div class="card">${prs.map((p) => `<div class="pr-row"><span>${esc(p.name)}<div class="small muted">${esc(p.type)}</div></span><b class="accent">${nf(p.value)} kg <span class="small muted">(antes ${nf(p.previous)})</span></b></div>`).join('')}</div>` : ''}
    ${next ? `<h2>Próximo</h2><a class="list-item round" href="#/pw/${next.id}"><div class="grow"><h3>${esc(next.name)}</h3><div class="small muted">Semana ${next.week} · Día ${next.day} · ${next.counts.exercises} ejercicios · ${next.counts.sets} series</div></div><span class="muted">›</span></a>` : ''}
    <button type="button" class="btn primary block lg" style="margin-top:16px" data-a="copy-workout" data-id="${w.id}">${ICON.copy} Copiar para ChatGPT</button>
    <div class="btn-row"><a class="btn" href="#/history/${w.id}">Ver detalle</a><a class="btn" href="#/">Inicio</a></div>`;
}

// ---------- Detalle (historial) ----------
function detailExercises(w) {
  return w.exercises.map((e, ei) => {
    const skippedAll = e.skipped || (e.sets.length && e.sets.every((s) => s.status === 'skipped'));
    const replaced = e.planned_exercise_id && e.planned_exercise_id !== e.exercise_id;
    return `<section class="excard${skippedAll ? ' skipped' : ''}"><header class="exhead"><div class="grow"><h3>${esc(e.name)}</h3><div class="exmeta">${exMetaLine(e, { rest: false })}</div>
      <div class="chips tight">${e.origin === 'extra' ? '<span class="chip lime">extra</span>' : ''}${replaced ? `<span class="chip">reemplazó a ${esc(e.planned_name || '')}</span>` : ''}${skippedAll ? '<span class="chip warn">omitido</span>' : ''}</div></div></header>
      ${e.notes ? `<div class="exnote">${esc(e.notes)}</div>` : ''}
      ${e.sets.length ? setRowsHtml(e, ei, { interactive: false }) : '<div class="small muted">Sin series registradas</div>'}</section>`;
  }).join('');
}

Object.assign(actions, {
  'set-open': (el) => openSetSheet(+el.dataset.i, +el.dataset.si),
  'we-menu': (el) => weMenu(+el.dataset.i),
  'we-unskip': (el) => unskipExercise(+el.dataset.i),
  'rest-start': (el) => { const e = S.wk.exercises[+el.dataset.i]; Rest.start(e.rest_sec ?? S.profile.default_rest_sec, e.name); },
  'add-ex': () => pickExercise(async (id) => {
    await Q.flush();
    await reloadWorkout(await POST(`/api/workouts/${S.wk.id}/exercises`, { exercise_id: id }));
    toast('Ejercicio extra agregado');
    setTimeout(() => { const last = $$('.excard').pop(); last && last.scrollIntoView({ block: 'center' }); }, 50);
  }, { title: 'Agregar ejercicio extra' }),
  'wk-menu': () => wkMenu(),
  finish: () => finishSheet(),
  'save-meta': async () => {
    const body = readFeedback(app);
    $$('[data-wf]', app).forEach((el) => {
      if (el.dataset.wf === 'duration_min') body.duration_sec = el.value === '' ? null : Math.round(parseNum(el.value) * 60);
      else if (el.dataset.wf === 'started_at') body.started_at = el.value ? new Date(el.value).toISOString() : undefined;
      else body[el.dataset.wf] = el.value;
    });
    try { await Q.flush(); S.wk = await PATCH(`/api/workouts/${S.wk.id}`, body); toast('Datos guardados'); } catch (e) { toast(e.message, { error: true }); }
  },
});
