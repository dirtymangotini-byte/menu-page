import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readPdfDocument } from '../src/pdf/read.js';
import { parsePdfItems } from '../src/parse/pdftext.js';

const CASES = [
  'SADinnerMenu2026-June',
  'CoyoteGrilleWhiskeyDen_DinnerMenu_June2026_FINAL',
  'Lookout-Dinner-Menu-4.26',
];

function fixtureItems(name) {
  const file = new URL(`./fixtures/pdf/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(file, 'utf8')).map((item) => ({
    str: item.s,
    transform: [1, 0, 0, 1, item.x, item.y],
    width: item.w,
    height: item.h,
  }));
}

async function browserItems(name) {
  const file = new URL(`./fixtures/pdf/${name}.pdf`, import.meta.url);
  const data = new Uint8Array(readFileSync(file));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: false, isEvalSupported: false }).promise;
  try {
    return await readPdfDocument(doc);
  } finally {
    if (typeof doc.destroy === 'function') await doc.destroy();
    else if (typeof doc.cleanup === 'function') await doc.cleanup();
  }
}

const shape = (menu) => menu.sections.flatMap((section) => section.dishes.map((dish) => ({
  section: section.name,
  name: dish.name,
  price: dish.price,
  currency: dish.currency,
  description: dish.description,
})));

for (const name of CASES) {
  test(`${name}: the browser path and the fixture harness agree dish for dish`, async () => {
    const browser = await browserItems(name);
    const fromBrowser = parsePdfItems(browser.items);
    const fromFixture = parsePdfItems(fixtureItems(name));

    assert.deepEqual(shape(fromBrowser.menu), shape(fromFixture.menu));
    assert.equal(fromBrowser.stats.priced, fromFixture.stats.priced);
    assert.equal(fromBrowser.stats.candidates, fromFixture.stats.candidates);
  });
}

test("Kirbys: letter-spaced fragments are rejoined, and the footer is not a description", async () => {
  const browser = await browserItems('SADinnerMenu2026-June');
  const { menu, stats } = parsePdfItems(browser.items);
  const dishes = menu.sections.flatMap((section) => section.dishes);
  const names = dishes.map((dish) => dish.name);

  assert.equal(dishes.length, 49);
  assert.equal(stats.priced, 47);
  assert.ok(names.includes('Jumbo Shrimp Cocktail'));
  assert.ok(names.includes('Snow Crab Claws'));
  assert.ok(!names.some((dishName) => /Sh rimp|S now|C law/.test(dishName)));

  const bacon = dishes.find((dish) => dish.name === 'Bacon Brussels Sprouts');
  assert.equal(bacon?.description ?? null, null);
  assert.ok(!dishes.some((dish) => /gluten free|undercooked|foodborne/i.test(dish.description || '')));
});
