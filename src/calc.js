'use strict';
// Cálculos de métricas. Reglas (iguales para todo el historial):
// - Solo cuentan entrenamientos finalizados (status = 'done') y series realizadas (done = 1).
//   Las omitidas y las de sesiones en curso o abandonadas nunca suman.
// - NULL es desconocido: no suma volumen, no cuenta como 0 en récords.
// - Volumen = peso × reps de series efectivas (los calentamientos no suman).
//   Peso por mancuerna: ×2 (ambas). Peso corporal: solo el lastre registrado.
//   Asistido, tiempo, solo reps, banda y sin peso: no suman volumen.
const { effectiveMode } = require('./catalog');
const { weekRangeAR, weekIndexAR, dateAR, addDays, startOfDayAR } = require('./time');

function setVolume(s, ex) {
  if (!s.done || s.kind !== 'working' || s.weight == null || s.reps == null) return 0;
  const mode = effectiveMode(ex);
  if (mode === 'total' || mode === 'bodyweight') return s.weight * s.reps;
  if (mode === 'per_dumbbell') return s.weight * s.reps * 2;
  return 0;
}

// Estado de una serie: done | skipped (finalizado) · planned | skipped (en curso).
function setStatus(s, ex, w) {
  if (w.status === 'done') return s.done ? 'done' : 'skipped';
  return ex.skipped || s.skipped ? 'skipped' : 'planned';
}
// Una serie con plan está modificada si lo real difiere de lo planificado.
function setModified(s) {
  if (!s.has_plan) return false;
  return s.weight !== s.planned_weight || s.reps !== s.planned_reps || s.duration_sec !== s.planned_duration_sec || (s.planned_kind && s.kind !== s.planned_kind);
}

const e1rm = (w, r) => (w != null && r != null && r > 0 && r <= 15 ? w * (1 + r / 30) : null);
const round1 = (n) => Math.round(n * 10) / 10;

function workoutMetrics(w) {
  let total = 0, done = 0, working = 0, workingDone = 0, volume = 0, unknown = 0;
  let skipped = 0, modified = 0, planned = 0, added = 0;
  let exDone = 0, exSkipped = 0, exExtra = 0, exReplaced = 0;
  for (const ex of w.exercises) {
    let exHasDone = false, exAllSkipped = ex.sets.length > 0;
    if (ex.origin === 'extra') exExtra++;
    if (ex.planned_exercise_id && ex.planned_exercise_id !== ex.exercise_id) exReplaced++;
    for (const s of ex.sets) {
      const st = setStatus(s, ex, w);
      total++;
      if (s.has_plan) planned++;
      else if (ex.origin && ex.origin !== 'extra') added++;
      if (s.kind === 'working') working++;
      if (st === 'skipped') skipped++;
      else {
        exAllSkipped = false;
        if (setModified(s)) modified++;
      }
      if (st === 'done') {
        done++;
        exHasDone = true;
        if (s.kind === 'working') workingDone++;
        if (s.weight == null && s.reps == null && s.duration_sec == null) unknown++;
      }
      volume += setVolume(s, ex);
    }
    if (ex.skipped || (ex.sets.length && exAllSkipped)) exSkipped++;
    if (w.status === 'done' ? exHasDone : !ex.skipped && !exAllSkipped) exDone++;
  }
  let duration = w.duration_sec;
  if (duration == null && w.status === 'active') duration = Math.round((Date.now() - new Date(w.started_at)) / 1000);
  return {
    sets_total: total,
    sets_done: done,
    sets_skipped: skipped,
    sets_planned: planned,
    sets_added: added,
    sets_modified: modified,
    sets_expected: total - skipped,
    working_total: working,
    working_done: workingDone,
    volume: Math.round(volume),
    duration_sec: duration ?? null,
    exercises: w.exercises.length,
    exercises_done: exDone,
    exercises_skipped: exSkipped,
    exercises_extra: exExtra,
    exercises_replaced: exReplaced,
    unknown_sets: unknown,
    progress: total ? done / total : 0,
  };
}

function doneSetRows(db) {
  return db
    .prepare(`SELECT w.id AS workout_id, w.started_at, w.duration_sec, w.energy, w.fatigue, w.shoulder_pain, w.plan_workout_id,
        we.id AS we_id, we.per_dumbbell, we.weight_mode, we.origin, we.skipped AS we_skipped, we.planned_exercise_id,
        e.id AS exercise_id, e.name, e.slug, e.muscle_group, e.tracking,
        s.kind, s.weight, s.reps, s.duration_sec AS set_duration, s.done,
        s.has_plan, s.planned_kind, s.planned_weight, s.planned_reps, s.planned_duration_sec
      FROM workouts w
      JOIN workout_exercises we ON we.workout_id = w.id
      JOIN exercises e ON e.id = we.exercise_id
      JOIN workout_sets s ON s.workout_exercise_id = we.id
      WHERE w.status = 'done'
      ORDER BY w.started_at, we.position, s.position`)
    .all();
}

