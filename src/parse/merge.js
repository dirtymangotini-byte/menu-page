import { emptyMenu } from './text.js';

export function mergeMenus(parts, name) {
  const merged = emptyMenu(name || 'Menu');
  for (const part of parts || []) {
    for (const section of part?.menu?.sections || []) {
      merged.sections.push({
        id: crypto.randomUUID(),
        name: section.name || 'Menu',
        sourceFile: part.sourceFile ?? null,
        dishes: (section.dishes || []).map((dish) => ({ ...dish, id: crypto.randomUUID() })),
      });
    }
  }
  return merged;
}
