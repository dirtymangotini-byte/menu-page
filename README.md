# menu-page

A single static page that lists websites and PDFs as a tidy, grouped menu.
Plain HTML, CSS and JavaScript — no build step, no framework, no backend, no accounts.

- **Live page:** https://dirtymangotini-byte.github.io/menu-page/
- **Repo:** https://github.com/dirtymangotini-byte/menu-page

## What is here

| File | What it does |
| --- | --- |
| `index.html` | The page: masthead, filter, menu, help text, add-entry panel. |
| `styles.css` | All styling, including the light and dark themes. |
| `app.js` | Reads `links.json`, groups and filters entries, powers the add panel. |
| `links.json` | The content: every entry on the menu. |
| `pdfs/` | PDF files referenced from `links.json`. |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are, no Jekyll. |

The files at the top of `links.json` are **examples** — delete them as you add your own.

## Add a link

1. Open `links.json` at the repo root (the **Edit links.json** link in the page footer goes straight there).
2. Add an object to the `links` array:

   ```json
   {
     "title": "The thing's name",
     "url": "https://example.com/page",
     "category": "Reference",
     "note": "One line about why it is here."
   }
   ```

3. Commit to `main`. GitHub Pages rebuilds in about a minute.

Rules of thumb:

- `title` and `url` are required. `category` and `note` are optional.
- Entries **with the same category** are grouped under that heading, in the order they appear.
- Entries **without** a category are collected under "Other", at the end.
- `url` can be a full `https://` address or a path inside the repo such as `pdfs/name.pdf`.
- `title`, `url`, `category` and `note` are the only fields the page reads.

## Add a PDF

1. Put the file in the `pdfs/` folder, for example `pdfs/lease-2026.pdf`.
2. Reference it from `links.json` with a relative path:

   ```json
   {
     "title": "Lease, 2026",
     "url": "pdfs/lease-2026.pdf",
     "category": "Files",
     "note": "Signed copy."
   }
   ```

PDF entries are marked with a small **PDF** badge and open in the browser's own viewer in a new tab
(the browser decides whether to display or download it). Every entry opens in a new tab.

## Building an entry without editing JSON by hand

Click **Add an entry** at the top of the page. The panel can:

- build the JSON for one entry, ready to **Copy**;
- collect entries and **Download links.json** with them included;
- **import** an existing `links.json` to check it or extend it.

Download the file, replace `links.json` at the repo root with it, and commit. The panel cannot
write to the repo by itself — the page is static, and that is on purpose.

## Preview it locally

The page reads `links.json` over `fetch`, which browsers block on `file://`. Serve the folder:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

Any static server works (`npx serve`, `php -S localhost:8000`, …).

## Publishing

GitHub Pages serves `main` from `/` (Settings → Pages → Source: Deploy from a branch).
Because `.nojekyll` is present, files and folders are published exactly as committed.
To use a custom domain, add it under Settings → Pages; the page makes no assumptions about its host.

## Details worth knowing

- The menu is rendered from `links.json` by about 400 lines of vanilla JavaScript; no dependencies.
- Search filters on title, note, category and URL, and matches every word you type.
- Theme follows the system setting until you press the **Dark** / **Light** button; the choice is
  remembered in `localStorage` on that device.
- `target="_blank"` links carry `rel="noopener noreferrer"`.
- Nothing is tracked, nothing is sent anywhere, and no cookies are set.