// Semana lunes-domingo en hora argentina.
function weekRange(ref = new Date()) {
  const { start, end } = weekRangeAR(ref);
  return { start, end };
}

function weekSummary(db, target) {
  const { start, end } = weekRange();
  const profile = db.prepare('SELECT frequency_per_week FROM profile WHERE id = 1').get() || {};
  const workouts = db
    .prepare("SELECT id, started_at, duration_sec FROM workouts WHERE status = 'done' AND started_at >= ? AND started_at < ?")
    .all(start.toISOString(), end.toISOString());
  const ids = new Set(workouts.map((w) => w.id));
  let volume = 0, sets = 0;
  for (const r of doneSetRows(db)) {
    if (!ids.has(r.workout_id)) continue;
    if (r.done && r.kind === 'working') sets++;
    volume += setVolume(r, r);
  }
  const days = Array(7).fill(false);
  workouts.forEach((w) => (days[weekIndexAR(w.started_at)] = true));
  return {
    start: start.toISOString(),
    workouts: workouts.length,
    target: target || profile.frequency_per_week || 3,
    volume: Math.round(volume),
    working_sets: sets,
    minutes: Math.round(workouts.reduce((a, w) => a + (w.duration_sec || 0), 0) / 60),
    days,
  };
}

function overview(db, _load, weeks) {
  const rows = doneSetRows(db);
  const thisWeekDate = dateAR(weekRange().start);
  const buckets = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = addDays(thisWeekDate, -7 * i);
    buckets.push({ start: startOfDayAR(d), label: `${d.slice(8, 10)}/${d.slice(5, 7)}`, volume: 0, sets: 0, workouts: new Set() });
  }
  const bucketOf = (iso) => {
    const t = new Date(iso);
    for (let i = buckets.length - 1; i >= 0; i--) if (t >= buckets[i].start) return i === buckets.length - 1 || t < buckets[i + 1].start ? buckets[i] : null;
    return null;
  };
  const fourWeeksAgo = startOfDayAR(addDays(thisWeekDate, -21));
  const muscle = {};
  for (const r of rows) {
    const b = bucketOf(r.started_at);
    if (b) {
      b.workouts.add(r.workout_id);
      if (r.done && r.kind === 'working') b.sets++;
      b.volume += setVolume(r, r);
    }
    if (new Date(r.started_at) >= fourWeeksAgo && r.done && r.kind === 'working') muscle[r.muscle_group] = (muscle[r.muscle_group] || 0) + 1;
  }
  // Entrenamientos sin series también cuentan para la frecuencia.
  const allDone = db.prepare("SELECT id, started_at, duration_sec FROM workouts WHERE status = 'done' ORDER BY started_at").all();
  for (const w of allDone) {
    const b = bucketOf(w.started_at);
    if (b) b.workouts.add(w.id);
  }
  const durations = allDone.filter((w) => w.duration_sec).map((w) => w.duration_sec);
  return {
    weekly: buckets.map((b) => ({ label: b.label, start: b.start.toISOString(), volume: Math.round(b.volume), sets: b.sets, workouts: b.workouts.size })),
    muscle_sets_4w: Object.entries(muscle).map(([group, sets]) => ({ group, sets })).sort((a, b) => b.sets - a.sets),
    body_weights: db.prepare('SELECT date, weight_kg FROM body_weights ORDER BY date').all(),
    totals: {
      workouts: allDone.length,
      avg_minutes: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length / 60) : null,
      first: allDone[0] ? allDone[0].started_at : null,
    },
  };
}

