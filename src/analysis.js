'use strict';
// Exportaciones para analizar y planificar con ChatGPT desde el navegador.
// Sin APIs de IA: solo JSON legible. Nunca incluye contraseñas, sesiones,
// cookies, tokens ni configuración interna.
const fs = require('fs');
const path = require('path');
const { db } = require('./db');
const calc = require('./calc');
const stats = require('./stats');
const { loadWorkout, workoutChanges } = require('./workouts');
const { MUSCLE_GROUPS } = require('./seed');
const { WEIGHT_MODES, MODE_LABEL, modeFromTracking } = require('./catalog');
const { SCHEMA_VERSION, SECTIONS, SECTION_LABEL, SET_TYPES, exportPlan } = require('./plan-format');
const { TZ, dateAR, addDays, startOfDayAR, isDate } = require('./time');

const DOCS = path.join(__dirname, '..', 'docs');
const readDoc = (f) => { try { return fs.readFileSync(path.join(DOCS, f), 'utf8'); } catch { return null; } };
const minutes = (sec) => (sec == null ? null : Math.round(sec / 60));
const hhmmAR = (iso) => new Date(new Date(iso).getTime() - 3 * 3600 * 1000).toISOString().slice(11, 16);

const values = (weight, reps, duration) => ({ weight_kg: weight ?? null, reps: reps ?? null, duration_seconds: duration ?? null });

function exportWorkout(w) {
  const m = w.metrics;
  return {
    id: w.id,
    date: dateAR(w.started_at),
    start_time: hhmmAR(w.started_at),
    name: w.name,
    status: w.status,
    source: w.plan_workout_id ? 'plan' : w.source === 'seed' ? 'historical' : w.routine_id ? 'routine' : 'free',
    plan: w.plan ? { plan: w.plan.plan_name, week: w.plan.week, day: w.plan.day, planned_name: w.plan.name } : null,
    duration_min: minutes(w.duration_sec),
    energy: w.energy,
    fatigue: w.fatigue,
    shoulder_pain: w.shoulder_pain,
    discomfort: w.discomfort,
    notes: w.notes,
    totals: {
      exercises_done: m.exercises_done,
      exercises_skipped: m.exercises_skipped,
      exercises_extra: m.exercises_extra,
      exercises_replaced: m.exercises_replaced,
      sets_done: m.sets_done,
      working_sets_done: m.working_done,
      sets_skipped: m.sets_skipped,
      sets_modified: m.sets_modified,
      volume_kg: m.volume,
    },
    exercises: w.exercises.map((e) => ({
      slug: e.slug,
      name: e.name,
      muscle_group: e.muscle_group,
      section: e.section || null,
      weight_mode: e.weight_mode,
      origin: e.origin || 'historical',
      replaced: e.planned_exercise_id && e.planned_exercise_id !== e.exercise_id ? { planned_name: e.planned_name } : null,
      skipped: !!e.skipped,
      rest_seconds: e.rest_sec,
      notes: e.notes,
      sets: e.sets.map((s) => ({
        type: s.kind,
        status: s.status,
        planned: s.has_plan ? values(s.planned_weight, s.planned_reps, s.planned_duration_sec) : null,
        actual: values(s.weight, s.reps, s.duration_sec),
        modified: !!s.modified,
        notes: s.notes || undefined,
      })),
    })),
  };
}

function period({ from, to, weeks }) {
  const today = dateAR();
  let f = isDate(from) ? from : null;
  const t = isDate(to) ? to : today;
  if (!f && weeks) f = addDays(today, -7 * weeks + 1);
  return { from: f, to: t };
}

function workoutsIn({ from, to }) {
  const args = [];
  let where = "status = 'done'";
  if (from) { where += ' AND started_at >= ?'; args.push(startOfDayAR(from).toISOString()); }
  if (to) { where += ' AND started_at < ?'; args.push(startOfDayAR(addDays(to, 1)).toISOString()); }
  return db.prepare(`SELECT id FROM workouts WHERE ${where} ORDER BY started_at`).all(...args).map((r) => exportWorkout(loadWorkout(r.id, { withPrevious: false })));
}

