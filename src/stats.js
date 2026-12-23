'use strict';
// Estadísticas de plan y de ejecución. Solo entrenamientos finalizados.
const calc = require('./calc');
const { weekRangeAR, dateAR, addDays, startOfDayAR } = require('./time');

const avg = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

function planCompliance(db, planId) {
  const p = db.prepare('SELECT id, name, status, duration_weeks, sessions_per_week FROM training_plans WHERE id = ?').get(planId);
  if (!p) return null;
  const c = { pending: 0, done: 0, skipped: 0, replaced: 0 };
  db.prepare('SELECT status, COUNT(*) n FROM plan_workouts WHERE plan_id = ? GROUP BY status').all(planId).forEach((r) => (c[r.status] = r.n));
  const total = c.pending + c.done + c.skipped + c.replaced;
  const decided = c.done + c.skipped;
  return {
    plan_id: p.id,
    name: p.name,
    status: p.status,
    planned_workouts: total,
    completed: c.done,
    skipped: c.skipped,
    pending: c.pending,
    replaced: c.replaced,
    progress_pct: total ? Math.round((c.done / total) * 100) : 0,
    // Cumplimiento: realizados sobre los ya "jugados" (realizados + saltados).
    compliance_pct: decided ? Math.round((c.done / decided) * 100) : null,
  };
}

