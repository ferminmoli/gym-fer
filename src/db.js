'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || '/data';
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'gym.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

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
];

function migrate() {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(m.version, m.name);
    })();
    console.log(`[db] migración ${m.version} aplicada: ${m.name}`);
  }
}

module.exports = { db, migrate, DB_PATH };
