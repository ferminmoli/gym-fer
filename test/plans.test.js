'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot, example, smallPlan } = require('./helpers');

let t;
before(async () => { t = await boot(); });
after(async () => { await t.close(); });

const count = (sql, ...a) => t.db.prepare(sql).get(...a).c;

test('importa el ejemplo de cuatro semanas: validar, previsualizar y confirmar', async () => {
  const { client } = t;
  const pre = await client.post('/api/plans/import?dry_run=1&activate=1', example());
  assert.equal(pre.status, 200);
  assert.equal(pre.data.ok, true);
  assert.equal(pre.data.summary.workouts, 12);
  assert.equal(pre.data.summary.weeks, 4);
  assert.equal(pre.data.summary.new_exercises.length, 0);
  assert.equal(count('SELECT COUNT(*) c FROM training_plans'), 0, 'la previsualización no escribe nada');

  const res = await client.post('/api/plans/import?activate=1', example());
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const plan = (await client.get(`/api/plans/${res.data.plan_id}`)).data;
  assert.equal(plan.status, 'active');
  assert.equal(plan.workouts.length, 12);
  assert.equal(plan.current_week, 1);
  assert.deepEqual([...new Set(plan.workouts.map((w) => w.week))], [1, 2, 3, 4]);
  // Cada semana puede ser distinta: la prensa progresa.
  const pw1 = (await client.get(`/api/plan-workouts/${plan.workouts[0].id}`)).data;
  const pw7 = (await client.get(`/api/plan-workouts/${plan.workouts[6].id}`)).data;
  assert.notEqual(pw1.exercises[0].sets[1].weight, pw7.exercises[0].sets[1].weight);
});

test('evita importaciones duplicadas por reintentos', async () => {
  const before = count('SELECT COUNT(*) c FROM training_plans');
  const again = await t.client.post('/api/plans/import?activate=1', example());
  assert.equal(again.status, 200);
  assert.equal(again.data.duplicate, true);
  assert.equal(count('SELECT COUNT(*) c FROM training_plans'), before);
  const pre = await t.client.post('/api/plans/import?dry_run=1', example());
  assert.ok(pre.data.duplicate_of, 'la previsualización avisa que ya existe');
});

test('JSON inválido: errores con semana, día, ejercicio y serie, sin cambios parciales', async () => {
  const bad = smallPlan({ name: 'Plan roto' });
  bad.weeks[1].workouts[0].exercises[0].sets[1].weight_kg = 'veinte';
  bad.weeks[2].workouts[1].exercises[0].section = 'piernas';
  bad.weeks[0].workouts[0].exercises.push({ slug: 'ejercicio-inexistente', sets: [{ reps: 10 }] });
  const plans = count('SELECT COUNT(*) c FROM training_plans');
  const pws = count('SELECT COUNT(*) c FROM plan_workouts');
  const exs = count('SELECT COUNT(*) c FROM exercises');
  const res = await t.client.post('/api/plans/import?create_exercises=1', bad);
  assert.equal(res.status, 422);
  const texts = res.data.errors.map((e) => e.text);
  assert.ok(texts.some((x) => x.includes('Semana 2 › Día 1') && x.includes('Ejercicio 1') && x.includes('Serie 1')), texts.join('\n'));
  const e1 = res.data.errors.find((e) => e.path === 'weeks[1].workouts[0].exercises[0].sets[1].weight_kg');
  assert.ok(e1, 'path exacto de la serie');
  assert.match(e1.where, /Semana 2 › Día 1 «Fuerza general» › Ejercicio 1 «press-plano-con-mancuernas» › Serie 1/);
  assert.ok(res.data.errors.some((e) => e.path === 'weeks[2].workouts[1].exercises[0].section'));
  assert.ok(res.data.errors.some((e) => /ejercicio-inexistente/.test(e.where) && /name/.test(e.message)));
  assert.equal(count('SELECT COUNT(*) c FROM training_plans'), plans);
  assert.equal(count('SELECT COUNT(*) c FROM plan_workouts'), pws);
  assert.equal(count('SELECT COUNT(*) c FROM exercises'), exs);
});

test('schema_version obligatorio y tipos/rangos validados', async () => {
  const p = smallPlan();
  delete p.schema_version;
  p.duration_weeks = 0;
  p.weeks[0].workouts[0].exercises[1].sets[0].reps = 8.5;
  const res = await t.client.post('/api/plans/import?dry_run=1', p);
  assert.equal(res.status, 422);
  const paths = res.data.errors.map((e) => e.path);
  assert.ok(paths.includes('schema_version'));
  assert.ok(paths.includes('duration_weeks'));
  assert.ok(paths.includes('weeks[0].workouts[0].exercises[1].sets[0].reps'));
});

