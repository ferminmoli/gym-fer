'use strict';
// Validación de importación de rutinas. Formato documentado en docs/FORMATO_RUTINAS.md.
const ROUTINE_FORMAT = 'gym-fer.routines.v1';

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

function validateRoutineImport(db, body, muscleGroups, trackings) {
  const errors = [];
  const warnings = [];
  const routines = [];
  const catalog = db.prepare('SELECT * FROM exercises').all();
  const byNorm = new Map(catalog.map((e) => [norm(e.name), e]));
  const matchExisting = (name) => byNorm.get(norm(name)) || null;

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { errors: ['El JSON debe ser un objeto con "format" y "routines".'], warnings, routines, matchExisting };
  }
  if (body.format !== ROUTINE_FORMAT) warnings.push(`"format" debería ser "${ROUTINE_FORMAT}".`);
  if (!Array.isArray(body.routines) || !body.routines.length) errors.push('"routines" debe ser una lista con al menos una rutina.');
  else if (body.routines.length > 30) errors.push('Máximo 30 rutinas por importación.');

  const numOrNull = (v, path, { max, integer }) => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max || (integer && !Number.isInteger(v))) {
      errors.push(`${path}: debe ser ${integer ? 'un entero' : 'un número'} entre 0 y ${max}, o null.`);
      return null;
    }
    return v;
  };

  let newExercises = 0, totalExercises = 0, totalSets = 0;
  (Array.isArray(body.routines) ? body.routines.slice(0, 30) : []).forEach((r, ri) => {
    const rp = `routines[${ri}]`;
    if (!r || typeof r !== 'object') return errors.push(`${rp}: debe ser un objeto.`);
    const name = typeof r.name === 'string' ? r.name.trim().slice(0, 100) : '';
    if (!name) errors.push(`${rp}.name: requerido.`);
    let weekday = null;
    if (r.weekday !== undefined && r.weekday !== null) {
      if (!Number.isInteger(r.weekday) || r.weekday < 0 || r.weekday > 6) errors.push(`${rp}.weekday: entero 0 (domingo) a 6 (sábado), o null.`);
      else weekday = r.weekday;
    }
    if (!Array.isArray(r.exercises) || !r.exercises.length) errors.push(`${rp}.exercises: lista con al menos un ejercicio.`);
    const exercises = [];
    (Array.isArray(r.exercises) ? r.exercises.slice(0, 40) : []).forEach((e, ei) => {
      const ep = `${rp}.exercises[${ei}]`;
      if (!e || typeof e !== 'object') return errors.push(`${ep}: debe ser un objeto.`);
      const exName = typeof e.name === 'string' ? e.name.trim().slice(0, 80) : '';
      if (!exName) return errors.push(`${ep}.name: requerido.`);
      const existing = matchExisting(exName);
      let muscle = e.muscle_group;
      let tracking = e.tracking;
      if (!existing) {
        if (!muscleGroups.includes(muscle)) {
          errors.push(`${ep}: "${exName}" no está en el catálogo; "muscle_group" debe ser uno de: ${muscleGroups.join(', ')}.`);
        }
        if (tracking === undefined) tracking = 'weight';
        if (!trackings.includes(tracking)) errors.push(`${ep}.tracking: uno de ${trackings.join(', ')}.`);
        newExercises++;
        warnings.push(`Se creará el ejercicio nuevo "${exName}" (${muscle || '?'}).`);
      } else {
        if (existing.name !== exName) warnings.push(`"${exName}" se asocia al ejercicio existente "${existing.name}".`);
        tracking = existing.tracking;
        muscle = existing.muscle_group;
        if (/sentadilla/i.test(norm(exName))) warnings.push(`"${exName}": tu perfil indica sin sentadillas.`);
      }
      if (/sentadilla/.test(norm(exName)) && !existing) warnings.push(`"${exName}": tu perfil indica sin sentadillas.`);
      if (e.per_dumbbell !== undefined && typeof e.per_dumbbell !== 'boolean') errors.push(`${ep}.per_dumbbell: true o false.`);
      const rest = numOrNull(e.rest_sec, `${ep}.rest_sec`, { max: 900, integer: true });
      if (e.sets !== undefined && !Array.isArray(e.sets)) errors.push(`${ep}.sets: debe ser una lista.`);
      const sets = (Array.isArray(e.sets) ? e.sets.slice(0, 30) : []).map((s, si) => {
        const sp = `${ep}.sets[${si}]`;
        if (!s || typeof s !== 'object') {
          errors.push(`${sp}: debe ser un objeto.`);
          return null;
        }
        if (s.kind !== undefined && s.kind !== 'warmup' && s.kind !== 'working') errors.push(`${sp}.kind: "warmup" o "working".`);
        return {
          kind: s.kind === 'warmup' ? 'warmup' : 'working',
          weight: numOrNull(s.weight, `${sp}.weight`, { max: 2000 }),
          reps: numOrNull(s.reps, `${sp}.reps`, { max: 1000, integer: true }),
          duration_sec: numOrNull(s.duration_sec, `${sp}.duration_sec`, { max: 36000, integer: true }),
        };
      }).filter(Boolean);
      totalSets += sets.length;
      totalExercises++;
      exercises.push({
        name: existing ? existing.name : exName,
        muscle_group: muscle,
        tracking,
        per_dumbbell: e.per_dumbbell === undefined ? (existing ? !!existing.per_dumbbell : false) : e.per_dumbbell,
        rest_sec: rest,
        notes: typeof e.notes === 'string' ? e.notes.slice(0, 500) : null,
        sets,
      });
    });
    const exists = name && db.prepare('SELECT 1 FROM routines WHERE name = ?').get(name);
    if (exists) warnings.push(`Ya existe una rutina "${name}".`);
    routines.push({ name, weekday, notes: typeof r.notes === 'string' ? r.notes.slice(0, 2000) : null, exercises, exists: !!exists });
  });

  return {
    errors,
    warnings: [...new Set(warnings)],
    routines,
    matchExisting,
    summary: {
      routines: routines.map((r) => ({ name: r.name, exercises: r.exercises.length, sets: r.exercises.reduce((a, e) => a + e.sets.length, 0), exists: r.exists })),
      total_exercises: totalExercises,
      total_sets: totalSets,
      new_exercises: newExercises,
    },
  };
}

module.exports = { validateRoutineImport, ROUTINE_FORMAT, norm };
