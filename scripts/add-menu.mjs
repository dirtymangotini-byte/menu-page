#!/usr/bin/env node
/* ------------------------------------------------------------------
   Build one menus/<slug>.json from a restaurant link or a PDF.

     node scripts/add-menu.mjs --url "https://example.com/menu" --name "Place"
     node scripts/add-menu.mjs --pdf samples/the-olive-branch.pdf --name "Place"

   Reads the same heuristics the browser uses (lib/extract.mjs) and
   the same vendored pdf.js, so both routes behave alike.
   ------------------------------------------------------------------ */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import {
  extractMenuFromItems,
  linesFromText,
  parseMenu,
  parsePrice,
  slugify,
  menuStats,
} from "../lib/extract.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MENUS_DIR = path.join(ROOT, "menus");
const INDEX_FILE = path.join(MENUS_DIR, "index.json");
const PDF_DIR = path.join(ROOT, "vendor", "pdfjs");
const require = createRequire(import.meta.url);

function fail(message) {
  console.error(`add-menu: ${message}`);
  process.exit(1);
}

function usage() {
  console.log(`Usage:
  node scripts/add-menu.mjs --url <https://...> --name "<restaurant>"
  node scripts/add-menu.mjs --pdf <path/to/menu.pdf> --name "<restaurant>"

Options:
  --name <text>       Restaurant name (required)
  --url <url>         Restaurant page, or a direct PDF link
  --pdf <path>        PDF already in the repository
  --currency <code>   Currency for prices without a symbol (default GBP)
  --slug <slug>       File name to use instead of one derived from the name
  --out <path>        Write somewhere other than menus/<slug>.json
  --dry-run           Print what would be written, change nothing
  --print             Print the menu JSON after writing
  --help              Show this message`);
}

function parseArgs(argv) {
  const args = { currency: "GBP", currencySet: false, dryRun: false, print: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) fail(`${arg} needs a value`);
      index += 1;
      return next;
    };

    switch (arg) {
      case "--url":
        args.url = value();
        break;
      case "--pdf":
        args.pdf = value();
        break;
      case "--name":
        args.name = value();
        break;
      case "--currency":
        args.currency = value().toUpperCase();
        args.currencySet = true;
        break;
      case "--slug":
        args.slug = value();
        break;
      case "--out":
        args.out = value();
        break;
      case "--dry-run":
        args.dryRun = true;
        break;
      case "--print":
        args.print = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        fail(`unknown option ${arg}. Try --help.`);
    }
  }

  return args;
}

/* ---------- pdf.js, muted ---------- */

let pdfjs = null;

function loadPdfjs() {
  if (pdfjs) return pdfjs;
  pdfjs = require(path.join(PDF_DIR, "pdf.min.js"));
  pdfjs.GlobalWorkerOptions.workerSrc = path.join(PDF_DIR, "pdf.worker.min.js");
  return pdfjs;
}

// pdf.js chats about canvas polyfills and standard fonts it does not need
// for text extraction; keep the command's own output readable.
async function withoutPdfNoise(task) {
  const originalLog = console.log;
  const originalWarn = console.warn;
  const hide = (first) =>
    first.startsWith("Warning: Cannot polyfill") || first.startsWith("Warning: fetchStandardFontData");
  console.log = (...args) => {
    if (!hide(String(args[0]))) originalLog.apply(console, args);
  };
  console.warn = (...args) => {
    if (!hide(String(args[0]))) originalWarn.apply(console, args);
  };
  try {
    return await task();
  } finally {
    console.log = originalLog;
    console.warn = originalWarn;
  }
}

async function readPdfItems(bytes) {
  return withoutPdfNoise(async () => {
    const lib = loadPdfjs();
    const doc = await lib.getDocument({
      data: new Uint8Array(bytes),
      useSystemFonts: false,
      isEvalSupported: false,
    }).promise;

    const items = [];
    try {
      for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
        const page = await doc.getPage(pageNumber);
        const content = await page.getTextContent();
        for (const item of content.items) {
          if (typeof item.str !== "string" || !item.str.trim()) continue;
          items.push({
            text: item.str,
            x: item.transform[4],
            y: item.transform[5],
            width: item.width,
            height: item.height,
            page: pageNumber,
          });
        }
        if (typeof page.cleanup === "function") page.cleanup();
      }
    } finally {
      await doc.destroy();
    }
    return items;
  });
}

