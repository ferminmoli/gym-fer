'use strict';
// Ejecución de entrenamientos ("sesiones").
// Lo planificado se copia al empezar (planned_*) y lo realizado vive en
// weight/reps/duration_sec. Mientras la sesión está en curso todas las series
// están previstas (done = 0). Solo al finalizar se confirman como realizadas
// las que no fueron omitidas. Abrir o empezar nunca cuenta como realizado.
const { db } = require('./db');
const calc = require('./calc');
const { fail, now } = require('./util');
const { effectiveMode, modeFromTracking } = require('./catalog');

const HAS_VALUE = '(s.weight IS NOT NULL OR s.reps IS NOT NULL OR s.duration_sec IS NOT NULL)';

// Última vez que se hizo el ejercicio (con datos), excluyendo el entrenamiento actual.
function previousFor(exerciseId, excludeWorkoutId, beforeIso) {
  const we = db
    .prepare(`SELECT we.id, w.started_at, w.id AS workout_id FROM workout_exercises we
      JOIN workouts w ON w.id = we.workout_id
      WHERE we.exercise_id = ? AND w.id != ? AND w.status = 'done' AND w.started_at <= ?
        AND EXISTS (SELECT 1 FROM workout_sets s WHERE s.workout_exercise_id = we.id AND s.done = 1 AND ${HAS_VALUE})
      ORDER BY w.started_at DESC, we.position LIMIT 1`)
    .get(exerciseId, excludeWorkoutId || 0, beforeIso || '9999');
  if (!we) return null;
  const sets = db.prepare('SELECT kind, weight, reps, duration_sec, done FROM workout_sets WHERE workout_exercise_id = ? ORDER BY position, id').all(we.id);
  return { date: we.started_at, workout_id: we.workout_id, sets };
}

function loadWorkout(id, { withPrevious = true } = {}) {
  const w = db.prepare('SELECT * FROM workouts WHERE id = ?').get(id);
  if (!w) return null;
  const exs = db
    .prepare(`SELECT we.*, e.name, e.slug, e.muscle_group, e.tracking, e.shoulder_caution,
        pe.name AS planned_name
      FROM workout_exercises we JOIN exercises e ON e.id = we.exercise_id
      LEFT JOIN exercises pe ON pe.id = we.planned_exercise_id
      WHERE we.workout_id = ? ORDER BY we.position, we.id`)
    .all(id);
  const setsQ = db.prepare('SELECT * FROM workout_sets WHERE workout_exercise_id = ? ORDER BY position, id');
  w.exercises = exs.map((x) => {
    const ex = { ...x, weight_mode: effectiveMode(x) };
    ex.sets = setsQ.all(x.id).map((s) => ({ ...s, status: calc.setStatus(s, ex, w), modified: calc.setModified(s) }));
    if (withPrevious) ex.previous = previousFor(x.exercise_id, id, w.started_at);
    return ex;
  });
  w.metrics = calc.workoutMetrics(w);
  w.changes = workoutChanges(w);
  if (w.status === 'active') {
    // Cómo quedaría si se finaliza ahora: las previstas pasan a realizadas.
    w.preview = calc.workoutMetrics({ ...w, status: 'done', exercises: w.exercises.map((ex) => ({ ...ex, sets: ex.sets.map((s) => ({ ...s, done: s.status === 'planned' ? 1 : 0 })) })) });
  }
  if (w.plan_workout_id) {
    const pw = db
      .prepare('SELECT pw.id, pw.week, pw.day, pw.name, pw.plan_id, p.name AS plan_name, p.duration_weeks FROM plan_workouts pw JOIN training_plans p ON p.id = pw.plan_id WHERE pw.id = ?')
      .get(w.plan_workout_id);
    w.plan = pw || null;
  }
  return w;
}

