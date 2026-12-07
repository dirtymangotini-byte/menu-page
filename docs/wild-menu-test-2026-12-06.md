# Wild menu test — 6 December 2026

How well does the parser cope with real restaurant menus? This is the result of running
the app's own fetch → parse → gate pipeline against 26 live menu pages, 3 menu-PDF URLs and
11 downloaded menu PDFs, plus a browser check of one PDF upload. **Verdict: the honest refusals work
well; the parser saves a wrong menu far more often than a right one.**

Of the seven runs that produced a savable menu, one was clean (Dishoom). Six were wrong,
and five of those were PDFs whose dish names had been assembled from the wrong text.

---

## Method

- **HTML pages** were run through `runFlow` in Node with `fetchImpl` refusing the `direct`
  route with a `TypeError`, exactly as a browser is blocked by CORS on these sites. This
  reproduces the app's real path: `direct` fails → `reader-html` on `r.jina.ai` →
  `reader-markdown` if HTML is unusable.
  (Checked on dishoom.com: the site sends no `Access-Control-Allow-Origin`, so the browser
  cannot read it directly; this is the app's normal path, not a shortcut.)
- **PDFs** were run through `parsePdfItems` using the same pdf.js version as the vendored
  copy (6.5.438), feeding the same `{str, transform}` items `readPdfFile` produces.
- **One PDF was uploaded in the running app** in a browser to confirm the harness matches
  the app: Kirbys produced *"33 priced dishes · PDF"* in the preview, the same 33 the
  harness reported. It was cancelled before saving.
- Pages were fetched once each through the reader and cached, with 4-second spacing and
  backoff, because the reader returns HTTP 429 aggressively (see failure mode 6).
- Everything below is what the app returned. I did not judge menus by eye beyond checking
  names, prices and whether the dish/price pairs were the printed ones.

## Result summary

| Outcome | HTML pages | PDFs by URL | PDFs uploaded |
|---|---|---|---|
| Sensible menu | 1 (Dishoom) | 0 | 0 |
| Menu produced, but wrong | 1 (The Ivy) | 0 | 5 |
| Refused / failed to fetch | 24 | 3 | 6 |

PDF hit rate is the concern: **5 of 11 PDFs would have been saved with garbage dish
names**, and none was clean.

---

## HTML pages

### Sensible

| Site | Result |
|---|---|
| dishoom.com/menus/breakfast | 130 dishes, 126 priced, merged from 3 linked menus; names and prices correct (`Turkey Raan Bun £9.90`). Caveat: that exact URL now returns Dishoom's 404 page; the app recovered by following the site's menu links, so it saved a combined breakfast + drinks + dessert menu named after the host, with duplicate sections (`Baba's Coffee` twice, `CHAI` twice) and 118 distinct dish names out of 130. |

### Saved, but wrong

| Site | What was saved |
|---|---|
| the-ivy.co.uk/menus/ | 36 dishes, **every one named "Info"**, e.g. `Info — £8.75 :: Spiced green olives`. The section list contains the real dish names (`Zucchini Fritti`, `Butternut Squash Soup`) plus ~60 navigation/filter labels (`CLOSE Booking`, `Restaurants`, `Twitter`). |

Cause, from the page HTML: the theme prints the dish name in an `<h4>`, then a hidden
allergen button whose only text is `Info`, then the price:

```html
<h4 class="item-title">Spiced green olives</h4>
<button aria-label="Show info for this item" ...>Info</button>
<p class="item-price">£8.75</p>
```

`htmlToText` turns `</h4>` into a line break, so the name is a line of its own (and
`isHeading` promotes it to a section), while the `Info` line ends with the price and
becomes the dish. The gate sees 36 priced dishes and passes it.

### Refused — correctly, for the most part

| Site | App's result | Assessment |
|---|---|---|
| nandos.co.uk/menu | no prices found | Right: the reader's copy has 0 lines containing money; prices are client-rendered. |
| wagamama.com/menu | structured data had too few priced dishes; no prices found | Right: 0 money lines in the readable page. |
| pizzaexpress.com/our-menu | no prices found | URL now serves a 404 page. |
| honestburgers.co.uk/menu/ | no prices found | The reader returned a 226-byte block page. Not a parser verdict. |
| tortilla.co.uk/menu/, leon.co.uk/menu, joespizzanyc.com/menu, stjohnrestaurant.com/menu, langersdeli.com/menu, mildreds.co.uk/menu | no prices found | The readable page has no usable dish prices (JS menus / small shells). |
| therealgreek.com/menu, cecconis.co.uk/menus, gallaghersnysteakhouse.com/menu, katzsdelicatessen.com | mostly prose / too few priced dishes | The pages carry prices for private dining or gift cards, not dishes. Cecconi's has £70/£80 minimum-spend lines, Katz's has gift-card prices. |
| brindisa.com/menu, barrafina.co.uk/menu | no prices / mostly prose | Borderline: both pages contain numbers that look like prices (Brindisa £31.75, Barrafina 39 lines ending in bare numbers). Either JS-rendered or the bare-integer rule cost them. |
| zizzi, shoryuramen, shakeshack, sweetgreen, olivegarden, greeneking, pret, itsu | failed to fetch | Reader returned 429/422 on both routes. App reports a fetch failure; no retry. |

---

## PDFs

| PDF | Layout | Parsed | Verdict |
|---|---|---|---|
| Manjits 2026 dining menu (12pp) | banquet tiers, multi-column | 39 | **Wrong, would save**: `Ghanna ki Chaap Murgh Mumtaz Begam (Butter Chicken) Rices Gol Gappa (4) 15.9 25.9 37.9 — £30.90`; prices are AUD, stored as £; descriptions shifted by one dish. |
| Coyote Grille (1p) | description lines, price on its own line | 15 of ~40 | **Wrong, would save**: `$18 — $18.00 :: Shrimp Cocktail Wedge Salad`, `Entrées — $24.00`, `Herb Gremolata Chimichurri Sauce — $17.00`. |
| Big Cypress / Lookout (2pp) | two columns, price at end of description | 26 | **Wrong, would save**: dishes named `Served with choice of tartar or cocktail sauce — $18.00`, `potatoes and grilled asparagus — $30.00`. Real dish names became sections. |
| Kirbys steakhouse (2pp) | two columns, `name | $price` | 33 | **Wrong, would save**: `Fried Pickles | $12 Soup of the Day | — $8.00`, `Baked Boursin Cheese | $17 French Onion Soup | — $12.00`. |
| 14 Prime (1p) | multi-column, price mid-line | 23 | **Wrong, would save**: `Hash Brown & Caviar $24 Caesar Salad $20 Wedge Salad — $26.00`; sections are price fragments (`Chimichurri Rojo`, `Herbs, Roasted Garlic`). |
| Blue Seafood (4pp) | two columns, `DISH - 56` | 2 | Refused (correct by the gate, but for the wrong reason): 15 "sections" are actually dishes (`DUCK CONFIT - 56`), only 2 lines parsed as dishes. |
| Palomino (9pp) | fine dining, spaced letters, price column | 1 | Refused: the one dish is `pomegranate molasses · minced pie chutney — £02.26`, read from the page marker `NO. 02.26`. |
| Basilico (2pp) | two columns, bare price column (AUD) | 0 | Refused: 21 price-ended lines (`MAFALDINE RAGU – slow cooked beef 37`) all rejected as bare integers. |
| Huntress (2pp) | letter-spaced headings, dotted leaders | 0 | Refused: `PARKER HOUSE ROLLS .... 11`, `T H E R E M E D Y .... 25`; sections are letter-spaced junk (`T HE HUN T`). |
| H2O Seafood (2pp) | prices with trailing dot, anniversary years | 0 | Refused: `H2O POPOVERS 2020 3.5 ea.`, `STARR ROLL* 2005 19.`; 23 sections, no dishes. |
| La Stüa de Michil (2pp) | tasting menu, prose only | 0 | Refused, correctly: the menu states no prices. |

---

## Failure modes, in priority order

1. **Name/price pairing assumes one line: "name … price".** Both `parseTextMenu` and
   `linesFromItems` build one line per visual row, joining every cell with spaces. Real
   menus put the price in a right-hand column, on its own row, or after the description.
   The parser then takes whatever text precedes the price as the dish name. This is the
   source of every wrong PDF above, and it is the single biggest correctness problem.
2. **Dish names become sections.** `isHeading` accepts any short Title Case/UPPER line.
   In two-column PDFs the name is often on its own line, so the name is promoted to a
   section and the next line absorbs its price. The Ivy shows the HTML version of the same
   bug.
3. **UI labels between name and price become the name.** `htmlToText` keeps the text of
   buttons and labels (`Info`, allergen popovers, `Add`). This is exactly The Ivy's 36
   "Info" dishes; the same pattern is common in modern menu themes.
4. **No multi-price handling.** A row with two or more prices (`... $24 ... $20 ... $26`)
   yields one dish with the last price; the leading dish names are swallowed.
5. **The bare-integer rule costs whole menu families.** Without a currency symbol only
   `12.50`-style decimals count. That correctly stops years and postcodes, but it also
   refuses price-column PDFs (Basilico, H2O), `- 56` menus (Blue), and possibly Barrafina's
   HTML. Those are honest refusals, but they are menacingly common in AU/US print menus.
6. **Reader 429/422 with no retry.** Seven sites failed on both routes in the concurrent
   run (an eighth fell back to markdown but had no prices); a single user request is less likely to hit the limit, but the app has no backoff
   and reports only "couldn't fetch". Reader blocks some sites outright (422).
7. **The gate counts, it does not inspect.** 33 dishes named after descriptions, or 36
   named "Info", pass "≥3 priced and ≥20% priced". Nothing checks that names are plausible
   or distinct.
8. **Link-following can merge unrelated menus** and repeat sections (Dishoom: 3 menus,
   130 dishes, 118 distinct), and the saved menu is named after the host, not the page.
9. **Currency defaults to £ silently.** Manjits (AUD) was stored as £. Only when `$` or `€`
   appears in the price token does the currency change.
10. **Pasting a PDF URL is much worse than uploading it.** The three PDF URLs tested came
    back through `reader-markdown` and yielded no prices (Huntress, Basilico, La Stüa).
    Uploading the same Huntress file yields text items; the URL path does not.

## What this sample does not cover

- Scanned/image-only PDF menus and the "picture menu" screen (no image-only PDF was in
  this sample).
- Menus behind delivery apps, logins, postcode gates or cookie walls.
- Currencies other than £/$/€, and menus where a bare number is the only price.
- The app's own progress UI and Stop button during these runs; the flows were driven by
  the pipeline, and the one browser check was the PDF upload above.
- Anything on a real phone.

## Suggested next steps

1. Make the dish/price join positional: group items into columns, or only accept a name
   when it is the nearest non-price text on the same baseline, and fall back to the
   previous line when the price has no text beside it. Split a line at every price, not
   just the last.
2. Drop a known set of UI labels (`Info`, `Allergens`, `Add`, `+`, `View`) before pairing,
   and don't treat a line as a heading when it is immediately followed by a price line.
3. Make the gate suspicious of names that are duplicated, very short, contain `|`, or
   equal a section name; show a warning in the preview instead of saving silently.
4. Retry the reader once on 429 with backoff.
5. Consider accepting a bare integer only when it is clearly in a price column (left of
   the name, isolated), so price-column PDFs stop being refused; keep rejecting it in
   prose.
