import { el } from './dom.js';

const ROUTE_NAMES = {
  direct: 'direct',
  'reader-html': 'reader (full page)',
  'reader-markdown': 'reader (text)',
};

function size(bytes) {
  if (!bytes) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function createProgress(root) {
  const list = el('ol', { class: 'progress-list', 'aria-live': 'polite' });
  const note = el('p', { class: 'progress-note' });
  root.append(list, note);

  const line = (text, kind) => {
    const item = el('li', { class: `progress-line ${kind || ''}` }, text);
    list.append(item);
    return item;
  };

  return {
    reset() {
      list.replaceChildren();
      note.textContent = '';
    },
    start(route) {
      line(`${ROUTE_NAMES[route] || route} · trying`, 'pending');
    },
    ok({ route, ms, bytes }) {
      line(`${ROUTE_NAMES[route] || route} · ${size(bytes)} · ${(ms / 1000).toFixed(1)}s`, 'ok');
    },
    fail({ route, ms, note: reason }) {
      line(`${ROUTE_NAMES[route] || route} · ${(ms / 1000).toFixed(1)}s · ${reason}`, 'bad');
    },
    notTried(route) {
      line(`${ROUTE_NAMES[route] || route} · not tried (out of time)`, 'muted');
    },
    note(text) {
      note.textContent = text;
    },
  };
}
