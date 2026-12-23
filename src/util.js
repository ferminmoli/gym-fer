'use strict';
// Utilidades compartidas sin dependencias de la base.

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

// "Press plano con mancuernas" -> "press-plano-con-mancuernas"
const slugify = (s) =>
  norm(s)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function fail(status, message, details) {
  const e = new Error(message);
  e.status = status;
  e.details = details;
  throw e;
}

const now = () => new Date().toISOString();
const round2 = (n) => Math.round(n * 100) / 100;

module.exports = { norm, slugify, SLUG_RE, fail, now, round2 };