test('ejercicios desconocidos: se detectan y se crean solo si se confirma', async () => {
  const p = smallPlan({ name: 'Con ejercicio nuevo', weeks: 1 });
  p.weeks[0].workouts[1].exercises.push({ slug: 'remo-landmine', name: 'Remo landmine', muscle_group: 'Espalda', weight_mode: 'total', sets: [{ weight_kg: 12.5, reps: 10 }] });
  const pre = await t.client.post('/api/plans/import?dry_run=1', p);
  assert.equal(pre.status, 200);
  assert.deepEqual(pre.data.summary.new_exercises.map((e) => e.slug), ['remo-landmine']);
  const blocked = await t.client.post('/api/plans/import', p);
  assert.equal(blocked.status, 422);
  assert.equal(count("SELECT COUNT(*) c FROM exercises WHERE slug = 'remo-landmine'"), 0);
  const ok = await t.client.post('/api/plans/import?create_exercises=1', p);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(count("SELECT COUNT(*) c FROM exercises WHERE slug = 'remo-landmine'"), 1);
  // Sin duplicar ejercicios existentes: mismo nombre con otro slug se asocia al existente.
  const q = smallPlan({ name: 'Por nombre', weeks: 1 });
  q.weeks[0].workouts[2].exercises.push({ slug: 'press-plano-mancuernas', name: 'Press plano con mancuernas', sets: [{ weight_kg: 20, reps: 8 }] });
  const r = await t.client.post('/api/plans/import?dry_run=1', q);
  assert.equal(r.data.summary.new_exercises.length, 0);
  assert.ok(r.data.warnings.some((w) => w.includes('press-plano-con-mancuernas')));
});

test('pesos decimales, por mancuerna, por tiempo y null se conservan', async () => {
  const p = smallPlan({ name: 'Decimales', weeks: 1 });
  p.weeks[0].workouts[0].exercises[0].sets[1].weight_kg = 12.5;
  p.weeks[0].workouts[0].exercises[1].sets[0].weight_kg = null;
  const res = await t.client.post('/api/plans/import', p);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const plan = (await t.client.get(`/api/plans/${res.data.plan_id}`)).data;
  const pw = (await t.client.get(`/api/plan-workouts/${plan.workouts[0].id}`)).data;
  assert.equal(pw.exercises[0].weight_mode, 'per_dumbbell');
  assert.equal(pw.exercises[0].sets[1].weight, 12.5);
  assert.equal(pw.exercises[1].sets[0].weight, null);
  assert.equal(pw.exercises[2].sets[0].duration_sec, 60);
  assert.equal(pw.exercises[2].sets[0].reps, null);
});

test('exportar e importar un plan sin perder información', async () => {
  const src = (await t.client.get('/api/plans')).data.find((p) => p.name === 'Fuerza e hipertrofia - Enero 2027');
  const exported = (await t.client.get(`/api/plans/${src.id}/export?status=0`)).data;
  const original = example();
  // El export normaliza: agrega campos explícitos (name, muscle_group, null). Comparamos lo planificado.
  const strip = (p) => p.weeks.map((w) => w.workouts.map((d) => [d.day, d.name, d.suggested_date, d.estimated_minutes, d.exercises.map((e) => [e.slug, e.section, e.weight_mode, e.rest_seconds, (e.sets || []).map((s) => [s.type, s.weight_kg ?? null, s.reps ?? null, s.duration_seconds ?? null])])]));
  assert.deepEqual(strip(exported), strip(original));
  // Reimportar el export es idempotente (mismo contenido = duplicado detectado).
  const again = await t.client.post('/api/plans/import', exported);
  assert.equal(again.data.duplicate, true);
  // Con otro nombre se importa como plan nuevo idéntico.
  exported.name = 'Copia por JSON';
  const copy = await t.client.post('/api/plans/import', exported);
  assert.equal(copy.status, 201);
  const reexp = (await t.client.get(`/api/plans/${copy.data.plan_id}/export?status=0`)).data;
  assert.deepEqual(strip(reexp), strip(original));
});

