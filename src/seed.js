'use strict';
// Seeds idempotentes. Cada bloque corre una única vez (marca en la tabla meta)
// y nunca sobrescribe datos existentes: solo inserta si todavía no se sembró.
const { db } = require('./db');
const { ensureSlugs } = require('./catalog');

// [nombre, grupo, tracking, por mancuerna, precaución hombro]
// tracking: weight (peso externo), bodyweight (peso corporal, lastre opcional),
// assisted (kg de asistencia), time (segundos), reps (solo repeticiones).
const CATALOG = [
  // Pecho
  ['Press plano con mancuernas', 'Pecho', 'weight', 1, 0],
  ['Press inclinado con mancuernas', 'Pecho', 'weight', 1, 0],
  ['Press de pecho en máquina', 'Pecho', 'weight', 0, 0],
  ['Press inclinado en máquina', 'Pecho', 'weight', 0, 0],
  ['Press de banca con barra', 'Pecho', 'weight', 0, 1],
  ['Aperturas con mancuernas', 'Pecho', 'weight', 1, 1],
  ['Cruce de poleas', 'Pecho', 'weight', 0, 0],
  ['Flexiones de brazos', 'Pecho', 'bodyweight', 0, 0],
  ['Fondos en paralelas', 'Pecho', 'bodyweight', 0, 1],
  // Espalda
  ['Dominadas', 'Espalda', 'bodyweight', 0, 1],
  ['Dominadas asistidas', 'Espalda', 'assisted', 0, 0],
  ['Jalón al pecho', 'Espalda', 'weight', 0, 0],
  ['Jalón agarre neutro', 'Espalda', 'weight', 0, 0],
  ['Remo sentado en máquina', 'Espalda', 'weight', 0, 0],
  ['Remo con agarre neutro', 'Espalda', 'weight', 0, 0],
  ['Remo serrucho con mancuerna', 'Espalda', 'weight', 0, 0],
  ['Remo en polea baja', 'Espalda', 'weight', 0, 0],
  ['Pullover en polea', 'Espalda', 'weight', 0, 0],
  // Hombros
  ['Hombros con mancuernas', 'Hombros', 'weight', 1, 1],
  ['Elevaciones laterales', 'Hombros', 'weight', 1, 1],
  ['Elevaciones frontales', 'Hombros', 'weight', 1, 1],
  ['Face pull en polea', 'Hombros', 'weight', 0, 0],
  ['Pájaros con mancuernas', 'Hombros', 'weight', 1, 0],
  ['Rotación externa en polea', 'Hombros', 'weight', 0, 0],
  ['Movilidad y rotación de hombros con peso', 'Hombros', 'weight', 0, 0],
  ['Banda elástica para hombro', 'Hombros', 'reps', 0, 0],
  // Bíceps
  ['Bíceps martillo', 'Bíceps', 'weight', 1, 0],
  ['Bíceps con mancuernas', 'Bíceps', 'weight', 1, 0],
  ['Bíceps alternado', 'Bíceps', 'weight', 1, 0],
  ['Curl con barra', 'Bíceps', 'weight', 0, 0],
  ['Curl en polea', 'Bíceps', 'weight', 0, 0],
  ['Curl predicador en máquina', 'Bíceps', 'weight', 0, 0],
  // Tríceps
  ['Tríceps en polea con cuerda', 'Tríceps', 'weight', 0, 0],
  ['Tríceps en polea', 'Tríceps', 'weight', 0, 0],
  ['Tríceps francés con mancuerna', 'Tríceps', 'weight', 0, 1],
  ['Extensión de tríceps sobre la cabeza', 'Tríceps', 'weight', 0, 1],
  ['Patada de tríceps', 'Tríceps', 'weight', 1, 0],
  // Cuádriceps (sin sentadillas por restricción)
  ['Prensa de piernas', 'Cuádriceps', 'weight', 0, 0],
  ['Extensión de cuádriceps', 'Cuádriceps', 'weight', 0, 0],
  ['Estocadas con mancuernas', 'Cuádriceps', 'weight', 1, 0],
  ['Step-up al cajón', 'Cuádriceps', 'weight', 1, 0],
  // Isquios
  ['Curl femoral', 'Isquios', 'weight', 0, 0],
  ['Curl femoral sentado', 'Isquios', 'weight', 0, 0],
  ['Peso muerto rumano con mancuernas', 'Isquios', 'weight', 1, 0],
  // Glúteos
  ['Glúteos en máquina', 'Glúteos', 'weight', 0, 0],
  ['Hip thrust', 'Glúteos', 'weight', 0, 0],
  ['Abducción en máquina', 'Glúteos', 'weight', 0, 0],
  // Gemelos
  ['Gemelos en máquina', 'Gemelos', 'weight', 0, 0],
  ['Gemelos sentado', 'Gemelos', 'weight', 0, 0],
  // Core
  ['Abdominales con rueda', 'Core', 'bodyweight', 0, 0],
  ['Abdominales bajos', 'Core', 'bodyweight', 0, 0],
  ['Crunch en polea', 'Core', 'weight', 0, 0],
  ['Plancha', 'Core', 'time', 0, 0],
  ['Plancha lateral', 'Core', 'time', 0, 0],
  ['Plancha con toque de hombros', 'Core', 'reps', 0, 0],
  ['Pallof press', 'Core', 'weight', 0, 0],
  ['Lumbares', 'Core', 'bodyweight', 0, 0],
];

