'use strict';
// Planes de entrenamiento: lo planificado. Nunca se modifica lo realizado.
// Reglas: un solo plan activo; el próximo entrenamiento es el primer pendiente
// por orden (rotación), sin importar el día calendario; nada avanza solo.
const express = require('express');
const { db } = require('./db');
const { fail, now } = require('./util');
const { isDate, dateAR } = require('./time');
const { MUSCLE_GROUPS } = require('./seed');
const { WEIGHT_MODES, trackingFromMode, createExercise, effectiveMode } = require('./catalog');
const { validatePlanImport, exportPlan, setToInternal, SECTIONS, SCHEMA_VERSION } = require('./plan-format');

const int = (v) => Number.parseInt(v, 10);
const txt = (v, max = 2000) => (v === undefined ? undefined : v === null ? null : String(v).trim().slice(0, max) || null);

// ---------- Lectura ----------
function planExercises(pwId) {
  return db
    .prepare(`SELECT pe.*, e.name, e.slug, e.muscle_group, e.tracking, e.shoulder_caution, e.per_dumbbell AS catalog_per_dumbbell
      FROM plan_exercises pe JOIN exercises e ON e.id = pe.exercise_id WHERE pe.plan_workout_id = ? ORDER BY pe.position, pe.id`)
    .all(pwId)
    .map((x) => ({ ...x, sets: JSON.parse(x.sets_json), sets_json: undefined }));
}

function pwCounts(exercises) {
  return { exercises: exercises.length, sets: exercises.reduce((a, e) => a + e.sets.length, 0), working_sets: exercises.reduce((a, e) => a + e.sets.filter((s) => s.kind !== 'warmup').length, 0) };
}

function loadPlanWorkout(id) {
  const pw = db.prepare('SELECT pw.*, p.name AS plan_name, p.status AS plan_status, p.duration_weeks FROM plan_workouts pw JOIN training_plans p ON p.id = pw.plan_id WHERE pw.id = ?').get(id);
  if (!pw) return null;
  pw.exercises = planExercises(id);
  pw.counts = pwCounts(pw.exercises);
  if (pw.status === 'done' && pw.workout_id) {
    const w = db.prepare('SELECT id, started_at, duration_sec FROM workouts WHERE id = ?').get(pw.workout_id);
    pw.execution = w || null;
  }
  const active = db.prepare("SELECT id FROM workouts WHERE status = 'active' AND plan_workout_id = ?").get(id);
  pw.in_progress_workout_id = active ? active.id : null;
  return pw;
}

function planSummaryCounts(planId) {
  const rows = db.prepare('SELECT status, COUNT(*) c FROM plan_workouts WHERE plan_id = ? GROUP BY status').all(planId);
  const c = { pending: 0, done: 0, skipped: 0, replaced: 0 };
  rows.forEach((r) => (c[r.status] = r.c));
  c.total = c.pending + c.done + c.skipped + c.replaced;
  return c;
}

function nextPending(planId) {
  return db.prepare("SELECT * FROM plan_workouts WHERE plan_id = ? AND status = 'pending' ORDER BY position, id LIMIT 1").get(planId) || null;
}

function loadPlan(id, { full = true } = {}) {
  const p = db.prepare('SELECT * FROM training_plans WHERE id = ?').get(id);
  if (!p) return null;
  p.paused = !!p.paused_at;
  p.counts = planSummaryCounts(id);
  const next = nextPending(id);
  p.next_workout_id = next ? next.id : null;
  const lastDone = db.prepare("SELECT week FROM plan_workouts WHERE plan_id = ? AND status = 'done' ORDER BY position DESC LIMIT 1").get(id);
  p.current_week = next ? next.week : lastDone ? lastDone.week : 1;
  if (full) {
    const exCount = db.prepare('SELECT COUNT(*) c, (SELECT COALESCE(SUM(json_array_length(sets_json)),0) FROM plan_exercises WHERE plan_workout_id = ?) s FROM plan_exercises WHERE plan_workout_id = ?');
    const active = db.prepare("SELECT plan_workout_id FROM workouts WHERE status = 'active'").get();
    p.workouts = db
      .prepare('SELECT * FROM plan_workouts WHERE plan_id = ? ORDER BY position, id')
      .all(id)
      .map((pw) => {
        const c = exCount.get(pw.id, pw.id);
        return { ...pw, counts: { exercises: c.c, sets: c.s }, in_progress: !!(active && active.plan_workout_id === pw.id), is_next: pw.id === p.next_workout_id };
      });
  }
  return p;
}