// Cambios respecto del plan, en texto breve (resumen al finalizar y exportación).
function workoutChanges(w) {
  const out = [];
  const fmt = (wt, r, d) => [wt != null ? `${wt} kg` : null, r != null ? `${r} reps` : null, d != null ? `${d} s` : null].filter(Boolean).join(' × ') || 's/d';
  for (const e of w.exercises) {
    if (e.origin === 'extra') { out.push({ type: 'extra', exercise: e.name, text: `Agregado: ${e.name}` }); continue; }
    if (e.planned_exercise_id && e.planned_exercise_id !== e.exercise_id) out.push({ type: 'replaced', exercise: e.name, text: `Reemplazado: ${e.planned_name} → ${e.name}` });
    if (e.skipped) { out.push({ type: 'exercise_skipped', exercise: e.name, text: `Omitido completo: ${e.name}` }); continue; }
    let n = 0;
    for (const s of e.sets) {
      const label = s.kind === 'warmup' ? 'Calentamiento' : `Serie ${++n}`;
      if (s.status === 'skipped') out.push({ type: 'set_skipped', exercise: e.name, text: `${e.name} · ${label}: no realizada` });
      else if (s.modified) out.push({ type: 'set_modified', exercise: e.name, text: `${e.name} · ${label}: ${fmt(s.planned_weight, s.planned_reps, s.planned_duration_sec)} → ${fmt(s.weight, s.reps, s.duration_sec)}` });
      else if (!s.has_plan && e.origin && e.origin !== 'extra') out.push({ type: 'set_added', exercise: e.name, text: `${e.name} · ${label}: serie agregada (${fmt(s.weight, s.reps, s.duration_sec)})` });
    }
  }
  return out;
}

function activeWorkoutId() {
  const r = db.prepare("SELECT id FROM workouts WHERE status = 'active'").get();
  return r ? r.id : null;
}

const insSet = () =>
  db.prepare(`INSERT INTO workout_sets (workout_exercise_id, position, kind, weight, reps, duration_sec, notes,
      has_plan, planned_kind, planned_weight, planned_reps, planned_duration_sec)
    VALUES (@weid, @position, @kind, @weight, @reps, @duration_sec, @notes, @has_plan, @planned_kind, @planned_weight, @planned_reps, @planned_duration_sec)`);

// Inserta series planificadas: lo real arranca igual a lo planificado.
function insertPlannedSets(weid, sets) {
  const ins = insSet();
  sets.forEach((t, i) =>
    ins.run({
      weid, position: i, kind: t.kind === 'warmup' ? 'warmup' : 'working',
      weight: t.weight ?? null, reps: t.reps ?? null, duration_sec: t.duration_sec ?? null, notes: t.notes || null,
      has_plan: 1, planned_kind: t.kind === 'warmup' ? 'warmup' : 'working',
      planned_weight: t.weight ?? null, planned_reps: t.reps ?? null, planned_duration_sec: t.duration_sec ?? null,
    })
  );
}

// Plantilla de rutina: valores de la plantilla; donde no hay, los de la última vez.
function routineSets(exerciseId, template, workoutId) {
  const prev = previousFor(exerciseId, workoutId);
  const prevSets = prev ? prev.sets : [];
  const plan = template && template.length ? template : prevSets.length ? prevSets.map((s) => ({ kind: s.kind })) : [{ kind: 'working' }];
  return plan.map((t, i) => {
    const p = prevSets[i] || {};
    return { kind: t.kind || p.kind || 'working', weight: t.weight ?? p.weight ?? null, reps: t.reps ?? p.reps ?? null, duration_sec: t.duration_sec ?? p.duration_sec ?? null };
  });
}

// Series para un ejercicio extra (sin plan): las de la última vez, o una serie vacía.
function insertUnplannedSets(weid, exerciseId, workoutId) {
  const prev = previousFor(exerciseId, workoutId);
  const list = prev && prev.sets.length ? prev.sets : [{ kind: 'working' }, { kind: 'working' }, { kind: 'working' }];
  const ins = insSet();
  list.forEach((p, i) =>
    ins.run({ weid, position: i, kind: p.kind || 'working', weight: p.weight ?? null, reps: p.reps ?? null, duration_sec: p.duration_sec ?? null, notes: null,
      has_plan: 0, planned_kind: null, planned_weight: null, planned_reps: null, planned_duration_sec: null })
  );
}

