# Wild menu test, round 2 — 6 December 2026

Second run of the same corpus as [round 1](wild-menu-test-2026-12-06.md), after the
correctness pass. The rule for this round: **a menu is saved only if the dish names,
prices and sections are the ones printed on the page; otherwise the app refuses and says
why.** Round 1 saved six wrong menus out of seven. Round 2 saves five menus, and none of
them is the kind of garbage round 1 produced — the wrong ones now refuse.

## Headline numbers

| Outcome | HTML pages (26) | PDFs (11) |
|---|---|---|
| Sensible menu | 2 (Dishoom, Zizzi) | 3 (Coyote, Lookout, Kirbys) |
| Saved but wrong | **0** | **0** |
| Refused with a reason | 24 | 8 |

Round 1: 1 sensible and 1 wrong HTML page; 0 sensible and 5 wrong PDFs. Round 2: 2 sensible
and 0 wrong HTML pages; 3 sensible and 0 wrong PDFs. The three menu PDFs that were fetched
by URL (Huntress, Basilico, La Stüa) were run from the same downloaded files and all refuse.

The cost of that honesty is coverage: 24 of 26 HTML pages still refuse, almost all because
the reader returns a JavaScript shell with no prices in it. That is the next problem, and it
is a fetching problem, not a parsing one.

## Method

- **HTML** was run through the app's own `runFlow` in Node against the live pages. Pages
  the browser cannot read were re-run with `direct` blocked with a `TypeError`, as round 1
  did; Dishoom parsed through `reader-html` on its normal run. Zizzi did not: the
  successful 313-dish run was a direct Node fetch of `https://www.zizzi.co.uk/menus`
  (about 1.9 MB), not the reader. The reader returns a JavaScript shell for Zizzi, and
  the browser path refuses it. Responses were cached after the first fetch.
- **PDFs** were run through `parsePdfItems` with the saved pdf.js item fixtures in
  `tests/fixtures/pdf/`, the same 11 files round 1 used.
- **Retries** are covered by a unit test (429 then 200 on the same route) rather than by
  hoping a live site rate-limits us again.
- I did not re-upload a PDF in the browser this round; the parser tests and the fixture run
  use the same `readPdfFile` output shape. UI changes were limited to passing the refusal
  message through.

## HTML pages, before and after

| Site | Round 1 | Round 2 | Why |
|---|---|---|---|
| dishoom.com/menus/breakfast | Sensible (130 dishes) | **Sensible** (130 dishes) | Unchanged; still merges three linked menus, with duplicate sections. |
| zizzi.co.uk/menu | Failed to fetch (429) | **Sensible** (313 dishes, £) | Retried; the successful run was a direct Node fetch of `/menus` (about 1.9 MB), not the reader. The reader returns a JavaScript shell, so the browser path refuses. The parsed layout is real: `Venison Pepperoni £18.75`, `Truffle Carbonara £19.25`; the drinks list is long. |
| the-ivy.co.uk/menus/ | **Wrong**: 36 dishes all named "Info" | Refused: no prices | The allergen "Info" buttons can no longer become names, and the page itself now yields no priced dishes. |
| cecconis.co.uk/menus/ | Refused (prose) | Refused: price fragments (`Large available £70`) | Private-dining minimums are not dishes. |
| katzsdelicatessen.com | Refused (too few priced) | Refused: selling gift cards | New shop-page check; HTML entities in names are decoded too. |
| therealgreek.com/menu | Refused (gate) | Refused: price fragments (`Regular 7.50 / Large`) | Size lists are not dish names. |
| brindisa.com/menu, barrafina.co.uk/menu | Refused | Refused: mostly prose | Unchanged. |
| gallaghersnysteakhouse.com/menu, mildreds.co.uk/menu | Refused | Refused: fewer than three priced dishes | Unchanged. |
| nandos, wagamama, pizzaexpress, honestburgers, tortilla, leon, itsu, shoryuramen, shakeshack, sweetgreen, olivegarden, greeneking, pret, joespizzanyc, stjohnrestaurant, langersdeli | Failed to fetch (429/422) or no prices | Refused: no prices found | The retry and reader fallthrough now happen; the reader's copy of these pages still has no dish prices. |

## PDFs, before and after