function activePlan() {
  const r = db.prepare("SELECT id FROM training_plans WHERE status = 'active'").get();
  return r ? loadPlan(r.id) : null;
}

// ---------- Escritura ----------
function insertPlanWorkout(planId, w, position) {
  const pwId = db
    .prepare(`INSERT INTO plan_workouts (plan_id, week, day, position, name, suggested_date, estimated_minutes, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(planId, w.week, w.day, position, w.name, w.suggested_date || null, w.estimated_minutes || null, w.notes || null).lastInsertRowid;
  savePlanExercises(pwId, w.exercises);
  return pwId;
}

// exercises: [{exercise_id, section, weight_mode, rest_sec, notes, sets:[{kind, weight, reps, duration_sec, notes}]}]
function savePlanExercises(pwId, exercises) {
  if (!Array.isArray(exercises)) fail(400, 'exercises debe ser una lista');
  db.prepare('DELETE FROM plan_exercises WHERE plan_workout_id = ?').run(pwId);
  const ins = db.prepare(`INSERT INTO plan_exercises (plan_workout_id, exercise_id, position, section, weight_mode, rest_sec, notes, sets_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  exercises.forEach((x, i) => {
    const ex = db.prepare('SELECT id, tracking, per_dumbbell FROM exercises WHERE id = ?').get(int(x.exercise_id));
    if (!ex) fail(400, `Ejercicio inexistente: ${x.exercise_id}`);
    const mode = WEIGHT_MODES.includes(x.weight_mode) ? x.weight_mode : effectiveMode({ tracking: ex.tracking, per_dumbbell: ex.per_dumbbell });
    const section = SECTIONS.includes(x.section) ? x.section : 'strength';
    ins.run(pwId, ex.id, i, section, mode, cleanInt(x.rest_sec, 900), txt(x.notes, 1000) ?? null, JSON.stringify(cleanSets(x.sets)));
  });
}

function cleanNum(v, max, integer) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) fail(400, `Valor fuera de rango: ${v}`);
  return integer ? Math.round(n) : Math.round(n * 100) / 100;
}
const cleanInt = (v, max) => cleanNum(v, max, true);
function cleanSets(sets) {
  if (!Array.isArray(sets)) return [];
  return sets.slice(0, 30).map((s) => ({
    kind: s && s.kind === 'warmup' ? 'warmup' : 'working',
    weight: cleanNum(s && s.weight, 1000, false),
    reps: cleanInt(s && s.reps, 1000),
    duration_sec: cleanInt(s && s.duration_sec, 36000),
    notes: txt(s && s.notes, 300) ?? null,
  }));
}

function renumber(planId) {
  const rows = db.prepare('SELECT id FROM plan_workouts WHERE plan_id = ? ORDER BY position, id').all(planId);
  const upd = db.prepare('UPDATE plan_workouts SET position = ? WHERE id = ?');
  rows.forEach((r, i) => upd.run(i, r.id));
}

