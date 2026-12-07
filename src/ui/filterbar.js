import { el } from './dom.js';
import { DIETARY, EMPTY_FILTERS, isFiltering } from '../store/filters.js';

export const PRICE_STEPS = [5, 10, 15, 20, 30, 50, 100];

const SYMBOLS = { GBP: '£', EUR: '€', USD: '$', AUD: 'A$', CAD: 'C$', NZD: 'NZ$' };
const symbolOf = (currency) => (currency ? SYMBOLS[currency] || currency : '');

/**
 * Search and filters for one menu or the whole library. The bar owns no data:
 * it tells the caller the new filter values, and the caller redraws.
 */
export function renderFilterBar(root, {
  sections = [],
  currency = '',
  filters = EMPTY_FILTERS,
  searchPlaceholder = 'Search dishes',
  onChange = () => {},
} = {}) {
  const state = { ...EMPTY_FILTERS, ...filters };
  const symbol = symbolOf(currency);

  const search = el('input', {
    class: 'search', type: 'search', value: state.query || '',
    placeholder: searchPlaceholder, 'aria-label': searchPlaceholder,
  });

  const priceSelect = el('select', { class: 'filter-select', 'aria-label': 'Price up to' });
  priceSelect.append(el('option', { value: '' }, 'Any price'));
  for (const step of PRICE_STEPS) {
    priceSelect.append(el('option', { value: String(step) }, `Up to ${symbol}${step}`));
  }

  const sectionSelect = el('select', { class: 'filter-select', 'aria-label': 'Section' });
  sectionSelect.append(el('option', { value: '' }, 'All sections'));
  for (const name of sections) sectionSelect.append(el('option', { value: name }, name));

  const dietSelect = el('select', { class: 'filter-select', 'aria-label': 'Dietary mention' });
  dietSelect.append(el('option', { value: '' }, 'Any dietary mention'));
  for (const entry of DIETARY) dietSelect.append(el('option', { value: entry.id }, entry.label));

  const clear = el('button', { class: 'link filter-clear', type: 'button' }, 'Clear filters');
  const status = el('p', { class: 'filter-status small muted' });

  const writeSelects = () => {
    search.value = state.query || '';
    priceSelect.value = state.maxPrice == null || state.maxPrice === '' ? '' : String(state.maxPrice);
    sectionSelect.value = state.section || '';
    dietSelect.value = state.diet || '';
    clear.hidden = !isFiltering(state);
  };

  const update = () => {
    state.query = search.value;
    state.maxPrice = priceSelect.value === '' ? null : Number(priceSelect.value);
    state.section = sectionSelect.value;
    state.diet = dietSelect.value;
    writeSelects();
    onChange({ ...state });
  };

  search.addEventListener('input', update);
  priceSelect.addEventListener('change', update);
  sectionSelect.addEventListener('change', update);
  dietSelect.addEventListener('change', update);
  clear.addEventListener('click', () => {
    Object.assign(state, EMPTY_FILTERS);
    writeSelects();
    onChange({ ...state });
    search.focus();
  });

  root.replaceChildren(
    search,
    el('div', { class: 'filter-selects' },
      el('label', { class: 'filter-field' }, el('span', {}, 'Price'), priceSelect),
      el('label', { class: 'filter-field' }, el('span', {}, 'Section'), sectionSelect),
      el('label', { class: 'filter-field' }, el('span', {}, 'Dietary'), dietSelect),
      clear,
    ),
    status,
  );
  writeSelects();

  return {
    getFilters: () => ({ ...state }),
    setStatus(text) { status.textContent = text || ''; },
  };
}