| PDF | Round 1 | Round 2 | What changed |
|---|---|---|---|
| Manjits (12pp, AUD) | **Wrong**: banquet tiers glued into one name, AUD stored as £ | Refused: mostly prose | Positional columns plus a structural gate; currency is unknown rather than £. |
| Coyote Grille (1p) | **Wrong**: `$18 — $18.00`, `Entrées — $24.00`, `Herb Gremolata Chimichurri Sauce — $17.00` | **Sensible**: 41 dishes, USD | Per-page gutters, description absorption, price-on-its-own-line pairing. `Shrimp Cocktail $25`, `Braised Ribeye Steak Bites $25`, `Herb Gremolata…` is a description again. |
| Lookout (2pp, two columns) | **Wrong**: names like `Served with choice of tartar or cocktail sauce — $18.00` | **Sensible**: 25 dishes, USD | Columns are detected per page; description lines stay with their dish. `Bourbon Salmon $30`, `Shrimp Scampi $24`, `Herb Roasted Chicken $24`. |
| Kirbys (2pp) | **Wrong**: `Fried Pickles | $12 Soup of the Day | — $8.00` | **Sensible**: 47 priced dishes, USD | Name and price columns are paired by position; size-only rows take their cut heading (`PEPPER FILET 7 OZ. $56`). |
| 14 Prime (1p) | **Wrong**: `Hash Brown & Caviar $24 Caesar Salad $20 Wedge Salad — $26.00` | Refused: sections did not line up | `Filet Mignon | 8 oz` is cleaned, but a large unnamed section next to named ones is a structural warning, so it refuses. |
| Blue Seafood (4pp) | Refused for the wrong reason (2 dishes) | Refused: descriptions (`Bocherones (Anchovies) & Sun-dried Tomato Pesto…`) | Their dishes are parsed now; the gate judges the names and still refuses. |
| Palomino (9pp) | Refused (one dish) | Refused: descriptions | Still not safely readable; no partial menu is saved. |
| Basilico (2pp, AUD) | Refused (bare integers) | Refused: descriptions (`MARGHERITA – napoli sauce,`) | Bare prices in a detected column are accepted, but the split names are wrong, so it refuses. |
| Huntress (2pp) | Refused | Refused: descriptions (`RIBE YE C O R D O N B R U T ……`) | Letter-spaced leader rows are still not a menu. |
| H2O (2pp) | Refused | Refused: descriptions | Menu and drinks columns collide; refused. |
| La Stüa (2pp) | Refused (no prices) | Refused: fewer than three priced dishes, EUR detected | Correct: the menu states no prices. |

### What was fixed, in the order asked

1. **Name/price pairing.** `parsePdfItems` no longer joins a row into one line. Cells are
   grouped into visual rows, each page gets its own gutter detection (a vertical gap with
   few crossing cells, real text and real prices on both sides), and each column is read in
   order. A price on its own line attaches to the pending dish; a name line followed by
   description lines keeps the name; a description that carries the price keeps its dish;
   cells with a wide gap are separate entries; rows packing several `name $price | name
   $price` pairs are split. Prices inside add-on lists (`Chicken $10, Salmon $12, Shrimp
   $14`) are not used as the dish price.
2. **Interface labels.** `Info`, `Allergens`, `Order`, `Add`, `Book`, `Back`, `Menu`,
   `Vegan`, `GF` and the rest of the list are dropped wherever they appear, and a name or
   section that is only a label makes the gate refuse instead of saving. The Ivy's 36
   "Info" dishes are gone.
3. **Structural gate.** Refuses when names look like descriptions (including 4+ word
   fragments), contain prices, contain ` — ` or ` | ` merges, repeat a name or a leading
   word, are one or two letters; when a section is blank, a UI label, carries a price, or a
   large unnamed section sits next to named ones; and when the page is a shop (gift cards,
   merchandise). Every refusal is a sentence: "Dish names ran into each other (…), so
   nothing was saved."
4. **Currency.** Taken from an explicit code, an A$ / C$ / NZ$ / US$ prefix, the symbols
   actually used, or the site's country. A generic `.com` with no symbol no longer guesses
   USD, and nothing guesses GBP: unknown stays unknown and prints no symbol.
5. **Retries.** 422/429/503 retry on the same route with 800 ms then 1800 ms backoff,
   honouring `Retry-After` up to 4 s within the budget, then the job falls through to the
   next reader instead of giving up.

### Regression tests

`tests/wild-corpus.test.mjs` adds nine tests on the saved fixtures: the verdict for all 11
PDFs (only Coyote, Lookout and Kirbys may save), Coyote's description pairing, Lookout's
two-column pairing, Kirbys' merged rows and sizes, 14 Prime's refusal, the seven refusing
PDFs, Manjits/AUD currency, the Ivy "Info" fixture, and a 429 retry. `node --test
tests/*.test.mjs` → **74 passing, 0 failing**.

### What still fails

- **Coyote** saves two dessert names (`Baileys Chocolate Mousse`, `Carmel Flan`) under the
  "Burgers & Sandwiches" heading, and its `À La Carte` add-ons (`6oz Lobster $28`) land under
  "Desserts". Names and prices are right; the bottom-of-page section labels are not.
- **Lookout** drops `Sorbet Selection` because its price row is a list of add-on prices, and
  its section label is the joined `STEAKSANDCHOPS`.
- **Kirbys** still shows a few letters split by the PDF's glyph placement (`Jumbo Sh rimp
  C ocktail`, `S now Crab C law`); the gate does not catch that pattern, so they are saved.
- **24 HTML pages** still refuse. The reader's copy of those pages is a JavaScript shell
  with no prices; that needs a different fetching strategy (or a browser renderer), not a
  looser parser.
- Dishoom remains a merged multi-page menu with duplicate sections (unchanged from round 1).