// Activar: archiva el plan activo anterior y marca sus pendientes como
// "reemplazados". Nunca toca entrenamientos realizados ni el que está en curso.
function activatePlan(id) {
  db.transaction(() => {
    const p = db.prepare('SELECT * FROM training_plans WHERE id = ?').get(id);
    if (!p) fail(404, 'Plan inexistente');
    if (p.status === 'active') return;
    const current = db.prepare("SELECT id FROM training_plans WHERE status = 'active'").get();
    const t = now();
    if (current) {
      const inProgress = db.prepare("SELECT plan_workout_id FROM workouts WHERE status = 'active' AND plan_workout_id IS NOT NULL").get();
      db.prepare("UPDATE plan_workouts SET status = 'replaced', updated_at = ? WHERE plan_id = ? AND status = 'pending' AND id != ?")
        .run(t, current.id, inProgress ? inProgress.plan_workout_id : 0);
      db.prepare("UPDATE training_plans SET status = 'archived', archived_at = ?, paused_at = NULL, updated_at = ? WHERE id = ?").run(t, t, current.id);
    }
    db.prepare("UPDATE plan_workouts SET status = 'pending', updated_at = ? WHERE plan_id = ? AND status = 'replaced'").run(t, id);
    db.prepare("UPDATE training_plans SET status = 'active', activated_at = ?, paused_at = NULL, completed_at = NULL, archived_at = NULL, updated_at = ? WHERE id = ?").run(t, t, id);
  })();
}

// Pendientes que una activación reemplazaría (para la previsualización).
function wouldReplace() {
  const current = db.prepare("SELECT id, name FROM training_plans WHERE status = 'active'").get();
  if (!current) return null;
  const inProgress = db.prepare("SELECT plan_workout_id FROM workouts WHERE status = 'active' AND plan_workout_id IS NOT NULL").get();
  const rows = db
    .prepare("SELECT id, week, day, name, suggested_date FROM plan_workouts WHERE plan_id = ? AND status = 'pending' ORDER BY position")
    .all(current.id)
    .filter((r) => !inProgress || r.id !== inProgress.plan_workout_id);
  return { plan_id: current.id, plan_name: current.name, workouts: rows, protected_in_progress: inProgress ? inProgress.plan_workout_id : null };
}

// Importación transaccional: todo o nada. Mismo contenido => mismo plan (sin duplicados).
function importPlan(body, { dryRun, activate, createExercises }) {
  const v = validatePlanImport(db, body, { muscleGroups: MUSCLE_GROUPS });
  const dup = v.hash ? db.prepare('SELECT id, name, status FROM training_plans WHERE import_hash = ?').get(v.hash) : null;
  const preview = {
    summary: v.summary,
    warnings: v.warnings,
    errors: v.errors,
    duplicate_of: dup || null,
    would_replace: activate ? wouldReplace() : null,
    active_plan: (() => { const a = db.prepare("SELECT id, name FROM training_plans WHERE status = 'active'").get(); return a || null; })(),
    in_progress_workout: (() => { const w = db.prepare("SELECT id, name, plan_workout_id FROM workouts WHERE status = 'active'").get(); return w || null; })(),
  };
  if (v.errors.length) return { ok: false, status: 422, ...preview };
  if (dryRun) return { ok: true, dry_run: true, ...preview };
  if (dup) return { ok: true, duplicate: true, plan_id: dup.id, ...preview };
  if (v.newExercises.length && !createExercises) {
    return { ok: false, status: 422, ...preview, errors: [{ where: 'Plan', path: 'exercises', message: `Hay ${v.newExercises.length} ejercicios nuevos. Confirmá su creación para importar.`, text: `Plan: hay ${v.newExercises.length} ejercicios nuevos; confirmá su creación para importar.` }] };
  }
  let planId;
  try {
    planId = db.transaction(() => {
      const bySlug = new Map();
      for (const ne of v.newExercises) {
        const t = trackingFromMode(ne.weight_mode || 'total');
        const ex = createExercise(db, { name: ne.name, slug: ne.slug, muscle_group: ne.muscle_group, tracking: t.tracking, per_dumbbell: t.per_dumbbell });
        bySlug.set(ne.slug, ex.id);
      }
      const p = v.plan;
      const id = db
        .prepare(`INSERT INTO training_plans (name, goal, start_date, duration_weeks, sessions_per_week, status, notes, schema_version, source, import_hash)
          VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, 'import', ?)`)
        .run(p.name, p.goal, p.start_date, p.duration_weeks, p.sessions_per_week, p.notes, p.schema_version, v.hash).lastInsertRowid;
      p.workouts.forEach((w, i) => {
        insertPlanWorkout(id, {
          ...w,
          exercises: w.exercises.map((e) => ({
            exercise_id: bySlug.get(e.slug) || db.prepare('SELECT id FROM exercises WHERE slug = ?').get(e.slug).id,
            section: e.section, weight_mode: e.weight_mode, rest_sec: e.rest_seconds, notes: e.notes,
            sets: e.sets.map(setToInternal),
          })),
        }, i);
      });
      if (activate) activatePlan(id);
      return id;
    })();
  } catch (e) {
    if (String(e.code || '').startsWith('SQLITE_CONSTRAINT') && /import_hash/.test(e.message)) {
      const d = db.prepare('SELECT id FROM training_plans WHERE import_hash = ?').get(v.hash);
      return { ok: true, duplicate: true, plan_id: d.id, ...preview };
    }
    throw e;
  }
  return { ok: true, plan_id: planId, activated: !!activate, created_exercises: v.newExercises.map((e) => e.slug), warnings: v.warnings, summary: v.summary };
}