const insWE = () =>
  db.prepare(`INSERT INTO workout_exercises (workout_id, exercise_id, planned_exercise_id, plan_exercise_id, position, rest_sec, planned_rest_sec,
      per_dumbbell, weight_mode, section, origin, notes)
    VALUES (@workout_id, @exercise_id, @planned_exercise_id, @plan_exercise_id, @position, @rest_sec, @rest_sec, @per_dumbbell, @weight_mode, @section, @origin, @notes)`);

// Comenzar: desde un entrenamiento del plan, una rutina o libre.
function startWorkout({ plan_workout_id, routine_id, name }, { loadRoutine, loadPlanWorkout }) {
  const active = activeWorkoutId();
  if (active) fail(409, 'Ya hay un entrenamiento en curso', { workout_id: active });
  const startedAt = now();
  return db.transaction(() => {
    if (plan_workout_id) {
      const pw = loadPlanWorkout(plan_workout_id);
      if (!pw) fail(404, 'Entrenamiento del plan inexistente');
      if (pw.status === 'done') fail(409, 'Ese entrenamiento del plan ya está realizado');
      const wid = db
        .prepare("INSERT INTO workouts (name, status, started_at, source, plan_id, plan_workout_id) VALUES (?, 'active', ?, 'plan', ?, ?)")
        .run(pw.name, startedAt, pw.plan_id, pw.id).lastInsertRowid;
      const ins = insWE();
      pw.exercises.forEach((pe, i) => {
        const weid = ins.run({
          workout_id: wid, exercise_id: pe.exercise_id, planned_exercise_id: pe.exercise_id, plan_exercise_id: pe.id, position: i,
          rest_sec: pe.rest_sec, per_dumbbell: pe.weight_mode === 'per_dumbbell' ? 1 : 0, weight_mode: pe.weight_mode,
          section: pe.section, origin: 'plan', notes: pe.notes,
        }).lastInsertRowid;
        insertPlannedSets(weid, pe.sets);
      });
      return wid;
    }
    const routine = routine_id ? loadRoutine(routine_id) : null;
    if (routine_id && !routine) fail(404, 'Rutina inexistente');
    const wid = db
      .prepare("INSERT INTO workouts (routine_id, name, status, started_at, source) VALUES (?, ?, 'active', ?, 'app')")
      .run(routine ? routine.id : null, routine ? routine.name : (name || '').trim().slice(0, 100) || 'Entrenamiento libre', startedAt).lastInsertRowid;
    if (routine) {
      const ins = insWE();
      routine.exercises.forEach((re, i) => {
        const weid = ins.run({
          workout_id: wid, exercise_id: re.exercise_id, planned_exercise_id: re.exercise_id, plan_exercise_id: null, position: i,
          rest_sec: re.rest_sec, per_dumbbell: re.per_dumbbell, weight_mode: modeFromTracking(re.tracking, re.per_dumbbell),
          section: null, origin: 'routine', notes: re.notes,
        }).lastInsertRowid;
        insertPlannedSets(weid, routineSets(re.exercise_id, re.sets, wid));
      });
    }
    return wid;
  })();
}

