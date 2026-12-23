'use strict';
const express = require('express');
const { db } = require('./db');
const { MUSCLE_GROUPS } = require('./seed');
const { validateRoutineImport, ROUTINE_FORMAT } = require('./import');
const text = require('./text');
const calc = require('./calc');
const W = require('./workouts');
const plans = require('./plans');
const analysis = require('./analysis');
const stats = require('./stats');
const { WEIGHT_MODES, MODE_LABEL, createExercise, uniqueSlug, effectiveMode } = require('./catalog');
const { SECTIONS, SECTION_LABEL, SCHEMA_VERSION } = require('./plan-format');
const { dateAR, addDays } = require('./time');

const router = express.Router();
const TRACKINGS = ['weight', 'bodyweight', 'assisted', 'time', 'reps', 'band', 'none'];
const now = () => new Date().toISOString();

const { fail } = require('./util');
const int = (v) => Number.parseInt(v, 10);

// Normaliza un número opcional. undefined = no tocar; '' / null = NULL (desconocido).
function optNum(v, { min = 0, max = 100000, integer = false, field = 'valor' } = {}) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) fail(400, `${field} inválido`);
  return integer ? Math.round(n) : Math.round(n * 100) / 100;
}
// Notas libres del entrenamiento: se guardan tal cual (saltos de línea incluidos). Solo se normaliza \r\n y el espacio final.
const NOTES_MAX = 20000;
function notesText(v) {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const t = String(v).replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  if (t.length > NOTES_MAX) fail(400, `Las notas superan los ${NOTES_MAX} caracteres`);
  return t.trim() ? t : null;
}
const optText = (v, max = 2000) => (v === undefined ? undefined : v === null ? null : String(v).slice(0, max).trim() || null);