const MUSCLE_GROUPS = ['Pecho', 'Espalda', 'Hombros', 'Bíceps', 'Tríceps', 'Cuádriceps', 'Isquios', 'Glúteos', 'Gemelos', 'Core', 'Antebrazo', 'Cardio', 'Otro'];

// Metodología: 1 serie de aproximación + series efectivas.
function plan(total) {
  if (!total) return [{ kind: 'working', weight: null, reps: null, duration_sec: null }];
  return Array.from({ length: total }, (_, i) => ({
    kind: i === 0 && total > 1 ? 'warmup' : 'working',
    weight: null,
    reps: null,
    duration_sec: null,
  }));
}

// [ejercicio, series planificadas (null = sin definir), descanso, notas]
const ROUTINES = [
  {
    name: 'Día 1 · Fuerza general',
    notes: 'Full body. Una serie de aproximación y series efectivas con más peso. Core y hombro al final.',
    exercises: [
      ['Prensa de piernas', 4, 120],
      ['Press plano con mancuernas', 4, 120],
      ['Remo sentado en máquina', 4, 120],
      ['Curl femoral', 2, 90],
      ['Bíceps martillo', 3, 90],
      ['Tríceps en polea con cuerda', 3, 90],
      ['Abdominales con rueda', null, 60],
      ['Lumbares', null, 60],
      ['Banda elástica para hombro', null, 45],
    ],
  },
  {
    name: 'Día 2 · Hipertrofia y complementarios',
    notes: 'Plantilla propuesta, pendiente de validar.',
    exercises: [
      ['Dominadas asistidas', 3, 120],
      ['Extensión de cuádriceps', 3, 90],
      ['Press de pecho en máquina', 3, 120],
      ['Remo con agarre neutro', 3, 120],
      ['Gemelos en máquina', 3, 60],
      ['Bíceps alternado', 3, 90],
      ['Tríceps en polea', 3, 90],
      ['Plancha', null, 60],
      ['Abdominales bajos', null, 60],
      ['Banda elástica para hombro', null, 45],
    ],
  },
  {
    name: 'Día 3 · Fuerza y estabilidad',
    notes: 'Full body con foco en estabilidad.',
    exercises: [
      ['Remo serrucho con mancuerna', 3, 120],
      ['Press inclinado con mancuernas', 3, 120],
      ['Tríceps en polea', 3, 90],
      ['Glúteos en máquina', 3, 90],
      ['Bíceps con mancuernas', 3, 90],
      ['Hombros con mancuernas', 3, 120, 'Sujeto a tolerancia y autorización profesional (SLAP hombro derecho).'],
      ['Abdominales con rueda', null, 60],
      ['Abdominales bajos', null, 60],
      ['Lumbares', null, 60],
      ['Banda elástica para hombro', null, 45],
    ],
  },
];