// Finalizar: confirma como realizadas todas las series no omitidas. Una sola vez.
function finishWorkout(id, feedback) {
  return db.transaction(() => {
    const w = db.prepare('SELECT * FROM workouts WHERE id = ?').get(id);
    if (!w) fail(404, 'Entrenamiento inexistente');
    if (w.status !== 'active') fail(409, 'Este entrenamiento ya fue finalizado');
    const ended = now();
    const duration = Math.max(0, Math.round((new Date(ended) - new Date(w.started_at)) / 1000));
    db.prepare(`UPDATE workout_sets SET done = 1, done_at = ?
      WHERE skipped = 0 AND workout_exercise_id IN (SELECT id FROM workout_exercises WHERE workout_id = ? AND skipped = 0)`).run(ended, id);
    db.prepare(`UPDATE workout_sets SET done = 0, done_at = NULL
      WHERE (skipped = 1 OR workout_exercise_id IN (SELECT id FROM workout_exercises WHERE workout_id = ? AND skipped = 1))
        AND workout_exercise_id IN (SELECT id FROM workout_exercises WHERE workout_id = ?)`).run(id, id);
    const changes = db
      .prepare(`UPDATE workouts SET status = 'done', ended_at = ?, duration_sec = ?, energy = ?, fatigue = ?, shoulder_pain = ?,
          discomfort = ?, updated_at = ? WHERE id = ? AND status = 'active'`)
      .run(ended, duration, feedback.energy ?? null, feedback.fatigue ?? null, feedback.shoulder_pain ?? null, feedback.discomfort ?? null, ended, id).changes;
    if (!changes) fail(409, 'Este entrenamiento ya fue finalizado');
    if (feedback.notes !== undefined) db.prepare('UPDATE workouts SET notes = ? WHERE id = ?').run(feedback.notes, id);
    if (w.plan_workout_id) {
      db.prepare("UPDATE plan_workouts SET status = 'done', workout_id = ?, completed_at = ?, skipped_at = NULL, skip_reason = NULL, updated_at = ? WHERE id = ?")
        .run(id, ended, ended, w.plan_workout_id);
      const left = db.prepare("SELECT COUNT(*) c FROM plan_workouts WHERE plan_id = ? AND status = 'pending'").get(w.plan_id).c;
      if (!left) {
        db.prepare("UPDATE training_plans SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ? AND status = 'active'").run(ended, ended, w.plan_id);
      }
    }
    return id;
  })();
}

// Borrar una sesión (abandonar si está en curso, o eliminar del historial).
// El entrenamiento del plan vuelve a quedar pendiente: nunca se pierde.
function deleteWorkout(id) {
  db.transaction(() => {
    const w = db.prepare('SELECT id, plan_workout_id FROM workouts WHERE id = ?').get(id);
    if (!w) return;
    if (w.plan_workout_id) {
      db.prepare("UPDATE plan_workouts SET status = 'pending', workout_id = NULL, completed_at = NULL, updated_at = ? WHERE id = ? AND (workout_id = ? OR workout_id IS NULL) AND status = 'done'")
        .run(now(), w.plan_workout_id, id);
    }
    db.prepare('DELETE FROM workouts WHERE id = ?').run(id);
  })();
}

function weOwner(weid) {
  const r = db.prepare('SELECT we.*, w.status AS workout_status FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id WHERE we.id = ?').get(weid);
  if (!r) fail(404, 'Ejercicio inexistente en el entrenamiento');
  return r;
}

function touch(workoutId) {
  db.prepare('UPDATE workouts SET updated_at = ? WHERE id = ?').run(now(), workoutId);
}

// Omitir / restaurar un ejercicio completo.
function setExerciseSkipped(weid, skipped) {
  const we = weOwner(weid);
  db.transaction(() => {
    db.prepare('UPDATE workout_exercises SET skipped = ? WHERE id = ?').run(skipped ? 1 : 0, weid);
    if (we.workout_status === 'done') {
      // En el historial "done" es la verdad: se sincroniza.
      if (skipped) db.prepare('UPDATE workout_sets SET done = 0, done_at = NULL WHERE workout_exercise_id = ?').run(weid);
      else db.prepare('UPDATE workout_sets SET done = 1 WHERE workout_exercise_id = ? AND skipped = 0').run(weid);
    }
    touch(we.workout_id);
  })();
  return we.workout_id;
}

// Restaurar ejercicio: vuelve a lo planificado (ejercicio original, series y valores).
function restoreExercise(weid) {
  const we = weOwner(weid);
  db.transaction(() => {
    const doneFlag = we.workout_status === 'done' ? 1 : 0;
    db.prepare(`UPDATE workout_exercises SET skipped = 0, exercise_id = COALESCE(planned_exercise_id, exercise_id),
        rest_sec = COALESCE(planned_rest_sec, rest_sec) WHERE id = ?`).run(weid);
    db.prepare(`UPDATE workout_sets SET skipped = 0, done = ?, kind = COALESCE(planned_kind, kind), weight = planned_weight, reps = planned_reps,
        duration_sec = planned_duration_sec WHERE workout_exercise_id = ? AND has_plan = 1`).run(doneFlag, weid);
    if (we.origin && we.origin !== 'extra' && we.origin !== 'manual') db.prepare('DELETE FROM workout_sets WHERE workout_exercise_id = ? AND has_plan = 0').run(weid);
    touch(we.workout_id);
  })();
  return we.workout_id;
}