test('activar otro plan reemplaza solo los futuros pendientes y protege historial y sesión en curso', async () => {
  const { client, db } = t;
  const active = (await client.get('/api/plans/active')).data;
  // Hacemos el primer entrenamiento y dejamos el segundo en curso.
  const first = active.workouts[0];
  const w1 = (await client.post('/api/workouts', { plan_workout_id: first.id })).data;
  await client.post(`/api/workouts/${w1.id}/finish`, {});
  const second = (await client.get('/api/plans/active')).data.workouts[1];
  const w2 = (await client.post('/api/workouts', { plan_workout_id: second.id })).data;
  const pending = count("SELECT COUNT(*) c FROM plan_workouts WHERE plan_id = ? AND status = 'pending'", active.id);

  const p = smallPlan({ name: 'Plan siguiente' });
  const pre = await client.post('/api/plans/import?dry_run=1&activate=1', p);
  assert.equal(pre.data.would_replace.plan_id, active.id);
  assert.equal(pre.data.would_replace.workouts.length, pending - 1, 'el que está en curso no se reemplaza');
  assert.ok(pre.data.in_progress_workout);

  const doneBefore = JSON.stringify(db.prepare('SELECT * FROM workout_sets ORDER BY id').all());
  const res = await client.post('/api/plans/import?activate=1', p);
  assert.equal(res.status, 201);
  const old = (await client.get(`/api/plans/${active.id}`)).data;
  assert.equal(old.status, 'archived');
  assert.equal(old.workouts.find((w) => w.id === first.id).status, 'done');
  assert.equal(old.workouts.find((w) => w.id === second.id).status, 'pending');
  assert.equal(old.workouts.filter((w) => w.status === 'replaced').length, pending - 1);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM workout_sets ORDER BY id').all()), doneBefore, 'historial intacto');
  // La sesión en curso sigue y se puede finalizar.
  const fin = await client.post(`/api/workouts/${w2.id}/finish`, {});
  assert.equal(fin.status, 200);
  assert.equal(count("SELECT COUNT(*) c FROM training_plans WHERE status = 'active'"), 1);
});

test('rotación flexible: no avanza solo, saltar, reordenar, reprogramar, pausar', async () => {
  const { client } = t;
  const plan = (await client.get('/api/plans/active')).data;
  const [a, b, c] = plan.workouts;
  assert.equal(plan.next_workout_id, a.id);
  // Pasan días sin entrenar: sigue siendo el mismo próximo.
  assert.equal((await client.get('/api/home')).data.next.id, a.id);
  await client.post(`/api/plan-workouts/${b.id}/move`, { direction: 'next' });
  assert.equal((await client.get('/api/plans/active')).data.next_workout_id, b.id);
  await client.post(`/api/plan-workouts/${b.id}/move`, { direction: 'down' });
  assert.equal((await client.get('/api/plans/active')).data.next_workout_id, a.id);
  await client.post(`/api/plan-workouts/${a.id}/skip`, { reason: 'Tenis' });
  assert.equal((await client.get('/api/plans/active')).data.next_workout_id, b.id);
  await client.post(`/api/plan-workouts/${a.id}/unskip`);
  assert.equal((await client.get('/api/plans/active')).data.next_workout_id, a.id);
  const r = await client.put(`/api/plan-workouts/${c.id}`, { suggested_date: '2027-02-01' });
  assert.equal(r.data.suggested_date, '2027-02-01');
  await client.post(`/api/plans/${plan.id}/pause`);
  assert.equal((await client.get('/api/plans/active')).data.paused, true);
  await client.post(`/api/plans/${plan.id}/resume`);
  assert.equal((await client.get('/api/plans/active')).data.paused, false);
  // Saltar no cuenta como realizado.
  assert.equal(count("SELECT COUNT(*) c FROM workouts WHERE plan_workout_id = ?", a.id), 0);
});

test('solo un plan activo a la vez', async () => {
  const res = await t.client.post('/api/plans', { name: 'Manual', duration_weeks: 2, sessions_per_week: 2 });
  assert.equal(res.status, 201);
  await t.client.post(`/api/plans/${res.data.id}/activate`);
  assert.equal(count("SELECT COUNT(*) c FROM training_plans WHERE status = 'active'"), 1);
  assert.equal((await t.client.get('/api/plans/active')).data.id, res.data.id);
});

test('crear plan desde rutinas y duplicar plan', async () => {
  const routines = (await t.client.get('/api/routines')).data;
  const res = await t.client.post('/api/plans', { name: 'Desde rutinas', duration_weeks: 2, routine_ids: routines.map((r) => r.id) });
  assert.equal(res.status, 201);
  assert.equal(res.data.workouts.length, 2 * routines.length);
  const dup = await t.client.post(`/api/plans/${res.data.id}/duplicate`);
  assert.equal(dup.status, 201);
  assert.equal(dup.data.status, 'draft');
  assert.equal(dup.data.workouts.length, res.data.workouts.length);
});