// Duplicar como borrador: copia lo planificado, nunca lo realizado.
function duplicatePlan(id) {
  const src = loadPlan(id);
  if (!src) fail(404, 'Plan inexistente');
  return db.transaction(() => {
    const nid = db
      .prepare(`INSERT INTO training_plans (name, goal, start_date, duration_weeks, sessions_per_week, status, notes, schema_version, source)
        VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, 'duplicate')`)
      .run(`${src.name} (copia)`, src.goal, src.start_date, src.duration_weeks, src.sessions_per_week, src.notes, src.schema_version || SCHEMA_VERSION).lastInsertRowid;
    src.workouts.forEach((pw, i) => {
      insertPlanWorkout(nid, { ...pw, exercises: planExercises(pw.id) }, i);
    });
    return nid;
  })();
}

// "Aplicar a futuros": suma la diferencia (real − planificado) a la misma serie
// de los próximos entrenamientos pendientes equivalentes (mismo día de rotación
// y mismo ejercicio). Respeta las progresiones porque suma, no pisa.
function applyForward(setId, { scope = 'next', dryRun = true } = {}) {
  const s = db
    .prepare(`SELECT s.*, we.plan_exercise_id, we.exercise_id, we.planned_exercise_id, w.plan_workout_id, w.plan_id
      FROM workout_sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN workouts w ON w.id = we.workout_id WHERE s.id = ?`)
    .get(setId);
  if (!s) fail(404, 'Serie inexistente');
  if (!s.plan_workout_id || !s.has_plan) fail(400, 'Esta serie no viene de un plan');
  const src = db.prepare('SELECT * FROM plan_workouts WHERE id = ?').get(s.plan_workout_id);
  const pe = s.plan_exercise_id ? db.prepare('SELECT * FROM plan_exercises WHERE id = ?').get(s.plan_exercise_id) : null;
  if (!src || !pe) fail(409, 'El entrenamiento original del plan ya no existe');
  // índice de la serie dentro del ejercicio planificado
  const idx = db.prepare('SELECT COUNT(*) c FROM workout_sets WHERE workout_exercise_id = ? AND has_plan = 1 AND (position < ? OR (position = ? AND id < ?))')
    .get(s.workout_exercise_id, s.position, s.position, s.id).c;
  const delta = {
    weight: s.weight != null && s.planned_weight != null ? Math.round((s.weight - s.planned_weight) * 100) / 100 : 0,
    reps: s.reps != null && s.planned_reps != null ? s.reps - s.planned_reps : 0,
    duration_sec: s.duration_sec != null && s.planned_duration_sec != null ? s.duration_sec - s.planned_duration_sec : 0,
  };
  if (!delta.weight && !delta.reps && !delta.duration_sec) fail(400, 'La serie no tiene cambios numéricos respecto del plan');
  const targets = db
    .prepare(`SELECT pw.* FROM plan_workouts pw WHERE pw.plan_id = ? AND pw.status = 'pending' AND pw.day = ? AND pw.id != ? AND pw.position > ? ORDER BY pw.position`)
    .all(src.plan_id, src.day, src.id, src.position);
  const changes = [];
  for (const pw of scope === 'all' ? targets : targets.slice(0, 1)) {
    const peq = db.prepare('SELECT * FROM plan_exercises WHERE plan_workout_id = ? AND exercise_id = ? ORDER BY position LIMIT 1').get(pw.id, pe.exercise_id);
    if (!peq) continue;
    const sets = JSON.parse(peq.sets_json);
    const t = sets[idx];
    if (!t) continue;
    const before = { weight: t.weight, reps: t.reps, duration_sec: t.duration_sec };
    const after = { ...before };
    if (delta.weight && t.weight != null) after.weight = Math.max(0, Math.round((t.weight + delta.weight) * 100) / 100);
    if (delta.reps && t.reps != null) after.reps = Math.max(0, t.reps + delta.reps);
    if (delta.duration_sec && t.duration_sec != null) after.duration_sec = Math.max(0, t.duration_sec + delta.duration_sec);
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    changes.push({ plan_workout_id: pw.id, plan_exercise_id: peq.id, week: pw.week, day: pw.day, name: pw.name, set_index: idx, before, after, _sets: sets });
  }
  if (!dryRun && changes.length) {
    db.transaction(() => {
      const upd = db.prepare('UPDATE plan_exercises SET sets_json = ? WHERE id = ?');
      for (const c of changes) {
        const sets = c._sets;
        Object.assign(sets[c.set_index], c.after);
        upd.run(JSON.stringify(sets), c.plan_exercise_id);
        db.prepare('UPDATE plan_workouts SET updated_at = ? WHERE id = ?').run(now(), c.plan_workout_id);
      }
    })();
  }
  return { delta, scope, dry_run: dryRun, changes: changes.map(({ _sets, ...c }) => c) };
}

