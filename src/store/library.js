import { emptyLibrary, normalizeMenu, validateLibrary, LIBRARY_KEY } from './schema.js';
import { SAMPLE_MENUS } from './samples.js';

export class QuotaError extends Error {
  constructor() {
    super('There is no room left in this browser’s storage.');
    this.name = 'QuotaError';
    this.reason = 'quota';
  }
}

export function loadLibrary(storage) {
  try {
    const raw = storage.getItem(LIBRARY_KEY);
    if (!raw) return emptyLibrary();
    const parsed = JSON.parse(raw);
    if (!validateLibrary(parsed).ok) return emptyLibrary();
    return { ...parsed, menus: parsed.menus.map(normalizeMenu) };
  } catch {
    return emptyLibrary();
  }
}

export function saveLibrary(storage, library) {
  try {
    storage.setItem(LIBRARY_KEY, JSON.stringify(library));
  } catch (err) {
    if (err && (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014)) throw new QuotaError();
    throw err;
  }
}

export function addMenu(storage, menu) {
  const library = loadLibrary(storage);
  library.menus.unshift(normalizeMenu(menu));
  saveLibrary(storage, library);
  return library;
}

export function updateMenu(storage, id, patch) {
  const library = loadLibrary(storage);
  const index = library.menus.findIndex((menu) => menu.id === id);
  if (index >= 0) library.menus[index] = normalizeMenu({ ...library.menus[index], ...patch });
  saveLibrary(storage, library);
  return library;
}

export function deleteMenu(storage, id) {
  const library = loadLibrary(storage);
  library.menus = library.menus.filter((menu) => menu.id !== id);
  saveLibrary(storage, library);
  return library;
}

export function seedSamples(storage) {
  const library = loadLibrary(storage);
  if (library.seeded || library.menus.length) return library;
  const seeded = {
    ...library,
    seeded: true,
    menus: SAMPLE_MENUS.map((menu) => normalizeMenu({ ...menu, sample: true })),
  };
  saveLibrary(storage, seeded);
  return seeded;
}
