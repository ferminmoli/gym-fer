'use strict';
process.env.TZ = process.env.TZ || 'America/Argentina/Cordoba';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { db, migrate, DB_PATH } = require('./db');
const { runSeeds } = require('./seed');
const api = require('./api');

const PORT = Number(process.env.PORT) || 3000;
const APP_PASSWORD = process.env.APP_PASSWORD;
const SESSION_DAYS = Number(process.env.SESSION_DAYS) || 90;
const COOKIE = 'gym_sid';
const CHART_JS = path.join(__dirname, '..', 'node_modules', 'chart.js', 'dist', 'chart.umd.min.js');

if (!APP_PASSWORD || APP_PASSWORD.length < 4) {
  console.error('Falta APP_PASSWORD (mínimo 4 caracteres). Definila como variable de entorno.');
  process.exit(1);
}

migrate();
runSeeds();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Coolify/Traefik termina TLS adelante

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  next();
});

app.get('/health', (req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({ ok: true, db: 'ok', time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ---------- Sesión ----------
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function isAuthed(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return false;
  const row = db.prepare('SELECT expires_at FROM sessions WHERE token_hash = ?').get(hash(token));
  return !!row && row.expires_at > new Date().toISOString();
}

function setSessionCookie(req, res, token, maxAgeSec) {
  const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (req.secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

const attempts = new Map(); // ip -> [timestamps]
function tooManyAttempts(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  attempts.set(ip, list);
  return list.length >= 10;
}

app.use(express.json({ limit: '5mb' }));

app.post('/api/login', (req, res) => {
  const ip = req.ip;
  if (tooManyAttempts(ip)) return res.status(429).json({ error: 'Demasiados intentos. Probá en unos minutos.' });
  const given = Buffer.from(String((req.body && req.body.password) || ''));
  const expected = Buffer.from(APP_PASSWORD);
  const ok = given.length === expected.length && crypto.timingSafeEqual(given, expected);
  if (!ok) {
    attempts.get(ip).push(Date.now());
    return res.status(401).json({ error: 'Contraseña incorrecta' });
  }
  attempts.delete(ip);
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
  db.prepare('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)').run(hash(token), expires);
  setSessionCookie(req, res, token, SESSION_DAYS * 86400);
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  const token = readCookie(req, COOKIE);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash(token));
  setSessionCookie(req, res, '', 0);
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => res.json({ authed: isAuthed(req) }));

app.use('/api', (req, res, next) => {
  if (!isAuthed(req)) return res.status(401).json({ error: 'No autenticado' });
  next();
});
app.use('/api', api);

// ---------- Estáticos ----------
app.get('/formato-rutinas.md', (req, res) => {
  res.type('text/plain; charset=utf-8').sendFile(path.join(__dirname, '..', 'docs', 'FORMATO_RUTINAS.md'));
});
app.get('/vendor/chart.umd.js', (req, res) => {
  res.sendFile(CHART_JS, { maxAge: '7d' });
});
app.use(
  express.static(path.join(__dirname, '..', 'public'), {
    setHeaders(res, file) {
      if (/\.(html|js|css|webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
    },
  })
);

app.use((err, req, res, next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Error interno' : err.message, details: err.details });
});

const server = app.listen(PORT, () => {
  console.log(`Gym Fer escuchando en :${PORT} · DB ${DB_PATH} · TZ ${process.env.TZ}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