function profileExport() {
  const p = db.prepare('SELECT * FROM profile WHERE id = 1').get() || {};
  const bws = db.prepare('SELECT date, weight_kg FROM body_weights ORDER BY date').all();
  return {
    name: p.name,
    age: p.age,
    height_cm: p.height_cm,
    reference_weight_kg: p.reference_weight_kg,
    current_weight_kg: bws.length ? bws[bws.length - 1].weight_kg : null,
    goal: p.goal,
    gym_days_per_week: p.frequency_per_week,
    usual_session_minutes: p.session_minutes,
    usual_schedule: p.schedule,
    complementary_sport: p.complementary,
    trains_fasted: p.fasted == null ? null : !!p.fasted,
    injuries: p.injuries,
    restrictions: p.restrictions,
    preferences: p.preferences,
    notes: p.notes,
    body_weight_history: bws,
  };
}

function catalogExport() {
  return db
    .prepare('SELECT slug, name, muscle_group, tracking, per_dumbbell, shoulder_caution, archived FROM exercises ORDER BY muscle_group, name')
    .all()
    .map((e) => ({ slug: e.slug, name: e.name, muscle_group: e.muscle_group, default_weight_mode: modeFromTracking(e.tracking, e.per_dumbbell), shoulder_caution: !!e.shoulder_caution, archived: !!e.archived }));
}

function activePlanExport() {
  const p = db.prepare("SELECT id, paused_at FROM training_plans WHERE status = 'active'").get();
  if (!p) return null;
  return { ...exportPlan(db, p.id), progress: stats.planCompliance(db, p.id) };
}

// brief: solo identificación y tamaño (el detalle ya viaja en active_plan).
function upcomingWorkouts(limit = 6, { brief = false } = {}) {
  const p = db.prepare("SELECT id FROM training_plans WHERE status = 'active'").get();
  if (!p) return [];
  const full = exportPlan(db, p.id);
  const flat = [];
  full.weeks.forEach((wk) => wk.workouts.forEach((w) => flat.push({ week: wk.week, ...w })));
  // Orden real de rotación (position), no solo semana/día.
  const order = db.prepare("SELECT week, day FROM plan_workouts WHERE plan_id = ? AND status = 'pending' ORDER BY position").all(p.id);
  const list = order.slice(0, limit).map((o) => flat.find((w) => w.week === o.week && w.day === o.day)).filter(Boolean);
  if (!brief) return list;
  return list.map((w) => ({ week: w.week, day: w.day, name: w.name, suggested_date: w.suggested_date ?? null, estimated_minutes: w.estimated_minutes ?? null, exercises: w.exercises.length, sets: w.exercises.reduce((a, e) => a + e.sets.length, 0) }));
}

function exerciseProgress(from) {
  const since = from ? startOfDayAR(from) : null;
  return calc
    .allPrs(db)
    .map((p) => {
      const h = calc.exerciseHistory(db, p.exercise_id);
      const sessions = h.sessions.filter((s) => !since || new Date(s.date) >= since);
      if (!sessions.length) return null;
      return {
        slug: h.exercise.slug,
        name: h.exercise.name,
        sessions: sessions.map((s) => ({ date: dateAR(s.date), top_weight_kg: s.top_weight, top_reps: s.top_reps, e1rm_kg: s.e1rm, volume_kg: s.volume, max_reps: s.max_reps, max_duration_s: s.max_duration })),
      };
    })
    .filter(Boolean);
}

function recordsExport() {
  return calc.allPrs(db).map((p) => ({
    slug: (db.prepare('SELECT slug FROM exercises WHERE id = ?').get(p.exercise_id) || {}).slug,
    name: p.name,
    per_dumbbell: !!p.per_dumbbell,
    max_weight: p.max_weight ? { kg: p.max_weight.value, reps: p.max_weight.reps, date: dateAR(p.max_weight.date) } : null,
    e1rm_kg: p.e1rm ? p.e1rm.value : null,
    max_reps: p.max_reps ? p.max_reps.value : null,
    max_duration_s: p.max_duration ? p.max_duration.value : null,
  }));
}