// Hora local Córdoba (UTC-3, sin horario de verano) → ISO UTC.
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00-03:00`).toISOString();
const S = (kind, weight, reps) => ({ kind, weight, reps });

// Historial real. NULL = dato no registrado.
const HISTORY = [
  {
    date: '2026-12-14',
    routine: 'Día 1 · Fuerza general',
    name: 'Día 1',
    notes: 'Metodología: una serie liviana y dos pesadas. Pesos y repeticiones sin registrar.',
    exercises: [
      ['Dominadas', 'light2heavy'],
      ['Extensión de cuádriceps', 'light2heavy'],
      ['Tríceps en polea', 'light2heavy'],
      ['Bíceps con mancuernas', 'light2heavy'],
      ['Movilidad y rotación de hombros con peso', []],
      ['Press plano con mancuernas', 'light2heavy', 'Registrado como "Press de pecho con mancuernas".'],
      ['Remo sentado en máquina', 'light2heavy', 'Registrado como "Remo en máquina".'],
      ['Gemelos en máquina', 'light2heavy'],
      ['Lumbares', [], 'Variante 1'],
      ['Lumbares', [], 'Variante 2'],
      ['Abdominales con rueda', []],
      ['Banda elástica para hombro', []],
      ['Plancha con toque de hombros', []],
    ],
  },
  {
    date: '2026-12-16',
    routine: 'Día 3 · Fuerza y estabilidad',
    name: 'Día 3',
    notes: 'Pesos y repeticiones sin registrar.',
    exercises: [
      ['Remo serrucho con mancuerna', []],
      ['Press inclinado con mancuernas', [], 'Registrado como "Press de pecho inclinado".'],
      ['Tríceps en polea', [], 'Registrado como "Tríceps".'],
      ['Glúteos en máquina', [], 'Registrado como "Glúteos".'],
      ['Bíceps con mancuernas', [], 'Registrado como "Bíceps".'],
      ['Hombros con mancuernas', []],
      ['Abdominales con rueda', []],
      ['Abdominales bajos', []],
      ['Lumbares', []],
      ['Banda elástica para hombro', []],
    ],
  },
  {
    date: '2026-12-21',
    routine: 'Día 1 · Fuerza general',
    name: 'Día 1 · Fuerza general',
    notes:
      'Duración aproximada: 50-60 min. Series de fuerza reportadas: 17/17. Core y hombro reportados: 4/6 (sin detalle).\n' +
      'Bíceps y tríceps al límite. Energía inferior a la habitual. Creatina antes de entrenar. Entrenamiento en ayunas.',
    discomfort: 'Hombro con molestias habituales, pero mejor que hace tres meses.',
    exercises: [
      ['Prensa de piernas', [S('warmup', 80, 8), S('working', 120, 8), S('working', 120, 8), S('working', 140, 8)]],
      ['Press plano con mancuernas', [S('warmup', 10, 15), S('working', 20, 8), S('working', 20, 8), S('working', 20, 8)], 'Peso por mancuerna.'],
      ['Remo sentado en máquina', [S('warmup', 25, 15), S('working', 40, 8), S('working', 40, 8), S('working', 50, 6)]],
      ['Curl femoral', [S('warmup', 15, 12), S('working', 20, 10)]],
      ['Bíceps martillo', [S('warmup', 10, 10), S('working', 12, 8), S('working', 12, 8)], 'Peso por mancuerna.'],
      ['Tríceps en polea con cuerda', [S('working', null, null), S('working', null, null), S('working', null, null)], 'Tres series indicadas. Pesos y repeticiones sin registrar.'],
    ],
  },
];

function once(key, fn) {
  const done = db.prepare('SELECT 1 FROM meta WHERE key = ?').get(key);
  if (done) return false;
  db.transaction(() => {
    fn();
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(key, new Date().toISOString());
  })();
  console.log(`[seed] ${key} aplicado`);
  return true;
}

function exerciseId(name) {
  const row = db.prepare('SELECT id FROM exercises WHERE name = ?').get(name);
  if (!row) throw new Error(`Ejercicio no encontrado en catálogo: ${name}`);
  return row.id;
}

function runSeeds() {
  once('seed.profile.v1', () => {
    db.prepare(`INSERT OR IGNORE INTO profile
      (id, name, age, height_cm, goal, frequency_per_week, session_minutes, schedule, complementary, injuries, restrictions, notes, default_rest_sec, auto_rest)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 90, 1)`).run(
      'Fermín', 39, 180, 'Fuerza e hipertrofia', 3, '45-60', '8:00-8:30 AM',
      'Tenis lunes, martes y viernes',
      'SLAP hombro derecho',
      'Sin sentadillas',
      'Experiencia reciente: 3 meses de gimnasio. Entrena en ayunas. Suplementación: creatina y colágeno. Pesos en kg; mancuernas expresadas por mancuerna.'
    );
  });

  once('seed.bodyweight.v1', () => {
    db.prepare('INSERT OR IGNORE INTO body_weights (date, weight_kg) VALUES (?, ?)').run('2026-12-21', 72);
  });

  once('seed.exercises.v1', () => {
    const ins = db.prepare(`INSERT OR IGNORE INTO exercises (name, muscle_group, tracking, per_dumbbell, shoulder_caution) VALUES (?, ?, ?, ?, ?)`);
    for (const [name, group, tracking, db1, sc] of CATALOG) ins.run(name, group, tracking, db1, sc);
  });

  once('seed.routines.v1', () => {
    const insR = db.prepare('INSERT INTO routines (name, position, weekday, notes) VALUES (?, ?, NULL, ?)');
    const insE = db.prepare(`INSERT INTO routine_exercises (routine_id, exercise_id, position, rest_sec, per_dumbbell, notes, sets_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    ROUTINES.forEach((r, ri) => {
      const rid = insR.run(r.name, ri, r.notes).lastInsertRowid;
      r.exercises.forEach(([name, sets, rest, notes], ei) => {
        const ex = db.prepare('SELECT id, per_dumbbell FROM exercises WHERE name = ?').get(name);
        if (!ex) throw new Error(`Ejercicio no encontrado: ${name}`);
        insE.run(rid, ex.id, ei, rest, ex.per_dumbbell, notes || null, JSON.stringify(plan(sets)));
      });
    });
  });

  once('seed.history.v1', () => {
    const insW = db.prepare(`INSERT INTO workouts (routine_id, name, status, started_at, ended_at, duration_sec, discomfort, notes, source)
      VALUES (?, ?, 'done', ?, NULL, NULL, ?, ?, 'seed')`);
    const insWE = db.prepare(`INSERT INTO workout_exercises (workout_id, exercise_id, position, rest_sec, per_dumbbell, notes) VALUES (?, ?, ?, NULL, ?, ?)`);
    const insS = db.prepare(`INSERT INTO workout_sets (workout_exercise_id, position, kind, weight, reps, duration_sec, done, done_at) VALUES (?, ?, ?, ?, ?, NULL, 1, NULL)`);
    for (const h of HISTORY) {
      const routine = db.prepare('SELECT id FROM routines WHERE name = ?').get(h.routine);
      const wid = insW.run(routine ? routine.id : null, h.name, at(h.date, '08:00'), h.discomfort || null, h.notes).lastInsertRowid;
      h.exercises.forEach(([name, sets, notes], i) => {
        const ex = db.prepare('SELECT id, per_dumbbell FROM exercises WHERE id = ?').get(exerciseId(name));
        const weid = insWE.run(wid, ex.id, i, ex.per_dumbbell, notes || null).lastInsertRowid;
        const list = sets === 'light2heavy' ? [S('warmup', null, null), S('working', null, null), S('working', null, null)] : sets;
        list.forEach((s, si) => insS.run(weid, si, s.kind, s.weight, s.reps));
      });
    }
  });

  // Perfil deportivo ampliado: solo completa campos vacíos, nunca pisa lo editado.
  once('seed.profile.v2', () => {
    db.prepare(`UPDATE profile SET
        reference_weight_kg = COALESCE(reference_weight_kg, 72),
        fasted = COALESCE(fasted, 1),
        preferences = COALESCE(preferences, 'Evitar sentadillas'),
        height_cm = COALESCE(height_cm, 180),
        goal = COALESCE(goal, 'Fuerza e hipertrofia'),
        frequency_per_week = COALESCE(frequency_per_week, 3),
        session_minutes = COALESCE(session_minutes, '50-60'),
        complementary = COALESCE(complementary, 'Tenis'),
        schedule = COALESCE(schedule, 'Mañana')
      WHERE id = 1`).run();
  });

  // Ejercicios sin slug (seeds o altas viejas): se completan con uno estable.
  ensureSlugs(db);
}

module.exports = { runSeeds, MUSCLE_GROUPS };
