import { el } from './dom.js';
import { drawFirstPage } from '../pdf/read.js';

export async function renderPicture(root, { doc, onTypeIn }) {
  const canvas = el('canvas', { class: 'pdf-page', 'aria-label': 'First page of the menu' });
  root.replaceChildren(
    el('h2', {}, 'This menu is a picture'),
    el('p', {}, 'There’s no text in it to read, so nothing can be saved from it automatically.'),
    canvas,
    el('div', { class: 'actions' },
      el('button', { class: 'secondary', type: 'button', onclick: () => onTypeIn() }, 'Type it in'),
    ),
  );
  try {
    await drawFirstPage(doc, canvas);
  } catch {
    canvas.remove();
    root.append(el('p', { class: 'muted' }, 'The page could not be drawn here.'));
  }
}