function buildUpdate(table, id, fields) {
  const keys = Object.keys(fields).filter((k) => fields[k] !== undefined);
  if (!keys.length) return 0;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`;
  return db.prepare(sql).run({ ...fields, id }).changes;
}

// ---------- Perfil y peso corporal ----------
router.get('/meta', (req, res) =>
  res.json({ muscle_groups: MUSCLE_GROUPS, trackings: TRACKINGS, weight_modes: WEIGHT_MODES, mode_labels: MODE_LABEL, sections: SECTIONS, section_labels: SECTION_LABEL, schema_version: SCHEMA_VERSION, today: dateAR() })
);

router.get('/profile', (req, res) => res.json(db.prepare('SELECT * FROM profile WHERE id = 1').get()));

router.put('/profile', (req, res) => {
  const b = req.body || {};
  buildUpdate('profile', 1, {
    name: b.name !== undefined ? optText(b.name, 80) || 'Fermín' : undefined,
    age: optNum(b.age, { max: 120, integer: true, field: 'edad' }),
    height_cm: optNum(b.height_cm, { max: 260, field: 'altura' }),
    goal: optText(b.goal, 200),
    frequency_per_week: optNum(b.frequency_per_week, { max: 14, integer: true, field: 'frecuencia' }),
    session_minutes: optText(b.session_minutes, 40),
    schedule: optText(b.schedule, 80),
    complementary: optText(b.complementary, 200),
    injuries: optText(b.injuries, 300),
    restrictions: optText(b.restrictions, 300),
    notes: optText(b.notes, 2000),
    reference_weight_kg: optNum(b.reference_weight_kg, { min: 20, max: 400, field: 'peso de referencia' }),
    fasted: b.fasted !== undefined ? (b.fasted === null ? null : b.fasted ? 1 : 0) : undefined,
    preferences: optText(b.preferences, 500),
    default_rest_sec: b.default_rest_sec !== undefined ? optNum(b.default_rest_sec, { max: 900, integer: true, field: 'descanso' }) ?? 90 : undefined,
    auto_rest: b.auto_rest !== undefined ? (b.auto_rest ? 1 : 0) : undefined,
    updated_at: now(),
  });
  res.json(db.prepare('SELECT * FROM profile WHERE id = 1').get());
});

router.get('/bodyweights', (req, res) => res.json(db.prepare('SELECT * FROM body_weights ORDER BY date DESC').all()));

router.post('/bodyweights', (req, res) => {
  const { date, weight_kg } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) fail(400, 'Fecha inválida');
  const w = optNum(weight_kg, { min: 20, max: 400, field: 'peso' });
  if (w == null) fail(400, 'Peso requerido');
  db.prepare(`INSERT INTO body_weights (date, weight_kg) VALUES (?, ?)
    ON CONFLICT(date) DO UPDATE SET weight_kg = excluded.weight_kg`).run(date, w);
  res.json(db.prepare('SELECT * FROM body_weights WHERE date = ?').get(date));
});

router.delete('/bodyweights/:id', (req, res) => {
  db.prepare('DELETE FROM body_weights WHERE id = ?').run(int(req.params.id));
  res.json({ ok: true });
});

// ---------- Ejercicios ----------
router.get('/exercises', (req, res) => {
  res.json(
    db.prepare(`SELECT e.*, (SELECT COUNT(*) FROM workout_exercises we WHERE we.exercise_id = e.id) AS uses
      FROM exercises e ORDER BY e.muscle_group, e.name`).all()
  );
});

function exerciseFields(b) {
  if (b.muscle_group !== undefined && !MUSCLE_GROUPS.includes(b.muscle_group)) fail(400, 'Grupo muscular inválido');
  if (b.tracking !== undefined && !TRACKINGS.includes(b.tracking)) fail(400, 'Tipo de registro inválido');
  return {
    name: b.name !== undefined ? optText(b.name, 80) : undefined,
    muscle_group: b.muscle_group,
    tracking: b.tracking,
    per_dumbbell: b.per_dumbbell !== undefined ? (b.per_dumbbell ? 1 : 0) : undefined,
    shoulder_caution: b.shoulder_caution !== undefined ? (b.shoulder_caution ? 1 : 0) : undefined,
    notes: optText(b.notes, 500),
    archived: b.archived !== undefined ? (b.archived ? 1 : 0) : undefined,
  };
}

router.post('/exercises', (req, res) => {
  const f = exerciseFields(req.body || {});
  if (!f.name) fail(400, 'Nombre requerido');
  if (db.prepare('SELECT 1 FROM exercises WHERE name = ?').get(f.name)) fail(409, 'Ya existe un ejercicio con ese nombre');
  const ex = createExercise(db, { name: f.name, muscle_group: f.muscle_group, tracking: f.tracking, per_dumbbell: f.per_dumbbell, shoulder_caution: f.shoulder_caution, notes: f.notes });
  res.status(201).json(ex);
});

router.put('/exercises/:id', (req, res) => {
  const id = int(req.params.id);
  const f = exerciseFields(req.body || {});
  if (f.name === null) fail(400, 'Nombre requerido');
  if (f.name) {
    const dup = db.prepare('SELECT id FROM exercises WHERE name = ? AND id != ?').get(f.name, id);
    if (dup) fail(409, 'Ya existe un ejercicio con ese nombre');
  }
  if (!buildUpdate('exercises', id, f) && !db.prepare('SELECT 1 FROM exercises WHERE id = ?').get(id)) fail(404, 'No existe');
  res.json(db.prepare('SELECT * FROM exercises WHERE id = ?').get(id));
});

router.delete('/exercises/:id', (req, res) => {
  const id = int(req.params.id);
  const used =
    db.prepare('SELECT COUNT(*) c FROM workout_exercises WHERE exercise_id = ?').get(id).c +
    db.prepare('SELECT COUNT(*) c FROM routine_exercises WHERE exercise_id = ?').get(id).c +
    db.prepare('SELECT COUNT(*) c FROM plan_exercises WHERE exercise_id = ?').get(id).c;
  if (used) {
    db.prepare('UPDATE exercises SET archived = 1 WHERE id = ?').run(id);
    return res.json({ ok: true, archived: true });
  }
  db.prepare('DELETE FROM exercises WHERE id = ?').run(id);
  res.json({ ok: true, deleted: true });
});

// ---------- Rutinas (plantillas) ----------
function loadRoutine(id) {
  const r = db.prepare('SELECT * FROM routines WHERE id = ?').get(id);
  if (!r) return null;
  r.exercises = db
    .prepare(`SELECT re.*, e.name, e.muscle_group, e.tracking, e.shoulder_caution
      FROM routine_exercises re JOIN exercises e ON e.id = re.exercise_id
      WHERE re.routine_id = ? ORDER BY re.position, re.id`)
    .all(id)
    .map((x) => ({ ...x, sets: JSON.parse(x.sets_json), sets_json: undefined }));
  const last = db.prepare("SELECT started_at FROM workouts WHERE routine_id = ? AND status = 'done' ORDER BY started_at DESC LIMIT 1").get(id);
  r.last_done = last ? last.started_at : null;
  return r;
}

function cleanSets(sets) {
  if (!Array.isArray(sets)) return [];
  return sets.slice(0, 30).map((s) => ({
    kind: s && s.kind === 'warmup' ? 'warmup' : 'working',
    weight: optNum(s && s.weight, { max: 2000, field: 'peso' }) ?? null,
    reps: optNum(s && s.reps, { max: 1000, integer: true, field: 'repeticiones' }) ?? null,
    duration_sec: optNum(s && s.duration_sec, { max: 36000, integer: true, field: 'duración' }) ?? null,
  }));
}

function saveRoutineExercises(routineId, exercises) {
  if (!Array.isArray(exercises)) fail(400, 'exercises debe ser una lista');
  db.prepare('DELETE FROM routine_exercises WHERE routine_id = ?').run(routineId);
  const ins = db.prepare(`INSERT INTO routine_exercises (routine_id, exercise_id, position, rest_sec, per_dumbbell, notes, sets_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  exercises.forEach((x, i) => {
    const ex = db.prepare('SELECT id, per_dumbbell FROM exercises WHERE id = ?').get(int(x.exercise_id));
    if (!ex) fail(400, `Ejercicio inexistente: ${x.exercise_id}`);
    ins.run(
      routineId,
      ex.id,
      i,
      optNum(x.rest_sec, { max: 900, integer: true, field: 'descanso' }) ?? null,
      x.per_dumbbell === undefined ? ex.per_dumbbell : x.per_dumbbell ? 1 : 0,
      optText(x.notes, 500) ?? null,
      JSON.stringify(cleanSets(x.sets))
    );
  });
}

function weekdayOf(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = int(v);
  if (!(n >= 0 && n <= 6)) fail(400, 'Día inválido');
  return n;
}

router.get('/routines', (req, res) => {
  const ids = db.prepare('SELECT id FROM routines ORDER BY position, id').all();
  res.json(ids.map((r) => loadRoutine(r.id)));
});

router.get('/routines/:id', (req, res) => {
  const r = loadRoutine(int(req.params.id));
  if (!r) fail(404, 'Rutina inexistente');
  res.json(r);
});

router.post('/routines', (req, res) => {
  const b = req.body || {};
  const name = optText(b.name, 100);
  if (!name) fail(400, 'Nombre requerido');
  const id = db.transaction(() => {
    const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 p FROM routines').get().p;
    const rid = db.prepare('INSERT INTO routines (name, position, weekday, notes) VALUES (?, ?, ?, ?)').run(name, pos, weekdayOf(b.weekday) ?? null, optText(b.notes) ?? null).lastInsertRowid;
    saveRoutineExercises(rid, b.exercises || []);
    return rid;
  })();
  res.status(201).json(loadRoutine(id));
});

router.put('/routines/:id', (req, res) => {
  const id = int(req.params.id);
  const b = req.body || {};
  if (!db.prepare('SELECT 1 FROM routines WHERE id = ?').get(id)) fail(404, 'Rutina inexistente');
  if (b.name !== undefined && !optText(b.name, 100)) fail(400, 'Nombre requerido');
  db.transaction(() => {
    buildUpdate('routines', id, { name: optText(b.name, 100), weekday: weekdayOf(b.weekday), notes: optText(b.notes), updated_at: now() });
    if (b.exercises !== undefined) saveRoutineExercises(id, b.exercises);
  })();
  res.json(loadRoutine(id));
});

router.post('/routines/:id/duplicate', (req, res) => {
  const src = loadRoutine(int(req.params.id));
  if (!src) fail(404, 'Rutina inexistente');
  const id = db.transaction(() => {
    const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 p FROM routines').get().p;
    const rid = db.prepare('INSERT INTO routines (name, position, weekday, notes) VALUES (?, ?, ?, ?)').run(`${src.name} (copia)`, pos, null, src.notes).lastInsertRowid;
    saveRoutineExercises(rid, src.exercises);
    return rid;
  })();
  res.status(201).json(loadRoutine(id));
});

router.post('/routines/order', (req, res) => {
  const ids = (req.body && req.body.ids) || [];
  const upd = db.prepare('UPDATE routines SET position = ? WHERE id = ?');
  db.transaction(() => ids.forEach((id, i) => upd.run(i, int(id))))();
  res.json({ ok: true });
});

router.delete('/routines/:id', (req, res) => {
  // El historial queda intacto: workouts.routine_id pasa a NULL.
  db.prepare('DELETE FROM routines WHERE id = ?').run(int(req.params.id));
  res.json({ ok: true });
});

// ---------- Entrenamientos (sesiones) ----------
const { loadWorkout } = W;

function workoutSummaryRow(w) {
  const full = loadWorkout(w.id, { withPrevious: false });
  return { ...w, metrics: full.metrics, plan: full.plan || null, exercise_names: full.exercises.map((e) => e.name) };
}

router.get('/workouts', (req, res) => {
  let rows;
  if (req.query.month && /^\d{4}-\d{2}$/.test(req.query.month)) {
    rows = db
      .prepare(`SELECT * FROM workouts WHERE strftime('%Y-%m', started_at, '-3 hours') = ? ORDER BY started_at DESC`)
      .all(req.query.month);
  } else {
    const limit = Math.min(int(req.query.limit) || 50, 500);
    rows = db.prepare('SELECT * FROM workouts ORDER BY started_at DESC LIMIT ?').all(limit);
  }
  res.json(rows.map(workoutSummaryRow));
});

router.get('/workouts/active', (req, res) => {
  const id = W.activeWorkoutId();
  res.json(id ? loadWorkout(id) : null);
});

router.get('/workouts/:id', (req, res) => {
  const w = loadWorkout(int(req.params.id));
  if (!w) fail(404, 'Entrenamiento inexistente');
  res.json(w);
});

router.post('/workouts', (req, res) => {
  const b = req.body || {};
  try {
    const id = W.startWorkout(
      { plan_workout_id: b.plan_workout_id ? int(b.plan_workout_id) : null, routine_id: b.routine_id ? int(b.routine_id) : null, name: optText(b.name, 100) },
      { loadRoutine, loadPlanWorkout: plans.loadPlanWorkout }
    );
    res.status(201).json(loadWorkout(id));
  } catch (e) {
    if (e.status === 409 && e.details && e.details.workout_id) return res.status(409).json({ error: e.message, workout: loadWorkout(e.details.workout_id) });
    throw e;
  }
});

const scaleOf = (v, f, min = 0) => optNum(v, { min, max: 10, integer: true, field: f });

router.patch('/workouts/:id', (req, res) => {
  const id = int(req.params.id);
  const b = req.body || {};
  const w = db.prepare('SELECT * FROM workouts WHERE id = ?').get(id);
  if (!w) fail(404, 'Entrenamiento inexistente');
  const iso = (v, field) => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) fail(400, `${field} inválida`);
    return d.toISOString();
  };
  const f = {
    name: b.name !== undefined ? optText(b.name, 100) || w.name : undefined,
    started_at: b.started_at !== undefined ? iso(b.started_at, 'Fecha de inicio') || w.started_at : undefined,
    ended_at: iso(b.ended_at, 'Fecha de fin'),
    duration_sec: optNum(b.duration_sec, { max: 86400, integer: true, field: 'duración' }),
    energy: scaleOf(b.energy, 'energía'),
    fatigue: scaleOf(b.fatigue, 'fatiga'),
    shoulder_pain: scaleOf(b.shoulder_pain, 'molestia de hombro'),
    discomfort: optText(b.discomfort),
    notes: notesText(b.notes),
    updated_at: now(),
  };
  buildUpdate('workouts', id, f);
  res.json(loadWorkout(id));
});

