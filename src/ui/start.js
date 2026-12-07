import { el } from './dom.js';

export function renderStart(root, { onRun, onManual, onStop, onFile }) {
  const input = el('input', {
    class: 'url', type: 'url', inputmode: 'url', name: 'url',
    placeholder: 'Restaurant website', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    'aria-label': 'Restaurant website',
  });
  const submit = el('button', { class: 'primary', type: 'submit' }, 'Get the menu');
  const manual = el('button', { class: 'secondary', type: 'button', onclick: () => onManual() }, 'Type it in');
  const file = el('input', {
    type: 'file', accept: 'application/pdf', hidden: true,
    onchange: (event) => { const picked = event.target.files?.[0]; if (picked) onFile(picked); event.target.value = ''; },
  });
  const fileLabel = el('label', { class: 'link file-link' }, 'Read a PDF file', file);
  const form = el('form', { class: 'start-form', onsubmit: (event) => { event.preventDefault(); onRun(input.value, { stop: stop }); } }, input, submit);
  const stop = el('button', { class: 'stop', type: 'button', hidden: true, onclick: () => onStop() }, 'Stop');

  root.replaceChildren(
    el('p', { class: 'lede' }, 'Paste a restaurant’s website and it will read the menu.'),
    form,
    el('div', { class: 'actions' }, manual, fileLabel, stop),
  );

  return {
    setRunning(running) {
      input.disabled = running;
      submit.disabled = running;
      submit.textContent = running ? 'Reading…' : 'Get the menu';
      stop.hidden = !running;
    },
    focus() { input.focus(); },
    clear() { input.value = ''; },
  };
}
