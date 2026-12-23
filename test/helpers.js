'use strict';
// Arranca la app real contra una base SQLite temporal y devuelve un cliente HTTP autenticado.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gymfer-test-'));
process.env.DB_PATH = path.join(dir, 'gym.db');
process.env.SKIP_MIGRATION_BACKUP = '1';
process.env.TZ = 'UTC'; // a propósito: la lógica no debe depender de la TZ del proceso

const PASSWORD = 'test-password';

async function boot({ seed = true, upTo } = {}) {
  const { db, migrate } = require('../src/db');
  migrate(upTo ? { upTo } : undefined);
  if (seed) require('../src/seed').runSeeds();
  const { createApp } = require('../src/app');
  const app = createApp({ password: PASSWORD });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = await login(base);
  return { db, server, base, client, login: () => login(base), close: () => new Promise((r) => server.close(r)) };
}

async function login(base) {
  const res = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
  if (!res.ok) throw new Error(`login ${res.status}`);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const call = async (method, url, body) => {
    const r = await fetch(`${base}${url}`, { method, headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => null);
    return { status: r.status, data };
  };
  return { cookie, get: (u) => call('GET', u), post: (u, b = {}) => call('POST', u, b), put: (u, b) => call('PUT', u, b), patch: (u, b) => call('PATCH', u, b), del: (u) => call('DELETE', u) };
}

const example = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'training-plan-example.json'), 'utf8'));

// Plan mínimo de N semanas × 3 días para tests puntuales.
function smallPlan(over = {}) {
  const day = (d, name, exs) => ({ day: d, name, estimated_minutes: 50, exercises: exs });
  const ex = (slug, mode, sets, extra = {}) => ({ slug, section: 'strength', weight_mode: mode, rest_seconds: 90, sets, ...extra });
  const weeks = over.weeks || 4;
  return {
    schema_version: '1.0',
    name: over.name || 'Plan de prueba',
    goal: 'Fuerza',
    start_date: '2027-01-04',
    duration_weeks: weeks,
    sessions_per_week: 3,
    notes: null,
    weeks: Array.from({ length: weeks }, (_, i) => ({
      week: i + 1,
      workouts: [
        day(1, 'Fuerza general', [
          ex('press-plano-con-mancuernas', 'per_dumbbell', [{ type: 'warmup', weight_kg: 10, reps: 15 }, { type: 'working', weight_kg: 20 + i, reps: 8 }, { type: 'working', weight_kg: 20 + i, reps: 8 }]),
          ex('prensa-de-piernas', 'total', [{ type: 'working', weight_kg: 120 + 5 * i, reps: 8 }, { type: 'working', weight_kg: 12.5, reps: 8 }]),
          ex('plancha', 'bodyweight', [{ type: 'working', duration_seconds: 60 }, { type: 'working', duration_seconds: 60 }], { section: 'core' }),
        ]),
        day(2, 'Hipertrofia', [ex('remo-sentado-en-maquina', 'total', [{ type: 'working', weight_kg: 40, reps: 10 }, { type: 'working', weight_kg: 40, reps: 10 }])]),
        day(3, 'Estabilidad', [ex('dominadas-asistidas', 'assisted', [{ type: 'working', weight_kg: 30, reps: 8 }])]),
      ],
    })),
  };
}

module.exports = { boot, example, smallPlan, PASSWORD, dir };
