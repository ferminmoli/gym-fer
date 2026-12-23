'use strict';
// Catálogo de ejercicios: slugs estables y equivalencias de modo de carga.
const { slugify, norm } = require('./util');

// Modo de carga de una instancia de ejercicio (plan o sesión).
const WEIGHT_MODES = ['total', 'per_dumbbell', 'bodyweight', 'assisted', 'time', 'reps', 'band', 'none'];
const MODE_LABEL = {
  total: 'Peso total',
  per_dumbbell: 'Peso por mancuerna',
  bodyweight: 'Peso corporal (+ lastre)',
  assisted: 'Asistido (kg de asistencia)',
  time: 'Por tiempo',
  reps: 'Solo repeticiones',
  band: 'Banda elástica',
  none: 'Sin peso registrado',
};

// tracking del catálogo <-> weight_mode
function modeFromTracking(tracking, perDumbbell) {
  if (tracking === 'weight') return perDumbbell ? 'per_dumbbell' : 'total';
  return WEIGHT_MODES.includes(tracking) ? tracking : 'total';
}
function trackingFromMode(mode) {
  if (mode === 'total') return { tracking: 'weight', per_dumbbell: 0 };
  if (mode === 'per_dumbbell') return { tracking: 'weight', per_dumbbell: 1 };
  return { tracking: mode, per_dumbbell: 0 };
}
// Modo efectivo de un ejercicio de sesión (las filas históricas no tienen weight_mode).
const effectiveMode = (ex) => ex.weight_mode || modeFromTracking(ex.tracking, ex.per_dumbbell);

function uniqueSlug(db, base, excludeId = 0) {
  const root = slugify(base) || 'ejercicio';
  let slug = root;
  for (let n = 2; db.prepare('SELECT 1 FROM exercises WHERE slug = ? AND id != ?').get(slug, excludeId); n++) slug = `${root}-${n}`;
  return slug;
}

// Completa slugs faltantes (filas creadas por seeds o versiones anteriores).
function ensureSlugs(db) {
  const rows = db.prepare('SELECT id, name FROM exercises WHERE slug IS NULL OR slug = \'\' ORDER BY id').all();
  const upd = db.prepare('UPDATE exercises SET slug = ? WHERE id = ?');
  for (const r of rows) upd.run(uniqueSlug(db, r.name, r.id), r.id);
  return rows.length;
}

function findExercise(db, { slug, name }) {
  if (slug) {
    const bySlug = db.prepare('SELECT * FROM exercises WHERE slug = ?').get(slug);
    if (bySlug) return { ex: bySlug, by: 'slug' };
  }
  if (name) {
    const target = norm(name);
    const all = db.prepare('SELECT * FROM exercises').all();
    const byName = all.find((e) => norm(e.name) === target);
    if (byName) return { ex: byName, by: 'name' };
  }
  if (slug) {
    // Slug "parecido": mismas palabras sin conectores (press-plano-mancuernas ~ press-plano-con-mancuernas).
    const key = (s) => s.split('-').filter((w) => !['de', 'con', 'en', 'a', 'al', 'la', 'el', 'y'].includes(w)).join('-');
    const k = key(slug);
    const all = db.prepare('SELECT * FROM exercises').all();
    const close = all.filter((e) => e.slug && key(e.slug) === k);
    if (close.length === 1) return { ex: close[0], by: 'similar' };
  }
  return null;
}

function createExercise(db, { name, slug, muscle_group, tracking, per_dumbbell, shoulder_caution, notes }) {
  const finalSlug = slug && !db.prepare('SELECT 1 FROM exercises WHERE slug = ?').get(slug) ? slug : uniqueSlug(db, slug || name);
  const id = db
    .prepare('INSERT INTO exercises (name, slug, muscle_group, tracking, per_dumbbell, shoulder_caution, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(name, finalSlug, muscle_group || 'Otro', tracking || 'weight', per_dumbbell ? 1 : 0, shoulder_caution ? 1 : 0, notes || null).lastInsertRowid;
  return db.prepare('SELECT * FROM exercises WHERE id = ?').get(id);
}

module.exports = { WEIGHT_MODES, MODE_LABEL, modeFromTracking, trackingFromMode, effectiveMode, uniqueSlug, ensureSlugs, findExercise, createExercise };
