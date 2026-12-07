import { el } from './dom.js';

export function renderPreview(root, { menu, onSave, onCancel, heading = 'Check the menu' }) {
  const rows = [];

  const dishRow = (section, dish) => {
    const name = el('input', { class: 'dish-name', value: dish.name, 'aria-label': 'Dish name' });
    const price = el('input', { class: 'dish-price', value: dish.price ?? '', inputmode: 'decimal', 'aria-label': 'Price' });
    const description = el('input', { class: 'dish-description', value: dish.description ?? '', 'aria-label': 'Description' });
    const row = el('li', { class: 'dish-row' },
      el('div', { class: 'dish-main' }, name, price),
      description,
      el('button', {
        class: 'link danger', type: 'button',
        onclick: () => { row.remove(); sync(); },
      }, 'Remove'),
    );
    rows.push({ section, dish, name, price, description, row });
    return row;
  };

  const sectionBlock = (section) => {
    const name = el('input', { class: 'section-name', value: section.name, 'aria-label': 'Section name' });
    const list = el('ul', { class: 'dish-list' }, section.dishes.map((dish) => dishRow(section, dish)));
    const add = el('button', {
      class: 'link', type: 'button',
      onclick: () => {
        const blank = { id: crypto.randomUUID(), name: '', description: null, price: '', currency: '', priceNote: null, setMenu: false, perPerson: false };
        const row = dishRow(section, blank);
        list.append(row);
        row.querySelector('.dish-name')?.focus();
      },
    }, '+ Add dish');
    const block = el('section', { class: 'preview-section' }, name, list, add);
    return { block, name, list };
  };

  // Parsed menus hide empty sections; a menu being typed in must show them,
  // otherwise there is nothing to type into.
  const sources = menu.sections.filter((section) => section.dishes.length || menu.route === 'manual');
  if (!sources.length) sources.push({ id: crypto.randomUUID(), name: 'Menu', sourceFile: null, dishes: [] });
  const blocks = sources.map(sectionBlock);
  const sectionList = el('div', { class: 'section-list' }, blocks.map((b) => b.block));
  const addSection = el('button', {
    class: 'link', type: 'button',
    onclick: () => {
      const blank = { id: crypto.randomUUID(), name: 'New section', sourceFile: null, dishes: [] };
      sources.push(blank);
      const made = sectionBlock(blank);
      blocks.push(made);
      sectionList.append(made.block);
    },
  }, '+ Add section');
  const save = el('button', { class: 'primary', type: 'button', onclick: () => onSave(getMenu()) }, 'Save to library');
  const cancel = el('button', { class: 'secondary', type: 'button', onclick: () => onCancel() }, 'Cancel');

  const meta = el('p', { class: 'muted small' },
    `${menu.confidence?.note || ''}${menu.sourceUrl ? ` · ${menu.sourceUrl}` : ''}`);

  function sync() {
    save.disabled = getMenu().sections.every((s) => s.dishes.every((d) => !d.name.trim()));
  }

  function getMenu() {
    const sections = blocks.map(({ block, name, list }, index) => {
      const original = sources[index] || { id: crypto.randomUUID() };
      const dishes = [...list.querySelectorAll('.dish-row')].map((row) => {
        const match = rows.find((r) => r.row === row);
        const nameValue = row.querySelector('.dish-name').value.trim();
        const priceValue = row.querySelector('.dish-price').value.trim().replace(/^[£$€]/, '');
        return {
          id: match?.dish.id || crypto.randomUUID(),
          name: nameValue,
          description: row.querySelector('.dish-description').value.trim() || null,
          price: priceValue || null,
          currency: match ? match.dish.currency ?? '' : '',
          priceNote: match?.dish.priceNote ?? null,
          setMenu: Boolean(match?.dish.setMenu),
          perPerson: Boolean(match?.dish.perPerson),
        };
      }).filter((dish) => dish.name);
      return { id: original.id, name: name.value.trim() || original.name || 'Menu', sourceFile: original.sourceFile ?? null, dishes };
    }).filter((section) => section.dishes.length);
    return { ...menu, sections };
  }

  root.replaceChildren(
    el('h2', {}, heading),
    meta,
    sectionList,
    addSection,
    el('div', { class: 'actions' }, save, cancel),
  );
  sync();
  // Typing has to re-enable Save; the button state was only computed at render.
  root.oninput = sync;
  root.onchange = sync;
  return { getMenu };
}