// ---------- Rutas ----------
const router = express.Router();

router.get('/plans', (req, res) => {
  const rows = db.prepare("SELECT id FROM training_plans ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, COALESCE(activated_at, created_at) DESC").all();
  res.json(rows.map((r) => loadPlan(r.id, { full: false })));
});

router.get('/plans/active', (req, res) => res.json(activePlan()));

router.get('/plans/:id', (req, res) => {
  const p = loadPlan(int(req.params.id));
  if (!p) fail(404, 'Plan inexistente');
  res.json(p);
});

function planMeta(b, partial) {
  const f = {
    name: txt(b.name, 120),
    goal: txt(b.goal, 300),
    notes: txt(b.notes, 5000),
    start_date: b.start_date === undefined ? undefined : b.start_date === null || b.start_date === '' ? null : isDate(b.start_date) ? b.start_date : fail(400, 'Fecha de inicio inválida (AAAA-MM-DD)'),
    duration_weeks: b.duration_weeks === undefined ? undefined : cleanInt(b.duration_weeks, 52),
    sessions_per_week: b.sessions_per_week === undefined ? undefined : cleanInt(b.sessions_per_week, 14),
  };
  if (!partial && !f.name) fail(400, 'Nombre requerido');
  if (partial && b.name !== undefined && !f.name) fail(400, 'Nombre requerido');
  return f;
}