/* ---------- html ---------- */

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  pound: "£", euro: "€", dollar: "$", yen: "¥",
  ndash: "–", mdash: "—", hellip: "…", middot: "·", bull: "•",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", uuml: "ü", ouml: "ö",
  times: "×", deg: "°", copy: "©", reg: "®", trade: "™",
};

function decodeEntities(text) {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body) => {
    if (body[0] === "#") {
      const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    const named = ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

function htmlToText(html) {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|header|footer|dd|dt|td|th|ul|ol|table|main|aside)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  return decodeEntities(stripped)
    .split("\n")
    .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function typeList(node) {
  const type = node && node["@type"];
  const list = Array.isArray(type) ? type : type ? [type] : [];
  return list.map((entry) => String(entry).replace(/^schema:/, "").toLowerCase());
}

function cleanText(value) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function itemFromJsonLd(node) {
  const name = cleanText(node.name);
  if (!name) return null;

  const offers = Array.isArray(node.offers) ? node.offers[0] : node.offers;
  const spec = offers && offers.priceSpecification;
  const rawPrice = offers && (offers.price ?? offers.lowPrice ?? (spec && spec.price));
  const raw = rawPrice === undefined || rawPrice === null ? "" : String(rawPrice);
  const currency = cleanText((offers && offers.priceCurrency) || (spec && spec.priceCurrency));

  return {
    name,
    description: cleanText(node.description),
    price: raw ? parsePrice(raw) : null,
    raw,
    currency,
  };
}

function fromJsonLd(html) {
  const blocks = [];
  const pattern = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = pattern.exec(html))) {
    try {
      blocks.push(JSON.parse(match[1].replace(/^\s*<!--|-->\s*$/g, "").trim()));
    } catch (error) {
      /* some sites ship broken JSON-LD; fall back to the text */
    }
  }
  if (!blocks.length) return null;

  const sections = [];
  let currency = "";
  let defaultSection = null;

  const ensure = () => {
    if (!defaultSection) {
      defaultSection = { name: "Menu", items: [] };
      sections.push(defaultSection);
    }
    return defaultSection;
  };

  const walk = (node, current) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry, current);
      return;
    }
    if (typeof node !== "object") return;

    const types = typeList(node);

    if (types.includes("menusection")) {
      const section = { name: cleanText(node.name) || "Menu", items: [] };
      sections.push(section);
      walk(node.hasMenuItem, section);
      walk(node.hasMenuSection, null);
      return;
    }

    if (types.includes("menuitem")) {
      const item = itemFromJsonLd(node);
      if (item) {
        if (item.currency && !currency) currency = item.currency;
        (current || ensure()).items.push({
          name: item.name,
          description: item.description,
          price: item.price,
          raw: item.raw,
        });
      }
      return;
    }

    for (const key of ["@graph", "hasMenu", "hasMenuSection", "hasMenuItem", "itemListElement", "mainEntity"]) {
      if (node[key]) walk(node[key], current);
    }
  };

  walk(blocks, null);

  const kept = sections.filter((section) => section.items.length > 0);
  if (!kept.length) return null;
  return { sections: kept, currency };
}

function resolvePdfPath(input) {
  const candidates = [path.resolve(process.cwd(), input), path.resolve(ROOT, input)];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) fail(`no PDF at ${input}`);
  const relative = path.relative(ROOT, found).split(path.sep).join("/");
  return { absolute: found, relative: relative.startsWith("..") ? found : relative };
}

function readIndex() {
  try {
    const data = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
    if (Array.isArray(data)) return data.filter((slug) => typeof slug === "string");
    if (data && Array.isArray(data.menus)) return data.menus.filter((slug) => typeof slug === "string");
  } catch (error) {
    /* missing or unreadable index: start a new one */
  }
  return [];
}