function replaceExercise(weid, exerciseId) {
  const we = weOwner(weid);
  const ex = db.prepare('SELECT * FROM exercises WHERE id = ?').get(exerciseId);
  if (!ex) fail(400, 'Ejercicio inexistente');
  const mode = we.weight_mode && ['total', 'per_dumbbell'].includes(we.weight_mode) && ex.tracking === 'weight' ? (ex.per_dumbbell ? 'per_dumbbell' : 'total') : modeFromTracking(ex.tracking, ex.per_dumbbell);
  db.prepare('UPDATE workout_exercises SET exercise_id = ?, planned_exercise_id = COALESCE(planned_exercise_id, ?), weight_mode = ?, per_dumbbell = ?, skipped = 0 WHERE id = ?')
    .run(ex.id, we.exercise_id, mode, mode === 'per_dumbbell' ? 1 : 0, weid);
  touch(we.workout_id);
  return we.workout_id;
}

function addExtraExercise(workoutId, exerciseId) {
  const w = db.prepare('SELECT id, status FROM workouts WHERE id = ?').get(workoutId);
  if (!w) fail(404, 'Entrenamiento inexistente');
  const ex = db.prepare('SELECT * FROM exercises WHERE id = ?').get(exerciseId);
  if (!ex) fail(400, 'Ejercicio inexistente');
  const profile = db.prepare('SELECT default_rest_sec FROM profile WHERE id = 1').get();
  db.transaction(() => {
    const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 p FROM workout_exercises WHERE workout_id = ?').get(workoutId).p;
    const weid = insWE().run({
      workout_id: workoutId, exercise_id: ex.id, planned_exercise_id: null, plan_exercise_id: null, position: pos,
      rest_sec: profile ? profile.default_rest_sec : 90, per_dumbbell: ex.per_dumbbell, weight_mode: modeFromTracking(ex.tracking, ex.per_dumbbell),
      section: 'extra', origin: 'extra', notes: null,
    }).lastInsertRowid;
    insertUnplannedSets(weid, ex.id, workoutId);
    if (w.status === 'done') db.prepare('UPDATE workout_sets SET done = 1 WHERE workout_exercise_id = ?').run(weid);
    touch(workoutId);
  })();
}

function addSet(weid, kind) {
  const we = weOwner(weid);
  const last = db.prepare('SELECT * FROM workout_sets WHERE workout_exercise_id = ? ORDER BY position DESC, id DESC LIMIT 1').get(weid);
  db.prepare(`INSERT INTO workout_sets (workout_exercise_id, position, kind, weight, reps, duration_sec, done, has_plan)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)`).run(
    weid, last ? last.position + 1 : 0, kind === 'warmup' ? 'warmup' : 'working',
    last ? last.weight : null, last ? last.reps : null, last ? last.duration_sec : null, we.workout_status === 'done' ? 1 : 0
  );
  touch(we.workout_id);
  return we.workout_id;
}

function setOwner(setId) {
  const s = db
    .prepare(`SELECT s.*, we.workout_id, we.exercise_id, we.plan_exercise_id, we.skipped AS we_skipped, w.status AS workout_status, w.plan_workout_id
      FROM workout_sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN workouts w ON w.id = we.workout_id WHERE s.id = ?`)
    .get(setId);
  if (!s) fail(404, 'Serie inexistente');
  return s;
}

// Notas libres: texto tal cual lo escribió (o dictó) Fermín. No se interpreta ni toca series o estadísticas.
function setNotes(id, notes) {
  const ts = now();
  const changes = db.prepare('UPDATE workouts SET notes = ?, updated_at = ? WHERE id = ?').run(notes, ts, id).changes;
  if (!changes) fail(404, 'Entrenamiento inexistente');
  return { id, notes, updated_at: ts };
}

module.exports = {
  setNotes, HAS_VALUE, previousFor, loadWorkout, workoutChanges, activeWorkoutId, startWorkout, finishWorkout, deleteWorkout,
  setExerciseSkipped, restoreExercise, replaceExercise, addExtraExercise, addSet, setOwner, weOwner, touch,
};