// Crear plan manual. Opcional: generarlo desde rutinas (una por día, repetidas cada semana).
router.post('/plans', (req, res) => {
  const b = req.body || {};
  const f = planMeta(b, false);
  const weeks = f.duration_weeks || 4;
  const routineIds = Array.isArray(b.routine_ids) ? b.routine_ids.map(int).filter(Boolean) : [];
  const perWeek = f.sessions_per_week || routineIds.length || 3;
  const id = db.transaction(() => {
    const pid = db
      .prepare(`INSERT INTO training_plans (name, goal, start_date, duration_weeks, sessions_per_week, status, notes, schema_version, source)
        VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, 'manual')`)
      .run(f.name, f.goal ?? null, f.start_date ?? dateAR(), weeks, perWeek, f.notes ?? null, SCHEMA_VERSION).lastInsertRowid;
    if (routineIds.length) {
      const routines = routineIds.map((rid) => {
        const r = db.prepare('SELECT * FROM routines WHERE id = ?').get(rid);
        if (!r) fail(400, `Rutina inexistente: ${rid}`);
        r.exercises = db.prepare('SELECT re.*, e.tracking FROM routine_exercises re JOIN exercises e ON e.id = re.exercise_id WHERE re.routine_id = ? ORDER BY re.position, re.id').all(rid);
        return r;
      });
      let pos = 0;
      for (let w = 1; w <= weeks; w++) {
        routines.forEach((r, i) => {
          insertPlanWorkout(pid, {
            week: w, day: i + 1, name: r.name, notes: r.notes,
            exercises: r.exercises.map((re) => ({
              exercise_id: re.exercise_id, section: 'strength', weight_mode: effectiveMode({ tracking: re.tracking, per_dumbbell: re.per_dumbbell }),
              rest_sec: re.rest_sec, notes: re.notes, sets: JSON.parse(re.sets_json),
            })),
          }, pos++);
        });
      }
    }
    if (b.activate) activatePlan(pid);
    return pid;
  })();
  res.status(201).json(loadPlan(id));
});