function formatMoney(value, currency) {
  try {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch (error) {
    return `${value.toFixed(2)} ${currency}`;
  }
}

/* ---------- main ---------- */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }
  if (!args.name || !args.name.trim()) fail("--name is required. Try --help.");
  if (!args.url && !args.pdf) fail("give either --url or --pdf. Try --help.");
  if (args.url && args.pdf) fail("give only one of --url or --pdf.");

  let sections = [];
  let currency = args.currency;
  let source = "";
  let textItems = 0;

  if (args.pdf) {
    const { absolute, relative } = resolvePdfPath(args.pdf);
    source = relative;
    const items = await readPdfItems(fs.readFileSync(absolute));
    textItems = items.length;
    const parsed = extractMenuFromItems(items, { currency: args.currency });
    sections = parsed.sections;
    if (!args.currencySet && parsed.currency) currency = parsed.currency;
  } else {
    if (!/^https?:\/\//i.test(args.url)) fail("--url must start with http:// or https://");
    source = args.url;

    const response = await fetch(args.url, {
      redirect: "follow",
      headers: {
        "user-agent": "menu-page/1.0 (+https://github.com/dirtymangotini-byte/menu-page)",
        accept: "text/html,application/pdf;q=0.9,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) fail(`${args.url} returned ${response.status}`);

    const type = (response.headers.get("content-type") || "").toLowerCase();
    const buffer = Buffer.from(await response.arrayBuffer());

    if (type.includes("pdf") || /\.pdf(?:$|[?#])/i.test(args.url)) {
      const items = await readPdfItems(buffer);
      textItems = items.length;
      const parsed = extractMenuFromItems(items, { currency: args.currency });
      sections = parsed.sections;
      if (!args.currencySet && parsed.currency) currency = parsed.currency;
    } else {
      const html = buffer.toString("utf8");
      const structured = fromJsonLd(html);
      if (structured && structured.sections.reduce((sum, s) => sum + s.items.length, 0) >= 3) {
        sections = structured.sections;
        if (!args.currencySet && structured.currency) currency = structured.currency;
      } else {
        const text = htmlToText(html);
        const parsed = parseMenu(linesFromText(text), { currency: args.currency });
        sections = parsed.sections;
        if (!args.currencySet && parsed.currency) currency = parsed.currency;
      }
    }
  }

  const stats = sections.reduce(
    (total, section) => total + section.items.length,
    0
  );

  if (!sections.length || !stats) {
    fail(
      `no dishes with prices were found${textItems ? ` (${textItems} text items were read)` : ""}. ` +
        "The page or PDF may be a scan or laid out in columns; try the browser route, which is editable."
    );
  }

  const name = args.name.trim();
  const slug = (args.slug ? slugify(args.slug) : slugify(name)) || "menu";
  const menu = {
    name,
    slug,
    source,
    currency: currency || "GBP",
    updatedAt: new Date().toISOString().slice(0, 10),
    sections,
  };

  const outPath = args.out
    ? path.resolve(process.cwd(), args.out)
    : path.join(MENUS_DIR, `${slug}.json`);

  const range = (() => {
    const prices = sections.flatMap((section) => section.items.map((item) => item.price)).filter((price) => typeof price === "number");
    if (!prices.length) return "";
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return min === max ? formatMoney(min, menu.currency) : `${formatMoney(min, menu.currency)}–${formatMoney(max, menu.currency)}`;
  })();

  console.log(`${name} -> ${path.relative(ROOT, outPath).split(path.sep).join("/")}`);
  console.log(`  ${sections.length} sections · ${stats} dishes${range ? ` · ${range}` : ""}`);
  console.log(`  currency ${menu.currency}, source ${source}`);

  if (args.dryRun) {
    console.log("\n(dry run: nothing written)");
    if (args.print) console.log(JSON.stringify(menu, null, 2));
    return;
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(menu, null, 2)}\n`, "utf8");
  console.log(`  wrote ${path.relative(ROOT, outPath).split(path.sep).join("/")}`);

  if (!args.out) {
    const slugs = readIndex();
    if (!slugs.includes(slug)) slugs.push(slug);
    fs.writeFileSync(INDEX_FILE, `${JSON.stringify({ menus: slugs }, null, 2)}\n`, "utf8");
    console.log(`Index: ${slugs.length} menus (${slugs.join(", ")})`);
  }

  if (args.print) console.log(JSON.stringify(menu, null, 2));

  const check = menuStats(menu);
  if (check.items !== stats) fail("internal check failed: item count changed after writing");
}

main().catch((error) => {
  console.error(`add-menu: ${error && error.message ? error.message : error}`);
  process.exit(1);
});