// Notas: se pueden escribir en cualquier momento (en curso o finalizado). No tocan series ni estadísticas.
router.put('/workouts/:id/notes', (req, res) => {
  const id = int(req.params.id);
  const b = req.body || {};
  if (!('notes' in b)) fail(400, 'Falta "notes"');
  res.json(W.setNotes(id, notesText(b.notes)));
});

// Finalizar: confirma todas las series no omitidas. Controles opcionales.
router.post('/workouts/:id/finish', (req, res) => {
  const id = int(req.params.id);
  const b = req.body || {};
  W.finishWorkout(id, {
    energy: scaleOf(b.energy, 'energía', 1),
    fatigue: scaleOf(b.fatigue, 'fatiga', 1),
    shoulder_pain: scaleOf(b.shoulder_pain, 'molestia de hombro'),
    discomfort: optText(b.discomfort) ?? null,
    // Sin "notes" en el cuerpo se conservan las notas escritas durante el entrenamiento.
    notes: notesText(b.notes),
  });
  const full = loadWorkout(id);
  full.prs = calc.prsInWorkout(db, full);
  res.json(full);
});

// Abandonar (en curso) o eliminar del historial. El entrenamiento del plan vuelve a pendiente.
router.delete('/workouts/:id', (req, res) => {
  W.deleteWorkout(int(req.params.id));
  res.json({ ok: true });
});