router.put('/plans/:id', (req, res) => {
  const id = int(req.params.id);
  if (!db.prepare('SELECT 1 FROM training_plans WHERE id = ?').get(id)) fail(404, 'Plan inexistente');
  const f = planMeta(req.body || {}, true);
  const keys = Object.keys(f).filter((k) => f[k] !== undefined);
  if (keys.length) db.prepare(`UPDATE training_plans SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...Object.fromEntries(keys.map((k) => [k, f[k]])), t: now(), id });
  res.json(loadPlan(id));
});

router.post('/plans/:id/activate', (req, res) => {
  activatePlan(int(req.params.id));
  res.json(loadPlan(int(req.params.id)));
});

const setPlanState = (id, sql, ...args) => {
  const p = db.prepare('SELECT * FROM training_plans WHERE id = ?').get(id);
  if (!p) fail(404, 'Plan inexistente');
  db.prepare(sql).run(...args, id);
  return loadPlan(id);
};
router.post('/plans/:id/pause', (req, res) => res.json(setPlanState(int(req.params.id), "UPDATE training_plans SET paused_at = ?, updated_at = ? WHERE status = 'active' AND id = ?", now(), now())));
router.post('/plans/:id/resume', (req, res) => res.json(setPlanState(int(req.params.id), 'UPDATE training_plans SET paused_at = NULL, updated_at = ? WHERE id = ?', now())));
router.post('/plans/:id/archive', (req, res) => res.json(setPlanState(int(req.params.id), "UPDATE training_plans SET status = 'archived', paused_at = NULL, archived_at = ?, updated_at = ? WHERE id = ?", now(), now())));
router.post('/plans/:id/complete', (req, res) => res.json(setPlanState(int(req.params.id), "UPDATE training_plans SET status = 'completed', paused_at = NULL, completed_at = ?, updated_at = ? WHERE id = ?", now(), now())));
router.post('/plans/:id/duplicate', (req, res) => res.status(201).json(loadPlan(duplicatePlan(int(req.params.id)))));

// Solo se pueden borrar borradores sin ninguna ejecución asociada.
router.delete('/plans/:id', (req, res) => {
  const id = int(req.params.id);
  const p = db.prepare('SELECT * FROM training_plans WHERE id = ?').get(id);
  if (!p) fail(404, 'Plan inexistente');
  const used = db.prepare('SELECT COUNT(*) c FROM workouts WHERE plan_id = ?').get(id).c;
  if (p.status !== 'draft' || used) fail(409, 'Solo se pueden eliminar borradores sin entrenamientos realizados. Archivalo.');
  db.prepare('DELETE FROM training_plans WHERE id = ?').run(id);
  res.json({ ok: true });
});

router.get('/plans/:id/export', (req, res) => {
  const out = exportPlan(db, int(req.params.id), { includeStatus: req.query.status !== '0' });
  if (!out) fail(404, 'Plan inexistente');
  res.json(out);
});

router.post('/plans/import', (req, res) => {
  const r = importPlan(req.body, {
    dryRun: req.query.dry_run === '1',
    activate: req.query.activate === '1',
    createExercises: req.query.create_exercises === '1',
  });
  const status = r.status || (r.ok && !r.dry_run && !r.duplicate ? 201 : 200);
  delete r.status;
  res.status(status).json(r);
});

router.post('/plans/:id/workouts', (req, res) => {
  const id = int(req.params.id);
  const p = db.prepare('SELECT * FROM training_plans WHERE id = ?').get(id);
  if (!p) fail(404, 'Plan inexistente');
  const b = req.body || {};
  const week = cleanInt(b.week, 52) || 1;
  const day = cleanInt(b.day, 14) || (db.prepare('SELECT COALESCE(MAX(day),0)+1 d FROM plan_workouts WHERE plan_id = ? AND week = ?').get(id, week).d);
  const pwId = db.transaction(() => {
    // Se ubica al final de su semana en la rotación.
    const after = db.prepare('SELECT MAX(position) p FROM plan_workouts WHERE plan_id = ? AND week <= ?').get(id, week).p;
    const pos = after == null ? -1 : after;
    db.prepare('UPDATE plan_workouts SET position = position + 1 WHERE plan_id = ? AND position > ?').run(id, pos);
    let exercises = [];
    if (b.copy_from) exercises = planExercises(int(b.copy_from));
    const nid = insertPlanWorkout(id, { week, day, name: txt(b.name, 120) || `Día ${day}`, suggested_date: isDate(b.suggested_date) ? b.suggested_date : null, estimated_minutes: cleanInt(b.estimated_minutes, 300), exercises }, pos + 1);
    if (p.status === 'completed') db.prepare("UPDATE training_plans SET status = 'active', completed_at = NULL WHERE id = ? AND NOT EXISTS (SELECT 1 FROM training_plans WHERE status = 'active')").run(id);
    return nid;
  })();
  res.status(201).json(loadPlanWorkout(pwId));
});

router.get('/plan-workouts/:id', (req, res) => {
  const pw = loadPlanWorkout(int(req.params.id));
  if (!pw) fail(404, 'Entrenamiento del plan inexistente');
  res.json(pw);
});

function editablePw(id) {
  const pw = db.prepare('SELECT * FROM plan_workouts WHERE id = ?').get(id);
  if (!pw) fail(404, 'Entrenamiento del plan inexistente');
  return pw;
}

// Editar lo planificado. Lo ya realizado queda intacto en su sesión.
router.put('/plan-workouts/:id', (req, res) => {
  const id = int(req.params.id);
  const pw = editablePw(id);
  const b = req.body || {};
  if (b.exercises !== undefined && pw.status === 'done') fail(409, 'Ese entrenamiento ya se realizó: su planificación queda como registro.');
  db.transaction(() => {
    const f = {
      name: b.name === undefined ? undefined : txt(b.name, 120) || pw.name,
      suggested_date: b.suggested_date === undefined ? undefined : b.suggested_date === null || b.suggested_date === '' ? null : isDate(b.suggested_date) ? b.suggested_date : fail(400, 'Fecha inválida (AAAA-MM-DD)'),
      estimated_minutes: b.estimated_minutes === undefined ? undefined : cleanInt(b.estimated_minutes, 300),
      notes: txt(b.notes, 2000),
      week: b.week === undefined ? undefined : cleanInt(b.week, 52) || pw.week,
      day: b.day === undefined ? undefined : cleanInt(b.day, 14) || pw.day,
    };
    const keys = Object.keys(f).filter((k) => f[k] !== undefined);
    if (keys.length) db.prepare(`UPDATE plan_workouts SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...Object.fromEntries(keys.map((k) => [k, f[k]])), t: now(), id });
    if (b.exercises !== undefined) savePlanExercises(id, b.exercises);
  })();
  res.json(loadPlanWorkout(id));
});

