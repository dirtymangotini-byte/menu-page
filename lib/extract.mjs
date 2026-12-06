/* ------------------------------------------------------------------
   Turning flat PDF / HTML text into a menu.

   No DOM and no pdf.js in here: the browser, scripts/add-menu.mjs and
   the HTML layer in lib/site.mjs all feed text items into buildLines()
   or linesFromHtml() and then parseMenu(), so a fix in one place
   fixes every route.

   Everything is a heuristic. The browser flow shows an editable
   preview for exactly that reason.
   ------------------------------------------------------------------ */

const SECTION_WORDS = [
  "starters", "starter", "starters and nibbles", "appetisers", "appetizers",
  "small plates", "nibbles", "snacks", "mains", "main", "main courses",
  "main course", "from the grill", "grill", "grills", "curries", "curry",
  "biryani", "rice", "rice and breads", "noodles", "pasta", "pizza",
  "pizzas", "burgers", "sandwiches", "wraps", "salads", "sides", "side",
  "extras", "sauces", "desserts", "dessert", "puddings", "sweets", "cakes",
  "pastries", "breakfast", "brunch", "lunch", "dinner", "sunday roast",
  "roasts", "kids", "childrens", "kids menu", "drinks", "beverages",
  "soft drinks", "hot drinks", "coffee", "tea", "beer", "beers", "wines",
  "wine", "wine list", "red wine", "white wine", "rose", "sparkling",
  "cocktails", "spirits", "shakes", "milkshakes", "meal deals", "set menu",
  "lunch menu", "dinner menu", "specials", "chefs specials",
  "todays specials", "fish", "seafood", "vegetarian", "vegan",
  "gluten free", "platters", "sharing", "combos", "soups", "bread",
  "breads", "mezze", "tapas", "small bites", "big plates", "bowls",
  "build your own", "smoothies", "juices", "ciders", "ales", "served until",
];

const SECTION_LOOKUP = new Set(SECTION_WORDS);

const NOISE = /(^page\s*\d+$)|(^https?:\/\/)|(www\.)|(\+44\s?\d)|(allergen)|(\bvat\b)|(service charge)|(please (ask|note|inform|let))|(if you have a food)|(our menu)|(sample menu)|(\bcookie)|(privacy policy)|(sign up)|(book a table)|(reservations?)|(newsletter)|(current slide)|(^slide\s*\d+$)|(carousel)|(back to top)|(skip to content)|(opens? in a new)|(add to (cart|basket|order))/i;

/* A dish price. Ranges, "two for £15", "8/9", per-person suffixes. */
const PRICE_BODY = String.raw`(?:(?:\d{1,2}|two|three|four|five)\s+for\s+)?(?:[£$€]\s?)?\d{1,4}(?:[.,]\d{1,2})?(?:\s*(?:\/|or|\+|for)\s*(?:[£$€]\s?)?\d{1,4}(?:[.,]\d{1,2})?)?(?:\s*(?:pp|p\.p\.|each|per person|per head))?`;

const PRICE_TOKEN = new RegExp(`^${PRICE_BODY}$`, "i");

const TRAILING_PRICE = new RegExp(`(?:^|\\s)(${PRICE_BODY})\\s*$`, "i");

const LEADER_ONLY = /^[.\u00b7\u2022\u00b0_\-–—\s]+$/;

const DEFAULT_SECTION = "Menu";

/* Nothing on a food menu costs more than this. It keeps phone numbers,
   postcodes, years and page furniture from being read as prices. */
const MAX_PLAUSIBLE_PRICE = 400;

/* ---------- text items to lines ---------- */

/**
 * items: [{ text, x, y, width?, height?, page? }] from pdf.js, or any
 * plain text split into one item per line with x=0.
 * Returns lines: [{ page, y, segments: [string], text: string }]
 */