router.post('/workouts/:id/exercises', (req, res) => {
  const wid = int(req.params.id);
  W.addExtraExercise(wid, int(req.body && req.body.exercise_id));
  res.status(201).json(loadWorkout(wid));
});

router.post('/workouts/:id/exercises/order', (req, res) => {
  const wid = int(req.params.id);
  const ids = (req.body && req.body.ids) || [];
  const upd = db.prepare('UPDATE workout_exercises SET position = ? WHERE id = ? AND workout_id = ?');
  db.transaction(() => ids.forEach((id, i) => upd.run(i, int(id), wid)))();
  W.touch(wid);
  res.json(loadWorkout(wid));
});

router.patch('/workout-exercises/:id', (req, res) => {
  const id = int(req.params.id);
  const we = W.weOwner(id);
  const b = req.body || {};
  if (b.weight_mode !== undefined && !WEIGHT_MODES.includes(b.weight_mode)) fail(400, 'Modo de carga inválido');
  buildUpdate('workout_exercises', id, {
    rest_sec: optNum(b.rest_sec, { max: 900, integer: true, field: 'descanso' }),
    weight_mode: b.weight_mode,
    per_dumbbell: b.weight_mode !== undefined ? (b.weight_mode === 'per_dumbbell' ? 1 : 0) : b.per_dumbbell !== undefined ? (b.per_dumbbell ? 1 : 0) : undefined,
    notes: optText(b.notes, 500),
  });
  if (b.skipped !== undefined) W.setExerciseSkipped(id, !!b.skipped);
  W.touch(we.workout_id);
  res.json(loadWorkout(we.workout_id));
});

