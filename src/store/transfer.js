import { normalizeMenu, validateLibrary } from './schema.js';

const BAD_FILE = 'That file is not a menu library.';

export function exportLibrary(library) {
  return JSON.stringify(library, null, 2);
}

export function importLibrary(library, json) {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { library, added: 0, replaced: 0, error: BAD_FILE };
  }

  const verdict = validateLibrary(parsed);
  if (!verdict.ok) {
    if (parsed && typeof parsed.version === 'number' && parsed.version !== 1) {
      return {
        library,
        added: 0,
        replaced: 0,
        error: `Refusing import: version ${parsed.version} is newer than this copy understands.`,
      };
    }
    return { library, added: 0, replaced: 0, error: BAD_FILE };
  }

  const menus = [...library.menus];
  let added = 0;
  let replaced = 0;

  for (const incoming of parsed.menus.map(normalizeMenu)) {
    const index = menus.findIndex((menu) => menu.id === incoming.id);
    if (index < 0) {
      menus.push(incoming);
      added += 1;
      continue;
    }
    const existingTime = Date.parse(menus[index].fetchedAt) || 0;
    const incomingTime = Date.parse(incoming.fetchedAt) || 0;
    if (incomingTime > existingTime) {
      menus[index] = incoming;
      replaced += 1;
    }
  }

  return {
    library: { ...library, seeded: library.seeded || parsed.seeded === true, menus },
    added,
    replaced,
    error: null,
  };
}
