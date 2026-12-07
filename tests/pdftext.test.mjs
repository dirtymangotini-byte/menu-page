import test from 'node:test';
import assert from 'node:assert/strict';
import { linesFromItems, parsePdfItems } from '../src/parse/pdftext.js';

const at = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y] });

test('items on the same baseline join into one line, sorted by x', () => {
  const lines = linesFromItems([at('Chips', 200, 500), at('Halloumi fries', 30, 500), at('£8.50', 30, 480)]);
  assert.deepEqual(lines, ['Halloumi fries Chips', '£8.50']);
});

test('a two-column menu keeps columns on the same line', () => {
  const lines = linesFromItems([at('Soup', 30, 700), at('£6.50', 150, 700)]);
  assert.deepEqual(lines, ['Soup £6.50']);
});

test('pdf items become a menu with prices', () => {
  const { menu } = parsePdfItems([at('STARTERS', 30, 760), at('Soup of the day £6.50', 30, 740)]);
  assert.equal(menu.sections[0].name, 'STARTERS');
  assert.equal(menu.sections[0].dishes[0].price, '6.50');
});

const cell = (str, x, y, width = 0, height = 12) => ({ str, transform: [1, 0, 0, 1, x, y], width, height });

test('letter-spaced fragments inside one word are rejoined by geometry', () => {
  const { menu } = parsePdfItems([
    cell('CHILLED', 30, 800, 100, 18),
    cell('S', 30, 760, 6),
    cell('now Crab C', 36, 760, 60),
    cell('law', 96, 760, 18),
    cell('s | $28', 114, 760, 40),
  ]);
  const dish = menu.sections[0].dishes[0];
  assert.equal(dish.name, 'Snow Crab Claws');
  assert.equal(dish.price, '28.00');
});

test('a normal word gap is not glued together', () => {
  const { menu } = parsePdfItems([
    cell('CHILLED', 30, 800, 100, 18),
    cell('Jumbo', 30, 760, 33),
    cell('Shrimp Cocktail | $24', 65.4, 760, 110),
  ]);
  assert.equal(menu.sections[0].dishes[0].name, 'Jumbo Shrimp Cocktail');
});

test('a footer note is not a dish description, but a priced vegetarian dish survives', () => {
  const { menu } = parsePdfItems([
    cell('SIDES', 30, 800, 80, 18),
    cell('Vegetarian Feature | $29', 30, 760, 150),
    cell('Bacon Brussels Sprouts | $14', 30, 700, 150),
    cell('Gluten free & vegetarian menus available on request. Consuming raw or undercooked meats may increase your risk of foodborne illness.', 10, 20, 700, 9),
  ]);
  const dishes = menu.sections.flatMap((section) => section.dishes);
  const bacon = dishes.find((dish) => dish.name === 'Bacon Brussels Sprouts');
  assert.equal(bacon?.description ?? null, null);
  assert.ok(dishes.some((dish) => dish.name === 'Vegetarian Feature'));
});