router.post('/workout-exercises/:id/restore', (req, res) => res.json(loadWorkout(W.restoreExercise(int(req.params.id)))));

router.post('/workout-exercises/:id/replace', (req, res) => {
  const wid = W.replaceExercise(int(req.params.id), int(req.body && req.body.exercise_id));
  res.json(loadWorkout(wid));
});

// Quitar solo ejercicios no planificados; los planificados se omiten (queda registro).
router.delete('/workout-exercises/:id', (req, res) => {
  const id = int(req.params.id);
  const we = W.weOwner(id);
  if (we.origin === 'plan' || we.origin === 'routine') fail(409, 'Es un ejercicio planificado: omitilo en lugar de quitarlo.');
  db.prepare('DELETE FROM workout_exercises WHERE id = ?').run(id);
  W.touch(we.workout_id);
  res.json(loadWorkout(we.workout_id));
});

router.post('/workout-exercises/:id/sets', (req, res) => {
  const wid = W.addSet(int(req.params.id), req.body && req.body.kind);
  res.status(201).json(loadWorkout(wid));
});

router.patch('/sets/:id', (req, res) => {
  const id = int(req.params.id);
  const s = W.setOwner(id);
  const b = req.body || {};
  const f = {
    weight: optNum(b.weight, { max: 2000, field: 'peso' }),
    reps: optNum(b.reps, { max: 1000, integer: true, field: 'repeticiones' }),
    duration_sec: optNum(b.duration_sec, { max: 36000, integer: true, field: 'duración' }),
    kind: b.kind !== undefined ? (b.kind === 'warmup' ? 'warmup' : 'working') : undefined,
    notes: optText(b.notes, 300),
  };
  if (b.restore) {
    if (!s.has_plan) fail(400, 'La serie no tiene valores planificados');
    Object.assign(f, { weight: s.planned_weight, reps: s.planned_reps, duration_sec: s.planned_duration_sec, kind: s.planned_kind || s.kind });
    b.skipped = false;
  }
  if (b.skipped !== undefined) {
    f.skipped = b.skipped ? 1 : 0;
    if (s.workout_status === 'done') {
      f.done = b.skipped ? 0 : 1;
      f.done_at = b.skipped ? null : s.done_at || now();
    }
  }
  if (b.done !== undefined && s.workout_status === 'done') {
    // Compatibilidad: en el historial, done y skipped son complementarios.
    f.done = b.done ? 1 : 0;
    f.skipped = b.done ? 0 : 1;
    f.done_at = b.done ? s.done_at || now() : null;
  }
  db.transaction(() => {
    buildUpdate('workout_sets', id, f);
    W.touch(s.workout_id);
  })();
  const row = db.prepare('SELECT * FROM workout_sets WHERE id = ?').get(id);
  res.json({ ...row, modified: calc.setModified(row) });
});

