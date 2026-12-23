'use strict';
// Exportación en texto legible, pensada para pegar en ChatGPT.
const { workoutMetrics } = require('./calc');

const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const pad = (n) => String(n).padStart(2, '0');
const fmtDate = (d) => `${DAYS[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const kg = (n) => `${Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })} kg`;
const SD = 's/d';

function setLine(s, ex) {
  const parts = [];
  if (ex.tracking === 'time') parts.push(s.duration_sec != null ? `${s.duration_sec} s` : SD);
  else if (ex.tracking === 'reps') parts.push(s.reps != null ? `${s.reps} reps` : SD);
  else {
    const w =
      ex.tracking === 'assisted'
        ? s.weight != null ? `asistencia ${kg(s.weight)}` : 'asistencia s/d'
        : ex.tracking === 'bodyweight'
          ? s.weight ? `PC + ${kg(s.weight)}` : 'peso corporal'
          : s.weight != null ? kg(s.weight) : `${SD} kg`;
    parts.push(`${w} × ${s.reps != null ? s.reps : SD}`);
  }
  if (ex.per_dumbbell && ex.tracking === 'weight' && s.weight != null) parts[0] += ' (por mancuerna)';
  return parts.join(' ');
}

function workoutText(w, profile) {
  const m = workoutMetrics(w);
  const d = new Date(w.started_at);
  const L = [];
  L.push(`ENTRENAMIENTO: ${w.name}`);
  L.push(`Fecha: ${fmtDate(d)} · ${fmtTime(d)}`);
  L.push(`Duración: ${m.duration_sec != null ? `${Math.round(m.duration_sec / 60)} min` : SD}`);
  L.push(`Series completadas: ${m.sets_done}/${m.sets_total} (efectivas ${m.working_done}/${m.working_total})`);
  L.push(`Volumen (series efectivas, mancuernas ×2): ${kg(m.volume)}`);
  if (w.status === 'active') L.push('Estado: en curso');
  L.push('');
  w.exercises.forEach((ex, i) => {
    const tags = [ex.muscle_group];
    if (ex.per_dumbbell && ex.tracking === 'weight') tags.push('peso por mancuerna');
    L.push(`${i + 1}. ${ex.name} [${tags.join(', ')}]`);
    if (!ex.sets.length) L.push('   Sin series registradas.');
    let n = 0;
    ex.sets.forEach((s) => {
      const label = s.kind === 'warmup' ? 'Aprox.' : `Serie ${++n}`;
      L.push(`   ${label}: ${setLine(s, ex)}${s.done ? '' : ' (no completada)'}`);
    });
    if (ex.notes) L.push(`   Nota: ${ex.notes}`);
  });
  L.push('');
  const scale = (v) => (v == null ? SD : `${v}/10`);
  L.push(`Energía: ${scale(w.energy)} · Fatiga: ${scale(w.fatigue)} · Molestia hombro: ${scale(w.shoulder_pain)}`);
  if (w.discomfort) L.push(`Molestias: ${w.discomfort}`);
  if (w.notes) { L.push(""); L.push("Notas (texto libre):"); L.push(w.notes); }
  if (profile) {
    L.push('');
    L.push(contextLine(profile));
  }
  L.push('(s/d = sin dato registrado; no equivale a cero)');
  return L.join('\n');
}

function contextLine(p) {
  return `Contexto: ${p.name}, ${p.age ?? SD} años, ${p.height_cm ?? SD} cm. Objetivo: ${p.goal || SD}. ${p.frequency_per_week ?? SD} días/semana. Lesión: ${p.injuries || 'ninguna'}. Restricciones: ${p.restrictions || 'ninguna'}. Complementario: ${p.complementary || '-'}.`;
}

function weekText(workouts, start, end, profile, bw) {
  const last = new Date(end);
  last.setDate(last.getDate() - 1);
  const L = [];
  L.push(`SEMANA ${pad(start.getDate())}/${pad(start.getMonth() + 1)} al ${pad(last.getDate())}/${pad(last.getMonth() + 1)}/${last.getFullYear()}`);
  let vol = 0, sets = 0, mins = 0;
  workouts.forEach((w) => {
    const m = workoutMetrics(w);
    vol += m.volume;
    sets += m.working_done;
    mins += m.duration_sec ? m.duration_sec / 60 : 0;
  });
  L.push(`Entrenamientos: ${workouts.length}/${profile ? profile.frequency_per_week : 3} · Series efectivas: ${sets} · Volumen: ${kg(vol)} · Tiempo: ${Math.round(mins)} min`);
  if (bw) L.push(`Peso corporal: ${kg(bw.weight_kg)} (${bw.date.split('-').reverse().join('/')})`);
  if (profile) L.push(contextLine(profile));
  L.push('');
  if (!workouts.length) L.push('Sin entrenamientos registrados esta semana.');
  workouts.forEach((w) => {
    L.push('----------------------------------------');
    L.push(workoutText(w, null).replace('\n(s/d = sin dato registrado; no equivale a cero)', ''));
  });
  L.push('');
  L.push('(s/d = sin dato registrado; no equivale a cero)');
  return L.join('\n');
}

module.exports = { workoutText, weekText };
