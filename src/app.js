import { el, clear } from './ui/dom.js';
import { renderStart } from './ui/start.js';
import { createProgress } from './ui/progress.js';
import { renderPreview } from './ui/preview.js';
import { renderLibrary, renderMenu } from './ui/library.js';
import { runFlow } from './flow.js';
import { loadLibrary, seedSamples, addMenu, updateMenu, deleteMenu, QuotaError } from './store/library.js';
import { exportLibrary, importLibrary } from './store/transfer.js';
import { makeMenu } from './store/schema.js';
import { readPdfFile } from './pdf/read.js';
import { parsePdfItems } from './parse/pdftext.js';
import { gateMenu } from './parse/gate.js';
import { renderPicture } from './ui/picture.js';

const storage = window.localStorage;
const app = document.getElementById('app');

const state = {
  library: seedSamples(storage),
  view: 'home',
  controller: null,
  running: false,
  refreshTargetId: null,
  start: null,
  // Filter choices last for this page visit only; a reload starts clean.
  filters: { library: null, menus: {} },
};

function save(next) {
  state.library = next;
}

function toast(message, kind = 'info') {
  const node = el('p', { class: `toast ${kind}`, role: 'status' }, message);
  document.body.append(node);
  setTimeout(() => node.remove(), 6000);
}

function failureText(result) {
  if (result.status === 'invalid') return 'That doesn’t look like a website address.';
  if (result.status === 'stopped') return 'Stopped.';
  if (!navigator.onLine) return 'You’re offline. Your saved menus still open, but fetching a new one needs a connection.';
  if (result.reason === 'delivery') return 'That’s a delivery app page, not the restaurant’s own site. Paste the restaurant’s website, or type the menu in.';
  if (result.reason === 'no prices') return 'The page loaded, but there were no prices in it. It may be built by JavaScript, or be a picture of a menu.';
  if (result.message) return result.message;
  const notes = result.attempts.map((attempt) => attempt.note);
  if (notes.some((note) => /not a PDF/i.test(note))) return 'That link isn’t a PDF — it returned a web page instead.';
  if (notes.some((note) => /would not let the browser|Failed to fetch/i.test(note)) && notes.every((note) => note !== 'ok')) {
    return 'The site wouldn’t let the browser read it directly, and the reader service couldn’t either.';
  }
  return 'Nothing readable came back from that address.';
}

function renderHome() {
  clear(app);
  const start = el('section', { class: 'panel' });
  const progressPanel = el('section', { class: 'panel progress', hidden: true });
  const outcome = el('section', { class: 'panel outcome', hidden: true });
  const libraryPanel = el('section', { class: 'panel' });
  app.append(
    el('header', { class: 'topbar' },
      el('h1', {}, 'Menus'),
      el('button', { class: 'link', type: 'button', onclick: toggleTheme }, themeLabel()),
    ),
    start, progressPanel, outcome, libraryPanel,
  );

  const progress = createProgress(progressPanel);
  const startUi = renderStart(start, {
    onRun: (value) => run(value),
    onManual: () => openManual(),
    onStop: () => state.controller?.abort(),
    onFile: (file) => openPdf(file),
  });
  startUi.focus();

  renderLibrary(libraryPanel, {
    library: state.library,
    onOpen: (id) => openMenu(id),
    onDelete: (id) => {
      const menu = state.library.menus.find((item) => item.id === id);
      if (!menu || !window.confirm(`Delete “${menu.name}”?`)) return;
      save(deleteMenu(storage, id));
      renderHome();
    },
    onExport: () => download(),
    onImport: (file) => importFile(file),
    filters: state.filters.library,
    onFilters: (next) => { state.filters.library = next; },
  });

  async function run(value) {
    if (state.running) return;
    state.running = true;
    state.controller = new AbortController();
    startUi.setRunning(true);
    progressPanel.hidden = false;
    outcome.hidden = true;
    progress.reset();

    const result = await runFlow({
      inputUrl: value,
      storage,
      signal: state.controller.signal,
      onEvent: (event) => {
        if (event.type === 'attempt-start') progress.start(event.route);
        else if (event.type === 'attempt-ok') progress.ok(event);
        else if (event.type === 'attempt-fail') progress.fail(event);
        else if (event.type === 'not-tried') progress.notTried(event.route);
      },
    });

    state.running = false;
    startUi.setRunning(false);
    if (result.status === 'ok') {
      progress.note('Menu found. Check it, then save.');
      showPreview(result.menu);
      return;
    }
    progress.note('Nothing was saved.');
    outcome.hidden = false;
    outcome.replaceChildren(
      el('h2', {}, 'No menu this time'),
      el('p', {}, failureText(result)),
      el('div', { class: 'actions' },
        el('button', { class: 'secondary', type: 'button', onclick: () => openManual() }, 'Type it in'),
        el('button', { class: 'link', type: 'button', onclick: () => outcome.hidden = true }, 'Try another address'),
      ),
    );
  }

  function showPreview(menu) {
    outcome.hidden = false;
    progressPanel.hidden = true;
    renderPreview(outcome, {
      menu,
      onCancel: () => { state.refreshTargetId = null; outcome.hidden = true; renderHome(); },
      onSave: (edited) => {
        const refreshId = state.refreshTargetId;
        try {
          save(refreshId ? updateMenu(storage, refreshId, edited) : addMenu(storage, edited));
        } catch (err) {
          toast(err instanceof QuotaError ? err.message : 'That could not be saved.', 'bad');
          return;
        }
        state.refreshTargetId = null;
        toast(refreshId ? 'Refreshed.' : 'Saved.');
        renderHome();
      },
    });
  }

  async function openPdf(file) {
    outcome.hidden = false;
    try {
      const pdf = await readPdfFile(file);
      if (pdf.error) return toast('That file isn’t a PDF.', 'bad');
      if (pdf.textChars < 50) {
        if (pdf.firstPageHasImage) return renderPicture(outcome, { doc: pdf.doc, onTypeIn: () => openManual() });
        return toast('That PDF has no text in it.', 'bad');
      }
      const { menu, stats, currency } = parsePdfItems(pdf.items);
      const verdict = gateMenu(menu, { stats });
      if (!verdict.ok) return toast(verdict.message || 'That PDF didn’t have enough priced dishes to save.', 'bad');
      showPreview(makeMenu({
        name: file.name.replace(/\.pdf$/i, ''),
        route: 'pdf',
        confidence: {
          kind: 'pdf',
          dishCount: verdict.stats.priced,
          pricedCount: verdict.stats.priced,
          note: `${verdict.stats.priced} priced dishes · PDF${currency?.code ? ` · ${currency.code}` : ''}`,
        },
        sections: menu.sections,
      }));
    } catch {
      toast('That PDF could not be read.', 'bad');
    }
  }

  function openManual() {
    const draft = makeMenu({
      name: 'New menu',
      route: 'manual',
      sections: [{ name: 'Menu', dishes: [{ name: '', price: null }] }],
    });
    showPreview(draft);
  }

  function importFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = importLibrary(state.library, String(reader.result));
      if (result.error) return toast(result.error, 'bad');
      // Persist before adopting, or a full browser shows menus that vanish on reload.
      try {
        storage.setItem('mango-menu-library-v1', JSON.stringify(result.library));
      } catch {
        return toast('Imported, but the browser had no room to keep it.', 'bad');
      }
      save(result.library);
      toast(`Imported ${result.added} menu${result.added === 1 ? '' : 's'}${result.replaced ? `, replaced ${result.replaced}` : ''}.`);
      renderHome();
    };
    reader.readAsText(file);
  }

  // Let the detail view start the same progress-tracked run (with Stop).
  state.start = run;
}