router.delete('/sets/:id', (req, res) => {
  const id = int(req.params.id);
  const s = W.setOwner(id);
  if (s.has_plan && s.workout_status === 'active') fail(409, 'Es una serie planificada: marcala como no realizada.');
  db.prepare('DELETE FROM workout_sets WHERE id = ?').run(id);
  res.json(loadWorkout(s.workout_id));
});

// ---------- Inicio ----------
router.get('/home', (req, res) => {
  const profile = db.prepare('SELECT * FROM profile WHERE id = 1').get();
  const activeId = W.activeWorkoutId();
  const today = dateAR();
  const plan = plans.activePlan();
  let next = null, upcoming = [];
  if (plan) {
    const pend = plan.workouts.filter((w) => w.status === 'pending');
    if (pend.length) next = plans.loadPlanWorkout(pend[0].id);
    upcoming = pend.slice(1, 4);
  }
  // Rutinas (sin plan activo): rotación tras la última rutina hecha.
  let suggested = null, reason = null;
  if (!plan) {
    const routines = db.prepare('SELECT id, name, weekday, position FROM routines ORDER BY position, id').all();
    const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
    suggested = routines.find((r) => r.weekday === dow) || null;
    reason = suggested ? 'Planificada para hoy' : null;
    if (!suggested && routines.length) {
      const last = db.prepare("SELECT routine_id FROM workouts WHERE status = 'done' AND routine_id IS NOT NULL ORDER BY started_at DESC LIMIT 1").get();
      const idx = last ? routines.findIndex((r) => r.id === last.routine_id) : -1;
      suggested = routines[(idx + 1) % routines.length];
      reason = last ? 'Sigue en tu rotación' : 'Primera de tu lista';
    }
  }
  const recent = db.prepare("SELECT * FROM workouts WHERE status = 'done' ORDER BY started_at DESC LIMIT 4").all().map(workoutSummaryRow);
  const todayDone = recent.filter((w) => dateAR(w.started_at) === today);
  const bw = db.prepare('SELECT * FROM body_weights ORDER BY date DESC LIMIT 2').all();
  res.json({
    today,
    profile,
    active: activeId ? loadWorkout(activeId) : null,
    plan: plan ? { ...plan, workouts: undefined } : null,
    next,
    upcoming,
    suggested: suggested ? loadRoutine(suggested.id) : null,
    suggested_reason: reason,
    today_done: todayDone,
    recent,
    week: calc.weekSummary(db, plan ? plan.sessions_per_week : null),
    body_weight: bw[0] || null,
    body_weight_prev: bw[1] || null,
  });
});

