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

const one = (sql, ...a) => t.db.prepare(sql).get(...a);
const start = async (pwId) => {
  const r = await t.client.post('/api/workouts', { plan_workout_id: pwId });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const nextId = async () => (await t.client.get('/api/plans/active')).data.next_workout_id;
const doneStats = () => one("SELECT COUNT(*) c FROM workouts WHERE status = 'done'").c;

test('abrir el entrenamiento planificado no crea nada ni cuenta como realizado', async () => {
  const before = doneStats();
  const pw = (await t.client.get(`/api/plan-workouts/${plan.workouts[0].id}`)).data;
  assert.equal(pw.status, 'pending');
  assert.equal(pw.counts.sets, 7);
  assert.equal(one('SELECT COUNT(*) c FROM workouts').c, 3, 'solo el historial sembrado');
  assert.equal(doneStats(), before);
});

test('comenzar y finalizar sin editar nada: todas las series quedan realizadas con lo planificado', async () => {
  const pwId = await nextId();
  const weekBefore = (await t.client.get('/api/home')).data.week.workouts;
  const w = await start(pwId);
  assert.equal(w.status, 'active');
  assert.ok(w.exercises.every((e) => e.sets.every((s) => s.status === 'planned' && s.done === 0)), 'en curso: previstas, no realizadas');
  assert.equal(w.metrics.sets_done, 0);
  assert.equal(w.metrics.sets_expected, 7);
  // Comenzar no cuenta como realizado.
  const home = (await t.client.get('/api/home')).data;
  assert.equal(home.week.workouts, weekBefore);
  assert.equal((await t.client.get(`/api/plan-workouts/${pwId}`)).data.status, 'pending');

  const fin = await t.client.post(`/api/workouts/${w.id}/finish`, {});
  assert.equal(fin.status, 200);
  assert.equal(fin.data.metrics.sets_done, 7);
  assert.equal(fin.data.metrics.sets_skipped, 0);
  assert.equal(fin.data.metrics.sets_modified, 0);
  assert.deepEqual(fin.data.changes, []);
  // Volumen: press 20 kg × 8 × 2 series × 2 (mancuerna) + prensa 120×8 + 12.5×8 (calentamiento y plancha no suman).
  assert.equal(fin.data.metrics.volume, Math.round(20 * 8 * 2 * 2 + 120 * 8 + 12.5 * 8));
  assert.equal((await t.client.get(`/api/plan-workouts/${pwId}`)).data.status, 'done');
  assert.notEqual(await nextId(), pwId, 'recién al finalizar avanza la rotación');
});

test('evita finalizar dos veces la misma sesión', async () => {
  const w = await start(await nextId());
  const [a, b] = await Promise.all([t.client.post(`/api/workouts/${w.id}/finish`, {}), t.client.post(`/api/workouts/${w.id}/finish`, {})]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 409]);
  const again = await t.client.post(`/api/workouts/${w.id}/finish`, {});
  assert.equal(again.status, 409);
});

