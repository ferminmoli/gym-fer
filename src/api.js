'use strict';
const express = require('express');
const { db } = require('./db');
const { MUSCLE_GROUPS } = require('./seed');
const { validateRoutineImport, ROUTINE_FORMAT } = require('./import');
const text = require('./text');
const calc = require('./calc');

const router = express.Router();
const TRACKINGS = ['weight', 'bodyweight', 'assisted', 'time', 'reps'];
const now = () => new Date().toISOString();

function fail(status, message, details) {
  const e = new Error(message);
  e.status = status;
  e.details = details;
  throw e;
}
const int = (v) => Number.parseInt(v, 10);

// Normaliza un número opcional. undefined = no tocar; '' / null = NULL (desconocido).
function optNum(v, { min = 0, max = 100000, integer = false, field = 'valor' } = {}) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) fail(400, `${field} inválido`);
  return integer ? Math.round(n) : Math.round(n * 100) / 100;
}
const optText = (v, max = 2000) => (v === undefined ? undefined : v === null ? null : String(v).slice(0, max).trim() || null);

function buildUpdate(table, id, fields) {
  const keys = Object.keys(fields).filter((k) => fields[k] !== undefined);
  if (!keys.length) return 0;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`;
  return db.prepare(sql).run({ ...fields, id }).changes;
}

// ---------- Perfil y peso corporal ----------
router.get('/meta', (req, res) => res.json({ muscle_groups: MUSCLE_GROUPS, trackings: TRACKINGS }));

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
  const id = db
    .prepare('INSERT INTO exercises (name, muscle_group, tracking, per_dumbbell, shoulder_caution, notes) VALUES (?, ?, ?, ?, ?, ?)')
    .run(f.name, f.muscle_group || 'Otro', f.tracking || 'weight', f.per_dumbbell || 0, f.shoulder_caution || 0, f.notes || null).lastInsertRowid;
  res.status(201).json(db.prepare('SELECT * FROM exercises WHERE id = ?').get(id));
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
    db.prepare('SELECT COUNT(*) c FROM routine_exercises WHERE exercise_id = ?').get(id).c;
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

// ---------- Entrenamientos ----------
const HAS_VALUE = '(s.weight IS NOT NULL OR s.reps IS NOT NULL OR s.duration_sec IS NOT NULL)';

// Última vez que se hizo el ejercicio (con datos), excluyendo el entrenamiento actual.
function previousFor(exerciseId, excludeWorkoutId, beforeIso) {
  const we = db
    .prepare(`SELECT we.id, w.started_at, w.id AS workout_id FROM workout_exercises we
      JOIN workouts w ON w.id = we.workout_id
      WHERE we.exercise_id = ? AND w.id != ? AND w.status = 'done' AND w.started_at <= ?
        AND EXISTS (SELECT 1 FROM workout_sets s WHERE s.workout_exercise_id = we.id AND ${HAS_VALUE})
      ORDER BY w.started_at DESC, we.position LIMIT 1`)
    .get(exerciseId, excludeWorkoutId || 0, beforeIso || '9999');
  if (!we) return null;
  const sets = db.prepare('SELECT kind, weight, reps, duration_sec, done FROM workout_sets WHERE workout_exercise_id = ? ORDER BY position, id').all(we.id);
  return { date: we.started_at, workout_id: we.workout_id, sets };
}

function loadWorkout(id) {
  const w = db.prepare('SELECT * FROM workouts WHERE id = ?').get(id);
  if (!w) return null;
  const exs = db
    .prepare(`SELECT we.*, e.name, e.muscle_group, e.tracking, e.shoulder_caution
      FROM workout_exercises we JOIN exercises e ON e.id = we.exercise_id
      WHERE we.workout_id = ? ORDER BY we.position, we.id`)
    .all(id);
  const setsQ = db.prepare('SELECT * FROM workout_sets WHERE workout_exercise_id = ? ORDER BY position, id');
  w.exercises = exs.map((x) => ({ ...x, sets: setsQ.all(x.id), previous: previousFor(x.exercise_id, id, w.started_at) }));
  w.metrics = calc.workoutMetrics(w);
  return w;
}

function workoutSummaryRow(w) {
  const full = loadWorkout(w.id);
  return { ...w, metrics: full.metrics, exercise_names: full.exercises.map((e) => e.name) };
}

router.get('/workouts', (req, res) => {
  let rows;
  if (req.query.month && /^\d{4}-\d{2}$/.test(req.query.month)) {
    rows = db
      .prepare(`SELECT * FROM workouts WHERE strftime('%Y-%m', started_at, 'localtime') = ? ORDER BY started_at DESC`)
      .all(req.query.month);
  } else {
    const limit = Math.min(int(req.query.limit) || 50, 500);
    rows = db.prepare('SELECT * FROM workouts ORDER BY started_at DESC LIMIT ?').all(limit);
  }
  res.json(rows.map(workoutSummaryRow));
});

router.get('/workouts/active', (req, res) => {
  const w = db.prepare("SELECT id FROM workouts WHERE status = 'active'").get();
  res.json(w ? loadWorkout(w.id) : null);
});

router.get('/workouts/:id', (req, res) => {
  const w = loadWorkout(int(req.params.id));
  if (!w) fail(404, 'Entrenamiento inexistente');
  res.json(w);
});

router.post('/workouts', (req, res) => {
  const active = db.prepare("SELECT id FROM workouts WHERE status = 'active'").get();
  if (active) return res.status(409).json({ error: 'Ya hay un entrenamiento en curso', workout: loadWorkout(active.id) });
  const b = req.body || {};
  const routine = b.routine_id ? loadRoutine(int(b.routine_id)) : null;
  if (b.routine_id && !routine) fail(404, 'Rutina inexistente');
  const startedAt = now();
  const id = db.transaction(() => {
    const wid = db
      .prepare("INSERT INTO workouts (routine_id, name, status, started_at, source) VALUES (?, ?, 'active', ?, 'app')")
      .run(routine ? routine.id : null, routine ? routine.name : optText(b.name, 100) || 'Entrenamiento libre', startedAt).lastInsertRowid;
    if (routine) {
      routine.exercises.forEach((re, i) => {
        const weid = db
          .prepare('INSERT INTO workout_exercises (workout_id, exercise_id, position, rest_sec, per_dumbbell, notes) VALUES (?, ?, ?, ?, ?, ?)')
          .run(wid, re.exercise_id, i, re.rest_sec, re.per_dumbbell, re.notes).lastInsertRowid;
        insertPlannedSets(weid, re.exercise_id, re.sets, wid);
      });
    }
    return wid;
  })();
  res.status(201).json(loadWorkout(id));
});

// Series iniciales: valores de la plantilla si existen; si no, los de la última vez.
function insertPlannedSets(weid, exerciseId, template, workoutId) {
  const prev = previousFor(exerciseId, workoutId);
  const prevSets = prev ? prev.sets : [];
  const plan = template && template.length ? template : prevSets.length ? prevSets.map((s) => ({ kind: s.kind })) : [{ kind: 'working' }];
  const ins = db.prepare('INSERT INTO workout_sets (workout_exercise_id, position, kind, weight, reps, duration_sec) VALUES (?, ?, ?, ?, ?, ?)');
  plan.forEach((t, i) => {
    const p = prevSets[i] || {};
    ins.run(weid, i, t.kind || p.kind || 'working', t.weight ?? p.weight ?? null, t.reps ?? p.reps ?? null, t.duration_sec ?? p.duration_sec ?? null);
  });
}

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
  const scale = (v, f) => optNum(v, { max: 10, integer: true, field: f });
  const f = {
    name: b.name !== undefined ? optText(b.name, 100) || w.name : undefined,
    started_at: b.started_at !== undefined ? iso(b.started_at, 'Fecha de inicio') || w.started_at : undefined,
    ended_at: iso(b.ended_at, 'Fecha de fin'),
    duration_sec: optNum(b.duration_sec, { max: 86400, integer: true, field: 'duración' }),
    energy: scale(b.energy, 'energía'),
    fatigue: scale(b.fatigue, 'fatiga'),
    shoulder_pain: scale(b.shoulder_pain, 'molestia de hombro'),
    discomfort: optText(b.discomfort),
    notes: optText(b.notes, 5000),
    updated_at: now(),
  };
  buildUpdate('workouts', id, f);
  res.json(loadWorkout(id));
});

router.post('/workouts/:id/finish', (req, res) => {
  const id = int(req.params.id);
  const w = db.prepare('SELECT * FROM workouts WHERE id = ?').get(id);
  if (!w) fail(404, 'Entrenamiento inexistente');
  const b = req.body || {};
  const scale = (v, f) => optNum(v, { max: 10, integer: true, field: f });
  const ended = w.ended_at || now();
  const duration = w.duration_sec ?? Math.max(0, Math.round((new Date(ended) - new Date(w.started_at)) / 1000));
  buildUpdate('workouts', id, {
    status: 'done',
    ended_at: ended,
    duration_sec: duration,
    energy: scale(b.energy, 'energía'),
    fatigue: scale(b.fatigue, 'fatiga'),
    shoulder_pain: scale(b.shoulder_pain, 'molestia de hombro'),
    discomfort: optText(b.discomfort),
    notes: optText(b.notes, 5000),
    updated_at: now(),
  });
  const full = loadWorkout(id);
  full.prs = calc.prsInWorkout(db, full);
  res.json(full);
});

router.delete('/workouts/:id', (req, res) => {
  db.prepare('DELETE FROM workouts WHERE id = ?').run(int(req.params.id));
  res.json({ ok: true });
});

router.post('/workouts/:id/exercises', (req, res) => {
  const wid = int(req.params.id);
  if (!db.prepare('SELECT 1 FROM workouts WHERE id = ?').get(wid)) fail(404, 'Entrenamiento inexistente');
  const ex = db.prepare('SELECT * FROM exercises WHERE id = ?').get(int(req.body && req.body.exercise_id));
  if (!ex) fail(400, 'Ejercicio inexistente');
  const profile = db.prepare('SELECT default_rest_sec FROM profile WHERE id = 1').get();
  db.transaction(() => {
    const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 p FROM workout_exercises WHERE workout_id = ?').get(wid).p;
    const weid = db
      .prepare('INSERT INTO workout_exercises (workout_id, exercise_id, position, rest_sec, per_dumbbell) VALUES (?, ?, ?, ?, ?)')
      .run(wid, ex.id, pos, profile ? profile.default_rest_sec : 90, ex.per_dumbbell).lastInsertRowid;
    insertPlannedSets(weid, ex.id, null, wid);
  })();
  db.prepare('UPDATE workouts SET updated_at = ? WHERE id = ?').run(now(), wid);
  res.status(201).json(loadWorkout(wid));
});

router.post('/workouts/:id/exercises/order', (req, res) => {
  const wid = int(req.params.id);
  const ids = (req.body && req.body.ids) || [];
  const upd = db.prepare('UPDATE workout_exercises SET position = ? WHERE id = ? AND workout_id = ?');
  db.transaction(() => ids.forEach((id, i) => upd.run(i, int(id), wid)))();
  res.json(loadWorkout(wid));
});

function weOwner(weid) {
  const r = db.prepare('SELECT workout_id FROM workout_exercises WHERE id = ?').get(weid);
  if (!r) fail(404, 'Ejercicio inexistente en el entrenamiento');
  return r.workout_id;
}

router.patch('/workout-exercises/:id', (req, res) => {
  const id = int(req.params.id);
  const wid = weOwner(id);
  const b = req.body || {};
  buildUpdate('workout_exercises', id, {
    rest_sec: optNum(b.rest_sec, { max: 900, integer: true, field: 'descanso' }),
    per_dumbbell: b.per_dumbbell !== undefined ? (b.per_dumbbell ? 1 : 0) : undefined,
    notes: optText(b.notes, 500),
  });
  res.json(loadWorkout(wid));
});

router.delete('/workout-exercises/:id', (req, res) => {
  const id = int(req.params.id);
  const wid = weOwner(id);
  db.prepare('DELETE FROM workout_exercises WHERE id = ?').run(id);
  res.json(loadWorkout(wid));
});

router.post('/workout-exercises/:id/sets', (req, res) => {
  const weid = int(req.params.id);
  const wid = weOwner(weid);
  const last = db.prepare('SELECT * FROM workout_sets WHERE workout_exercise_id = ? ORDER BY position DESC, id DESC LIMIT 1').get(weid);
  const pos = last ? last.position + 1 : 0;
  const kind = req.body && req.body.kind === 'warmup' ? 'warmup' : 'working';
  db.prepare('INSERT INTO workout_sets (workout_exercise_id, position, kind, weight, reps, duration_sec) VALUES (?, ?, ?, ?, ?, ?)').run(
    weid, pos, kind, last ? last.weight : null, last ? last.reps : null, last ? last.duration_sec : null
  );
  res.status(201).json(loadWorkout(wid));
});

router.patch('/sets/:id', (req, res) => {
  const id = int(req.params.id);
  const s = db.prepare('SELECT s.*, we.workout_id FROM workout_sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id WHERE s.id = ?').get(id);
  if (!s) fail(404, 'Serie inexistente');
  const b = req.body || {};
  const f = {
    weight: optNum(b.weight, { max: 2000, field: 'peso' }),
    reps: optNum(b.reps, { max: 1000, integer: true, field: 'repeticiones' }),
    duration_sec: optNum(b.duration_sec, { max: 36000, integer: true, field: 'duración' }),
    kind: b.kind !== undefined ? (b.kind === 'warmup' ? 'warmup' : 'working') : undefined,
  };
  if (b.done !== undefined) {
    f.done = b.done ? 1 : 0;
    f.done_at = b.done ? s.done_at || now() : null;
  }
  db.transaction(() => {
    buildUpdate('workout_sets', id, f);
    db.prepare('UPDATE workouts SET updated_at = ? WHERE id = ?').run(now(), s.workout_id);
  })();
  res.json(db.prepare('SELECT * FROM workout_sets WHERE id = ?').get(id));
});

router.delete('/sets/:id', (req, res) => {
  const id = int(req.params.id);
  const s = db.prepare('SELECT s.id, we.workout_id FROM workout_sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id WHERE s.id = ?').get(id);
  if (!s) fail(404, 'Serie inexistente');
  db.prepare('DELETE FROM workout_sets WHERE id = ?').run(id);
  res.json(loadWorkout(s.workout_id));
});

// ---------- Inicio ----------
router.get('/home', (req, res) => {
  const profile = db.prepare('SELECT * FROM profile WHERE id = 1').get();
  const activeRow = db.prepare("SELECT id FROM workouts WHERE status = 'active'").get();
  const routines = db.prepare('SELECT id, name, weekday, position FROM routines ORDER BY position, id').all();
  const today = new Date().getDay();
  let suggested = routines.find((r) => r.weekday === today) || null;
  let reason = suggested ? 'Planificada para hoy' : null;
  if (!suggested && routines.length) {
    // Rotación: la rutina siguiente a la última realizada.
    const last = db.prepare("SELECT routine_id FROM workouts WHERE status = 'done' AND routine_id IS NOT NULL ORDER BY started_at DESC LIMIT 1").get();
    const idx = last ? routines.findIndex((r) => r.id === last.routine_id) : -1;
    suggested = routines[(idx + 1) % routines.length];
    reason = last ? 'Sigue en tu rotación' : 'Primera de tu lista';
  }
  const recent = db.prepare("SELECT * FROM workouts WHERE status = 'done' ORDER BY started_at DESC LIMIT 4").all().map(workoutSummaryRow);
  const bw = db.prepare('SELECT * FROM body_weights ORDER BY date DESC LIMIT 2').all();
  res.json({
    profile,
    active: activeRow ? loadWorkout(activeRow.id) : null,
    suggested: suggested ? loadRoutine(suggested.id) : null,
    suggested_reason: reason,
    recent,
    week: calc.weekSummary(db, loadWorkout),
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
      JOIN workout_sets s ON s.workout_exercise_id = we.id AND ${HAS_VALUE}
      GROUP BY e.id ORDER BY sessions DESC, e.name`).all()
  );
});