// ---------- Estadísticas ----------
router.get('/stats/overview', (req, res) => {
  const weeks = Math.min(int(req.query.weeks) || 12, 104);
  res.json(calc.overview(db, loadWorkout, weeks));
});

router.get('/stats/exercises', (req, res) => {
  // Ejercicios con al menos una serie con datos.
  res.json(
    db.prepare(`SELECT e.id, e.name, e.muscle_group, e.tracking, COUNT(DISTINCT we.workout_id) AS sessions
      FROM exercises e JOIN workout_exercises we ON we.exercise_id = e.id
      JOIN workouts w ON w.id = we.workout_id AND w.status = 'done'
      JOIN workout_sets s ON s.workout_exercise_id = we.id AND s.done = 1 AND ${W.HAS_VALUE}
      GROUP BY e.id ORDER BY sessions DESC, e.name`).all()
  );
});

router.get('/stats/exercise/:id', (req, res) => {
  res.json(calc.exerciseHistory(db, int(req.params.id)));
});

router.get('/stats/prs', (req, res) => res.json(calc.allPrs(db)));

router.get('/stats/plan', (req, res) => {
  const weeks = Math.min(int(req.query.weeks) || 8, 104);
  res.json(stats.planStats(db, { weeks }));
});

// ---------- Análisis con IA (solo exportación; sin APIs externas) ----------
router.get('/ai/export', (req, res) => {
  const kind = String(req.query.kind || 'full');
  const out = analysis.exportFor(kind, { from: req.query.from, to: req.query.to, weeks: req.query.weeks ? int(req.query.weeks) : null });
  if (!out) fail(400, 'Tipo de exportación inválido');
  if (req.query.download === '1') res.setHeader('Content-Disposition', `attachment; filename="gym-fer-${kind}-${dateAR()}.json"`);
  res.json(out);
});

router.get('/plan-format', (req, res) => res.json(analysis.planFormat()));

// ---------- Exportación / importación ----------
router.get('/export', (req, res) => {
  const all = (t, order = 'id') => db.prepare(`SELECT * FROM ${t} ORDER BY ${order}`).all();
  const data = {
    format: 'gym-fer.export.v2',
    exported_at: now(),
    profile: db.prepare('SELECT * FROM profile WHERE id = 1').get(),
    body_weights: all('body_weights', 'date'),
    exercises: all('exercises'),
    plans: db.prepare('SELECT id FROM training_plans ORDER BY id').all().map((r) => require('./plan-format').exportPlan(db, r.id)),
    routines: db.prepare('SELECT id FROM routines ORDER BY position, id').all().map((r) => loadRoutine(r.id)),
    workouts: db.prepare('SELECT id FROM workouts ORDER BY started_at').all().map((r) => {
      return loadWorkout(r.id, { withPrevious: false });
    }),
  };
  const stamp = dateAR();
  res.setHeader('Content-Disposition', `attachment; filename="gym-fer-${stamp}.json"`);
  res.json(data);
});

