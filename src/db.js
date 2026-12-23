'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || '/data';
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'gym.db');

if (DB_PATH !== ':memory:') fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');

// Migraciones: cada una corre una sola vez, en orden y en una transacción.
// Nunca editar una migración ya publicada: agregar una nueva al final.
const MIGRATIONS = [
  {
    version: 1,
    name: 'esquema inicial',
    sql: `
      CREATE TABLE meta (
        key TEXT PRIMARY KEY,
        value TEXT
      );

      CREATE TABLE profile (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        name TEXT NOT NULL,
        age INTEGER,
        height_cm REAL,
        goal TEXT,
        frequency_per_week INTEGER,
        session_minutes TEXT,
        schedule TEXT,
        complementary TEXT,
        injuries TEXT,
        restrictions TEXT,
        notes TEXT,
        default_rest_sec INTEGER NOT NULL DEFAULT 90,
        auto_rest INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      CREATE TABLE body_weights (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL UNIQUE,
        weight_kg REAL NOT NULL CHECK (weight_kg > 0),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      CREATE TABLE exercises (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        muscle_group TEXT NOT NULL,
        tracking TEXT NOT NULL DEFAULT 'weight'
          CHECK (tracking IN ('weight','bodyweight','assisted','time','reps')),
        per_dumbbell INTEGER NOT NULL DEFAULT 0,
        shoulder_caution INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      CREATE TABLE routines (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        weekday INTEGER CHECK (weekday IS NULL OR weekday BETWEEN 0 AND 6),
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      -- Plantilla: las series planificadas viven en sets_json.
      -- Modificar una plantilla nunca toca el historial (los entrenamientos copian todo).
      CREATE TABLE routine_exercises (
        id INTEGER PRIMARY KEY,
        routine_id INTEGER NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
        exercise_id INTEGER NOT NULL REFERENCES exercises(id),
        position INTEGER NOT NULL DEFAULT 0,
        rest_sec INTEGER,
        per_dumbbell INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        sets_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE INDEX idx_routine_ex ON routine_exercises(routine_id, position);

      CREATE TABLE workouts (
        id INTEGER PRIMARY KEY,
        routine_id INTEGER REFERENCES routines(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done')),
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_sec INTEGER,
        energy INTEGER CHECK (energy IS NULL OR energy BETWEEN 0 AND 10),
        fatigue INTEGER CHECK (fatigue IS NULL OR fatigue BETWEEN 0 AND 10),
        shoulder_pain INTEGER CHECK (shoulder_pain IS NULL OR shoulder_pain BETWEEN 0 AND 10),
        discomfort TEXT,
        notes TEXT,
        source TEXT NOT NULL DEFAULT 'app',
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX idx_workouts_started ON workouts(started_at);
      CREATE UNIQUE INDEX idx_one_active_workout ON workouts(status) WHERE status = 'active';

      CREATE TABLE workout_exercises (
        id INTEGER PRIMARY KEY,
        workout_id INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
        exercise_id INTEGER NOT NULL REFERENCES exercises(id),
        position INTEGER NOT NULL DEFAULT 0,
        rest_sec INTEGER,
        per_dumbbell INTEGER NOT NULL DEFAULT 0,
        notes TEXT
      );
      CREATE INDEX idx_wex_workout ON workout_exercises(workout_id, position);
      CREATE INDEX idx_wex_exercise ON workout_exercises(exercise_id);

      -- NULL = dato desconocido. Nunca se interpreta como cero.
      CREATE TABLE workout_sets (
        id INTEGER PRIMARY KEY,
        workout_exercise_id INTEGER NOT NULL REFERENCES workout_exercises(id) ON DELETE CASCADE,
        position INTEGER NOT NULL DEFAULT 0,
        kind TEXT NOT NULL DEFAULT 'working' CHECK (kind IN ('warmup','working')),
        weight REAL,
        reps INTEGER,
        duration_sec INTEGER,
        done INTEGER NOT NULL DEFAULT 0,
        done_at TEXT
      );
      CREATE INDEX idx_sets_wex ON workout_sets(workout_exercise_id, position);

      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        expires_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'planes de entrenamiento y ejecución por excepción',
    foreignKeysOff: true,
    run(db) {
      // 1) Catálogo: slug estable y nuevos tipos de registro (band, none).
      //    SQLite no permite cambiar un CHECK: se reconstruye la tabla con el
      //    procedimiento oficial (crear nueva, copiar, borrar, renombrar) y
      //    con foreign_keys desactivadas. Los ids se conservan.
      db.exec(`
        CREATE TABLE exercises_new (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          slug TEXT,
          muscle_group TEXT NOT NULL,
          tracking TEXT NOT NULL DEFAULT 'weight'
            CHECK (tracking IN ('weight','bodyweight','assisted','time','reps','band','none')),
          per_dumbbell INTEGER NOT NULL DEFAULT 0,
          shoulder_caution INTEGER NOT NULL DEFAULT 0,
          notes TEXT,
          archived INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        INSERT INTO exercises_new (id, name, muscle_group, tracking, per_dumbbell, shoulder_caution, notes, archived, created_at)
          SELECT id, name, muscle_group, tracking, per_dumbbell, shoulder_caution, notes, archived, created_at FROM exercises;
        DROP TABLE exercises;
        ALTER TABLE exercises_new RENAME TO exercises;
      `);
      const { slugify } = require('./util');
      const used = new Set();
      const upd = db.prepare('UPDATE exercises SET slug = ? WHERE id = ?');
      for (const e of db.prepare('SELECT id, name FROM exercises ORDER BY id').all()) {
        const base = slugify(e.name) || `ejercicio-${e.id}`;
        let slug = base;
        for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
        used.add(slug);
        upd.run(slug, e.id);
      }
      db.exec(`CREATE UNIQUE INDEX idx_exercises_slug ON exercises(slug);`);

      // 2) Perfil deportivo ampliado.
      db.exec(`
        ALTER TABLE profile ADD COLUMN reference_weight_kg REAL;
        ALTER TABLE profile ADD COLUMN fasted INTEGER;
        ALTER TABLE profile ADD COLUMN preferences TEXT;
      `);

      // 3) Planes. Lo planificado vive acá; lo realizado, en workouts.
      db.exec(`
        CREATE TABLE training_plans (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          goal TEXT,
          start_date TEXT,
          duration_weeks INTEGER,
          sessions_per_week INTEGER,
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','completed','archived')),
          paused_at TEXT,
          notes TEXT,
          schema_version TEXT,
          source TEXT NOT NULL DEFAULT 'manual',
          import_hash TEXT,
          activated_at TEXT,
          completed_at TEXT,
          archived_at TEXT,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        CREATE UNIQUE INDEX idx_one_active_plan ON training_plans(status) WHERE status = 'active';
        CREATE UNIQUE INDEX idx_plan_import_hash ON training_plans(import_hash) WHERE import_hash IS NOT NULL;

        CREATE TABLE plan_workouts (
          id INTEGER PRIMARY KEY,
          plan_id INTEGER NOT NULL REFERENCES training_plans(id) ON DELETE CASCADE,
          week INTEGER NOT NULL,
          day INTEGER NOT NULL,
          position INTEGER NOT NULL,
          name TEXT NOT NULL,
          suggested_date TEXT,
          estimated_minutes INTEGER,
          notes TEXT,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','skipped','replaced')),
          workout_id INTEGER REFERENCES workouts(id) ON DELETE SET NULL,
          completed_at TEXT,
          skipped_at TEXT,
          skip_reason TEXT,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        CREATE INDEX idx_plan_workouts_plan ON plan_workouts(plan_id, position);

        -- Series planificadas en sets_json: [{kind, weight, reps, duration_sec, notes}]
        CREATE TABLE plan_exercises (
          id INTEGER PRIMARY KEY,
          plan_workout_id INTEGER NOT NULL REFERENCES plan_workouts(id) ON DELETE CASCADE,
          exercise_id INTEGER NOT NULL REFERENCES exercises(id),
          position INTEGER NOT NULL DEFAULT 0,
          section TEXT NOT NULL DEFAULT 'strength',
          weight_mode TEXT NOT NULL DEFAULT 'total',
          rest_sec INTEGER,
          notes TEXT,
          sets_json TEXT NOT NULL DEFAULT '[]'
        );
        CREATE INDEX idx_plan_exercises_pw ON plan_exercises(plan_workout_id, position);
      `);

      // 4) Ejecución: vínculo con el plan, valores planificados y omisiones.
      //    Columnas nuevas y nulas: el historial existente queda intacto.
      db.exec(`
        ALTER TABLE workouts ADD COLUMN plan_id INTEGER REFERENCES training_plans(id) ON DELETE SET NULL;
        ALTER TABLE workouts ADD COLUMN plan_workout_id INTEGER REFERENCES plan_workouts(id) ON DELETE SET NULL;
        CREATE INDEX idx_workouts_plan_workout ON workouts(plan_workout_id);

        ALTER TABLE workout_exercises ADD COLUMN plan_exercise_id INTEGER REFERENCES plan_exercises(id) ON DELETE SET NULL;
        ALTER TABLE workout_exercises ADD COLUMN planned_exercise_id INTEGER REFERENCES exercises(id);
        ALTER TABLE workout_exercises ADD COLUMN origin TEXT;
        ALTER TABLE workout_exercises ADD COLUMN section TEXT;
        ALTER TABLE workout_exercises ADD COLUMN weight_mode TEXT;
        ALTER TABLE workout_exercises ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE workout_exercises ADD COLUMN planned_rest_sec INTEGER;

        ALTER TABLE workout_sets ADD COLUMN has_plan INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE workout_sets ADD COLUMN planned_kind TEXT;
        ALTER TABLE workout_sets ADD COLUMN planned_weight REAL;
        ALTER TABLE workout_sets ADD COLUMN planned_reps INTEGER;
        ALTER TABLE workout_sets ADD COLUMN planned_duration_sec INTEGER;
        ALTER TABLE workout_sets ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE workout_sets ADD COLUMN notes TEXT;
      `);
    },
  },
];

function migrate({ upTo = Infinity } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  const pending = MIGRATIONS.filter((m) => !applied.has(m.version) && m.version <= upTo);
  if (!pending.length) return [];
  // Base con datos: copia consistente antes de migrar (VACUUM INTO no bloquea lectores).
  if (applied.size && DB_PATH !== ':memory:' && process.env.SKIP_MIGRATION_BACKUP !== '1') {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = `${DB_PATH}.pre-migration-${pending[0].version}-${stamp}.bak`;
    db.prepare('VACUUM INTO ?').run(target);
    console.log(`[db] backup previo a migrar: ${target}`);
  }
  for (const m of pending) {
    if (m.foreignKeysOff) db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        if (m.sql) db.exec(m.sql);
        if (m.run) m.run(db);
        if (m.foreignKeysOff) {
          const broken = db.pragma('foreign_key_check');
          if (broken.length) throw new Error(`Migración ${m.version}: claves foráneas inválidas ${JSON.stringify(broken.slice(0, 5))}`);
        }
        db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(m.version, m.name);
      })();
    } finally {
      if (m.foreignKeysOff) db.pragma('foreign_keys = ON');
    }
    console.log(`[db] migración ${m.version} aplicada: ${m.name}`);
  }
  return pending.map((m) => m.version);
}

module.exports = { db, migrate, DB_PATH, MIGRATIONS };
