# menu-page

A small library of **restaurant menus**. Mango collects a restaurant's website link or a menu PDF,
and the site turns it into a clean, searchable menu page with sections, dishes, prices and
descriptions.

- **Live page:** https://dirtymangotini-byte.github.io/menu-page/
- **Repo:** https://github.com/dirtymangotini-byte/menu-page

Plain HTML, CSS and JavaScript. No framework, no build step, no database, no accounts, no CDNs.

## What is here

| Path | What it is |
| --- | --- |
| `index.html` | The page: library, menu view, search, add-a-menu. |
| `styles.css` | All styling, including light and dark themes. |
| `app.js` | Loads the menus, routes between library and menu, filters dishes. |
| `lib/extract.mjs` | The text → menu heuristics. Shared by the browser and the script. |
| `lib/pdf-browser.mjs` | Loads the bundled pdf.js and reads text from a chosen PDF. |
| `lib/browser-parse.mjs` | Ties pdf.js to the shared heuristics for the browser. |
| `vendor/pdfjs/` | pdf.js 3.11.174 (Apache-2.0), committed so nothing is fetched from a CDN. |
| `menus/index.json` | The library order: which menu files to load. |
| `menus/<slug>.json` | One menu per restaurant. |
| `samples/` | Sample menu PDFs. |
| `scripts/add-menu.mjs` | Node script for the link/PDF route. |
| `.github/workflows/add-menu.yml` | The GitHub Action for restaurant links. |

The three menus that ship with the repository are **samples** (`"sample": true`), drawn from
invented restaurants. Delete them as real menus arrive: remove the JSON file and its slug from
`menus/index.json`.

## The data model

One file per restaurant in `menus/`:

```json
{
  "name": "The Olive Branch",
  "slug": "the-olive-branch",
  "source": "samples/the-olive-branch.pdf",
  "currency": "GBP",
  "updatedAt": "2026-12-06",
  "sections": [
    {
      "name": "Starters",
      "items": [
        {
          "name": "Soup of the day",
          "description": "Roast tomato and basil, toasted sourdough",
          "price": 6.5,
          "raw": "£6.50"
        }
      ]
    }
  ]
}
```

- `price` is the number the page formats, in the menu's `currency`.
- `raw` is the price exactly as it was found — `"£8 / £9"`, `"12"`, `"6.5"` — so nothing is lost.
  When `raw` contains a range, the page shows it as written.
- `source` is the restaurant URL or a PDF path in the repo.
- `sample: true` (optional) adds a **Sample** chip. Omit it for real menus.
- Add the file name (without `.json`) to `menus/index.json` or the page will not load it.

**Adding a menu means committing a file.** The page only reads what the repository holds.

## Add a menu from a PDF (in the browser)

1. Open the site and choose **Add a menu**.
2. Drop a PDF on the page, or click to choose one. The PDF is read **in the tab** by the bundled
   pdf.js; nothing is uploaded.
3. Check the editable preview. Every section name, dish name, description and price can be changed,
   sections and dishes can be added or removed, and the slug, currency and source are editable.
4. Press **Download menus/<slug>.json** (or **Copy JSON**).
5. Commit that file into `menus/`, add its slug to `menus/index.json` (**Copy menus/index.json**
   gives you the updated file), and push. If you also want the "source" link to work, put the PDF in
   `pdfs/` and set the source field to `pdfs/<file>.pdf`.

Scanned PDFs without a text layer cannot be read this way; use the link route or the script.

## Add a menu from a restaurant link (server-side)

A browser cannot fetch another site, so this route runs on GitHub:

1. Go to **Actions → Add a menu → Run workflow**.
2. Enter the restaurant name and either the restaurant page URL or a PDF path already in the repo.
3. The Action downloads the page, prefers schema.org `Menu`/`MenuItem` JSON-LD when it is present,
   otherwise reads the page text with the same heuristics as the browser, writes
   `menus/<slug>.json`, adds the slug to `menus/index.json`, and commits both.

If the run cannot push, allow it under **Settings → Actions → General → Workflow permissions →
Read and write permissions**.

The same work can be done from a terminal, which is handy in a Freebuff chat:

```sh
node scripts/add-menu.mjs --url "https://restaurant.example/menu" --name "Restaurant Name"
node scripts/add-menu.mjs --pdf samples/the-olive-branch.pdf --name "The Olive Branch"
```

Options:

| Flag | Meaning |
| --- | --- |
| `--name` | Restaurant name (required). |
| `--url` | Restaurant page, or a direct PDF link. |
| `--pdf` | PDF already in the repository. |
| `--currency` | Currency for prices without a symbol (default `GBP`). |
| `--slug` | File name to use instead of one derived from the name. |
| `--out` | Write somewhere other than `menus/<slug>.json` (skips the index update). |
| `--dry-run` | Print what would be written and change nothing. |
| `--print` | Print the menu JSON after writing. |

Node 18+ is needed (the script uses the built-in `fetch`), and no `npm install` is required:
pdf.js is committed in `vendor/pdfjs/` and reused by both routes.

## Preview it locally

The page reads JSON over `fetch`, which browsers block on `file://`. Serve the folder:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

## Publishing

GitHub Pages serves `main` from `/` (Settings → Pages → Source: Deploy from a branch). `.nojekyll`
is present, so files are published exactly as committed. No build step runs.

## How the parsing behaves

The extractor works on text positions, so it handles the common menu layouts:

- prices at the end of a line, with or without a symbol: `£12.50`, `12.50`, `6.5`, `12`
- price ranges and variants: `£8 / £9`, `£18 / £24`
- prices in a right-hand column, separated by a wide gap
- dot leaders (`Rosemary fries ........ 6.5`)
- descriptions on the same line after `—`, `–`, `-` or `:`, or on the line below
- section headings, including all-caps headings and common names such as Starters, Mains, Sides,
  Desserts, Drinks, Grills, Curries, Breakfast

It does not attempt two-column page layouts, scanned images, or tables spanning pages. The browser
route exists so a wrong guess can be fixed before anything is committed.

## Licence

pdf.js is Apache-2.0; see `vendor/pdfjs/LICENSE`.
