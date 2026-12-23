'use strict';
process.env.TZ = process.env.TZ || 'America/Argentina/Cordoba';

const { db, migrate, DB_PATH } = require('./db');
const { runSeeds } = require('./seed');

const PORT = Number(process.env.PORT) || 3000;
const APP_PASSWORD = process.env.APP_PASSWORD;

if (!APP_PASSWORD || APP_PASSWORD.length < 4) {
  console.error('Falta APP_PASSWORD (mínimo 4 caracteres). Definila como variable de entorno.');
  process.exit(1);
}

migrate();
runSeeds();

const { createApp } = require('./app');
const app = createApp({ password: APP_PASSWORD });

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