function planStats(db, { weeks = 8 } = {}) {
  const rows = calc.doneSetRows(db);
  const active = db.prepare("SELECT id FROM training_plans WHERE status = 'active'").get();
  const latest = active || db.prepare("SELECT id FROM training_plans WHERE status != 'draft' ORDER BY COALESCE(activated_at, created_at) DESC LIMIT 1").get();
  const plans = db.prepare("SELECT id FROM training_plans WHERE status != 'draft' ORDER BY COALESCE(activated_at, created_at) DESC").all().map((r) => planCompliance(db, r.id));

  // Series realizadas vs planificadas (solo series que vinieron de un plan o rutina).
  let planned = 0, plannedDone = 0, plannedSkipped = 0, addedDone = 0;
  for (const r of rows) {
    if (r.has_plan) {
      planned++;
      if (r.done) plannedDone++;
      else plannedSkipped++;
    } else if (r.done && r.origin) addedDone++;
  }

  // Ejercicios omitidos frecuentemente y extras frecuentes.
  const exRows = db
    .prepare(`SELECT we.id, we.workout_id, we.origin, we.skipped, we.exercise_id, we.planned_exercise_id, e.name, e.slug,
        pe.name AS planned_name, pe.slug AS planned_slug,
        (SELECT COUNT(*) FROM workout_sets s WHERE s.workout_exercise_id = we.id) AS sets_total,
        (SELECT COUNT(*) FROM workout_sets s WHERE s.workout_exercise_id = we.id AND s.done = 1) AS sets_done
      FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id AND w.status = 'done'
      JOIN exercises e ON e.id = we.exercise_id LEFT JOIN exercises pe ON pe.id = we.planned_exercise_id`)
    .all();
  const skippedMap = new Map(), extraMap = new Map(), replacedMap = new Map();
  for (const r of exRows) {
    if (r.origin === 'plan' || r.origin === 'routine') {
      const key = r.planned_slug || r.slug;
      const name = r.planned_name || r.name;
      const fully = r.skipped || (r.sets_total && !r.sets_done);
      const partial = !fully && r.sets_done < r.sets_total;
      if (fully || partial) {
        const o = skippedMap.get(key) || { slug: key, name, full: 0, partial: 0, skipped_sets: 0 };
        if (fully) o.full++;
        else o.partial++;
        o.skipped_sets += r.sets_total - r.sets_done;
        skippedMap.set(key, o);
      }
      if (r.planned_exercise_id && r.planned_exercise_id !== r.exercise_id) {
        const k = `${r.planned_slug}>${r.slug}`;
        const o = replacedMap.get(k) || { from: r.planned_name, to: r.name, times: 0 };
        o.times++;
        replacedMap.set(k, o);
      }
    }
    if (r.origin === 'extra' && r.sets_done) {
      const o = extraMap.get(r.slug) || { slug: r.slug, name: r.name, times: 0 };
      o.times++;
      extraMap.set(r.slug, o);
    }
  }

  // Volumen por grupo muscular y semanas.
  const thisWeek = dateAR(weekRangeAR().start);
  const buckets = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = addDays(thisWeek, -7 * i);
    buckets.push({ start: d, from: startOfDayAR(d), to: startOfDayAR(addDays(d, 7)), workouts: new Set(), working_sets: 0, volume: 0, skipped_sets: 0, energy: [], fatigue: [], shoulder: [] });
  }
  const bucketOf = (iso) => { const t = new Date(iso); return buckets.find((b) => t >= b.from && t < b.to) || null; };
  const since = buckets[0].from;
  const muscle = new Map();
  for (const r of rows) {
    const b = bucketOf(r.started_at);
    const vol = calc.setVolume(r, r);
    if (b) {
      b.workouts.add(r.workout_id);
      if (r.done && r.kind === 'working') b.working_sets++;
      if (!r.done) b.skipped_sets++;
      b.volume += vol;
    }
    if (new Date(r.started_at) >= since) {
      const m = muscle.get(r.muscle_group) || { group: r.muscle_group, working_sets: 0, volume: 0 };
      if (r.done && r.kind === 'working') m.working_sets++;
      m.volume += vol;
      muscle.set(r.muscle_group, m);
    }
  }
  const wellbeing = db
    .prepare("SELECT id, started_at, name, energy, fatigue, shoulder_pain FROM workouts WHERE status = 'done' ORDER BY started_at")
    .all();
  for (const w of wellbeing) {
    const b = bucketOf(w.started_at);
    if (!b) continue;
    b.workouts.add(w.id);
    if (w.energy != null) b.energy.push(w.energy);
    if (w.fatigue != null) b.fatigue.push(w.fatigue);
    if (w.shoulder_pain != null) b.shoulder.push(w.shoulder_pain);
  }

  // Cargas planificadas vs realizadas (series efectivas con ambos pesos conocidos).
  const diffMap = new Map();
  for (const r of rows) {
    if (!r.has_plan || !r.done || r.kind !== 'working' || r.weight == null || r.planned_weight == null) continue;
    const o = diffMap.get(r.slug) || { slug: r.slug, name: r.name, sets: 0, above: 0, below: 0, equal: 0, sum_diff: 0 };
    const d = r.weight - r.planned_weight;
    o.sets++;
    o.sum_diff += d;
    if (d > 0) o.above++;
    else if (d < 0) o.below++;
    else o.equal++;
    diffMap.set(r.slug, o);
  }

  return {
    weeks,
    active_plan: latest ? planCompliance(db, latest.id) : null,
    plans,
    sets_vs_planned: {
      planned,
      planned_done: plannedDone,
      planned_skipped: plannedSkipped,
      added_done: addedDone,
      pct: planned ? Math.round((plannedDone / planned) * 100) : null,
    },
    frequently_skipped: [...skippedMap.values()].sort((a, b) => b.full + b.partial - (a.full + a.partial) || b.skipped_sets - a.skipped_sets).slice(0, 10),
    frequent_extras: [...extraMap.values()].sort((a, b) => b.times - a.times).slice(0, 10),
    replacements: [...replacedMap.values()].sort((a, b) => b.times - a.times).slice(0, 10),
    muscle_volume: [...muscle.values()].map((m) => ({ ...m, volume: Math.round(m.volume) })).sort((a, b) => b.working_sets - a.working_sets),
    weekly: buckets.map((b) => ({
      week_start: b.start,
      label: `${b.start.slice(8, 10)}/${b.start.slice(5, 7)}`,
      workouts: b.workouts.size,
      working_sets: b.working_sets,
      skipped_sets: b.skipped_sets,
      volume: Math.round(b.volume),
      energy_avg: avg(b.energy),
      fatigue_avg: avg(b.fatigue),
      shoulder_pain_avg: avg(b.shoulder),
    })),
    wellbeing: wellbeing.map((w) => ({ date: dateAR(w.started_at), workout_id: w.id, name: w.name, energy: w.energy, fatigue: w.fatigue, shoulder_pain: w.shoulder_pain })),
    planned_vs_actual: [...diffMap.values()].map(({ sum_diff, ...o }) => ({ ...o, avg_diff_kg: Math.round((sum_diff / o.sets) * 100) / 100 })).sort((a, b) => b.sets - a.sets),
  };
}

module.exports = { planStats, planCompliance };
