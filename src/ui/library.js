import { el } from './dom.js';
import { renderFilterBar } from './filterbar.js';
import {
  EMPTY_FILTERS, dishCount, filterLibrary, filterMenu, isFiltering,
  priceRange, sectionNames,
} from '../store/filters.js';

// A menu can be in pounds, euros or dollars; printing £ over a $ price is wrong.
const SYMBOLS = { '£': '£', GBP: '£', '€': '€', EUR: '€', $: '$', USD: '$', 'A$': 'A$', AUD: 'A$', 'C$': 'C$', CAD: 'C$', 'NZ$': 'NZ$', NZD: 'NZ$' };
const symbolOf = (currency) => (currency ? SYMBOLS[currency] || currency : '');

function when(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const amount = (value) => `${value.toFixed(2)}`;
const money = (value, symbol) => `${symbol}${amount(value)}`;

function rangeText(range) {
  if (!range) return '';
  const symbol = symbolOf(range.currency);
  if (range.min === range.max) return money(range.min, symbol);
  return `${money(range.min, symbol)}–${money(range.max, symbol)}`;
}

function metaText(menu) {
  const parts = [`${dishCount(menu)} dishes`];
  const range = priceRange(menu);
  if (range) parts.push(rangeText(range));
  parts.push(menu.sourceUrl ? `Last refreshed ${when(menu.fetchedAt)}` : `Added ${when(menu.fetchedAt)}`);
  return parts.join(' · ');
}

export function renderLibrary(root, {
  library, onOpen, onDelete, onExport, onImport,
  filters: initialFilters = null, onFilters = () => {},
}) {
  const filters = { ...EMPTY_FILTERS, ...(initialFilters || {}) };
  const results = el('ul', { class: 'search-results', hidden: true });
  const list = el('ul', { class: 'menu-list' });
  const filterHost = el('div', { class: 'filter-panel' });

  const currencies = new Set(
    library.menus.flatMap((menu) => menu.sections.flatMap((section) => section.dishes))
      .map((dish) => String(dish.currency || '')),
  );
  const currency = currencies.size === 1 ? [...currencies][0] : '';

  let bar = null;
  const draw = () => {
    const active = isFiltering(filters);
    const result = active ? filterLibrary(library, filters) : null;

    if (active) {
      const hits = result.hits.slice(0, 30);
      results.hidden = false;
      results.replaceChildren(...hits.map((hit) =>
        el('li', {},
          el('span', { class: 'hit-dish' }, hit.dish.name),
          el('span', { class: 'hit-where' },
            `${hit.menuName} · ${hit.sectionName}${hit.dish.price ? ` · ${symbolOf(hit.dish.currency)}${hit.dish.price}` : ''}`))));
      if (!hits.length) results.append(el('li', { class: 'empty' }, 'No dish matches that.'));
    } else {
      results.hidden = true;
      results.replaceChildren();
    }

    const entries = active
      ? result.menus
      : library.menus.map((menu) => ({ menu, count: dishCount(menu), total: dishCount(menu) }));
    list.replaceChildren();
    if (!entries.length) {
      list.append(el('li', { class: 'empty' },
        library.menus.length ? 'No menu has dishes matching those filters.' : 'No menus yet. Paste a website above.'));
    }
    for (const { menu, count, total } of entries) {
      const button = el('button', { class: 'menu-card', type: 'button', onclick: () => onOpen(menu.id) },
        el('span', { class: 'menu-name' }, menu.name),
        el('span', { class: 'menu-meta' },
          active
            ? `${count} of ${total} dishes match`
            : `${dishCount(menu)} dishes · ${when(menu.fetchedAt)}${menu.sample ? ' · Sample' : ''}`),
        el('span', { class: 'menu-confidence' }, menu.confidence?.note || ''),
      );
      const remove = el('button', {
        class: 'link danger', type: 'button', 'aria-label': `Delete ${menu.name}`,
        onclick: (event) => { event.stopPropagation(); onDelete(menu.id); },
      }, 'Delete');
      list.append(el('li', { class: 'menu-item' }, button, remove));
    }

    bar?.setStatus(active ? `${result.count} of ${result.total} dishes match` : '');
  };

  bar = renderFilterBar(filterHost, {
    sections: sectionNames(library.menus),
    currency,
    filters,
    searchPlaceholder: 'Search dishes',
    onChange: (next) => {
      Object.assign(filters, next);
      onFilters(next);
      draw();
    },
  });

  const exportLink = el('a', { class: 'link', href: '#', onclick: (event) => { event.preventDefault(); onExport(); } }, 'Export all');
  const file = el('input', { type: 'file', accept: 'application/json', hidden: true, onchange: (event) => onImport(event.target.files[0]) });
  const importLabel = el('label', { class: 'link' }, 'Import', file);

  root.replaceChildren(
    el('div', { class: 'library-head' },
      el('h2', {}, 'Your menus'),
      el('div', { class: 'library-tools' }, exportLink, importLabel),
    ),
    filterHost,
    results,
    list,
  );
  draw();
  return { refresh: (next) => { Object.assign(library, next); draw(); }, draw };
}

export function renderMenu(root, {
  menu, onBack, onEdit, onRefresh, onDelete,
  filters: initialFilters = null, onFilters = () => {},
}) {
  const filters = { ...EMPTY_FILTERS, ...(initialFilters || {}) };
  const filterHost = el('div', { class: 'filter-panel' });
  const body = el('div', { class: 'menu-body' });
  const range = priceRange(menu);
  const total = dishCount(menu);

  const bar = renderFilterBar(filterHost, {
    sections: menu.sections.map((section) => section.name),
    currency: range?.currency || '',
    filters,
    searchPlaceholder: 'Search this menu',
    onChange: (next) => {
      Object.assign(filters, next);
      onFilters(next);
      draw();
    },
  });

  const sectionList = (sections, filtering) => {
    if (!sections.length) {
      return [el('p', { class: 'empty' }, filtering ? 'No dishes match these filters.' : 'This menu has no dishes.')];
    }
    return sections.map((section) => {
      const original = menu.sections.find((item) => item.id === section.id);
      const sectionTotal = original ? original.dishes.length : section.dishes.length;
      const countLabel = filtering ? `${section.dishes.length} of ${sectionTotal}` : String(sectionTotal);
      return el('section', { class: 'menu-section' },
        el('h3', {},
          el('span', {}, section.name),
          el('span', { class: 'section-count' }, countLabel)),
        el('ul', { class: 'dish-list' }, section.dishes.map((dish) =>
          el('li', { class: 'dish' },
            el('span', { class: 'dish-line' },
              el('span', { class: 'dish-name' }, dish.name),
              el('span', { class: 'dots' }),
              el('span', { class: 'dish-price' }, dish.price ? `${dish.currency ?? ''}${dish.price}` : '—'),
            ),
            dish.description ? el('span', { class: 'dish-description' }, dish.description) : null,
            dish.priceNote ? el('span', { class: 'dish-note' }, dish.priceNote) : null,
          ))));
    });
  };

  const draw = () => {
    const filtering = isFiltering(filters);
    const result = filtering ? filterMenu(menu, filters) : { sections: menu.sections, count: total, total };
    body.replaceChildren(...sectionList(result.sections, filtering));
    bar.setStatus(filtering ? `${result.count} of ${result.total} dishes match` : '');
  };

  root.replaceChildren(
    el('div', { class: 'menu-top' },
      el('button', { class: 'link', type: 'button', onclick: () => onBack() }, '← All menus'),
      el('h2', {}, menu.name),
      el('p', { class: 'menu-summary small' }, metaText(menu)),
      menu.sourceUrl
        ? el('p', { class: 'menu-source small' },
          el('a', { href: menu.sourceUrl, target: '_blank', rel: 'noreferrer noopener' }, 'View source'))
        : null,
    ),
    filterHost,
    body,
    el('div', { class: 'actions' },
      el('button', { class: 'secondary', type: 'button', onclick: () => onEdit() }, 'Edit'),
      menu.sourceUrl ? el('button', { class: 'secondary', type: 'button', onclick: () => onRefresh() }, 'Refresh from source') : null,
      el('button', { class: 'link danger', type: 'button', onclick: () => onDelete() }, 'Delete'),
    ),
  );
  draw();
}