router.get('/export/routines', (req, res) => {
  const routines = db.prepare('SELECT id FROM routines ORDER BY position, id').all().map((r) => loadRoutine(r.id));
  res.json({
    format: ROUTINE_FORMAT,
    routines: routines.map((r) => ({
      name: r.name,
      weekday: r.weekday,
      notes: r.notes,
      exercises: r.exercises.map((e) => ({
        name: e.name, muscle_group: e.muscle_group, tracking: e.tracking, per_dumbbell: !!e.per_dumbbell,
        rest_sec: e.rest_sec, notes: e.notes, sets: e.sets,
      })),
    })),
  });
});

router.get('/workouts/:id/text', (req, res) => {
  const w = loadWorkout(int(req.params.id));
  if (!w) fail(404, 'Entrenamiento inexistente');
  res.json({ text: text.workoutText(w, db.prepare('SELECT * FROM profile WHERE id = 1').get()) });
});

router.get('/export/week-text', (req, res) => {
  const ref = req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? new Date(`${req.query.date}T12:00:00-03:00`) : new Date();
  const { start, end } = calc.weekRange(ref);
  const ids = db.prepare('SELECT id FROM workouts WHERE started_at >= ? AND started_at < ? ORDER BY started_at').all(start.toISOString(), end.toISOString());
  const profile = db.prepare('SELECT * FROM profile WHERE id = 1').get();
  const bws = db.prepare('SELECT * FROM body_weights ORDER BY date DESC LIMIT 1').get();
  res.json({ text: text.weekText(ids.map((r) => loadWorkout(r.id)), start, end, profile, bws) });
});

router.post('/import/routines', (req, res) => {
  const dryRun = req.query.dry_run === '1';
  const mode = req.query.mode === 'replace' ? 'replace' : 'create';
  const result = validateRoutineImport(db, req.body, MUSCLE_GROUPS, TRACKINGS);
  if (result.errors.length) return res.status(422).json({ ok: false, errors: result.errors, warnings: result.warnings });
  if (dryRun) return res.json({ ok: true, dry_run: true, summary: result.summary, warnings: result.warnings });

  const created = db.transaction(() => {
    const out = [];
    for (const r of result.routines) {
      const exList = r.exercises.map((e) => {
        let ex = db.prepare('SELECT * FROM exercises WHERE name = ?').get(e.name) || result.matchExisting(e.name);
        if (!ex) {
          ex = createExercise(db, { name: e.name, muscle_group: e.muscle_group, tracking: e.tracking, per_dumbbell: e.per_dumbbell });
        }
        return { exercise_id: ex.id, rest_sec: e.rest_sec, per_dumbbell: e.per_dumbbell ?? !!ex.per_dumbbell, notes: e.notes, sets: e.sets };
      });
      const existing = db.prepare('SELECT id FROM routines WHERE name = ?').get(r.name);
      if (existing && mode === 'replace') {
        db.prepare('UPDATE routines SET weekday = ?, notes = ?, updated_at = ? WHERE id = ?').run(r.weekday, r.notes, now(), existing.id);
        saveRoutineExercises(existing.id, exList);
        out.push({ id: existing.id, name: r.name, action: 'reemplazada' });
      } else {
        let name = r.name;
        for (let n = 2; db.prepare('SELECT 1 FROM routines WHERE name = ?').get(name); n++) name = `${r.name} (${n})`;
        const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 p FROM routines').get().p;
        const rid = db.prepare('INSERT INTO routines (name, position, weekday, notes) VALUES (?, ?, ?, ?)').run(name, pos, r.weekday, r.notes).lastInsertRowid;
        saveRoutineExercises(rid, exList);
        out.push({ id: rid, name, action: 'creada' });
      }
    }
    return out;
  })();
  res.json({ ok: true, routines: created, warnings: result.warnings });
});

router.use(plans.router);

module.exports = router;