test('omitir una serie, omitir un ejercicio, modificar peso y reps, agregar extra', async () => {
  const pwId = await nextId();
  const w0 = await start(pwId);
  // El tercer entrenamiento (día 3) tiene un solo ejercicio; usamos el próximo día 1 para más variedad.
  await t.client.del(`/api/workouts/${w0.id}`);
  const day1 = plan.workouts.find((p) => p.week === 2 && p.day === 1);
  await t.client.post(`/api/plan-workouts/${day1.id}/move`, { direction: 'next' });
  const w = await start(day1.id);
  const press = w.exercises[0], prensa = w.exercises[1], plancha = w.exercises[2];

  // Modificar: press serie efectiva 1 de 21 a 22,5 kg.
  const s1 = press.sets[1];
  assert.equal(s1.planned_weight, 21);
  let r = await t.client.patch(`/api/sets/${s1.id}`, { weight: 22.5 });
  assert.equal(r.data.weight, 22.5);
  assert.equal(r.data.modified, true);
  // Reps
  r = await t.client.patch(`/api/sets/${press.sets[2].id}`, { reps: 6 });
  assert.equal(r.data.modified, true);
  // Omitir una serie y deshacer, luego omitir de nuevo
  await t.client.patch(`/api/sets/${prensa.sets[1].id}`, { skipped: true });
  r = await t.client.patch(`/api/sets/${prensa.sets[1].id}`, { skipped: false });
  assert.equal(r.data.skipped, 0);
  await t.client.patch(`/api/sets/${prensa.sets[1].id}`, { skipped: true });
  // Omitir ejercicio completo y restaurarlo, después omitir de nuevo
  let full = (await t.client.patch(`/api/workout-exercises/${plancha.id}`, { skipped: true })).data;
  assert.ok(full.exercises[2].sets.every((s) => s.status === 'skipped'));
  full = (await t.client.post(`/api/workout-exercises/${plancha.id}/restore`)).data;
  assert.ok(full.exercises[2].sets.every((s) => s.status === 'planned'));
  await t.client.patch(`/api/workout-exercises/${plancha.id}`, { skipped: true });
  // Ejercicio extra
  const curl = one("SELECT id FROM exercises WHERE slug = 'curl-femoral'").id;
  full = (await t.client.post(`/api/workouts/${w.id}/exercises`, { exercise_id: curl })).data;
  const extra = full.exercises.find((e) => e.origin === 'extra');
  assert.ok(extra);
  for (const s of extra.sets) await t.client.patch(`/api/sets/${s.id}`, { weight: 20, reps: 10 });

  const active = (await t.client.get('/api/workouts/active')).data;
  assert.equal(active.metrics.sets_modified, 2);
  assert.equal(active.metrics.sets_skipped, 3); // 1 de prensa + 2 de plancha
  assert.equal(active.metrics.exercises_extra, 1);

  const fin = (await t.client.post(`/api/workouts/${w.id}/finish`, { energy: 7, fatigue: 6, shoulder_pain: 2, notes: 'ok' })).data;
  const m = fin.metrics;
  assert.equal(m.sets_skipped, 3);
  const extraWorking = extra.sets.filter((x) => x.kind === 'working').length;
  assert.equal(m.sets_done, 7 - 3 + extra.sets.length);
  assert.equal(m.exercises_skipped, 1);
  assert.equal(m.exercises_extra, 1);
  // Volumen real: press 22.5×8×2 + 21×6×2 · prensa solo la 1ª serie (125×8) · curl efectivas × 20×10
  assert.equal(m.volume, Math.round(22.5 * 8 * 2 + 21 * 6 * 2 + 125 * 8 + extraWorking * 20 * 10));
  assert.equal(fin.energy, 7);
  assert.equal(fin.shoulder_pain, 2);
  const kinds = fin.changes.map((c) => c.type).sort();
  assert.deepEqual(kinds, ['exercise_skipped', 'extra', 'set_modified', 'set_modified', 'set_skipped']);

  // Planificado y realizado separados y conservados.
  const row = one('SELECT weight, planned_weight, done FROM workout_sets WHERE id = ?', s1.id);
  assert.deepEqual(row, { weight: 22.5, planned_weight: 21, done: 1 });
  const skipped = one('SELECT done FROM workout_sets WHERE id = ?', prensa.sets[1].id);
  assert.equal(skipped.done, 0, 'las omitidas no cuentan como realizadas');
  // El plan NO cambió: la semana 3 sigue con su progresión original.
  const w3 = plan.workouts.find((p) => p.week === 3 && p.day === 1);
  const pw3 = (await t.client.get(`/api/plan-workouts/${w3.id}`)).data;
  assert.equal(pw3.exercises[0].sets[1].weight, 22);
});

test('reemplazar ejercicio y restaurar ejercicio', async () => {
  const w = await start(await nextId());
  const ex = w.exercises[0];
  const jalon = one("SELECT id FROM exercises WHERE slug = 'jalon-al-pecho'").id;
  let full = (await t.client.post(`/api/workout-exercises/${ex.id}/replace`, { exercise_id: jalon })).data;
  assert.equal(full.exercises[0].exercise_id, jalon);
  assert.equal(full.exercises[0].planned_exercise_id, ex.exercise_id);
  assert.equal(full.metrics.exercises_replaced, 1);
  full = (await t.client.post(`/api/workout-exercises/${ex.id}/restore`)).data;
  assert.equal(full.exercises[0].exercise_id, ex.exercise_id);
  await t.client.del(`/api/workouts/${w.id}`);
});

