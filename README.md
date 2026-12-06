# menu-page

A small library of **restaurant menus**. Paste a restaurant's website and the menu opens in the
page: sections, dishes, prices, searchable. Everything happens in the browser — no server, no
account, no build step, no files to commit.

- **Live page:** https://dirtymangotini-byte.github.io/menu-page/
- **Repo:** https://github.com/dirtymangotini-byte/menu-page

Plain HTML, CSS and JavaScript modules. pdf.js is vendored locally; nothing else is loaded from
another origin except the proxies described below.

## Using it on a phone

1. Open the page and paste the restaurant's website into the box at the top.
2. Press **Get the menu**. A progress line shows what it is fetching.
3. Check the menu it found — every dish, price and section is editable — then press **Save to
   library**. The menu opens straight away and is in the library from then on.

Each menu has **Refresh from source** (re-scrape it live) and **Delete**. **Export all** writes every
menu as one JSON file; **Import** reads one back, which is how menus move between devices.

## Where the menus live

In **this browser**, in `localStorage` under `mango-menu-library-v1`.

There is no database: GitHub Pages cannot run one. That means menus are per-device and per-browser,
and clearing site data removes them — which is why Export exists. Three sample menus (The Olive
Branch, Kebab & Karahi House, Café Lumen) are added on first visit, marked **Sample**, and can be
deleted once real ones are in.

## How a link becomes a menu

1. **Fetch.** The route that worked for this host last time goes first — the site itself if that
   worked, otherwise the proxy — then a direct `fetch`, then a short list of public read-only
   proxies, with a timeout each and the winner remembered per host. The whole job stops at 45
   seconds.
2. **Follow the site's own menu links.** Anchors mentioning menu, food, drinks, `*.pdf`, and Google
   Drive `file/d/<id>` links are found in page order; up to four are opened, one at a time with a
   small pause. Drive links are rewritten to `uc?export=download&id=…`.
3. **Parse**, in this order:
   - schema.org JSON-LD `Menu` / `MenuSection` / `MenuItem` / `Product` with offers and prices
   - microdata (`itemprop="name"`, `price`, `priceCurrency`)
   - a text pass over whichever page looks most like a menu: section headings, item lines with a
     trailing price, descriptions on the next line, `£12`, `£12.50`, `12.50`, `£8 / £9`, `two for £15`
   - PDFs are read with the vendored pdf.js, from the fetched bytes
   - a **set menu** — one price for the whole meal, such as “£75 per person” — is read dish by dish
     with that price attached, since there is no price beside each line
   - when a page links several menu PDFs (a festive, a Christmas and a New Year menu, say) they are
     kept together as one menu, one group of sections each
4. **Refuse to pretend.** If fewer than three priced dishes come back, or a handful against a wall of
   prose, nothing is saved. The page says why — a picture of a menu, a JavaScript-only page, a block
   page — and offers the PDF route or a hand-typed menu instead.

The restaurant name comes from JSON-LD, `og:site_name`, the `h1`, or the title, and the currency
from the symbols found (GBP by default). Each saved menu records its **source URL**, **fetchedAt**,
and a **confidence** note saying whether it came from structured data, page text or a PDF, and how
many dishes that produced — so it is clear how much to trust it.

## The proxies, and how to stop using them

`lib/fetchers.mjs` starts with one `PROXIES` array:

```js
export const PROXIES = [
  { id: "direct",     label: "the site itself", build: (target) => target },
  { id: "allorigins", label: "AllOrigins",  build: (t) => `https://api.allorigins.win/raw?url=${encodeURIComponent(t)}` },
  { id: "codetabs",   label: "CodeTabs",    build: (t) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(t)}` },
  { id: "jina",       label: "Jina Reader", build: (t) => `https://r.jina.ai/${t}` },
];
```

These are **third-party public services**: each one sees the address being read, and they can be slow,
rate-limited, or down. A route that refuses the browser outright is skipped for the rest of the visit,
and the winner for a host is tried first next time. Replace that array with a single self-hosted
proxy — a small Cloudflare Worker that fetches the URL and returns it with
`Access-Control-Allow-Origin: *` is the whole job — and nothing else in the app has to change.

## Limits worth knowing

- **A menu that is only an image** (a JPEG or PNG of the menu) cannot be read. No OCR here; the page
  says so and points at the PDF route.
- **A menu that only appears after JavaScript runs** cannot be read from a static page. The HTML that
  arrives has no dishes in it, so the page says so rather than showing an empty menu.
- Sites behind a bot check (Cloudflare and friends) answer with a block page; the page says that too.
- **The test is capped at 45 seconds.** If no route has answered by then, the page stops and says so
  instead of leaving the waiting line spinning.
- Two-column PDFs and scanned PDFs are beyond the heuristics. The preview exists so a wrong guess can
  be fixed by hand.

## What is here

| Path | What it is |
| --- | --- |
| `index.html` | Page shell: masthead, search toolbar, view container, footer. |
| `styles.css` | Base styling, light and dark themes. |
| `live.css` | The paste box, progress/refusal states, library bar. |
| `app.js` | Routing, library and menu views, search, export/import, theme. |
| `lib/live.mjs` | Fetch → follow links → parse, and the refusal messages. |
| `lib/fetchers.mjs` | The proxy list and the fetch-with-fallback logic. |
| `lib/site.mjs` | HTML layer: lines with headings, JSON-LD, microdata, link discovery, page signals. |
| `lib/extract.mjs` | The text → menu heuristics, shared by HTML and PDF. |
| `lib/pdf-browser.mjs` | Loads the vendored pdf.js and reads text from bytes. |
| `lib/browser-parse.mjs` | Ties pdf.js to the shared heuristics. |
| `lib/menu-flow.mjs` | The paste box, progress, editable preview, save. |
| `lib/storage.mjs` | The library in `localStorage`, plus export/import. |
| `vendor/pdfjs/` | pdf.js 3.11.174 (Apache-2.0), committed so nothing is fetched from a CDN. |
| `menus/` | The three sample menus, added to the library on first visit. |
| `samples/` | A sample menu PDF, used to try the PDF route. |
| `scripts/add-menu.mjs` | Optional: the same extractor as a Node command. |
| `.github/workflows/` | Optional: the older commit-based route. Not used by the page. |

## Optional: the command-line route

The old commit-based path still exists for bulk work. It is not part of the page and the page never
asks anyone to run it.

```sh
node scripts/add-menu.mjs --url "https://restaurant.example/menu" --name "Restaurant Name"
node scripts/add-menu.mjs --pdf samples/the-olive-branch.pdf --name "The Olive Branch" --dry-run
```

It writes `menus/<slug>.json`, adds the slug to `menus/index.json`, and respects `robots.txt` and a
request budget. Usage: `node scripts/add-menu.mjs --help`.

## Preview locally

ES modules and `fetch` need a real origin, so serve the folder:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

## Licence

pdf.js is Apache-2.0; see `vendor/pdfjs/LICENSE`.
