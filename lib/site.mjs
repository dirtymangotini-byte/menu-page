/* ------------------------------------------------------------------
   The HTML layer: one restaurant web page in, menu candidates out.

   Pure string work, no fetching and no DOM, so it runs in the browser
   and in Node. lib/fetchers.mjs does the fetching.

   Order of preference: schema.org JSON-LD, then microdata, then the
   text heuristics in lib/extract.mjs.
   ------------------------------------------------------------------ */

import { isPlausiblePrice, parsePrice } from "./extract.mjs";

/* Entities written as escapes so this file stays plain ASCII. */
const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  pound: "\u00a3", euro: "\u20ac", dollar: "$", yen: "\u00a5",
  ndash: "\u2013", mdash: "\u2014", hellip: "\u2026", middot: "\u00b7", bull: "\u2022",
  lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d",
  eacute: "\u00e9", egrave: "\u00e8", agrave: "\u00e0", ccedil: "\u00e7", uuml: "\u00fc", ouml: "\u00f6",
  times: "\u00d7", deg: "\u00b0", copy: "\u00a9", reg: "\u00ae", trade: "\u2122",
};

export function decodeEntities(text) {
  return String(text).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body) => {
    if (body[0] === "#") {
      const code =
        body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    const named = ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

export function stripTags(html) {
  return decodeEntities(String(html).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

const NOISE_REGIONS = /<(script|style|noscript|svg|template|iframe|form|nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi;

const BLOCK_END = /<\/(p|div|li|tr|td|th|dd|dt|section|article|h[1-6]|ul|ol|table|main|blockquote|figcaption|label|button|a)>/gi;

/** Whole page as readable text, one block per line. */
export function htmlToText(html) {
  let body = String(html || "");
  body = body.replace(/<!--[\s\S]*?-->/g, " ");
  body = body.replace(NOISE_REGIONS, " ");
  body = body.replace(/<br\s*\/?>/gi, "\n");
  body = body.replace(BLOCK_END, "\n");
  body = body.replace(/<[^>]+>/g, " ");
  return decodeEntities(body)
    .split("\n")
    .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

const HEADING_MARK = "\u0001";

/**
 * Page HTML as parseMenu() lines. Headings keep their level so a
 * <h2>Starters</h2> is a section even when the words are unfamiliar.
 */
export function linesFromHtml(html) {
  let body = String(html || "");
  body = body.replace(/<!--[\s\S]*?-->/g, " ");
  body = body.replace(NOISE_REGIONS, " ");

  body = body.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (whole, level, inner) => {
    const text = stripTags(inner);
    if (!text) return " ";
    return `\n${HEADING_MARK}${level}${HEADING_MARK}${text}\n`;
  });

  body = body.replace(/<br\s*\/?>/gi, "\n");
  body = body.replace(BLOCK_END, "\n");
  body = body.replace(/<[^>]+>/g, " ");

  const lines = [];
  for (const rawLine of decodeEntities(body).split("\n")) {
    let line = rawLine.replace(/[ \t\u00a0]+/g, " ").trim();
    if (!line) continue;
    let heading = null;
    if (line.startsWith(HEADING_MARK)) {
      const parts = line.slice(1).split(HEADING_MARK);
      heading = `h${parts[0]}`;
      line = parts.slice(1).join(" ").trim();
    }
    if (!line) continue;
    if (/^[.\u00b7\u2022\u00b0_\-\u2013\u2014\s]+$/.test(line)) continue;
    lines.push({ text: line, segments: [line], heading, page: 0 });
  }
  return lines;
}

/* ---------- structured data ---------- */

function typeList(node) {
  const type = node && node["@type"];
  const list = Array.isArray(type) ? type : type ? [type] : [];
  return list.map((entry) => String(entry).replace(/^schema:/i, "").toLowerCase());
}

function cleanText(value) {
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim();
  if (typeof value === "number") return String(value);
  return "";
}

function firstNumber(value) {
  const match = String(value == null ? "" : value).match(/\d{1,4}(?:[.,]\d{1,2})?/);
  if (!match) return null;
  const number = Number(match[0].replace(",", "."));
  return Number.isFinite(number) ? number : null;
}

function offerOf(node) {
  const offers = Array.isArray(node.offers) ? node.offers : node.offers ? [node.offers] : [];
  for (const offer of offers) {
    if (!offer || typeof offer !== "object") continue;
    const spec = Array.isArray(offer.priceSpecification)
      ? offer.priceSpecification[0]
      : offer.priceSpecification;
    const raw =
      offer.price ??
      offer.lowPrice ??
      spec?.price ??
      spec?.minPrice ??
      (typeof offer === "string" ? offer : null);
    if (raw === null || raw === undefined || raw === "") continue;
    const price = firstNumber(raw);
    if (!isPlausiblePrice(price, String(raw))) continue;
    return { price, raw: cleanText(String(raw)), currency: cleanText(offer.priceCurrency || spec?.priceCurrency) };
  }
  return null;
}

export function extractJsonLd(html) {
  const blocks = [];
  const source = String(html || "");
  const pattern = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of source.matchAll(pattern)) {
    const raw = match[1].replace(/<!--[\s\S]*?-->/g, "").trim();
    if (!raw) continue;
    try {
      blocks.push(JSON.parse(raw));
    } catch (error) {
      /* broken JSON-LD is common; fall through to the other layers */
    }
  }
  if (!blocks.length) return { sections: [], items: 0, name: "", currency: "" };

  const sections = [];
  let currency = "";
  let name = "";
  let items = 0;
  let fromMenu = false;

  const section = (sectionName) => {
    const label = sectionName || "Menu";
    const existing = sections.find((entry) => entry.name.toLowerCase() === label.toLowerCase());
    if (existing) return existing;
    const created = { name: label, items: [] };
    sections.push(created);
    return created;
  };

  const visit = (node, sectionName) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const entry of node) visit(entry, sectionName);
      return;
    }
    if (typeof node !== "object") return;

    const types = typeList(node);

    if (!name && (types.includes("restaurant") || types.includes("localbusiness") || types.includes("foodestablishment"))) {
      name = cleanText(node.name);
    }

    if (types.includes("menusection")) {
      const label = cleanText(node.name) || sectionName || "Menu";
      visit(node.hasMenuItem, label);
      visit(node.hasMenuSection, label);
      visit(node.itemListElement, label);
      return;
    }

    if (types.includes("menu")) {
      fromMenu = true;
      if (!name && node.name) name = cleanText(node.name);
      visit(node.hasMenuSection, sectionName);
      visit(node.hasMenuItem, sectionName);
      visit(node.itemListElement, sectionName);
      return;
    }

    if (types.includes("menuitem") || types.includes("product") || types.includes("foodestablishment")) {
      const label = cleanText(node.name);
      const offer = offerOf(node);
      if (label && offer) {
        if (offer.currency && !currency) currency = offer.currency;
        section(sectionName).items.push({
          name: label,
          description: cleanText(node.description),
          price: offer.price,
          raw: offer.raw,
        });
        items += 1;
        return;
      }
    }

    for (const key of ["@graph", "hasMenu", "hasMenuSection", "hasMenuItem", "mainEntity", "itemListElement", "menu"]) {
      if (node[key]) visit(node[key], sectionName);
    }
  };

  for (const block of blocks) visit(block, "");

  const kept = sections.filter((entry) => entry.items.length > 0);
  return { sections: kept, items, name, currency, fromMenu };
}

export function jsonLdName(html) {
  const source = String(html || "");
  const pattern = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const names = [];
  for (const match of source.matchAll(pattern)) {
    try {
      const block = JSON.parse(match[1].replace(/<!--[\s\S]*?-->/g, "").trim());
      const visit = (node) => {
        if (!node) return;
        if (Array.isArray(node)) return node.forEach(visit);
        if (typeof node !== "object") return;
        const types = typeList(node);
        if (
          cleanText(node.name) &&
          (types.includes("restaurant") ||
            types.includes("localbusiness") ||
            types.includes("foodestablishment") ||
            types.includes("organization"))
        ) {
          names.push(cleanText(node.name));
        }
        for (const key of ["@graph", "mainEntity", "publisher", "parentOrganization"]) {
          if (node[key]) visit(node[key]);
        }
      };
      visit(block);
    } catch (error) {
      /* ignore */
    }
  }
  return names[0] || "";
}

/* ---------- microdata ---------- */

export function extractMicrodata(html) {
  const source = String(html || "");
  const itemRe = /itemtype=["'](?:https?:\/\/schema\.org\/)?(MenuItem|Product)["']/gi;
  const sectionRe = /itemtype=["'](?:https?:\/\/schema\.org\/)?MenuSection["']/gi;

  const sectionMarks = [];
  for (const match of source.matchAll(sectionRe)) {
    const window = source.slice(match.index, match.index + 1200);
    const nameMatch = window.match(/itemprop=["']name["'][^>]*content=["']([^"']+)["']/i) ||
      window.match(/itemprop=["']name["'][^>]*>([^<]{1,80})</i);
    sectionMarks.push({ index: match.index, name: nameMatch ? decodeEntities(nameMatch[1]).trim() : "Menu" });
  }

  const indexes = [];
  for (const match of source.matchAll(itemRe)) indexes.push(match.index);

  const sections = [];
  let currency = "";
  let items = 0;

  const push = (sectionName, item) => {
    const label = sectionName || "Menu";
    let section = sections.find((entry) => entry.name.toLowerCase() === label.toLowerCase());
    if (!section) {
      section = { name: label, items: [] };
      sections.push(section);
    }
    section.items.push(item);
    items += 1;
  };

  for (let index = 0; index < indexes.length; index += 1) {
    const start = indexes[index];
    const end = index + 1 < indexes.length ? indexes[index + 1] : Math.min(source.length, start + 4000);
    const chunk = source.slice(start, end);

    const nameMatch = chunk.match(/itemprop=["']name["'][^>]*content=["']([^"']+)["']/i) ||
      chunk.match(/itemprop=["']name["'][^>]*>([\s\S]{0,160}?)<\//i);
    if (!nameMatch) continue;
    const name = stripTags(nameMatch[1]);
    if (!name || name.length > 90) continue;

    const priceMatch = chunk.match(/itemprop=["']price["'][^>]*content=["']([^"']+)["']/i) ||
      chunk.match(/itemprop=["']price["'][^>]*>([^<]{0,24})</i);
    if (!priceMatch) continue;
    const price = firstNumber(priceMatch[1]);
    if (!isPlausiblePrice(price, priceMatch[1])) continue;

    const descMatch = chunk.match(/itemprop=["']description["'][^>]*content=["']([^"']+)["']/i) ||
      chunk.match(/itemprop=["']description["'][^>]*>([\s\S]{0,240}?)<\//i);
    const currencyMatch = chunk.match(/itemprop=["']priceCurrency["'][^>]*content=["']([^"']+)["']/i);
    if (!currency && currencyMatch) currency = currencyMatch[1].trim();

    const sectionMark = [...sectionMarks].reverse().find((mark) => mark.index < start);
    push(sectionMark ? sectionMark.name : "Menu", {
      name,
      description: descMatch ? stripTags(descMatch[1]) : "",
      price,
      raw: String(priceMatch[1]).trim(),
    });
  }

  const kept = sections.filter((entry) => entry.items.length > 0);
  return { sections: kept, items, currency };
}

/* ---------- links ---------- */

const DELIVERY = /(ubereats|deliveroo|just-eat|justeat|doordash|grubhub|opentable|sevenrooms|resy\.com|tock\.|toasttab|square\.site)/i;

function safeUrl(value, base) {
  try {
    return base ? new URL(value, base) : new URL(value);
  } catch (error) {
    return null;
  }
}

/**
 * Anchors that plausibly lead to a menu: a menu page, a menu PDF, or a
 * Google Drive file. Delivery-platform links are demoted because they
 * are not the site's own menu.
 */
export function findMenuLinks(html, pageUrl) {
  const source = String(html || "");
  const base = safeUrl(pageUrl);
  const found = new Map();

  const anchorRe = /<a\b([^>]*)>([\s\S]{0,300}?)<\/a>/gi;
  for (const match of source.matchAll(anchorRe)) {
    const attrs = match[1];
    const label = stripTags(match[2]);
    const hrefMatch = attrs.match(/href=["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const href = decodeEntities(hrefMatch[1]).trim();
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript|data):/i.test(href)) continue;

    const url = safeUrl(href, base);
    if (!url || !/^https?:$/.test(url.protocol)) continue;

    const hay = `${href} ${label}`.toLowerCase();
    const isDrive = /drive\.google\.com\/(?:file\/d|open\?id=|uc\?)/i.test(href);
    const isPdf =
      isDrive || /\.pdf(?:$|[?#])/i.test(url.pathname) || /\.pdf(?:$|[?#])/i.test(href);
    let score = 0;
    if (/\bmenu(s)?\b/.test(hay)) score += 6;
    if (isPdf) score += 6;
    if (isDrive) score += 3;
    if (/\b(food|eat|dining|dine|kitchen|dishes|a la carte)\b/.test(hay)) score += 4;
    if (/\b(drinks?|wine|beer|cocktails?)\b/.test(hay)) score += 2;
    if (/\/(menu|menus|food|eat|dining|drinks|our-menu)(\/|$|\?)/.test(url.pathname.toLowerCase())) score += 4;
    if (DELIVERY.test(url.hostname)) score -= 9;
    if (base && url.hostname === base.hostname) score += 1;
    else score -= 2;
    if (score <= 0) continue;

    const key = url.href.replace(/#.*$/, "");
    const existing = found.get(key);
    if (!existing || existing.score < score) {
      found.set(key, {
        url: key,
        score,
        kind: isPdf ? "pdf" : "page",
        label: label || (isPdf ? "PDF" : ""),
        order: match.index,
      });
    }
  }

  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, 8);
}

/* ---------- page signals ---------- */

export function pageSignals(html) {
  const source = String(html || "");
  const text = htmlToText(source);
  const head = text.slice(0, 4000);
  const menuImages = [...source.matchAll(/<img\b[^>]*>/gi)].filter((tag) =>
    /(menu|food|dinner|lunch|breakfast|drinks|wine)/i.test(tag[0])
  ).length;

  return {
    text,
    textChars: text.length,
    menuImages,
    title: stripTags((source.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || ["", ""])[1]),
    blocked: /just a moment|attention required|access denied|are you a robot|checking your browser|verify you are human|captcha|request unsuccessful/i.test(head),
    jsOnly: /enable javascript|javascript (is )?(required|disabled|turned off)|turn on javascript|requires? javascript/i.test(head),
  };
}

/* ---------- names ---------- */

/* Headings like "Menu" or "Welcome" name the page, not the restaurant. */
const GENERIC_NAMES = /^(menu|menus|our menus?|food|food menu|eat|drinks?|drinks list|home|homepage|welcome|order|order online|book|book a table|reservations?|about|about us|contact|contact us|restaurant|the restaurant|sample menu|festive season|christmas)$/i;

function usableName(value) {
  const name = String(value || "").replace(/\s+/g, " ").trim();
  if (!name || name.length < 2 || name.length > 80) return "";
  if (GENERIC_NAMES.test(name)) return "";
  return name;
}

function fromTitle(value) {
  const parts = String(value || "")
    .split(/\s+[|\u2013\u2014\u00b7:]\s+|\s*[|\u2013\u2014\u00b7]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  for (const part of parts) {
    const usable = usableName(part);
    if (usable) return usable;
  }
  return "";
}

export function detectName(html, pageUrl = "") {
  const source = String(html || "");
  const structured = jsonLdName(source);
  if (structured) return { name: structured, from: "structured data" };

  const siteName = source.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i) ||
    source.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:site_name["']/i);
  if (siteName) {
    const value = usableName(decodeEntities(siteName[1]));
    if (value) return { name: value, from: "og:site_name" };
  }

  const h1 = source.match(/<h1\b[^>]*>([\s\S]{0,200}?)<\/h1>/i);
  if (h1) {
    const value = usableName(stripTags(h1[1]));
    if (value) return { name: value, from: "h1" };
  }

  const title = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title) {
    const value = fromTitle(stripTags(title[1]));
    if (value) return { name: value, from: "title" };
  }

  return { name: nameFromUrl(pageUrl), from: "the address" };
}

export function nameFromUrl(value) {
  const url = safeUrl(value);
  if (!url) return "";
  const host = url.hostname.replace(/^www\./, "");
  const parts = host.split(".").slice(0, -1);
  const base = parts.length ? parts[parts.length - 1] : host;
  return base
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function priceFromText(raw) {
  return parsePrice(raw);
}