router.delete('/plan-workouts/:id', (req, res) => {
  const id = int(req.params.id);
  const pw = editablePw(id);
  if (pw.status === 'done') fail(409, 'No se puede borrar un entrenamiento realizado. Podés saltarlo si no lo hiciste.');
  if (db.prepare("SELECT 1 FROM workouts WHERE status = 'active' AND plan_workout_id = ?").get(id)) fail(409, 'Está en curso. Finalizalo o abandonalo primero.');
  db.transaction(() => {
    db.prepare('DELETE FROM plan_workouts WHERE id = ?').run(id);
    renumber(pw.plan_id);
  })();
  res.json({ ok: true });
});

router.post('/plan-workouts/:id/skip', (req, res) => {
  const id = int(req.params.id);
  const pw = editablePw(id);
  if (pw.status !== 'pending') fail(409, 'Solo se pueden saltar entrenamientos pendientes');
  if (db.prepare("SELECT 1 FROM workouts WHERE status = 'active' AND plan_workout_id = ?").get(id)) fail(409, 'Está en curso. Abandonalo primero.');
  db.prepare("UPDATE plan_workouts SET status = 'skipped', skipped_at = ?, skip_reason = ?, updated_at = ? WHERE id = ?").run(now(), txt((req.body || {}).reason, 300) ?? null, now(), id);
  res.json(loadPlanWorkout(id));
});

router.post('/plan-workouts/:id/unskip', (req, res) => {
  const id = int(req.params.id);
  const pw = editablePw(id);
  if (pw.status !== 'skipped') fail(409, 'No está saltado');
  db.transaction(() => {
    db.prepare("UPDATE plan_workouts SET status = 'pending', skipped_at = NULL, skip_reason = NULL, updated_at = ? WHERE id = ?").run(now(), id);
    db.prepare("UPDATE training_plans SET status = 'active', completed_at = NULL WHERE id = ? AND status = 'completed' AND NOT EXISTS (SELECT 1 FROM training_plans WHERE status = 'active')").run(pw.plan_id);
  })();
  res.json(loadPlanWorkout(id));
});

// Reordenar la rotación: up/down (intercambia con el pendiente vecino) o next (pasa a ser el próximo).
router.post('/plan-workouts/:id/move', (req, res) => {
  const id = int(req.params.id);
  const pw = editablePw(id);
  if (pw.status !== 'pending') fail(409, 'Solo se reordenan entrenamientos pendientes');
  const dir = (req.body || {}).direction;
  db.transaction(() => {
    const pend = db.prepare("SELECT id, position FROM plan_workouts WHERE plan_id = ? AND status = 'pending' ORDER BY position, id").all(pw.plan_id);
    const i = pend.findIndex((x) => x.id === id);
    const swap = (a, b) => {
      const upd = db.prepare('UPDATE plan_workouts SET position = ?, updated_at = ? WHERE id = ?');
      upd.run(b.position, now(), a.id);
      upd.run(a.position, now(), b.id);
    };
    if (dir === 'up' && i > 0) swap(pend[i], pend[i - 1]);
    else if (dir === 'down' && i < pend.length - 1) swap(pend[i], pend[i + 1]);
    else if (dir === 'next' && i > 0) {
      // El elegido toma la posición del primer pendiente; los anteriores corren un lugar.
      const positions = pend.slice(0, i + 1).map((x) => x.position);
      const order = [pend[i], ...pend.slice(0, i)];
      const upd = db.prepare('UPDATE plan_workouts SET position = ?, updated_at = ? WHERE id = ?');
      order.forEach((x, k) => upd.run(positions[k], now(), x.id));
    }
  })();
  res.json(loadPlan(pw.plan_id));
});

router.post('/sets/:id/apply-forward', (req, res) => {
  const b = req.body || {};
  res.json(applyForward(int(req.params.id), { scope: b.scope === 'all' ? 'all' : 'next', dryRun: b.dry_run !== false }));
});

module.exports = { router, loadPlan, loadPlanWorkout, activePlan, nextPending, planSummaryCounts, importPlan, activatePlan, duplicatePlan, applyForward, wouldReplace };