const RULES = {
  units: 'kg y segundos. null = dato desconocido (no es cero).',
  per_dumbbell: 'weight_mode "per_dumbbell": el peso es de UNA mancuerna; el volumen cuenta ambas (×2).',
  bodyweight: 'weight_mode "bodyweight": weight_kg es el lastre agregado (0 o null = solo peso corporal); el volumen solo suma el lastre.',
  assisted: 'weight_mode "assisted": weight_kg es la asistencia de la máquina (más asistencia = más fácil); no suma volumen.',
  volume: 'Volumen = peso × reps de series efectivas realizadas. Calentamientos, series omitidas y sesiones no finalizadas no cuentan.',
  notes: 'notes de cada entrenamiento es texto libre escrito o dictado por Fermín, sin interpretar: puede mencionar ejercicios extra, cambios de peso o sensaciones que no están en las series. Leelo como contexto; los números estructurados no se modifican por las notas.',
  planned_vs_actual: 'Cada serie trae "planned" (lo planificado) y "actual" (lo realizado). "status": done | skipped.',
};

function instructions() {
  return [
    'Sos el planificador de entrenamiento de Fermín. Analizá el historial, el perfil y las restricciones (lesión SLAP hombro derecho, evitar sentadillas).',
    'No inventes datos faltantes: null significa desconocido.',
    `Para cargar un plan nuevo generá JSON con schema_version "${SCHEMA_VERSION}" (ver plan_format) y pegalo en la app: Plan → Importar plan (#/plans/import). Primero "Validar", revisá la previsualización y después "Confirmar importación".`,
    'Usá los slugs del catálogo (exercise_catalog). Para un ejercicio nuevo agregá name y muscle_group.',
    'La app nunca cambia cargas sola: lo que planifiques es lo que se va a mostrar.',
  ];
}

function exportFor(kind, opts = {}) {
  const base = { format: 'gym-fer.analysis.v1', generated_at: new Date().toISOString(), timezone: TZ, import_schema_version: SCHEMA_VERSION };
  if (kind === 'profile') return { ...base, kind, profile: profileExport() };
  if (kind === 'catalog') return { ...base, kind, muscle_groups: MUSCLE_GROUPS, weight_modes: WEIGHT_MODES, exercise_catalog: catalogExport() };
  if (kind === 'plan') return { ...base, kind, active_plan: activePlanExport(), upcoming_workouts: upcomingWorkouts(12) };
  if (kind === 'history') {
    const per = period(opts);
    return { ...base, kind, period: per, rules: RULES, workouts: workoutsIn(per) };
  }
  if (kind === 'full') {
    const per = period(opts);
    const s = stats.planStats(db, { weeks: opts.weeks || 8 });
    return {
      ...base,
      kind,
      period: per,
      instructions_for_assistant: instructions(),
      rules: RULES,
      profile: profileExport(),
      active_plan: activePlanExport(),
      upcoming_workouts: upcomingWorkouts(6, { brief: true }),
      summary: {
        plan_compliance: s.active_plan,
        sets_vs_planned: s.sets_vs_planned,
        frequently_skipped: s.frequently_skipped,
        frequent_extras: s.frequent_extras,
        replacements: s.replacements,
        planned_vs_actual_load: s.planned_vs_actual,
        weekly: s.weekly,
        muscle_volume_period: s.muscle_volume,
      },
      workouts: workoutsIn(per),
      personal_records: recordsExport(),
      exercise_progress: exerciseProgress(per.from),
      exercise_catalog: catalogExport(),
      plan_format: { schema_version: SCHEMA_VERSION, sections: SECTIONS, weight_modes: WEIGHT_MODES, set_types: SET_TYPES, muscle_groups: MUSCLE_GROUPS, docs: 'Plan → Importar plan → "Copiar esquema JSON" y "Copiar ejemplo JSON".' },
    };
  }
  return null;
}

function planFormat() {
  const parse = (t) => { try { return JSON.parse(t); } catch { return null; } };
  return {
    schema_version: SCHEMA_VERSION,
    schema: parse(readDoc('training-plan-schema.json')),
    example: parse(readDoc('training-plan-example.json')),
    guide_markdown: readDoc('chatgpt-integration.md'),
    sections: SECTIONS.map((s) => ({ value: s, label: SECTION_LABEL[s] })),
    weight_modes: WEIGHT_MODES.map((m) => ({ value: m, label: MODE_LABEL[m] })),
    set_types: SET_TYPES,
    muscle_groups: MUSCLE_GROUPS,
  };
}

module.exports = { exportFor, exportWorkout, workoutChanges, planFormat, catalogExport };