router.get('/stats/exercise/:id', (req, res) => {
  res.json(calc.exerciseHistory(db, int(req.params.id)));
});

router.get('/stats/prs', (req, res) => res.json(calc.allPrs(db)));

// ---------- Exportación / importación ----------
router.get('/export', (req, res) => {
  const all = (t, order = 'id') => db.prepare(`SELECT * FROM ${t} ORDER BY ${order}`).all();
  const data = {
    format: 'gym-fer.export.v1',
    exported_at: now(),
    profile: db.prepare('SELECT * FROM profile WHERE id = 1').get(),
    body_weights: all('body_weights', 'date'),
    exercises: all('exercises'),
    routines: db.prepare('SELECT id FROM routines ORDER BY position, id').all().map((r) => loadRoutine(r.id)),
    workouts: db.prepare('SELECT id FROM workouts ORDER BY started_at').all().map((r) => {
      const w = loadWorkout(r.id);
      w.exercises.forEach((e) => delete e.previous);
      return w;
    }),
  };
  const stamp = new Date().toLocaleDateString('sv-SE');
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
  const ref = req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? new Date(`${req.query.date}T12:00:00`) : new Date();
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
          const id = db
            .prepare('INSERT INTO exercises (name, muscle_group, tracking, per_dumbbell) VALUES (?, ?, ?, ?)')
            .run(e.name, e.muscle_group, e.tracking, e.per_dumbbell ? 1 : 0).lastInsertRowid;
          ex = { id, per_dumbbell: e.per_dumbbell ? 1 : 0 };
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

module.exports = router;