test('recuperar entrenamiento en curso (nuevo navegador / nueva sesión)', async () => {
  const w = await start(await nextId());
  await t.client.patch(`/api/sets/${w.exercises[0].sets[0].id}`, { reps: 9 });
  const other = await t.login(); // otro dispositivo o navegador reabierto
  const active = (await other.get('/api/workouts/active')).data;
  assert.equal(active.id, w.id);
  assert.equal(active.exercises[0].sets[0].reps, 9);
  assert.equal((await other.get('/api/home')).data.active.id, w.id);
  const dup = await other.post('/api/workouts', { plan_workout_id: await nextId() });
  assert.equal(dup.status, 409, 'no se puede abrir una segunda sesión');
});

test('abandonar un entrenamiento no deja estadísticas ni pierde el entrenamiento del plan', async () => {
  const active = (await t.client.get('/api/workouts/active')).data;
  const pwId = active.plan_workout_id;
  const done = doneStats();
  const statsBefore = JSON.stringify((await t.client.get('/api/stats/overview?weeks=12')).data.weekly);
  const res = await t.client.del(`/api/workouts/${active.id}`);
  assert.equal(res.status, 200);
  assert.equal((await t.client.get('/api/workouts/active')).data, null);
  assert.equal(doneStats(), done);
  assert.equal(JSON.stringify((await t.client.get('/api/stats/overview?weeks=12')).data.weekly), statsBefore);
  assert.equal((await t.client.get(`/api/plan-workouts/${pwId}`)).data.status, 'pending');
  assert.equal(await nextId(), pwId, 'sigue siendo el próximo');
});

test('aplicar un cambio a futuros entrenamientos equivalentes solo si lo pido', async () => {
  const pw = plan.workouts.find((p) => p.week === 3 && p.day === 1);
  await t.client.post(`/api/plan-workouts/${pw.id}/move`, { direction: 'next' });
  const w = await start(pw.id);
  const s = w.exercises[0].sets[1]; // planificado 22
  await t.client.patch(`/api/sets/${s.id}`, { weight: 24 });
  const before = (await t.client.get(`/api/plan-workouts/${plan.workouts.find((p) => p.week === 4 && p.day === 1).id}`)).data.exercises[0].sets[1].weight;
  assert.equal(before, 23);
  const preview = (await t.client.post(`/api/sets/${s.id}/apply-forward`, { scope: 'all', dry_run: true })).data;
  assert.equal(preview.delta.weight, 2);
  assert.equal(preview.changes.length, 1);
  assert.deepEqual([preview.changes[0].before.weight, preview.changes[0].after.weight], [23, 25]);
  const unchanged = (await t.client.get(`/api/plan-workouts/${preview.changes[0].plan_workout_id}`)).data.exercises[0].sets[1].weight;
  assert.equal(unchanged, 23, 'la previsualización no modifica');
  await t.client.post(`/api/sets/${s.id}/apply-forward`, { scope: 'all', dry_run: false });
  const after = (await t.client.get(`/api/plan-workouts/${preview.changes[0].plan_workout_id}`)).data.exercises[0].sets[1].weight;
  assert.equal(after, 25, 'suma la diferencia: respeta la progresión');
  await t.client.post(`/api/workouts/${w.id}/finish`, {});
});