function download() {
  const blob = new Blob([exportLibrary(state.library)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: 'menus.json' });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function openMenu(id) {
  const menu = state.library.menus.find((item) => item.id === id);
  if (!menu) return;
  clear(app);
  app.append(el('header', { class: 'topbar' }, el('h1', {}, 'Menus'), el('button', { class: 'link', type: 'button', onclick: toggleTheme }, themeLabel())));
  const panel = el('section', { class: 'panel' });
  app.append(panel);
  renderMenu(panel, {
    menu,
    onBack: () => renderHome(),
    onDelete: () => {
      if (!window.confirm(`Delete “${menu.name}”?`)) return;
      save(deleteMenu(storage, id));
      renderHome();
    },
    onEdit: () => {
      renderPreview(panel, {
        menu,
        heading: 'Edit menu',
        onCancel: () => openMenu(id),
        onSave: (edited) => { save(updateMenu(storage, id, edited)); toast('Saved.'); openMenu(id); },
      });
    },
    filters: state.filters.menus[id] || null,
    onFilters: (next) => { state.filters.menus[id] = next; },
    onRefresh: () => {
      if (!menu.sourceUrl || state.running) return;
      // Same run as a paste, so route progress and Stop work here too; the
      // preview then replaces this menu instead of adding a second copy.
      state.refreshTargetId = id;
      renderHome();
      state.start?.(menu.sourceUrl);
    },
  });
}

function themeLabel() {
  return document.documentElement.dataset.theme === 'dark' ? 'Light' : 'Dark';
}

function toggleTheme() {
  const root = document.documentElement;
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  root.dataset.theme = next;
  try { storage.setItem('mango-theme', next); } catch { /* ignore */ }
  document.querySelectorAll('.topbar .link').forEach((node) => { node.textContent = themeLabel(); });
}

function initTheme() {
  let saved = null;
  try { saved = storage.getItem('mango-theme'); } catch { /* ignore */ }
  if (saved) document.documentElement.dataset.theme = saved;
}

function setupOfflineBanner() {
  const banner = document.getElementById('offline-banner');
  const sync = () => { if (banner) banner.hidden = navigator.onLine; };
  window.addEventListener('online', sync);
  window.addEventListener('offline', sync);
  sync();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // An installable page is a bonus; never let registration break the app.
    });
  });
}

initTheme();
setupOfflineBanner();
registerServiceWorker();
renderHome();
