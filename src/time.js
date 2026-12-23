'use strict';
// Fechas en zona horaria de Argentina, sin depender de la TZ del proceso.
// Argentina usa UTC-3 fijo (sin horario de verano desde 2009).
const TZ = 'America/Argentina/Buenos_Aires';
const AR_OFFSET = '-03:00';
const DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;

// Fecha calendario (YYYY-MM-DD) en Argentina de un instante.
function dateAR(d = new Date()) {
  return DAY_FMT.format(new Date(d));
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// 0 = domingo … 6 = sábado.
const weekdayOf = (dateStr) => new Date(`${dateStr}T12:00:00Z`).getUTCDay();

// Lunes de la semana (Argentina) que contiene el instante.
function weekStartAR(d = new Date()) {
  const ds = dateAR(d);
  return addDays(ds, -((weekdayOf(ds) + 6) % 7));
}

// Instante (Date) en que empieza un día calendario argentino.
const startOfDayAR = (dateStr) => new Date(`${dateStr}T00:00:00${AR_OFFSET}`);

// Rango [start, end) de la semana argentina que contiene `ref`, como Date.
function weekRangeAR(ref = new Date()) {
  const s = weekStartAR(ref);
  return { start: startOfDayAR(s), end: startOfDayAR(addDays(s, 7)), startDate: s };
}

// Índice de día dentro de la semana (lunes = 0).
const weekIndexAR = (d) => (weekdayOf(dateAR(d)) + 6) % 7;

module.exports = { TZ, AR_OFFSET, isDate, dateAR, addDays, weekdayOf, weekStartAR, startOfDayAR, weekRangeAR, weekIndexAR };
