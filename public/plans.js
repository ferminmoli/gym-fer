'use strict';
/* Gym Fer · Planes, importación/exportación JSON, Análisis con IA y perfil.
   Pensado para usarse desde el celular y también por un agente de navegador:
   URLs propias, labels visibles, textareas para pegar y copiar, mensajes explícitos. */

const PW_STATUS = { pending: 'Pendiente', done: 'Realizado', skipped: 'Saltado', replaced: 'Reemplazado' };
const PLAN_STATUS = { draft: 'Borrador', active: 'Activo', completed: 'Completado', archived: 'Archivado' };

routes.push(
  [/^#\/plan$/, () => renderPlanHome()],
  [/^#\/plans$/, () => renderPlans()],
  [/^#\/plans\/new$/, () => renderPlanNew()],
  [/^#\/plans\/import$/, () => renderPlanImport()],
  [/^#\/plans\/(\d+)$/, (m) => renderPlanDetail(+m[1])],
  [/^#\/pw\/(\d+)$/, (m) => renderPw(+m[1])],
  [/^#\/pw\/(\d+)\/edit$/, (m) => renderPwEdit(+m[1])],
  [/^#\/ai$/, () => renderAI()],
  [/^#\/profile$/, () => renderProfile()],
);

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
const slugName = (s) => String(s || 'plan').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// Hoja con JSON visible, copiar y descargar.
function jsonSheet(title, obj, filename) {
  const text = JSON.stringify(obj, null, 2);
  const sheet = openSheet(`<h2>${esc(title)}</h2>
    <div class="field"><label for="json-view">Contenido JSON (solo lectura)</label><textarea class="input mono" id="json-view" readonly rows="12">${esc(text)}</textarea></div>
    <div class="btn-row"><button type="button" class="btn primary" id="cp">${ICON.copy} Copiar</button><button type="button" class="btn" id="dl">Descargar JSON</button></div>`);
  $('#cp', sheet).onclick = () => copyText(text);
  $('#dl', sheet).onclick = () => download(filename, text);
}

// ---------- Plan actual y detalle ----------
async function renderPlanHome() {
  const p = await GET('/api/plans/active');
  if (p) return renderPlanDetail(p.id, p);
  const list = await GET('/api/plans');
  app.innerHTML = `<header class="top"><div><div class="eyebrow">Plan</div><h1>Sin plan activo</h1></div></header>
    <p class="muted">Importá el plan que armaste con ChatGPT o creá uno. Mientras tanto podés entrenar con tus rutinas o libre.</p>
    <div class="btn-row"><a class="btn primary" href="#/plans/import">Importar plan</a><a class="btn" href="#/plans/new">Crear plan</a></div>
    ${list.length ? `<h2>Planes</h2>${list.map(planListItem).join('')}` : ''}
    <div class="btn-row" style="margin-top:16px"><a class="btn" href="#/routines">Rutinas</a><button type="button" class="btn" data-a="start" data-id="">Entrenamiento libre</button></div>`;
}

function planListItem(p) {
  const denom = p.counts.total - p.counts.replaced;
  return `<a class="list-item" href="#/plans/${p.id}"><div class="grow"><h3>${esc(p.name)}</h3>
    <div class="small muted">${esc(PLAN_STATUS[p.status])}${p.paused ? ' · en pausa' : ''} · ${p.duration_weeks} semanas · ${p.counts.done}/${denom} realizados${p.start_date ? ` · desde ${fmtDate(p.start_date)}` : ''}</div></div>
    <span class="chip ${p.status === 'active' ? 'lime' : ''}">${esc(PLAN_STATUS[p.status])}</span></a>`;
}

async function renderPlanDetail(id, preloaded) {
  const p = preloaded || (await GET(`/api/plans/${id}`));
  const active = await GET('/api/workouts/active');
  S.plan = p;
  const denom = p.counts.total - p.counts.replaced;
  const weeks = {};
  p.workouts.forEach((w) => (weeks[w.week] = weeks[w.week] || []).push(w));
  const isActive = p.status === 'active';
  app.innerHTML = `<header class="top"><a class="icon-btn" href="#/plans" aria-label="Todos los planes">${ICON.back}</a>
      <button type="button" class="icon-btn" data-a="plan-menu" aria-label="Opciones del plan">${ICON.more}</button></header>
    <div class="eyebrow">${esc(PLAN_STATUS[p.status])}${p.paused ? ' · en pausa' : ''}</div>
    <h1>${esc(p.name)}</h1>
    ${p.goal ? `<p class="muted" style="margin:4px 0 0">${esc(p.goal)}</p>` : ''}
    <div class="card" style="margin-top:12px"><div class="row between"><b>Semana ${p.current_week} de ${p.duration_weeks}</b><span class="muted small">${p.sessions_per_week} por semana</span></div>
      <div class="small muted" style="margin-top:4px">${p.counts.done} de ${denom} entrenamientos completados${p.counts.skipped ? ` · ${p.counts.skipped} saltados` : ''}${p.counts.replaced ? ` · ${p.counts.replaced} reemplazados` : ''}</div>
      <div class="progress" aria-hidden="true"><i style="width:${Math.round((p.counts.done / Math.max(1, denom)) * 100)}%"></i></div>
      ${p.notes ? `<p class="small" style="margin:10px 0 0;white-space:pre-wrap">${esc(p.notes)}</p>` : ''}</div>
    ${p.status === 'draft' || p.status === 'archived' || p.status === 'completed' ? `<button type="button" class="btn primary block" style="margin-top:12px" data-a="plan-activate">Activar este plan</button>` : ''}
    ${isActive && p.paused ? '<button type="button" class="btn primary block" style="margin-top:12px" data-a="plan-resume">Reanudar plan</button>' : ''}
    ${Object.keys(weeks).map((wk) => `<h2>Semana ${wk}</h2><div>${weeks[wk].map((w) => pwListItem(w, active)).join('')}</div>`).join('') || '<div class="empty">El plan no tiene entrenamientos.</div>'}
    <div class="btn-row" style="margin-top:14px"><button type="button" class="btn" data-a="plan-add-pw">${ICON.plus} Agregar entrenamiento</button><button type="button" class="btn" data-a="plan-export">Exportar JSON</button></div>
    <p class="small muted center" style="margin-top:14px">Las fechas son orientativas. El próximo es siempre el primer pendiente: si no entrenás un día, sigue esperándote.</p>`;
}

function pwListItem(w, active) {
  const inProgress = active && active.plan_workout_id === w.id;
  const status = inProgress ? 'En curso' : PW_STATUS[w.status];
  const cls = w.status === 'done' ? 'lime' : w.status === 'pending' ? '' : 'muted';
  return `<a class="list-item pw-${w.status}${w.is_next ? ' is-next' : ''}" href="#/pw/${w.id}">
    <div class="badge-date"><span>Día</span><b>${w.day}</b></div>
    <div class="grow"><h3>${esc(w.name)}${w.is_next ? ' <span class="chip lime">próximo</span>' : ''}</h3>
      <div class="small muted">${w.counts.exercises} ejercicios · ${w.counts.sets} series${w.estimated_minutes ? ` · ${w.estimated_minutes} min` : ''}${w.suggested_date ? ` · ${fmtDate(w.suggested_date)}` : ''}</div></div>
    <span class="chip ${cls}">${esc(status)}</span></a>`;
}

async function renderPlans() {
  const list = await GET('/api/plans');
  const current = list.find((p) => p.status === 'active');
  const others = list.filter((p) => p !== current);
  app.innerHTML = `<header class="top"><div><div class="eyebrow">Planificación</div><h1>Planes</h1></div></header>
    <div class="btn-row" style="margin-top:0"><a class="btn primary" href="#/plans/import">Importar plan</a><a class="btn" href="#/plans/new">Crear plan</a></div>
    <h2>Plan actual</h2>${current ? planListItem(current) : '<div class="card muted">No hay un plan activo.</div>'}
    <h2>Otros planes</h2>${others.length ? others.map(planListItem).join('') : '<div class="card muted">Sin planes anteriores.</div>'}
    <p class="small muted" style="margin-top:14px">Exportar, editar, duplicar y archivar: abrí el plan y tocá ⋯.</p>`;
}

async function planMenu() {
  const p = S.plan;
  const reload = (fresh) => renderPlanDetail(p.id, fresh);
  const items = [
    { label: 'Editar datos del plan', run: () => planMetaSheet(p) },
    { label: 'Exportar JSON', run: () => actions['plan-export']() },
    { label: 'Duplicar (crea un borrador)', run: async () => { const c = await POST(`/api/plans/${p.id}/duplicate`); toast('Plan duplicado como borrador'); location.hash = `#/plans/${c.id}`; } },
  ];
  if (p.status === 'active') {
    items.push(p.paused
      ? { label: 'Reanudar plan', run: async () => reload(await POST(`/api/plans/${p.id}/resume`)) }
      : { label: 'Pausar plan', run: async () => { reload(await POST(`/api/plans/${p.id}/pause`)); toast('Plan en pausa. Nada se pierde.'); } });
    items.push({ label: 'Marcar como completado', run: () => confirmSheet('¿Marcar el plan como completado? Los pendientes quedan como están.', 'Completar', async () => reload(await POST(`/api/plans/${p.id}/complete`)), false) });
  } else items.push({ label: 'Activar', run: () => actions['plan-activate']() });
  if (p.status !== 'archived') items.push({ label: 'Archivar', run: () => confirmSheet(`¿Archivar “${p.name}”? El historial se conserva.`, 'Archivar', async () => { await POST(`/api/plans/${p.id}/archive`); toast('Plan archivado'); location.hash = '#/plans'; }) });
  if (p.status === 'draft') items.push({ label: 'Eliminar borrador', danger: true, run: () => confirmSheet(`¿Eliminar el borrador “${p.name}”?`, 'Eliminar', async () => { await DEL(`/api/plans/${p.id}`); toast('Borrador eliminado'); location.hash = '#/plans'; }) });
  menu(items, { title: p.name });
}

function planMetaFields(p = {}) {
  return `<label class="field"><span>Nombre</span><input class="input" name="name" required value="${esc(p.name || '')}"></label>
    <label class="field"><span>Objetivo</span><input class="input" name="goal" value="${esc(p.goal || '')}" placeholder="Fuerza e hipertrofia"></label>
    <div class="row"><label class="field grow"><span>Fecha de inicio</span><input class="input" type="date" name="start_date" value="${esc(p.start_date || todayStr())}"></label>
    <label class="field" style="width:96px"><span>Semanas</span><input class="input" name="duration_weeks" inputmode="numeric" value="${esc(p.duration_weeks ?? 4)}"></label>
    <label class="field" style="width:96px"><span>Por semana</span><input class="input" name="sessions_per_week" inputmode="numeric" value="${esc(p.sessions_per_week ?? 3)}"></label></div>
    <label class="field"><span>Observaciones generales</span><textarea class="input" name="notes">${esc(p.notes || '')}</textarea></label>`;
}
const formData = (form) => Object.fromEntries([...new FormData(form).entries()]);

function planMetaSheet(p) {
  const sheet = openSheet(`<h2>Datos del plan</h2><form id="pmf">${planMetaFields(p)}<button type="submit" class="btn primary block lg" style="margin-top:14px">Guardar</button></form>`);
  $('#pmf', sheet).onsubmit = async (e) => {
    e.preventDefault();
    try { const fresh = await PUT(`/api/plans/${p.id}`, formData(e.target)); closeSheet(); toast('Plan guardado'); renderPlanDetail(p.id, fresh); } catch (err) { toast(err.message, true); }
  };
}

// ---------- Crear plan ----------
async function renderPlanNew() {
  const routines = await GET('/api/routines');
  app.innerHTML = `<header class="top"><a class="icon-btn" href="#/plans" aria-label="Volver">${ICON.back}</a><h3>Crear plan</h3><span style="width:44px"></span></header>
    <form id="plan-new" aria-label="Crear plan">${planMetaFields({ name: '', goal: S.profile ? S.profile.goal : '' })}
      ${routines.length ? `<fieldset class="card" style="margin-top:14px"><legend class="small muted">Generar entrenamientos desde rutinas (opcional): uno por día, repetidos cada semana</legend>
        ${routines.map((r) => `<label class="switch"><span>${esc(r.name)}</span><input type="checkbox" name="routine" value="${r.id}"></label>`).join('')}</fieldset>` : ''}
      <label class="switch"><span>Activar al crear</span><input type="checkbox" name="activate"></label>
      <button type="submit" class="btn primary block lg" style="margin-top:14px">Crear plan</button></form>
    <p class="small muted">Después podés editar cada entrenamiento por separado: las semanas no tienen por qué ser iguales.</p>`;
  $('#plan-new').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = formData(f);
    body.routine_ids = $$('input[name=routine]:checked', f).map((x) => +x.value);
    body.activate = f.activate.checked;
    delete body.routine;
    try { const p = await POST('/api/plans', body); toast('Plan creado'); location.hash = `#/plans/${p.id}`; } catch (err) { toast(err.message, true); }
  };
}

// ---------- Importar plan ----------
async function renderPlanImport() {
  const [fmt, plans] = await Promise.all([GET('/api/plan-format'), GET('/api/plans')]);
  S.planFormat = fmt;
  const hasActive = plans.some((p) => p.status === 'active');
  app.innerHTML = `<header class="top"><a class="icon-btn" href="#/plans" aria-label="Volver a planes">${ICON.back}</a><h3>Importar plan</h3><span style="width:44px"></span></header>
    <p class="muted">Pegá el JSON del plan (por ejemplo, el que generó ChatGPT) o elegí un archivo. Pasos: validar, revisar y confirmar. Nada se guarda hasta confirmar.</p>
    <form id="import-form" aria-label="Importar plan">
      <div class="field"><label for="plan-json">JSON del plan</label><textarea class="input mono" id="plan-json" name="plan_json" aria-label="JSON del plan" rows="10" spellcheck="false" autocomplete="off" aria-describedby="plan-json-help" placeholder='{"schema_version": "1.0", "name": "…", "weeks": [ … ]}'></textarea>
        <small id="plan-json-help" class="muted">Formato schema_version 1.0. Ver abajo “Copiar esquema JSON”.</small></div>
      <div class="btn-row"><label class="btn">Subir archivo JSON<input type="file" id="plan-file" accept=".json,application/json" class="sr-only"></label>
        <button type="button" class="btn primary" id="btn-validate" data-a="plan-validate">Validar</button></div>
      <label class="switch"><span>Activar el plan al importar</span><input type="checkbox" id="opt-activate" name="activate" ${hasActive ? '' : 'checked'}></label>
      <label class="switch"><span>Crear los ejercicios nuevos</span><input type="checkbox" id="opt-create" name="create_exercises"></label>
    </form>
    <div id="import-result" role="status" aria-live="polite" style="margin-top:12px"></div>
    <h2>Formato</h2>
    <div class="card"><p class="small" style="margin-top:0">Formato versionado <b>schema_version ${esc(fmt.schema_version)}</b>: plan → <code>weeks[]</code> → <code>workouts[]</code> → <code>exercises[]</code> (por <code>slug</code>) → <code>sets[]</code> (<code>type</code> warmup/working, <code>weight_kg</code>, <code>reps</code>, <code>duration_seconds</code>; <code>null</code> = desconocido). Pesos decimales permitidos (12.5).</p>
      <p class="small">Modos de carga: ${fmt.weight_modes.map((m) => `<code>${m.value}</code>`).join(' ')}. Secciones: ${fmt.sections.map((x) => `<code>${x.value}</code>`).join(' ')}.</p>
      <div class="btn-row"><button type="button" class="btn sm" data-a="copy-example">Copiar ejemplo JSON</button><button type="button" class="btn sm" data-a="copy-schema">Copiar esquema JSON</button><button type="button" class="btn sm" data-a="copy-catalog">Copiar catálogo de ejercicios</button></div>
      <div class="btn-row"><button type="button" class="btn sm ghost" data-a="paste-example">Cargar el ejemplo en el textarea</button><button type="button" class="btn sm ghost" data-a="copy-guide">Copiar guía para ChatGPT</button></div></div>`;
  $('#plan-file').onchange = async (e) => { const f = e.target.files[0]; if (f) { $('#plan-json').value = await f.text(); toast(`Archivo cargado: ${f.name}`); } };
  $('#plan-json').addEventListener('input', () => { $('#import-result').innerHTML = ''; });
}

function readPlanJson() {
  const out = $('#import-result');
  const raw = $('#plan-json').value.trim();
  if (!raw) { out.innerHTML = '<div class="card alert" role="alert"><b class="warn">Pegá el JSON del plan primero.</b></div>'; return null; }
  try { return JSON.parse(raw); } catch (e) {
    out.innerHTML = `<div class="card alert" role="alert"><b class="warn">JSON inválido: no se pudo leer.</b><p class="small muted">${esc(e.message)}</p></div>`;
    return null;
  }
}

async function planImport(dry) {
  const body = readPlanJson();
  if (!body) return;
  const out = $('#import-result');
  const activate = $('#opt-activate').checked;
  const create = $('#opt-create').checked;
  const qs = `?dry_run=${dry ? 1 : 0}&activate=${activate ? 1 : 0}&create_exercises=${create ? 1 : 0}`;
  let r;
  try { r = await POST(`/api/plans/import${qs}`, body); } catch (e) { r = e.data && e.data.summary !== undefined ? e.data : null; if (!r) { out.innerHTML = `<div class="card alert" role="alert"><b class="warn">Error: ${esc(e.message)}</b></div>`; return; } }
  const sm = r.summary;
  const errs = r.errors || [];
  const warns = r.warnings || [];
  if (!dry && r.ok) {
    S.exercises = null;
    out.innerHTML = `<div class="card ok" role="alert"><b class="accent">${r.duplicate ? 'Ese plan ya estaba importado: no se duplicó.' : `Plan importado correctamente${r.activated ? ' y activado' : ' (sin activar)'}.`}</b>
      ${r.created_exercises && r.created_exercises.length ? `<p class="small">Ejercicios creados: ${r.created_exercises.map(esc).join(', ')}</p>` : ''}
      <a class="btn primary block" href="#/plans/${r.plan_id}">Ver el plan</a></div>`;
    toast(r.duplicate ? 'Ya existía: no se duplicó' : 'Plan importado');
    return;
  }
  const errHtml = errs.length ? `<h3 class="warn">${errs.length} ${errs.length === 1 ? 'error' : 'errores'}: no se importa nada hasta corregirlos</h3><ul class="err-list">${errs.map((x) => `<li>${esc(x.text || x.message || x)}</li>`).join('')}</ul>` : '';
  const warnHtml = warns.length ? `<h3>Advertencias</h3><ul class="err-list warnings">${warns.map((x) => `<li>${esc(x.text || x)}</li>`).join('')}</ul>` : '';
  const prev = sm ? `<dl class="kv">
      <dt>Plan</dt><dd>${esc(sm.name || '—')}</dd>
      <dt>Duración</dt><dd>${sm.duration_weeks ?? '—'} semanas · ${sm.sessions_per_week ?? '—'} por semana</dd>
      <dt>Inicio</dt><dd>${esc(sm.start_date || '—')}</dd>
      <dt>Entrenamientos</dt><dd>${sm.workouts}</dd>
      <dt>Ejercicios</dt><dd>${sm.distinct_exercises} distintos · ${sm.exercise_instances} en total · ${sm.sets} series</dd>
      <dt>Semanas</dt><dd>${sm.weeks}</dd></dl>
    ${sm.by_week && sm.by_week.length ? `<details><summary>Ver semanas</summary>${sm.by_week.map((w) => `<div class="small"><b>Semana ${w.week}:</b> ${w.workouts.map((x) => `Día ${x.day} ${esc(x.name)} (${x.exercises} ej., ${x.sets} series)`).join(' · ')}</div>`).join('')}</details>` : ''}
    ${sm.new_exercises && sm.new_exercises.length ? `<h3>Ejercicios nuevos (${sm.new_exercises.length})</h3><ul class="plain small">${sm.new_exercises.map((e) => `<li><code>${esc(e.slug)}</code> — ${esc(e.name)} · ${esc(e.muscle_group)}</li>`).join('')}</ul>${create ? '' : '<p class="small warn">Marcá “Crear los ejercicios nuevos” para poder importar.</p>'}` : '<p class="small muted">Todos los ejercicios existen en el catálogo.</p>'}` : '';
  const rep = r.would_replace;
  const repHtml = r.duplicate_of ? '' : activate && rep ? `<h3>Se reemplazarían ${rep.workouts.length} entrenamientos futuros de “${esc(rep.plan_name)}”</h3>
      <p class="small muted">El plan actual se archiva. Los realizados no se tocan${rep.protected_in_progress ? ' y el entrenamiento en curso queda protegido' : ''}.</p>
      ${rep.workouts.length ? `<details><summary>Ver cuáles</summary><ul class="plain small">${rep.workouts.map((w) => `<li>Semana ${w.week} · Día ${w.day} · ${esc(w.name)}</li>`).join('')}</ul></details>` : ''}`
    : !activate && r.active_plan ? `<p class="small muted">Se importa sin activar: “${esc(r.active_plan.name)}” sigue activo.</p>` : '';
  const dup = r.duplicate_of ? `<p class="small warn">Este mismo plan ya está importado (“${esc(r.duplicate_of.name)}”). Confirmar no lo duplica.</p>` : '';
  const canGo = !errs.length && sm && (!sm.new_exercises.length || create);
  out.innerHTML = `<div class="card ${errs.length ? 'alert' : ''}" ${errs.length ? 'role="alert"' : ''}>
    ${errs.length ? '' : '<b class="accent">JSON válido. Revisá y confirmá.</b>'}
    ${errHtml}${prev}${repHtml}${dup}${warnHtml}
    ${canGo ? '<button type="button" class="btn primary block lg" style="margin-top:12px" data-a="plan-import-go" id="btn-confirm">Confirmar importación</button>' : errs.length ? '' : '<p class="small">Ajustá las opciones y validá de nuevo.</p>'}</div>`;
}

// ---------- Entrenamiento planificado ----------
async function renderPw(id) {
  await ensureMeta();
  const [pw, active] = await Promise.all([GET(`/api/plan-workouts/${id}`), GET('/api/workouts/active')]);
  S.pw = pw;
  const sections = {};
  pw.exercises.forEach((e) => (sections[e.section] = sections[e.section] || []).push(e));
  const ex = (e) => {
    const fake = { ...e, weight_mode: e.weight_mode, sets: e.sets.map((s) => ({ ...s, status: 'planned', modified: false, has_plan: 0 })) };
    return `<section class="excard"><header class="exhead"><div class="grow"><h3>${esc(e.name)}</h3><div class="exmeta">${exMetaLine({ ...e, rest_sec: e.rest_sec })}</div></div></header>
      ${e.notes ? `<div class="exnote">${esc(e.notes)}</div>` : ''}${e.sets.length ? setRowsHtml(fake, 0, { interactive: false }) : '<p class="small muted">Sin series.</p>'}</section>`;
  };
  const inProgress = pw.in_progress_workout_id;
  const otherActive = active && !inProgress;
  let cta = '';
  if (inProgress) cta = '<a class="btn primary block lg" href="#/workout">Continuar entrenamiento</a>';
  else if (pw.status === 'pending' && !otherActive) cta = `<button type="button" class="btn primary block lg" data-a="start-pw" data-id="${pw.id}">Comenzar entrenamiento</button>`;
  else if (pw.status === 'pending' && otherActive) cta = '<a class="btn block" href="#/workout">Hay otro entrenamiento en curso</a>';
  else if (pw.status === 'done' && pw.workout_id) cta = `<a class="btn block" href="#/history/${pw.workout_id}">Ver lo realizado</a>`;
  else if (pw.status === 'skipped') cta = '<button type="button" class="btn block" data-a="pw-unskip">Deshacer salto</button>';
  app.innerHTML = `<header class="top"><a class="icon-btn" href="#/plans/${pw.plan_id}" aria-label="Volver al plan">${ICON.back}</a>
      <button type="button" class="icon-btn" data-a="pw-menu" aria-label="Opciones del entrenamiento planificado">${ICON.more}</button></header>
    <div class="eyebrow">${esc(pw.plan_name)} · Semana ${pw.week} · Día ${pw.day}</div>
    <h1>${esc(pw.name)}</h1>
    <div class="small muted">${pwLine(pw)}${pw.suggested_date ? ` · sugerido ${fmtDate(pw.suggested_date)}` : ''} · <b>${esc(inProgress ? 'En curso' : PW_STATUS[pw.status])}</b></div>
    ${pw.notes ? `<div class="card" style="margin-top:10px;white-space:pre-wrap">${esc(pw.notes)}</div>` : ''}
    <div style="margin-top:12px">${cta}</div>
    ${Object.entries(sections).map(([sec, xs]) => `<h2>${esc(SECTION_LABEL[sec] || sec)}</h2><div class="exlist">${xs.map(ex).join('')}</div>`).join('') || '<div class="empty">Sin ejercicios todavía.</div>'}
    ${pw.status !== 'done' ? `<a class="btn block" style="margin-top:14px" href="#/pw/${pw.id}/edit">Editar planificación</a>` : '<p class="small muted center">Ya realizado: la planificación queda como registro.</p>'}`;
}

function pwMenu() {
  const pw = S.pw;
  const pending = pw.status === 'pending';
  const move = async (direction) => { await POST(`/api/plan-workouts/${pw.id}/move`, { direction }); toast(direction === 'next' ? 'Ahora es el próximo' : 'Orden actualizado'); route(); };
  const items = [];
  if (pending) items.push(
    { label: 'Hacer que sea el próximo (adelantar)', run: () => move('next') },
    { label: 'Reprogramar fecha sugerida', run: () => dateSheet('Fecha sugerida', pw.suggested_date, async (v) => { await PUT(`/api/plan-workouts/${pw.id}`, { suggested_date: v }); toast('Fecha actualizada'); route(); }) },
    { label: 'Mover antes en la rotación', run: () => move('up') },
    { label: 'Mover después en la rotación', run: () => move('down') },
    { label: 'Saltar este entrenamiento', run: () => textSheet('Motivo (opcional)', '', async (v) => { await POST(`/api/plan-workouts/${pw.id}/skip`, { reason: v }); toast('Saltado. Podés deshacerlo.', { action: 'Deshacer', run: async () => { await POST(`/api/plan-workouts/${pw.id}/unskip`); route(); } }); route(); }) },
  );
  if (pw.status === 'skipped') items.push({ label: 'Deshacer salto', run: () => actions['pw-unskip']() });
  if (pw.status !== 'done') items.push({ label: 'Editar planificación', run: () => (location.hash = `#/pw/${pw.id}/edit`) });
  items.push({ label: 'Duplicar en el plan', run: async () => { const c = await POST(`/api/plans/${pw.plan_id}/workouts`, { week: pw.week, name: `${pw.name} (copia)`, copy_from: pw.id }); toast('Copia creada'); location.hash = `#/pw/${c.id}/edit`; } });
  if (pw.status !== 'done') items.push({ label: 'Eliminar del plan', danger: true, run: () => confirmSheet(`¿Eliminar “${pw.name}” del plan?`, 'Eliminar', async () => { await DEL(`/api/plan-workouts/${pw.id}`); toast('Eliminado'); location.hash = `#/plans/${pw.plan_id}`; }) });
  menu(items, { title: pw.name });
}

function dateSheet(title, val, fn) {
  const sheet = openSheet(`<h2>${esc(title)}</h2><label class="field"><span>${esc(title)}</span><input class="input" type="date" id="v" value="${esc(val || '')}"></label>
    <button type="button" class="btn primary block lg" style="margin-top:12px" id="ok">Guardar</button><button type="button" class="btn block" style="margin-top:8px" id="clear">Sin fecha</button>`);
  $('#ok', sheet).onclick = () => { const v = $('#v', sheet).value; closeSheet(); fn(v || null); };
  $('#clear', sheet).onclick = () => { closeSheet(); fn(null); };
}

// ---------- Editor de un entrenamiento planificado (guardado automático) ----------
async function renderPwEdit(id) {
  await Promise.all([ensureMeta(), loadExercises()]);
  S.pwe = await GET(`/api/plan-workouts/${id}`);
  if (S.pwe.status === 'done') { location.hash = `#/pw/${id}`; return; }
  drawPwEdit();
  app.oninput = pweInput;
  app.onchange = pweInput;
}

function pweCols(mode) {
  if (mode === 'time') return [['duration_sec', 'Seg']];
  if (mode === 'reps' || mode === 'none' || mode === 'band') return [['reps', 'Reps'], ['duration_sec', 'Seg']];
  const wh = mode === 'assisted' ? 'Asist kg' : mode === 'bodyweight' ? '+Kg' : mode === 'per_dumbbell' ? 'Kg c/u' : 'Kg';
  return [['weight', wh], ['reps', 'Reps']];
}

function drawPwEdit() {
  const pw = S.pwe;
  const modes = S.meta.weight_modes;
  app.innerHTML = `<header class="top"><a class="icon-btn" href="#/pw/${pw.id}" aria-label="Volver">${ICON.back}</a><span class="save-state" id="pwsave" role="status">Cambios automáticos</span><a class="btn sm primary" href="#/pw/${pw.id}">Listo</a></header>
    <form id="pw-form" aria-label="Editar entrenamiento planificado">
    <label class="field"><span>Nombre</span><input class="input" data-pw="name" value="${esc(pw.name)}"></label>
    <div class="row"><label class="field" style="width:80px"><span>Semana</span><input class="input" data-pw="week" inputmode="numeric" value="${pw.week}"></label>
      <label class="field" style="width:80px"><span>Día</span><input class="input" data-pw="day" inputmode="numeric" value="${pw.day}"></label>
      <label class="field grow"><span>Fecha sugerida</span><input class="input" type="date" data-pw="suggested_date" value="${esc(pw.suggested_date || '')}"></label></div>
    <div class="row"><label class="field" style="width:120px"><span>Duración (min)</span><input class="input" data-pw="estimated_minutes" inputmode="numeric" value="${pw.estimated_minutes ?? ''}"></label>
      <label class="field grow"><span>Indicaciones</span><input class="input" data-pw="notes" value="${esc(pw.notes || '')}"></label></div>
    <h2>Ejercicios</h2>
    ${pw.exercises.map((e, i) => {
      const cols = pweCols(e.weight_mode);
      let n = 0;
      return `<fieldset class="ex" aria-label="${esc(e.name)}"><div class="ex-title"><div class="grow"><h3>${esc(e.name)}</h3><div class="ex-meta">${esc(e.muscle_group)}</div></div>
        <button type="button" class="icon-btn" data-a="pwe-ex-menu" data-i="${i}" aria-label="Opciones de ${esc(e.name)}">${ICON.more}</button></div>
        <div class="row" style="gap:8px;margin:8px 4px 0">
          <label class="field grow" style="margin:0"><span>Sección</span><select class="input" data-pe="section" data-i="${i}">${S.meta.sections.map((x) => `<option value="${x}" ${x === e.section ? 'selected' : ''}>${esc(S.meta.section_labels[x])}</option>`).join('')}</select></label>
          <label class="field grow" style="margin:0"><span>Carga</span><select class="input" data-pe="weight_mode" data-i="${i}">${modes.map((m) => `<option value="${m}" ${m === e.weight_mode ? 'selected' : ''}>${esc(S.meta.mode_labels[m])}</option>`).join('')}</select></label>
          <label class="field" style="width:78px;margin:0"><span>Desc. s</span><input class="input" data-pe="rest_sec" data-i="${i}" inputmode="numeric" value="${e.rest_sec ?? ''}"></label></div>
        <label class="field" style="margin:6px 4px 0"><span>Notas técnicas</span><input class="input" data-pe="notes" data-i="${i}" value="${esc(e.notes || '')}"></label>
        <div class="sets"><div class="set-h ${cols.length === 1 ? 't2' : ''}"><span>Serie</span><span>Tipo</span>${cols.map((c) => `<span>${c[1]}</span>`).join('')}<span></span></div>
        ${e.sets.map((s, si) => `<div class="set-r ${cols.length === 1 ? 't2' : ''}">
          <button type="button" class="set-n ${s.kind === 'warmup' ? 'w' : ''}" data-a="pwe-kind" data-i="${i}" data-si="${si}" aria-label="Cambiar tipo de serie">${s.kind === 'warmup' ? 'C' : ++n}</button>
          <span class="small muted">${s.kind === 'warmup' ? 'Calent.' : 'Efectiva'}</span>
          ${cols.map(([f, h]) => `<input class="num" aria-label="${h} serie ${si + 1}" inputmode="${f === 'weight' ? 'decimal' : 'numeric'}" data-ps="${f}" data-i="${i}" data-si="${si}" value="${s[f] != null ? String(s[f]).replace('.', ',') : ''}" placeholder="—">`).join('')}
          <button type="button" class="check" data-a="pwe-del-set" data-i="${i}" data-si="${si}" aria-label="Eliminar serie ${si + 1}">✕</button></div>`).join('')}
        </div><button type="button" class="add-set" data-a="pwe-add-set" data-i="${i}">+ Agregar serie</button></fieldset>`;
    }).join('') || '<div class="empty">Sin ejercicios todavía.</div>'}
    <button type="button" class="btn block lg" data-a="pwe-add-ex">+ Agregar ejercicio</button></form>
    <p class="small muted center" style="margin-top:14px">Editar la planificación no cambia entrenamientos ya realizados. Vacío = sin dato.</p>`;
}

function pweSaveSoon() {
  const el = $('#pwsave');
  if (el) { el.textContent = 'Guardando…'; el.classList.remove('err'); }
  clearTimeout(pweSaveSoon.t);
  pweSaveSoon.t = setTimeout(pweSave, 600);
}
async function pweSave() {
  clearTimeout(pweSaveSoon.t);
  const pw = S.pwe;
  if (!pw) return;
  try {
    await PUT(`/api/plan-workouts/${pw.id}`, {
      name: pw.name, week: pw.week, day: pw.day, suggested_date: pw.suggested_date || null, estimated_minutes: pw.estimated_minutes, notes: pw.notes,
      exercises: pw.exercises.map((e) => ({ exercise_id: e.exercise_id, section: e.section, weight_mode: e.weight_mode, rest_sec: e.rest_sec, notes: e.notes, sets: e.sets })),
    });
    const el = $('#pwsave');
    if (el) el.textContent = 'Guardado ✓';
  } catch (e) {
    const el = $('#pwsave');
    if (el) { el.textContent = e.message; el.classList.add('err'); }
  }
}
function pweInput(ev) {
  const el = ev.target;
  const pw = S.pwe;
  if (!pw || !location.hash.endsWith('/edit')) return;
  if (el.dataset.pw) {
    const k = el.dataset.pw;
    pw[k] = ['week', 'day', 'estimated_minutes'].includes(k) ? parseNum(el.value) : el.value;
  } else if (el.dataset.pe) {
    const e = pw.exercises[+el.dataset.i];
    const k = el.dataset.pe;
    e[k] = k === 'rest_sec' ? parseNum(el.value) : el.value;
    if (k === 'weight_mode' && ev.type === 'change') { pweSaveSoon(); drawPwEdit(); return; }
  } else if (el.dataset.ps) {
    const s = pw.exercises[+el.dataset.i].sets[+el.dataset.si];
    const v = parseNum(el.value);
    s[el.dataset.ps] = el.dataset.ps === 'weight' ? v : v == null ? null : Math.round(v);
  } else return;
  if (ev.type === 'input' || el.tagName === 'SELECT') pweSaveSoon();
}

// ---------- Análisis con IA ----------
const AI_EXPORTS = [
  ['full', 'Exportar todo para análisis'],
  ['history', 'Exportar historial'],
  ['plan', 'Exportar plan activo'],
  ['catalog', 'Exportar catálogo de ejercicios'],
  ['profile', 'Exportar perfil de entrenamiento'],
];
async function renderAI() {
  app.innerHTML = `<header class="top"><div><div class="eyebrow">Sin APIs de IA: copiar y pegar</div><h1>Análisis con IA</h1></div></header>
    <p class="muted">Copiá el contexto y pegalo en ChatGPT. Incluye perfil, plan, entrenamientos con lo planificado y lo realizado, omisiones, récords y catálogo. No incluye contraseñas ni datos de sesión.</p>
    <form id="ai-form" aria-label="Exportación para análisis">
      <label class="field"><span>Período de análisis</span><select class="input" id="ai-period" name="period">
        <option value="4">Últimas 4 semanas</option><option value="8" selected>Últimas 8 semanas</option><option value="12">Últimas 12 semanas</option><option value="26">Últimos 6 meses</option><option value="all">Historial completo</option><option value="custom">Fechas…</option></select></label>
      <div class="row hidden" id="ai-dates"><label class="field grow"><span>Desde</span><input class="input" type="date" id="ai-from"></label><label class="field grow"><span>Hasta</span><input class="input" type="date" id="ai-to" value="${todayStr()}"></label></div>
      <button type="button" class="btn primary block lg" style="margin-top:14px" data-a="ai-copy-context" id="btn-copy-context">COPIAR CONTEXTO PARA CHATGPT</button>
    </form>
    <h2>Exportaciones</h2>
    <div class="menu">${AI_EXPORTS.map(([k, l]) => `<button type="button" data-a="ai-export" data-kind="${k}">${esc(l)}</button>`).join('')}
      <button type="button" data-a="ai-export" data-kind="history" data-weeks="4">Exportar últimas 4 semanas</button>
      <button type="button" data-a="ai-export" data-kind="history" data-weeks="8">Exportar últimas 8 semanas</button>
      <button type="button" data-a="ai-export" data-kind="history" data-weeks="all">Exportar historial completo</button></div>
    <div id="ai-status" role="status" aria-live="polite" class="small muted" style="margin-top:12px">Elegí una exportación para verla acá.</div>
    <div class="field"><label for="ai-output">Contenido exportado (solo lectura)</label><textarea class="input mono" id="ai-output" aria-label="Contenido exportado (solo lectura)" readonly rows="14" placeholder="El JSON aparece acá."></textarea></div>
    <div class="btn-row"><button type="button" class="btn" data-a="ai-copy">${ICON.copy} Copiar al portapapeles</button><button type="button" class="btn" data-a="ai-download">Descargar JSON</button></div>
    <p class="small muted">Para cargar un plan nuevo: <a href="#/plans/import">Importar plan</a>.</p>`;
  $('#ai-period').onchange = () => $('#ai-dates').classList.toggle('hidden', $('#ai-period').value !== 'custom');
}

function aiQuery(kind, weeksOverride) {
  const qs = new URLSearchParams({ kind });
  const period = weeksOverride || $('#ai-period').value;
  if (kind === 'full' || kind === 'history') {
    if (period === 'custom') {
      if ($('#ai-from').value) qs.set('from', $('#ai-from').value);
      if ($('#ai-to').value) qs.set('to', $('#ai-to').value);
    } else if (period !== 'all') qs.set('weeks', period);
  }
  return qs.toString();
}
async function aiLoad(kind, weeks) {
  const qs = aiQuery(kind, weeks);
  $('#ai-status').textContent = 'Generando…';
  await Notes.flushAll();
  const data = await GET(`/api/ai/export?${qs}`);
  const text = JSON.stringify(data, null, 1);
  $('#ai-output').value = text;
  S.ai = { kind, qs, text };
  const label = (AI_EXPORTS.find(([k]) => k === kind) || [, kind])[1];
  $('#ai-status').textContent = `Listo: ${label} · ${Math.round(text.length / 1024)} KB${data.period ? ` · ${data.period.from || 'inicio'} a ${data.period.to || 'hoy'}` : ''}.`;
  return text;
}

// ---------- Perfil ----------
async function renderProfile() {
  const [p, bws] = await Promise.all([GET('/api/profile'), GET('/api/bodyweights')]);
  S.profile = p;
  const f = (k, label, extra = '') => `<label class="field"><span>${label}</span><input class="input" name="${k}" value="${esc(p[k] ?? '')}" ${extra}></label>`;
  const g = (html) => html.replace('class="field"', 'class="field grow"');
  app.innerHTML = `<header class="top"><a class="icon-btn" href="#/more" aria-label="Volver">${ICON.back}</a><h3>Perfil deportivo</h3><span style="width:44px"></span></header>
    <p class="muted small">Se usa como contexto para planificar con ChatGPT. La app no da recomendaciones médicas.</p>
    <form id="profile-form" aria-label="Perfil deportivo">
      ${f('name', 'Nombre')}
      <div class="row">${g(f('age', 'Edad', 'inputmode="numeric"'))}${g(f('height_cm', 'Altura (cm)', 'inputmode="decimal"'))}${g(f('reference_weight_kg', 'Peso de referencia (kg)', 'inputmode="decimal"'))}</div>
      <p class="small muted" style="margin:4px 0 0">Peso actual: ${bws[0] ? `${nf(bws[0].weight_kg)} kg (${bws[0].date.split('-').reverse().join('/')})` : 'sin registros'} · <a href="#/more">registrar</a></p>
      ${f('goal', 'Objetivo')}
      <div class="row">${g(f('frequency_per_week', 'Gimnasio (días por semana)', 'inputmode="numeric"'))}${g(f('session_minutes', 'Duración habitual (min)'))}</div>
      ${f('complementary', 'Deporte complementario')}
      ${f('schedule', 'Horario habitual')}
      <label class="field"><span>Entrena en ayunas</span><select class="input" name="fasted"><option value="1" ${p.fasted === 1 ? 'selected' : ''}>Sí</option><option value="0" ${p.fasted === 0 ? 'selected' : ''}>No</option><option value="" ${p.fasted == null ? 'selected' : ''}>Sin dato</option></select></label>
      ${f('injuries', 'Lesiones')}
      ${f('restrictions', 'Restricciones')}
      ${f('preferences', 'Preferencias')}
      <label class="field"><span>Observaciones</span><textarea class="input" name="notes">${esc(p.notes || '')}</textarea></label>
      <button type="submit" class="btn primary block lg" style="margin-top:14px">Guardar perfil</button>
      <div id="profile-status" role="status" aria-live="polite" class="small" style="margin-top:8px"></div>
    </form>`;
  $('#profile-form').onsubmit = async (e) => {
    e.preventDefault();
    const body = formData(e.target);
    body.fasted = body.fasted === '' ? null : body.fasted === '1';
    try { S.profile = await PUT('/api/profile', body); $('#profile-status').textContent = 'Perfil guardado.'; toast('Perfil guardado'); } catch (err) { $('#profile-status').textContent = `Error: ${err.message}`; toast(err.message, true); }
  };
}

Object.assign(actions, {
  'plan-menu': () => planMenu(),
  'plan-activate': () => {
    const p = S.plan;
    confirmSheet(`¿Activar “${p.name}”? Si hay otro plan activo se archiva y sus entrenamientos pendientes quedan como reemplazados. Lo realizado no se toca.`, 'Activar', async () => { await POST(`/api/plans/${p.id}/activate`); toast('Plan activado'); location.hash = '#/plan'; if (location.hash === '#/plan') route(); }, false);
  },
  'plan-resume': async () => { renderPlanDetail(S.plan.id, await POST(`/api/plans/${S.plan.id}/resume`)); toast('Plan reanudado'); },
  'plan-export': async () => { const p = S.plan; jsonSheet(`Exportar “${p.name}”`, await GET(`/api/plans/${p.id}/export`), `plan-${slugName(p.name)}.json`); },
  'plan-add-pw': () => {
    const p = S.plan;
    const sheet = openSheet(`<h2>Agregar entrenamiento</h2><form id="apw">
      <label class="field"><span>Nombre</span><input class="input" name="name" required placeholder="Fuerza general"></label>
      <div class="row"><label class="field grow"><span>Semana</span><input class="input" name="week" inputmode="numeric" value="${p.current_week}"></label><label class="field grow"><span>Día (opcional)</span><input class="input" name="day" inputmode="numeric"></label></div>
      <label class="field"><span>Copiar ejercicios de</span><select class="input" name="copy_from"><option value="">Vacío</option>${p.workouts.map((w) => `<option value="${w.id}">Semana ${w.week} · Día ${w.day} · ${esc(w.name)}</option>`).join('')}</select></label>
      <button type="submit" class="btn primary block lg" style="margin-top:14px">Agregar</button></form>`);
    $('#apw', sheet).onsubmit = async (e) => {
      e.preventDefault();
      const b = formData(e.target);
      if (!b.copy_from) delete b.copy_from;
      try { const pw = await POST(`/api/plans/${p.id}/workouts`, b); closeSheet(); location.hash = `#/pw/${pw.id}/edit`; } catch (err) { toast(err.message, true); }
    };
  },
  'plan-validate': () => planImport(true),
  'plan-import-go': () => planImport(false),
  'copy-example': () => copyText(JSON.stringify(S.planFormat.example, null, 2)),
  'copy-schema': () => copyText(JSON.stringify(S.planFormat.schema, null, 2)),
  'copy-guide': () => copyText(S.planFormat.guide_markdown || ''),
  'copy-catalog': async () => copyText(JSON.stringify(await GET('/api/ai/export?kind=catalog'), null, 2)),
  'paste-example': () => { $('#plan-json').value = JSON.stringify(S.planFormat.example, null, 2); $('#import-result').innerHTML = ''; toast('Ejemplo cargado. Tocá Validar.'); },
  'pw-menu': () => pwMenu(),
  'pw-unskip': async () => { await POST(`/api/plan-workouts/${S.pw.id}/unskip`); toast('Vuelve a estar pendiente'); route(); },
  'pwe-kind': (el) => { const s = S.pwe.exercises[+el.dataset.i].sets[+el.dataset.si]; s.kind = s.kind === 'warmup' ? 'working' : 'warmup'; drawPwEdit(); pweSaveSoon(); },
  'pwe-del-set': (el) => { S.pwe.exercises[+el.dataset.i].sets.splice(+el.dataset.si, 1); drawPwEdit(); pweSaveSoon(); },
  'pwe-add-set': (el) => {
    const sets = S.pwe.exercises[+el.dataset.i].sets;
    const last = sets[sets.length - 1];
    sets.push(last ? { ...last, kind: 'working', notes: null } : { kind: 'working', weight: null, reps: null, duration_sec: null, notes: null });
    drawPwEdit(); pweSaveSoon();
  },
  'pwe-add-ex': () => pickExercise((id) => {
    const ex = S.exercises.find((e) => e.id === id);
    const mode = ex.tracking === 'weight' ? (ex.per_dumbbell ? 'per_dumbbell' : 'total') : ex.tracking;
    S.pwe.exercises.push({ exercise_id: id, name: ex.name, muscle_group: ex.muscle_group, section: 'strength', weight_mode: mode, rest_sec: null, notes: null,
      sets: [{ kind: 'working', weight: null, reps: null, duration_sec: null, notes: null }, { kind: 'working', weight: null, reps: null, duration_sec: null, notes: null }] });
    drawPwEdit(); pweSaveSoon();
    setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 50);
  }),
  'pwe-ex-menu': (el) => {
    const i = +el.dataset.i, xs = S.pwe.exercises, e = xs[i];
    const mv = (d) => { const j = i + d; if (j < 0 || j >= xs.length) return; [xs[i], xs[j]] = [xs[j], xs[i]]; drawPwEdit(); pweSaveSoon(); };
    menu([
      { label: 'Mover arriba', run: () => mv(-1) },
      { label: 'Mover abajo', run: () => mv(1) },
      { label: 'Reemplazar ejercicio', run: () => pickExercise((id) => { const ex = S.exercises.find((x) => x.id === id); Object.assign(e, { exercise_id: id, name: ex.name, muscle_group: ex.muscle_group }); drawPwEdit(); pweSaveSoon(); }, { title: `Reemplazar ${e.name}` }) },
      { label: 'Quitar ejercicio', danger: true, run: () => { xs.splice(i, 1); drawPwEdit(); pweSaveSoon(); } },
    ], { title: e.name });
  },
  'ai-copy-context': async () => {
    const text = await aiLoad('full');
    await copyText(text);
    $('#ai-status').textContent += ' Copiado al portapapeles: pegalo en ChatGPT.';
  },
  'ai-export': async (el) => { await aiLoad(el.dataset.kind, el.dataset.weeks); $('#ai-output').scrollIntoView({ block: 'center' }); },
  'ai-copy': () => { const t = $('#ai-output').value; if (!t) return toast('Primero elegí una exportación', true); copyText(t); },
  'ai-download': () => { if (!S.ai) return toast('Primero elegí una exportación', true); download(`gym-fer-${S.ai.kind}-${todayStr()}.json`, S.ai.text); },
});
