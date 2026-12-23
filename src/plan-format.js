'use strict';
// Contrato JSON de planes (schema_version 1.x): validación, normalización,
// huella para evitar duplicados y exportación en el mismo formato.
// Documentado en docs/training-plan-schema.json y docs/chatgpt-integration.md.
const crypto = require('crypto');
const { norm, slugify, SLUG_RE, round2 } = require('./util');
const { isDate } = require('./time');
const { WEIGHT_MODES, findExercise, modeFromTracking, trackingFromMode } = require('./catalog');

const SCHEMA_VERSION = '1.0';
const SECTIONS = ['warmup', 'strength', 'accessory', 'extra', 'core', 'mobility', 'shoulder'];
const SECTION_LABEL = {
  warmup: 'Calentamiento',
  strength: 'Fuerza',
  accessory: 'Complementarios',
  extra: 'Extras',
  core: 'Core',
  mobility: 'Movilidad',
  shoulder: 'Trabajo de hombro',
};
const SET_TYPES = ['warmup', 'working'];
const LIMITS = { weeks: 52, perWeek: 14, workouts: 200, exercises: 40, sets: 30, weight: 1000, reps: 1000, duration: 36000, rest: 900, minutes: 300 };

const KEYS = {
  plan: ['$schema', 'schema_version', 'name', 'goal', 'start_date', 'duration_weeks', 'sessions_per_week', 'notes', 'weeks', 'status'],
  week: ['week', 'workouts', 'notes'],
  workout: ['day', 'name', 'suggested_date', 'estimated_minutes', 'notes', 'exercises', 'status', 'completed_at'],
  exercise: ['slug', 'name', 'muscle_group', 'section', 'weight_mode', 'rest_seconds', 'notes', 'sets'],
  set: ['type', 'weight_kg', 'reps', 'duration_seconds', 'notes'],
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function validatePlanImport(db, body, { muscleGroups }) {
  const errors = [];
  const warnings = [];
  const err = (where, path, message) => errors.push({ where, path, message, text: `${where}: ${message}` });
  const warn = (text) => warnings.push(text);
  const unknownKeys = (obj, allowed, path) => {
    Object.keys(obj).forEach((k) => { if (!allowed.includes(k)) warn(`${path}: el campo "${k}" no existe en el formato y se ignora.`); });
  };

  const out = { errors, warnings, plan: null, newExercises: [], summary: null, hash: null };
  if (!isObj(body)) {
    err('Plan', '$', 'el JSON debe ser un objeto con schema_version, name, weeks…');
    return out;
  }
  unknownKeys(body, KEYS.plan, 'Plan');

  // Versión del contrato
  const sv = body.schema_version;
  if (sv === undefined) err('Plan', 'schema_version', `falta "schema_version" (usá "${SCHEMA_VERSION}").`);
  else if (typeof sv !== 'string' || !/^1(\.\d+)?$/.test(sv)) err('Plan', 'schema_version', `versión "${sv}" no soportada; usá "${SCHEMA_VERSION}".`);
  else if (sv !== SCHEMA_VERSION) warn(`schema_version "${sv}": se interpreta como ${SCHEMA_VERSION}.`);

  const name = str(body.name, 120);
  if (!name) err('Plan', 'name', 'nombre requerido (texto).');
  const goal = body.goal == null ? null : str(body.goal, 300) || null;
  const notes = body.notes == null ? null : str(body.notes, 5000) || null;
  let startDate = null;
  if (body.start_date == null) err('Plan', 'start_date', 'fecha de inicio requerida (AAAA-MM-DD).');
  else if (!isDate(body.start_date)) err('Plan', 'start_date', `fecha inválida "${body.start_date}" (AAAA-MM-DD).`);
  else startDate = body.start_date;
  const intIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  const durationWeeks = body.duration_weeks;
  if (!intIn(durationWeeks, 1, LIMITS.weeks)) err('Plan', 'duration_weeks', `entero entre 1 y ${LIMITS.weeks}.`);
  const perWeek = body.sessions_per_week;
  if (!intIn(perWeek, 1, LIMITS.perWeek)) err('Plan', 'sessions_per_week', `entero entre 1 y ${LIMITS.perWeek}.`);

  if (!Array.isArray(body.weeks) || !body.weeks.length) {
    err('Plan', 'weeks', 'lista de semanas requerida, con al menos una semana.');
    return out;
  }

  const muscleOk = (g) => muscleGroups.includes(g);
  const newBySlug = new Map();
  const workouts = [];
  const seenWeeks = new Set();
  let totalSets = 0;
  const distinct = new Set();

  body.weeks.forEach((wk, wi) => {
    const wPath = `weeks[${wi}]`;
    const wLabel = isObj(wk) && Number.isInteger(wk.week) ? `Semana ${wk.week}` : `Semana #${wi + 1}`;
    if (!isObj(wk)) return err(wLabel, wPath, 'debe ser un objeto { "week": n, "workouts": [...] }.');
    unknownKeys(wk, KEYS.week, wLabel);
    if (!Number.isInteger(wk.week) || wk.week < 1) return err(wLabel, `${wPath}.week`, 'número de semana requerido (entero ≥ 1).');
    if (Number.isInteger(durationWeeks) && wk.week > durationWeeks) err(wLabel, `${wPath}.week`, `la semana ${wk.week} supera duration_weeks (${durationWeeks}).`);
    if (seenWeeks.has(wk.week)) err(wLabel, `${wPath}.week`, `semana ${wk.week} repetida.`);
    seenWeeks.add(wk.week);
    if (!Array.isArray(wk.workouts) || !wk.workouts.length) return err(wLabel, `${wPath}.workouts`, 'lista de entrenamientos requerida.');
    if (Number.isInteger(perWeek) && wk.workouts.length !== perWeek) warn(`${wLabel}: tiene ${wk.workouts.length} entrenamientos y sessions_per_week es ${perWeek}.`);
    const seenDays = new Set();

    wk.workouts.forEach((wo, di) => {
      const dPath = `${wPath}.workouts[${di}]`;
      const dName = isObj(wo) && typeof wo.name === 'string' ? ` «${wo.name.trim()}»` : '';
      const dLabel = `${wLabel} › Día ${isObj(wo) && Number.isInteger(wo.day) ? wo.day : `#${di + 1}`}${dName}`;
      if (!isObj(wo)) return err(dLabel, dPath, 'debe ser un objeto.');
      unknownKeys(wo, KEYS.workout, dLabel);
      if (!Number.isInteger(wo.day) || wo.day < 1 || wo.day > LIMITS.perWeek) err(dLabel, `${dPath}.day`, `número de día requerido (entero 1 a ${LIMITS.perWeek}).`);
      else if (seenDays.has(wo.day)) err(dLabel, `${dPath}.day`, `día ${wo.day} repetido en la semana.`);
      seenDays.add(wo.day);
      const woName = str(wo.name, 120);
      if (!woName) err(dLabel, `${dPath}.name`, 'nombre requerido.');
      let sugg = null;
      if (wo.suggested_date != null) {
        if (!isDate(wo.suggested_date)) err(dLabel, `${dPath}.suggested_date`, `fecha inválida "${wo.suggested_date}" (AAAA-MM-DD o null).`);
        else sugg = wo.suggested_date;
      }
      let minutes = null;
      if (wo.estimated_minutes != null) {
        if (!intIn(wo.estimated_minutes, 1, LIMITS.minutes)) err(dLabel, `${dPath}.estimated_minutes`, `entero entre 1 y ${LIMITS.minutes}, o null.`);
        else minutes = wo.estimated_minutes;
      }
      if (!Array.isArray(wo.exercises) || !wo.exercises.length) return err(dLabel, `${dPath}.exercises`, 'lista de ejercicios requerida.');
      if (wo.exercises.length > LIMITS.exercises) err(dLabel, `${dPath}.exercises`, `máximo ${LIMITS.exercises} ejercicios.`);

      const exercises = [];
      wo.exercises.slice(0, LIMITS.exercises).forEach((e, ei) => {
        const ePath = `${dPath}.exercises[${ei}]`;
        const eId = isObj(e) ? e.slug || e.name || '?' : '?';
        const eLabel = `${dLabel} › Ejercicio ${ei + 1} «${eId}»`;
        if (!isObj(e)) return err(eLabel, ePath, 'debe ser un objeto.');
        unknownKeys(e, KEYS.exercise, eLabel);
        const slugIn = typeof e.slug === 'string' ? e.slug.trim() : '';
        const nameIn = str(e.name, 80);
        if (!slugIn && !nameIn) return err(eLabel, ePath, 'indicá "slug" (del catálogo) o "name".');
        if (slugIn && !SLUG_RE.test(slugIn)) err(eLabel, `${ePath}.slug`, `slug inválido "${slugIn}": solo minúsculas, números y guiones.`);

        const found = findExercise(db, { slug: slugIn, name: nameIn });
        let resolved;
        if (found) {
          const ex = found.ex;
          if (found.by === 'name' && slugIn) warn(`${eLabel}: el slug "${slugIn}" no existe; se usa "${ex.slug}" (${ex.name}) por nombre.`);
          if (found.by === 'similar') warn(`${eLabel}: el slug "${slugIn}" no existe; se usa el parecido "${ex.slug}" (${ex.name}).`);
          if (ex.archived) warn(`${eLabel}: "${ex.name}" está archivado en el catálogo.`);
          resolved = { slug: ex.slug, name: ex.name, muscle_group: ex.muscle_group, isNew: false, catalogMode: modeFromTracking(ex.tracking, ex.per_dumbbell), shoulder: !!ex.shoulder_caution };
        } else {
          const slug = slugIn || slugify(nameIn);
          if (!nameIn) {
            err(eLabel, `${ePath}.name`, `"${slugIn}" no está en el catálogo: agregá "name" (y "muscle_group") para crearlo, o usá un slug del catálogo.`);
            return;
          }
          let group = e.muscle_group;
          if (group == null) {
            group = 'Otro';
            warn(`${eLabel}: ejercicio nuevo sin "muscle_group"; se asigna "Otro".`);
          } else if (!muscleOk(group)) {
            err(eLabel, `${ePath}.muscle_group`, `"${group}" no es válido. Opciones: ${muscleGroups.join(', ')}.`);
          }
          resolved = { slug, name: nameIn, muscle_group: group, isNew: true, catalogMode: null, shoulder: false };
          if (!newBySlug.has(slug)) newBySlug.set(slug, { slug, name: nameIn, muscle_group: group, weight_mode: null });
        }
        if (/sentadilla|squat/.test(norm(`${resolved.name} ${resolved.slug}`))) warn(`${eLabel}: el perfil indica evitar sentadillas.`);

        let section = 'strength';
        if (e.section != null) {
          if (!SECTIONS.includes(e.section)) err(eLabel, `${ePath}.section`, `"${e.section}" no es válida. Opciones: ${SECTIONS.join(', ')}.`);
          else section = e.section;
        }
        let mode = resolved.catalogMode || 'total';
        if (e.weight_mode != null) {
          if (!WEIGHT_MODES.includes(e.weight_mode)) err(eLabel, `${ePath}.weight_mode`, `"${e.weight_mode}" no es válido. Opciones: ${WEIGHT_MODES.join(', ')}.`);
          else mode = e.weight_mode;
        } else if (resolved.isNew) warn(`${eLabel}: sin "weight_mode"; se asume "total".`);
        if (resolved.isNew && newBySlug.get(resolved.slug).weight_mode == null) newBySlug.get(resolved.slug).weight_mode = mode;

        let rest = null;
        if (e.rest_seconds != null) {
          if (!intIn(e.rest_seconds, 0, LIMITS.rest)) err(eLabel, `${ePath}.rest_seconds`, `entero entre 0 y ${LIMITS.rest}, o null.`);
          else rest = e.rest_seconds;
        }

        if (!Array.isArray(e.sets) || !e.sets.length) {
          err(eLabel, `${ePath}.sets`, 'lista de series requerida (al menos una).');
          return;
        }
        if (e.sets.length > LIMITS.sets) err(eLabel, `${ePath}.sets`, `máximo ${LIMITS.sets} series.`);
        const sets = [];
        let working = 0;
        e.sets.slice(0, LIMITS.sets).forEach((s, si) => {
          const sPath = `${ePath}.sets[${si}]`;
          const isWarm = isObj(s) && s.type === 'warmup';
          const sLabel = `${eLabel} › ${isWarm ? 'Calentamiento' : `Serie ${working + 1}`} (#${si + 1})`;
          if (!isWarm) working++;
          if (!isObj(s)) return err(sLabel, sPath, 'debe ser un objeto.');
          unknownKeys(s, KEYS.set, sLabel);
          let type = 'working';
          if (s.type != null) {
            if (!SET_TYPES.includes(s.type)) err(sLabel, `${sPath}.type`, `"${s.type}" no es válido: "warmup" o "working".`);
            else type = s.type;
          }
          const num = (key, max, integer) => {
            const v = s[key];
            if (v === undefined || v === null) return null;
            if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max || (integer && !Number.isInteger(v))) {
              err(sLabel, `${sPath}.${key}`, `"${key}" debe ser ${integer ? 'un entero' : 'un número (decimales con punto, ej. 12.5)'} entre 0 y ${max}, o null si es desconocido.`);
              return null;
            }
            return integer ? v : round2(v);
          };
          const set = {
            type,
            weight_kg: num('weight_kg', LIMITS.weight, false),
            reps: num('reps', LIMITS.reps, true),
            duration_seconds: num('duration_seconds', LIMITS.duration, true),
            notes: s.notes == null ? null : str(s.notes, 300) || null,
          };
          sets.push(set);
        });
        if (mode === 'time' && sets.some((s) => s.duration_seconds == null && s.reps != null)) warn(`${eLabel}: modo "time" con series sin duration_seconds.`);
        if (['none', 'reps', 'time', 'band'].includes(mode) && sets.some((s) => s.weight_kg != null && s.weight_kg > 0)) warn(`${eLabel}: modo "${mode}" con weight_kg; ese peso no suma volumen.`);
        totalSets += sets.length;
        distinct.add(resolved.slug);
        exercises.push({
          slug: resolved.slug,
          name: resolved.name,
          muscle_group: resolved.muscle_group,
          section,
          weight_mode: mode,
          rest_seconds: rest,
          notes: e.notes == null ? null : str(e.notes, 1000) || null,
          sets,
          _new: resolved.isNew,
        });
      });
      workouts.push({
        week: wk.week,
        day: Number.isInteger(wo.day) ? wo.day : di + 1,
        name: woName,
        suggested_date: sugg,
        estimated_minutes: minutes,
        notes: wo.notes == null ? null : str(wo.notes, 2000) || null,
        exercises,
      });
    });
  });

  if (workouts.length > LIMITS.workouts) err('Plan', 'weeks', `máximo ${LIMITS.workouts} entrenamientos por plan.`);
  if (Number.isInteger(durationWeeks) && seenWeeks.size && seenWeeks.size !== durationWeeks) warn(`duration_weeks es ${durationWeeks} y el JSON trae ${seenWeeks.size} semanas.`);
  if (startDate) {
    workouts.forEach((w) => {
      if (w.suggested_date && w.suggested_date < startDate) warn(`Semana ${w.week} › Día ${w.day}: suggested_date ${w.suggested_date} es anterior a start_date.`);
    });
  }

  workouts.sort((a, b) => a.week - b.week || a.day - b.day);
  const plan = {
    schema_version: SCHEMA_VERSION,
    name,
    goal,
    start_date: startDate,
    duration_weeks: durationWeeks,
    sessions_per_week: perWeek,
    notes,
    workouts,
  };
  out.plan = plan;
  out.newExercises = [...newBySlug.values()];
  out.hash = planHash(plan);
  out.summary = {
    name,
    goal,
    start_date: startDate,
    duration_weeks: durationWeeks,
    sessions_per_week: perWeek,
    weeks: seenWeeks.size,
    workouts: workouts.length,
    exercise_instances: workouts.reduce((a, w) => a + w.exercises.length, 0),
    distinct_exercises: distinct.size,
    sets: totalSets,
    new_exercises: out.newExercises,
    by_week: [...seenWeeks].sort((a, b) => a - b).map((n) => ({
      week: n,
      workouts: workouts.filter((w) => w.week === n).map((w) => ({ day: w.day, name: w.name, exercises: w.exercises.length, sets: w.exercises.reduce((a, e) => a + e.sets.length, 0), suggested_date: w.suggested_date })),
    })),
  };
  out.warnings = [...new Set(warnings)];
  return out;
}