function exerciseHistory(db, exerciseId) {
  const ex = db.prepare('SELECT * FROM exercises WHERE id = ?').get(exerciseId);
  if (!ex) return null;
  const rows = doneSetRows(db).filter((r) => r.exercise_id === exerciseId);
  const byWorkout = new Map();
  for (const r of rows) {
    if (!byWorkout.has(r.workout_id)) byWorkout.set(r.workout_id, { date: r.started_at, workout_id: r.workout_id, per_dumbbell: r.per_dumbbell, sets: [] });
    byWorkout.get(r.workout_id).sets.push(r);
  }
  const sessions = [];
  for (const s of byWorkout.values()) {
    const valued = s.sets.filter((x) => x.weight != null || x.reps != null || x.set_duration != null);
    if (!valued.length) continue;
    const ws = valued.filter((x) => x.weight != null);
    const top = ws.length ? ws.reduce((a, b) => (b.weight > a.weight || (b.weight === a.weight && (b.reps || 0) > (a.reps || 0)) ? b : a)) : null;
    const e1 = Math.max(0, ...valued.map((x) => e1rm(x.weight, x.reps) || 0));
    sessions.push({
      date: s.date,
      workout_id: s.workout_id,
      top_weight: top ? top.weight : null,
      top_reps: top ? top.reps : null,
      e1rm: e1 ? round1(e1) : null,
      volume: Math.round(s.sets.reduce((a, x) => a + setVolume(x, x), 0)),
      max_reps: Math.max(0, ...valued.map((x) => x.reps || 0)) || null,
      max_duration: Math.max(0, ...valued.map((x) => x.set_duration || 0)) || null,
      sets: valued.map((x) => ({ kind: x.kind, weight: x.weight, reps: x.reps, duration_sec: x.set_duration })),
    });
  }
  return { exercise: ex, sessions, prs: prsFrom(sessions) };
}

function prsFrom(sessions) {
  const best = (key) => sessions.reduce((a, s) => (s[key] != null && (!a || s[key] > a[key]) ? s : a), null);
  const pick = (s, key, extra) => (s ? { value: s[key], date: s.date, ...extra(s) } : null);
  return {
    max_weight: pick(best('top_weight'), 'top_weight', (s) => ({ reps: s.top_reps })),
    e1rm: pick(best('e1rm'), 'e1rm', () => ({})),
    volume: pick(best('volume'), 'volume', () => ({})),
    max_reps: pick(best('max_reps'), 'max_reps', () => ({})),
    max_duration: pick(best('max_duration'), 'max_duration', () => ({})),
  };
}

function allPrs(db) {
  const ids = db.prepare(`SELECT DISTINCT we.exercise_id FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id AND w.status = 'done'`).all();
  return ids
    .map(({ exercise_id }) => exerciseHistory(db, exercise_id))
    .filter((h) => h && h.sessions.length)
    .map((h) => ({ exercise_id: h.exercise.id, name: h.exercise.name, muscle_group: h.exercise.muscle_group, tracking: h.exercise.tracking, per_dumbbell: h.exercise.per_dumbbell, sessions: h.sessions.length, ...h.prs }))
    .sort((a, b) => a.muscle_group.localeCompare(b.muscle_group) || a.name.localeCompare(b.name));
}

// Récords superados en este entrenamiento respecto de los anteriores.
function prsInWorkout(db, w) {
  const out = [];
  for (const ex of w.exercises) {
    const prev = db
      .prepare(`SELECT MAX(s.weight) AS max_w FROM workout_sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id
        JOIN workouts w ON w.id = we.workout_id WHERE we.exercise_id = ? AND w.status = 'done' AND w.id != ? AND w.started_at < ? AND s.weight IS NOT NULL`)
      .get(ex.exercise_id, w.id, w.started_at);
    const prevE1 = db
      .prepare(`SELECT s.weight, s.reps FROM workout_sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id
        JOIN workouts w ON w.id = we.workout_id WHERE we.exercise_id = ? AND w.status = 'done' AND w.id != ? AND w.started_at < ? AND s.weight IS NOT NULL AND s.reps IS NOT NULL`)
      .all(ex.exercise_id, w.id, w.started_at)
      .reduce((a, s) => Math.max(a, e1rm(s.weight, s.reps) || 0), 0);
    const done = ex.sets.filter((s) => s.done && s.weight != null);
    if (!done.length || prev.max_w == null) continue;
    const maxW = Math.max(...done.map((s) => s.weight));
    const maxE1 = Math.max(...done.map((s) => e1rm(s.weight, s.reps) || 0));
    if (maxW > prev.max_w) out.push({ name: ex.name, type: 'Peso máximo', value: maxW, previous: prev.max_w });
    else if (prevE1 && maxE1 > prevE1 + 0.05) out.push({ name: ex.name, type: '1RM estimado', value: round1(maxE1), previous: round1(prevE1) });
  }
  return out;
}

module.exports = { setVolume, setStatus, setModified, doneSetRows, round1, e1rm, workoutMetrics, weekRange, weekSummary, overview, exerciseHistory, allPrs, prsInWorkout };