export function buildLines(items, options = {}) {
  const tolerance = options.tolerance ?? 2.5;
  const columnGap = options.columnGap ?? 12;

  const pages = new Map();
  for (const item of items) {
    if (!item || typeof item.text !== "string") continue;
    if (!item.text.trim()) continue;
    const page = item.page ?? 0;
    if (!pages.has(page)) pages.set(page, []);
    pages.get(page).push({
      text: item.text.replace(/\u00a0/g, " ").replace(/\s+/g, " "),
      x: Number(item.x) || 0,
      y: Number(item.y) || 0,
      width: Number(item.width) || item.text.length * 5,
    });
  }

  const lines = [];
  const pageNumbers = [...pages.keys()].sort((a, b) => a - b);

  for (const page of pageNumbers) {
    const sorted = pages.get(page).sort((a, b) => b.y - a.y || a.x - b.x);
    let row = null;

    const flush = () => {
      if (!row) return;
      const segments = [];
      let current = [];
      let prevEnd = null;
      for (const part of row.parts) {
        if (prevEnd !== null && part.x - prevEnd > columnGap) {
          if (current.length) segments.push(current.join(" ").trim());
          current = [];
        }
        current.push(part.text);
        prevEnd = part.x + part.width;
      }
      if (current.length) segments.push(current.join(" ").trim());
      const clean = segments.filter((segment) => segment.length > 0);
      if (clean.length) {
        lines.push({ page, y: row.y, segments: clean, text: clean.join(" ") });
      }
      row = null;
    };

    for (const part of sorted) {
      if (!row || Math.abs(part.y - row.y) > tolerance) {
        flush();
        row = { y: part.y, parts: [part] };
      } else {
        row.parts.push(part);
      }
    }
    flush();
  }

  return lines;
}

/** Plain text (one line per item) into the same line shape. */
export function linesFromText(text) {
  const items = String(text)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line, index) => ({ text: line, x: 0, y: -index, width: line.length * 5, page: 0 }));
  return buildLines(items, { tolerance: 0.1 });
}

/* ---------- prices ---------- */

export function isPriceToken(text) {
  const value = String(text || "").trim();
  return value.length > 0 && /\d/.test(value) && PRICE_TOKEN.test(value);
}

export function parsePrice(raw) {
  const cleaned = String(raw || "")
    .replace(/\b(?:pp|p\.p\.|each|per person|per head)\b/gi, "")
    .replace(/^\s*(?:\d{1,2}|two|three|four|five)\s+for\s+/i, "");
  const first = cleaned.match(/\d{1,4}(?:[.,]\d{1,2})?/);
  if (!first) return null;
  let token = first[0];
  if (token.includes(",") && !token.includes(".")) token = token.replace(",", ".");
  const value = Number(token);
  return Number.isFinite(value) ? value : null;
}

/** Is this a believable price for one dish, rather than a phone number? */
export function isPlausiblePrice(value, raw) {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (value <= 0 || value > MAX_PLAUSIBLE_PRICE) return false;
  const digits = String(raw || "").replace(/[^\d]/g, "");
  if (!digits) return false;
  if (digits.length > 4) return false;
  if (/^(?:19|20)\d{2}$/.test(digits)) return false;
  return true;
}

export function detectCurrency(texts) {
  const joined = texts.join(" ");
  const counts = {
    GBP: (joined.match(/£/g) || []).length,
    EUR: (joined.match(/€/g) || []).length,
    USD: (joined.match(/\$/g) || []).length,
  };
  let best = "GBP";
  for (const [code, count] of Object.entries(counts)) {
    if (count > counts[best]) best = code;
  }
  return best;
}

/* ---------- headings and names ---------- */

function normalizeHeading(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9&'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isAllCaps(text) {
  const letters = text.replace(/[^A-Za-z]/g, "");
  return letters.length >= 3 && letters === letters.toUpperCase();
}

const SMALL_WORDS = new Set(["and", "or", "of", "the", "with", "a", "an", "to", "in", "on", "&"]);