// Huella estable del contenido (sin estado ni ids): mismo JSON => mismo hash.
function planHash(plan) {
  const canon = {
    v: SCHEMA_VERSION,
    name: plan.name,
    goal: plan.goal,
    start_date: plan.start_date,
    duration_weeks: plan.duration_weeks,
    sessions_per_week: plan.sessions_per_week,
    notes: plan.notes,
    workouts: plan.workouts.map((w) => [w.week, w.day, w.name, w.suggested_date, w.estimated_minutes, w.notes,
      w.exercises.map((e) => [e.slug, e.section, e.weight_mode, e.rest_seconds, e.notes, e.sets.map((s) => [s.type, s.weight_kg, s.reps, s.duration_seconds, s.notes])])]),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canon)).digest('hex');
}

// Conversión entre series del contrato y series internas.
const setToInternal = (s) => ({ kind: s.type, weight: s.weight_kg, reps: s.reps, duration_sec: s.duration_seconds, notes: s.notes || null });
const setToContract = (s) => {
  const o = { type: s.kind === 'warmup' ? 'warmup' : 'working', weight_kg: s.weight ?? null, reps: s.reps ?? null, duration_seconds: s.duration_sec ?? null };
  if (s.notes) o.notes = s.notes;
  return o;
};

// Plan completo de la base -> JSON del contrato (importable tal cual).
function exportPlan(db, planId, { includeStatus = true } = {}) {
  const p = db.prepare('SELECT * FROM training_plans WHERE id = ?').get(planId);
  if (!p) return null;
  const pws = db.prepare('SELECT * FROM plan_workouts WHERE plan_id = ? ORDER BY week, day, position').all(planId);
  const exQ = db.prepare(`SELECT pe.*, e.slug, e.name, e.muscle_group FROM plan_exercises pe JOIN exercises e ON e.id = pe.exercise_id
    WHERE pe.plan_workout_id = ? ORDER BY pe.position, pe.id`);
  const weeks = new Map();
  for (const pw of pws) {
    if (!weeks.has(pw.week)) weeks.set(pw.week, []);
    const wo = {
      day: pw.day,
      name: pw.name,
      suggested_date: pw.suggested_date,
      estimated_minutes: pw.estimated_minutes,
      notes: pw.notes,
      exercises: exQ.all(pw.id).map((e) => {
        const o = { slug: e.slug, name: e.name, muscle_group: e.muscle_group, section: e.section, weight_mode: e.weight_mode, rest_seconds: e.rest_sec, notes: e.notes, sets: JSON.parse(e.sets_json).map(setToContract) };
        return o;
      }),
    };
    if (includeStatus) {
      wo.status = pw.status;
      if (pw.completed_at) wo.completed_at = pw.completed_at;
    }
    weeks.get(pw.week).push(wo);
  }
  const out = {
    schema_version: SCHEMA_VERSION,
    name: p.name,
    goal: p.goal,
    start_date: p.start_date,
    duration_weeks: p.duration_weeks,
    sessions_per_week: p.sessions_per_week,
    notes: p.notes,
    weeks: [...weeks.entries()].sort((a, b) => a[0] - b[0]).map(([week, workouts]) => ({ week, workouts })),
  };
  if (includeStatus) out.status = p.paused_at && p.status === 'active' ? 'paused' : p.status;
  return out;
}

module.exports = {
  SCHEMA_VERSION, SECTIONS, SECTION_LABEL, SET_TYPES, LIMITS,
  validatePlanImport, planHash, exportPlan, setToInternal, setToContract, trackingFromMode,
};
