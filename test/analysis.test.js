'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot, example, PASSWORD } = require('./helpers');

let t;
before(async () => {
  t = await boot();
  await t.client.post('/api/plans/import?activate=1', example());
  const plan = (await t.client.get('/api/plans/active')).data;
  const w = (await t.client.post('/api/workouts', { plan_workout_id: plan.next_workout_id })).data;
  await t.client.patch(`/api/sets/${w.exercises[0].sets[1].id}`, { weight: 130 });
  await t.client.patch(`/api/sets/${w.exercises[1].sets[3].id}`, { skipped: true });
  await t.client.post(`/api/workouts/${w.id}/finish`, { energy: 8, fatigue: 4, shoulder_pain: 1 });
});
after(async () => { await t.close(); });

test('contexto completo para ChatGPT: perfil, plan, planificado vs realizado, sin secretos', async () => {
  const res = await t.client.get('/api/ai/export?kind=full');
  assert.equal(res.status, 200);
  const ctx = res.data;
  for (const k of ['profile', 'active_plan', 'upcoming_workouts', 'summary', 'workouts', 'personal_records', 'exercise_progress', 'exercise_catalog', 'plan_format', 'instructions_for_assistant', 'rules']) assert.ok(k in ctx, k);
  assert.equal(ctx.import_schema_version, '1.0');
  assert.equal(ctx.timezone, 'America/Argentina/Buenos_Aires');
  assert.equal(ctx.profile.height_cm, 180);
  assert.equal(ctx.profile.reference_weight_kg, 72);
  assert.ok(ctx.profile.body_weight_history.length >= 1);
  assert.equal(ctx.active_plan.weeks.length, 4);
  assert.equal(ctx.active_plan.progress.completed, 1);
  assert.equal(ctx.upcoming_workouts[0].name, 'Hipertrofia y complementarios');
  const last = ctx.workouts[ctx.workouts.length - 1];
  assert.equal(last.source, 'plan');
  assert.equal(last.energy, 8);
  const prensa = last.exercises[0];
  assert.deepEqual(prensa.sets[1].planned, { weight_kg: 125, reps: 8, duration_seconds: null });
  assert.deepEqual(prensa.sets[1].actual, { weight_kg: 130, reps: 8, duration_seconds: null });
  assert.equal(prensa.sets[1].modified, true);
  assert.equal(last.exercises[1].sets[3].status, 'skipped');
  assert.equal(last.totals.sets_skipped, 1);
  // Historial sin plan: planned = null (no se inventa).
  const seeded = ctx.workouts.find((w) => w.source === 'historical');
  assert.ok(seeded.exercises[0].sets.every((s) => s.planned === null));
  // Sin secretos ni configuración interna.
  const text = JSON.stringify(ctx);
  for (const bad of [PASSWORD, 'token_hash', 'gym_sid', 'expires_at', 'default_rest_sec', 'auto_rest', 'APP_PASSWORD', t.client.cookie.split('=')[1]]) {
    assert.ok(!text.includes(bad), `no debe incluir ${bad}`);
  }
});

test('exportaciones por período y por tipo', async () => {
  const h4 = (await t.client.get('/api/ai/export?kind=history&weeks=4')).data;
  assert.ok(h4.period.from);
  assert.ok(h4.workouts.every((w) => w.date >= h4.period.from));
  const all = (await t.client.get('/api/ai/export?kind=history')).data;
  assert.ok(all.workouts.length >= h4.workouts.length);
  const range = (await t.client.get('/api/ai/export?kind=full&from=2026-12-14&to=2026-12-16')).data;
  assert.deepEqual(range.workouts.map((w) => w.date), ['2026-12-14', '2026-12-16']);
  const cat = (await t.client.get('/api/ai/export?kind=catalog')).data;
  assert.ok(cat.exercise_catalog.find((e) => e.slug === 'press-plano-con-mancuernas' && e.default_weight_mode === 'per_dumbbell'));
  const prof = (await t.client.get('/api/ai/export?kind=profile')).data;
  assert.equal(prof.profile.trains_fasted, true);
  const plan = (await t.client.get('/api/ai/export?kind=plan')).data;
  assert.equal(plan.active_plan.name, 'Fuerza e hipertrofia - Enero 2027');
  assert.equal((await t.client.get('/api/ai/export?kind=nope')).status, 400);
});

test('formato del plan disponible desde la app (esquema, ejemplo, guía)', async () => {
  const f = (await t.client.get('/api/plan-format')).data;
  assert.equal(f.schema_version, '1.0');
  assert.ok(f.schema && f.schema.$schema);
  assert.equal(f.example.weeks.length, 4);
  assert.match(f.guide_markdown, /schema_version/);
});

test('todo requiere autenticación', async () => {
  for (const u of ['/api/ai/export?kind=full', '/api/plans', '/api/plan-format', '/api/home', '/api/export']) {
    const r = await fetch(`${t.base}${u}`);
    assert.equal(r.status, 401, u);
  }
});