function titleCase(text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return words
    .map((word, index) => {
      if (index > 0 && index < words.length - 1 && SMALL_WORDS.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function isTitleCase(text) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  return words.every((word) => {
    const bare = word.replace(/^[(\[]/, "");
    if (SMALL_WORDS.has(bare.toLowerCase())) return true;
    return /^[A-Z0-9]/.test(bare);
  });
}

function wordCount(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

function looksLikeHeading(text, context) {
  const normalized = normalizeHeading(text);
  if (!normalized) return false;
  if (SECTION_LOOKUP.has(normalized)) return true;
  if (text.trim().endsWith(":")) return true;
  if (isAllCaps(text) && wordCount(text) <= 6) return true;
  if (
    context.prevWasItem &&
    context.nextHasPrice &&
    wordCount(text) <= 4 &&
    isTitleCase(text) &&
    !/[.,;:]/.test(text.trim())
  ) {
    return true;
  }
  return false;
}

function splitNameAndDescription(text) {
  let value = text.replace(/\s{2,}/g, " ").trim();
  value = value.replace(/[.\u00b7\u2022]{2,}/g, " ").replace(/\s{2,}/g, " ").trim();

  const dashed = value.match(/^(.{2,90}?)\s+[—–-]\s+(.{3,})$/);
  if (dashed) return { name: dashed[1].trim(), description: dashed[2].trim() };

  const colon = value.match(/^([^:]{2,70}):\s+(.{3,})$/);
  if (colon) return { name: colon[1].trim(), description: colon[2].trim() };

  return { name: value, description: "" };
}

/* ---------- focusing on the menu itself ---------- */

function priceOfLine(line) {
  const segments = Array.isArray(line && line.segments) ? line.segments : [];
  if (!segments.length) return null;
  const last = segments[segments.length - 1];
  if (segments.length > 1 && isPriceToken(last)) return last;
  if (last && !segments.slice(0, -1).join(" ")) return null;
  const text = String(line.text || "");
  const match = text.match(TRAILING_PRICE);
  return match ? match[1] : null;
}

/**
 * Keep the stretch of lines that actually looks like a menu. Nav bars,
 * opening times, events listings and footers sit far from the run of
 * priced lines and are dropped with it.
 */
export function focusMenuWindow(lines, options = {}) {
  const list = Array.isArray(lines) ? lines : [];
  if (list.length <= 40) return list;

  const maxGap = options.maxGap ?? 14;
  const pad = options.pad ?? 10;

  const indexes = [];
  for (let index = 0; index < list.length; index += 1) {
    if (priceOfLine(list[index]) !== null) indexes.push(index);
  }
  if (indexes.length < 2) return list;

  let best = { start: indexes[0], end: indexes[0], count: 1 };
  let start = indexes[0];
  let previous = indexes[0];
  let count = 1;

  for (let index = 1; index < indexes.length; index += 1) {
    const current = indexes[index];
    if (current - previous <= maxGap) {
      previous = current;
      count += 1;
    } else {
      if (count > best.count) best = { start, end: previous, count };
      start = current;
      previous = current;
      count = 1;
    }
  }
  if (count > best.count) best = { start, end: previous, count };

  const from = Math.max(0, best.start - pad);
  const to = Math.min(list.length, best.end + pad);
  return list.slice(from, to);
}

/* ---------- the parser ---------- */

/**
 * lines from buildLines() or linesFromHtml(); returns
 * { sections, currency, warnings }.
 * options: { currency, defaultSection }
 *
 * A line may carry `heading: "h2" | "h3" | "h4"` when it came from HTML.
 */
export function parseMenu(lines, options = {}) {
  const defaultSection = options.defaultSection || DEFAULT_SECTION;
  const sections = [];
  const warnings = [];
  let current = null;
  let lastItem = null;
  let previousKind = "start";

  const startSection = (name) => {
    const trimmed = String(name).replace(/\s*[:.]\s*$/, "").trim();
    if (!trimmed || trimmed.length > 60) return;
    const clean = isAllCaps(trimmed) ? titleCase(trimmed) : trimmed;
    if (!clean) return;
    const existing = sections.find((section) => section.name.toLowerCase() === clean.toLowerCase());
    if (existing) {
      current = existing;
      return;
    }
    current = { name: clean, items: [] };
    sections.push(current);
  };

  const ensureSection = () => {
    if (!current) startSection(defaultSection);
    return current;
  };

  const addItem = (item) => {
    ensureSection().items.push(item);
    lastItem = item;
    previousKind = "item";
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const rawText = String(line.text || "").replace(/\s+/g, " ").trim();
    if (!rawText || NOISE.test(rawText)) continue;

    const segments = (Array.isArray(line.segments) ? line.segments : [rawText])
      .map((segment) => String(segment).replace(/\s+/g, " ").trim())
      .filter((segment) => segment.length > 0 && !LEADER_ONLY.test(segment));

    if (!segments.length) continue;

    let priceRaw = null;
    let priceWasColumn = false;
    if (segments.length > 1 && isPriceToken(segments[segments.length - 1])) {
      priceRaw = segments.pop();
      priceWasColumn = true;
    }

    let left = segments.join(" ").trim();

    if (!priceRaw) {
      const match = left.match(TRAILING_PRICE);
      if (match) {
        priceRaw = match[1];
        left = left.slice(0, match.index).trim().replace(/[.\u00b7\u2022\s]+$/, "");
      }
    }

    if (!left) {
      // A price on its own line belongs to the item above it.
      if (priceRaw && lastItem && lastItem.price == null) {
        const value = parsePrice(priceRaw);
        if (isPlausiblePrice(value, priceRaw)) {
          lastItem.price = value;
          lastItem.raw = priceRaw;
        }
      }
      continue;
    }

    // A heading from the HTML is a section, and never a dish.
    if (!priceRaw && line.heading && line.heading !== "h1") {
      if (SECTION_LOOKUP.has(normalizeHeading(left)) || wordCount(left) <= 5) {
        startSection(left);
        lastItem = null;
        previousKind = "heading";
        continue;
      }
    }

    if (!priceRaw) {
      const next = lines[index + 1];
      const nextHasPrice = Boolean(next && nextPriceFor(next));
      if (looksLikeHeading(left, { prevWasItem: previousKind === "item", nextHasPrice })) {
        startSection(left);
        lastItem = null;
        previousKind = "heading";
        continue;
      }
      if (previousKind === "item" && lastItem) {
        const description = left.replace(/^[.\u00b7\u2022\s]+/, "").trim();
        if (description) {
          lastItem.description = lastItem.description
            ? `${lastItem.description} ${description}`
            : description;
        }
        continue;
      }
      // Text before the first item: usually the restaurant name or address.
      if (!current && /^[A-Z]/.test(left) && wordCount(left) <= 5) {
        startSection(left);
        previousKind = "heading";
      }
      continue;
    }

    // With a price in its own column the first column is the name and the
    // rest is description. With an inline trailing price, the stripped
    // string is the name, so use that rather than the raw first segment.
    const main = priceWasColumn && segments.length ? segments[0] : left;
    const { name, description } = splitNameAndDescription(main);
    const extra = priceWasColumn && segments.length > 1 ? segments.slice(1).join(" ").trim() : "";
    const finalName = (name || left).trim();
    if (!finalName || finalName.length > 90) continue;
    if (/https?:|@|www\./i.test(finalName)) continue;

    // A number where a dish name should be is furniture, not a dish.
    const value = parsePrice(priceRaw);
    if (!isPlausiblePrice(value, priceRaw)) continue;

    addItem({
      name: finalName,
      description: [description, extra].filter(Boolean).join(" ").trim(),
      price: value,
      raw: priceRaw,
    });
  }

  // A name that repeats three or more times is page furniture — a slide
  // label, a button — not a dish. Real menus do not list the same dish
  // over and over.
  const nameCounts = new Map();
  for (const section of sections) {
    for (const item of section.items) {
      const key = item.name.toLowerCase();
      nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
    }
  }

  const kept = sections
    .map((section) => ({
      name: section.name,
      items: section.items.filter(
        (item) =>
          item.name &&
          !NOISE.test(item.name) &&
          (nameCounts.get(item.name.toLowerCase()) || 0) < 3
      ),
    }))
    .filter((section) => section.items.length > 0);

  if (!kept.length) warnings.push("No menu items with prices were found in the text.");
  if (!/[£€$]/.test(lines.map((line) => line.text).join(" "))) {
    warnings.push("No currency symbol was found, so prices were read as plain numbers.");
  }

  const currency = options.currency || detectCurrency(lines.map((line) => line.text));
  return { sections: kept, currency, warnings };
}

function nextPriceFor(line) {
  const segments = (Array.isArray(line.segments) ? line.segments : []).filter(
    (segment) => !LEADER_ONLY.test(segment)
  );
  if (!segments.length) return null;
  if (isPriceToken(segments[segments.length - 1])) return segments[segments.length - 1];
  const match = String(line.text || "").match(TRAILING_PRICE);
  return match ? match[1] : null;
}

export function extractMenuFromItems(items, options = {}) {
  const lines = buildLines(items);
  return parseMenu(options.focus === false ? lines : focusMenuWindow(lines), options);
}

export function slugify(name) {
  const slug = String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "menu";
}

export function menuStats(menu) {
  const sections = Array.isArray(menu?.sections) ? menu.sections : [];
  const items = sections.reduce((total, section) => total + (section.items?.length || 0), 0);
  const prices = sections
    .flatMap((section) => section.items || [])
    .map((item) => item.price)
    .filter((price) => typeof price === "number" && Number.isFinite(price));
  return {
    sections: sections.length,
    items,
    prices,
    min: prices.length ? Math.min(...prices) : null,
    max: prices.length ? Math.max(...prices) : null,
  };
}
