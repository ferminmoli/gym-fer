'use strict';
/* Notas libres del entrenamiento.
 * - Se escriben o dictan (micrófono del teclado) en lenguaje natural, sin categorías.
 * - Cada tecla guarda primero en el teléfono (localStorage) y, unos instantes después, en el servidor.
 *   Si cerrás la app o no hay señal, el borrador queda y se envía al volver.
 * - Se pueden escribir en curso o después de finalizar. No se interpretan ni tocan series o estadísticas. */

const NOTES_PH = ['¿Hiciste algo extra? ¿Cambiaste algún peso?', '¿Cómo te sentiste? Escribí o dictá lo que quieras...'];

const Notes = {
  known: {}, // id → último texto confirmado por el servidor
  timers: {},
  key: (id) => `gym.note.${id}`,
  seen(w) { if (w && w.id) this.known[w.id] = w.notes || ''; return w; },
  draft(id) {
    try { return JSON.parse(localStorage.getItem(this.key(id))); } catch { return null; }
  },
  text(id) { const d = this.draft(id); return d ? d.text : this.known[id] || ''; },
  has(id) { return !!this.text(id).trim(); },
  set(id, text) {
    localStorage.setItem(this.key(id), JSON.stringify({ text, at: Date.now() }));
    this.ui(id, 'Guardando…');
    this.fab();
    clearTimeout(this.timers[id]);
    this.timers[id] = setTimeout(() => this.send(id), 600);
  },
  async send(id) {
    clearTimeout(this.timers[id]);
    const d = this.draft(id);
    if (!d) return true;
    try {
      await PUT(`/api/workouts/${id}/notes`, { notes: d.text });
      this.known[id] = d.text;
      const cur = this.draft(id);
      if (cur && cur.text === d.text) localStorage.removeItem(this.key(id));
      this.ui(id, 'Guardado ✓');
      return true;
    } catch (e) {
      if (e.status === 404) { this.drop(id); return true; }
      if (e.status === 400) { this.ui(id, e.message, true); return false; }
      this.ui(id, 'Sin conexión · guardado en el teléfono', true);
      this.timers[id] = setTimeout(() => this.send(id), 5000);
      return false;
    }
  },
  ids() {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('gym.note.')) out.push(+k.slice(9));
    }
    return out.filter(Boolean);
  },
  async flushAll() { return (await Promise.all(this.ids().map((id) => this.send(id)))).every(Boolean); },
  drop(id) { clearTimeout(this.timers[id]); localStorage.removeItem(this.key(id)); delete this.known[id]; },
  ui(id, text, err) {
    $$(`[data-notes-state="${id}"]`).forEach((el) => { el.textContent = text; el.classList.toggle('err', !!err); });
  },
  // Indicador del botón flotante: un punto cuando hay notas.
  fab() {
    const b = $('#notes-fab');
    if (!b) return;
    const has = this.has(+b.dataset.id);
    b.classList.toggle('has', has);
    b.setAttribute('aria-label', has ? 'Notas del entrenamiento (hay notas)' : 'Notas del entrenamiento');
  },
};

window.addEventListener('online', () => Notes.flushAll());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') Notes.flushAll(); });
window.addEventListener('pagehide', () => Notes.flushAll());
document.addEventListener('input', (ev) => {
  const el = ev.target && ev.target.closest ? ev.target.closest('[data-notes]') : null;
  if (el) Notes.set(+el.dataset.notes, el.value);
});

const ICON_NOTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5zm2 2v14h10V8h-3V5zm2 6h6v2H9zm0 4h6v2H9z"/></svg>';

function notesTextarea(id, { rows = 6 } = {}) {
  const ph = NOTES_PH.map(esc).join('&#10;');
  return `<textarea class="input notes-input" id="notes-${id}" name="notes" data-notes="${id}" rows="${rows}" aria-label="Notas del entrenamiento"
    placeholder="${ph}" autocapitalize="sentences" autocorrect="on" spellcheck="true" enterkeyhint="enter">${esc(Notes.text(id))}</textarea>`;
}
const notesState = (id) => `<span class="save-state" data-notes-state="${id}" role="status">${Notes.draft(id) ? 'Sin guardar' : ''}</span>`;

// Campo embebido (finalizar, editar entrenamiento): se guarda solo, sin botón.
function notesField(id) {
  return `<div class="field notes-field"><div class="row between"><label for="notes-${id}">Notas</label>${notesState(id)}</div>${notesTextarea(id, { rows: 5 })}
    <small class="muted">Se guarda solo. Para dictar, tocá el micrófono del teclado.</small></div>`;
}

// Tarjeta para el resumen y el detalle del historial.
function notesCardHtml(id) {
  const t = Notes.text(id);
  return `<section class="card notes-card" id="notes-card-${id}" aria-label="Notas">
    <div class="row between"><h3>${ICON_NOTE} Notas</h3><button type="button" class="btn sm" data-a="notes" data-id="${id}" aria-label="${t.trim() ? 'Editar notas' : 'Agregar nota'}">${t.trim() ? 'Editar' : 'Agregar nota'}</button></div>
    ${t.trim() ? `<div class="notes-text">${esc(t)}</div>` : '<p class="small muted" style="margin:6px 0 0">Sin notas. Podés agregarlas cuando quieras.</p>'}</section>`;
}

// Hoja de notas: se abre y cierra sin mover la pantalla. "Listo" arriba para que el teclado no lo tape.
function notesSheet(id, { onClose } = {}) {
  const y = window.scrollY;
  let unfit = () => {};
  const sheet = openSheet(`<div class="notes-head"><h2>Notas</h2>${notesState(id)}<button type="button" class="btn sm primary" data-a="close-sheet">Listo</button></div>
    ${notesTextarea(id)}
    <p class="small muted notes-hint">Escribí o dictá con el micrófono del teclado. Se guarda solo, también después de finalizar.</p>`, {
    onClose: () => {
      unfit();
      Notes.send(id);
      Notes.fab();
      const card = $(`#notes-card-${id}`);
      if (card) card.outerHTML = notesCardHtml(id);
      requestAnimationFrame(() => window.scrollTo(0, y));
      if (onClose) onClose();
    },
  });
  sheet.classList.add('notes-sheet');
  unfit = fitToKeyboard(sheet);
  const ta = $('textarea', sheet);
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(ta.value.length, ta.value.length);
  ta.scrollTop = ta.scrollHeight;
}

// Con el teclado abierto (iOS), la hoja se apoya arriba del teclado en vez de quedar tapada.
function fitToKeyboard(sheet) {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  const fit = () => {
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    sheet.style.bottom = `${kb}px`;
    sheet.style.maxHeight = `${Math.max(220, vv.height - 10)}px`;
    sheet.classList.toggle('kb', kb > 80);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  fit();
  return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); };
}

function notesFabHtml(id) {
  const has = Notes.has(id);
  return `<button type="button" id="notes-fab" class="notes-fab${has ? ' has' : ''}" data-a="notes" data-id="${id}" aria-label="${has ? 'Notas del entrenamiento (hay notas)' : 'Notas del entrenamiento'}">${ICON_NOTE}<span class="dot" aria-hidden="true"></span></button>`;
}

Object.assign(actions, {
  notes: (el) => notesSheet(+el.dataset.id),
  'notes-focus': (el) => { const t = $(`#notes-${el.dataset.id}`); if (t) { t.scrollIntoView({ block: 'center' }); t.focus({ preventScroll: true }); } },
});
