export function fold(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

export function searchMenus(library, query) {
  const needle = fold(query).trim();
  if (!needle) return [];
  const results = [];
  for (const menu of library?.menus || []) {
    for (const section of menu.sections || []) {
      for (const dish of section.dishes || []) {
        const haystack = fold(`${dish.name} ${dish.description || ''}`);
        if (haystack.includes(needle)) {
          results.push({ menuId: menu.id, menuName: menu.name, sectionName: section.name, dish });
        }
      }
    }
  }
  return results;
}
