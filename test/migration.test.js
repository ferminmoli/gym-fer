'use strict';
// Migra una base creada por la versión anterior (fixture v1, con el historial
// real sembrado y un entrenamiento del flujo viejo) y verifica que nada se pierda.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gymfer-mig-'));
const dbPath = path.join(dir, 'gym.db');
fs.copyFileSync(path.join(__dirname, 'fixtures', 'v1-gym.db'), dbPath);
process.env.DB_PATH = dbPath;
process.env.TZ = 'UTC';

const raw = require('better-sqlite3')(dbPath, { readonly: true });
const snap = (t) => raw.prepare(`SELECT * FROM ${t} ORDER BY id`).all();
const OLD = {
  exercises: snap('exercises'),
  routines: snap('routines'),
  routine_exercises: snap('routine_exercises'),
  workouts: snap('workouts'),
  workout_exercises: snap('workout_exercises'),
  workout_sets: snap('workout_sets'),
  body_weights: snap('body_weights'),
  profile: raw.prepare('SELECT * FROM profile').get(),
};
raw.close();

const { db, migrate } = require('../src/db');
const pick = (row, keys) => Object.fromEntries(keys.map((k) => [k, row[k]]));

test('la migración conserva todos los datos existentes y crea backup', () => {
  const applied = migrate();
  assert.deepEqual(applied, [2]);
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('gym.db.pre-migration-2-')), 'backup previo');
  require('../src/seed').runSeeds();
  for (const t of ['exercises', 'routines', 'routine_exercises', 'workouts', 'workout_exercises', 'workout_sets', 'body_weights']) {
    const now = db.prepare(`SELECT * FROM ${t} ORDER BY id`).all();
    assert.equal(now.length, OLD[t].length, `${t}: misma cantidad`);
    now.forEach((r, i) => assert.deepEqual(pick(r, Object.keys(OLD[t][i])), OLD[t][i], `${t}#${r.id} intacto`));
  }
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  assert.equal(db.pragma('integrity_check')[0].integrity_check, 'ok');
});

test('perfil: se completan campos nuevos sin pisar lo editado', () => {
  const p = db.prepare('SELECT * FROM profile WHERE id = 1').get();
  assert.equal(p.goal, 'Fuerza (editado)');
  assert.equal(p.age, 40);
  assert.equal(p.reference_weight_kg, 72);
  assert.equal(p.fasted, 1);
  assert.equal(p.preferences, 'Evitar sentadillas');
});

test('catálogo con slugs estables y únicos', () => {
  const rows = db.prepare('SELECT slug FROM exercises').all();
  assert.ok(rows.every((r) => /^[a-z0-9-]+$/.test(r.slug)));
  assert.equal(new Set(rows.map((r) => r.slug)).size, rows.length);
  assert.equal(db.prepare("SELECT slug FROM exercises WHERE name = 'Press plano con mancuernas'").get().slug, 'press-plano-con-mancuernas');
});

test('historial viejo: métricas iguales y series no marcadas siguen como no realizadas', () => {
  const { loadWorkout } = require('../src/workouts');
  const old = db.prepare("SELECT id FROM workouts WHERE name = 'Día 1 · app vieja'").get();
  const w = loadWorkout(old.id);
  assert.equal(w.status, 'done');
  assert.equal(w.plan_workout_id, null);
  assert.deepEqual(w.exercises[0].sets.map((s) => s.status), ['done', 'done', 'skipped']);
  assert.equal(w.metrics.volume, 22.5 * 8 * 2); // por mancuerna, solo la efectiva realizada
  assert.equal(w.metrics.sets_skipped, 1);
  assert.equal(w.metrics.sets_modified, 0, 'sin plan no hay "modificaciones" inventadas');
  const seeded = loadWorkout(db.prepare("SELECT id FROM workouts WHERE name = 'Día 1 · Fuerza general'").get().id);
  assert.equal(seeded.metrics.sets_done, 20);
});

test('la migración es idempotente', () => {
  assert.deepEqual(migrate(), []);
});
