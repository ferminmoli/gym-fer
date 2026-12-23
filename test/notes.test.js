'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot, smallPlan } = require('./helpers');

let t, plan;
before(async () => {
  t = await boot();
  const res = await t.client.post('/api/plans/import?activate=1', smallPlan());
  plan = (await t.client.get(`/api/plans/${res.data.plan_id}`)).data;
});
after(async () => { await t.close(); });

const NOTE = 'Hice 2 series extra de face pull con 12,5 kg.\nBajé el press a 18 kg por el hombro.\n\n  Me sentí bien, algo cansado al final.';

const nextId = async () => (await t.client.get('/api/plans/active')).data.next_workout_id;
const start = async () => {
  const r = await t.client.post('/api/workouts', { plan_workout_id: await nextId() });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const putNotes = (id, notes, client = t.client) => client.put(`/api/workouts/${id}/notes`, { notes });

let wid;

test('notas: se guardan durante el entrenamiento, tal cual y con saltos de línea', async () => {
  const w = await start();
  wid = w.id;
  assert.equal(w.notes, null);
  const r = await putNotes(wid, 'Primera idea');
  assert.equal(r.status, 200);
  // Autoguardado: cada guardado reemplaza el texto completo.
  const r2 = await putNotes(wid, `${NOTE}\r\n`);
  assert.equal(r2.data.notes, NOTE, 'conserva saltos de línea y sangría; normaliza \\r\\n y el espacio final');
  assert.equal((await t.client.get(`/api/workouts/${wid}`)).data.notes, NOTE);
});

test('notas: no modifican series, ejercicios ni estadísticas', async () => {
  const w = (await t.client.get(`/api/workouts/${wid}`)).data;
  assert.ok(w.exercises.every((e) => e.origin !== 'extra'), 'mencionar un extra en las notas no crea un ejercicio');
  assert.ok(w.exercises.every((e) => e.sets.every((s) => s.status === 'planned' && !s.modified)), 'ni cambia pesos');
  assert.equal((w.changes || []).length, 0);
});

test('notas: se recuperan al reabrir la app en otro navegador o sesión', async () => {
  const other = await t.login();
  const active = (await other.get('/api/workouts/active')).data;
  assert.equal(active.id, wid);
  assert.equal(active.notes, NOTE);
  assert.equal((await other.get('/api/home')).data.active.notes, NOTE);
});

test('notas: finalizar sin enviar notas no borra lo escrito, y aparecen en el historial', async () => {
  const done = await t.client.post(`/api/workouts/${wid}/finish`, { energy: 7 });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(done.data.notes, NOTE);
  const list = (await t.client.get('/api/workouts')).data;
  assert.equal(list.find((w) => w.id === wid).notes, NOTE, 'el listado del historial trae las notas (para el indicador)');
});

test('notas: se pueden agregar y editar después de finalizar, sin tocar las métricas', async () => {
  const before = (await t.client.get(`/api/workouts/${wid}`)).data;
  const statsBefore = (await t.client.get('/api/stats/plan')).data.sets_vs_planned;
  const edited = `${NOTE}\n\nAgregado a la noche: dolor de hombro 2/10.`;
  const r = await putNotes(wid, edited);
  assert.equal(r.status, 200);
  const after = (await t.client.get(`/api/workouts/${wid}`)).data;
  assert.equal(after.notes, edited);
  assert.equal(after.status, 'done');
  assert.deepEqual(after.metrics, before.metrics, 'las métricas no cambian');
  assert.equal(after.shoulder_pain, before.shoulder_pain, 'no interpreta "dolor de hombro 2/10"');
  assert.deepEqual((await t.client.get('/api/stats/plan')).data.sets_vs_planned, statsBefore);
  // Borrar las notas también es posible (texto vacío = sin notas).
  assert.equal((await putNotes(wid, '   \n ')).data.notes, null);
  await putNotes(wid, edited);
});

test('notas: validación (falta el campo, entrenamiento inexistente, largo máximo)', async () => {
  assert.equal((await t.client.put(`/api/workouts/${wid}/notes`, {})).status, 400);
  assert.equal((await putNotes(999999, 'x')).status, 404);
  assert.equal((await putNotes(wid, 'a'.repeat(20001))).status, 400);
  assert.equal((await putNotes(wid, 'a'.repeat(20000))).status, 200, 'sin recortes silenciosos hasta el máximo');
  await putNotes(wid, NOTE);
});

test('notas: viajan completas en todas las exportaciones de entrenamientos', async () => {
  const find = (list) => list.find((w) => w.id === wid);
  // Contexto para ChatGPT y exportación de historial.
  const full = (await t.client.get('/api/ai/export?kind=full&weeks=all')).data;
  assert.equal(find(full.workouts).notes, NOTE);
  assert.ok(full.rules.notes, 'las reglas explican que las notas son texto libre sin interpretar');
  const hist = (await t.client.get('/api/ai/export?kind=history&weeks=4')).data;
  assert.equal(find(hist.workouts).notes, NOTE);
  // Backup completo.
  const backup = (await t.client.get('/api/export')).data;
  assert.equal(find(backup.workouts).notes, NOTE);
  // Texto para copiar (un entrenamiento y la semana).
  const txt = (await t.client.get(`/api/workouts/${wid}/text`)).data.text;
  assert.ok(txt.includes(`Notas (texto libre):\n${NOTE}`), txt);
  const week = (await t.client.get('/api/export/week-text')).data.text;
  assert.ok(week.includes(NOTE));
});

test('notas: abandonar un entrenamiento descarta sus notas junto con la sesión', async () => {
  const w = await start();
  await putNotes(w.id, 'nota de una sesión que no se hizo');
  await t.client.del(`/api/workouts/${w.id}`);
  assert.equal(t.db.prepare('SELECT COUNT(*) c FROM workouts WHERE id = ?').get(w.id).c, 0);
  const full = (await t.client.get('/api/ai/export?kind=full&weeks=all')).data;
  assert.ok(!JSON.stringify(full).includes('nota de una sesión que no se hizo'));
});