test('historial preservado: entrenamientos sin plan siguen funcionando', async () => {
  const hist = (await t.client.get('/api/workouts?limit=100')).data.filter((w) => w.source === 'seed');
  assert.equal(hist.length, 3);
  const w = (await t.client.get(`/api/workouts/${hist.find((x) => x.name.startsWith('Día 1 ·')).id}`)).data;
  assert.equal(w.plan_workout_id, null);
  assert.ok(w.exercises.every((e) => e.sets.every((s) => s.status === 'done')));
  // 21/12: prensa 120×8×2 + 140×8, press 20×8×3 ×2, remo 40×8×2+50×6, curl 20×10, martillo 12×8×2 ×2
  const expected = 120 * 8 * 2 + 140 * 8 + 20 * 8 * 3 * 2 + 40 * 8 * 2 + 50 * 6 + 20 * 10 + 12 * 8 * 2 * 2;
  assert.equal(w.metrics.volume, expected);
  // Editar el historial: marcar una serie como no realizada y volver.
  const sid = w.exercises[0].sets[1].id;
  await t.client.patch(`/api/sets/${sid}`, { skipped: true });
  assert.equal((await t.client.get(`/api/workouts/${w.id}`)).data.metrics.volume, expected - 120 * 8);
  await t.client.patch(`/api/sets/${sid}`, { skipped: false });
  assert.equal((await t.client.get(`/api/workouts/${w.id}`)).data.metrics.volume, expected);
});

test('rutinas siguen disponibles: comenzar desde una rutina usa la plantilla como plan', async () => {
  const routines = (await t.client.get('/api/routines')).data;
  const w = (await t.client.post('/api/workouts', { routine_id: routines[0].id })).data;
  assert.equal(w.exercises.length, routines[0].exercises.length);
  assert.ok(w.exercises[0].sets.every((s) => s.has_plan === 1));
  // Prensa: la plantilla no tiene pesos, se precarga lo de la última vez.
  const prensa = w.exercises.find((e) => e.slug === 'prensa-de-piernas');
  assert.ok(prensa.previous);
  assert.equal(prensa.sets[1].weight, prensa.previous.sets[1].weight);
  assert.equal(prensa.sets[1].planned_weight, prensa.previous.sets[1].weight);
  await t.client.del(`/api/workouts/${w.id}`);
});

test('estadísticas de plan: cumplimiento, series vs planificadas, omitidos, extras, cargas', async () => {
  const st = (await t.client.get('/api/stats/plan?weeks=8')).data;
  assert.ok(st.active_plan.completed >= 3);
  assert.equal(st.sets_vs_planned.planned_skipped, 3);
  assert.ok(st.frequently_skipped.some((e) => e.slug === 'plancha' && e.full === 1));
  assert.ok(st.frequently_skipped.some((e) => e.slug === 'prensa-de-piernas' && e.partial === 1));
  assert.deepEqual(st.frequent_extras.map((e) => e.slug), ['curl-femoral']);
  const press = st.planned_vs_actual.find((e) => e.slug === 'press-plano-con-mancuernas');
  assert.ok(press.above >= 2);
  assert.ok(st.wellbeing.some((w) => w.energy === 7 && w.shoulder_pain === 2));
});

test('zona horaria argentina: una sesión a las 23:30 cuenta en ese día', async () => {
  const { dateAR, weekStartAR, weekRangeAR } = require('../src/time');
  assert.equal(dateAR('2026-12-23T02:30:00Z'), '2026-12-22'); // 23:30 del 22 en Argentina
  assert.equal(dateAR('2026-12-23T03:00:00Z'), '2026-12-23');
  assert.equal(weekStartAR(new Date('2026-12-28T02:00:00Z')), '2026-12-21'); // domingo 27 a la noche → semana del 21
  assert.equal(weekRangeAR(new Date('2026-12-23T12:00:00Z')).start.toISOString(), '2026-12-21T03:00:00.000Z');
  // La exportación usa fecha argentina aunque el proceso corra en UTC.
  const id = t.db.prepare("INSERT INTO workouts (name, status, started_at, duration_sec, source) VALUES ('Noche', 'done', '2026-12-23T02:30:00.000Z', 1800, 'app')").run().lastInsertRowid;
  const ctx = (await t.client.get('/api/ai/export?kind=history&from=2026-12-22&to=2026-12-22')).data;
  const w = ctx.workouts.find((x) => x.id === id);
  assert.ok(w);
  assert.equal(w.date, '2026-12-22');
  assert.equal(w.start_time, '23:30');
  const month = (await t.client.get('/api/workouts?month=2026-12')).data;
  assert.ok(month.some((x) => x.id === id));
  t.db.prepare('DELETE FROM workouts WHERE id = ?').run(id);
});
