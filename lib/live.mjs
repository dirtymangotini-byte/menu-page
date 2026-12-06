/* ------------------------------------------------------------------
   Paste a restaurant link, get a menu — in the browser, right now.

   fetch page (through a proxy when needed) → read structured data, or
   follow the site's own menu links to a menu page / PDF / Drive file →
   parse with the shared extractor → return sections, or a plain-English
   reason why it could not be done.

   Nothing is written here. lib/storage.mjs keeps the result.
   ------------------------------------------------------------------ */

import {
  detectCurrency,
  isPlausiblePrice,
  linesFromText,
  menuStats,
  parseMenu,
  slugify,
} from "./extract.mjs";
import {
  detectName,
  extractJsonLd,
  extractMicrodata,
  findMenuLinks,
  linesFromHtml,
  nameFromUrl,
  pageSignals,
} from "./site.mjs";
import { fetchThrough, hostOf } from "./fetchers.mjs";
import { parsePdfBytes } from "./browser-parse.mjs";

/* How many of the page's own links we are willing to open. */
const MAX_LINKS = 4;
/* A pause between requests, so a site is not hammered. */
const REQUEST_GAP = 450;
/* Fewer dishes than this is not a menu. */
const MIN_DISHES = 3;
/* Characters of prose per dish before "this is a web page, not a menu". */
const PROSE_PER_DISH = 400;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class ScrapeError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/* ---------- addresses ---------- */

export function normaliseUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  let candidate = value;
  if (!/^https?:\/\//i.test(candidate)) {
    if (/^[\w-]+(\.[\w-]+)+/.test(candidate)) candidate = `https://${candidate}`;
    else return "";
  }

  let url;
  try {
    url = new URL(candidate);
  } catch (error) {
    return "";
  }
  if (!/^https?:$/.test(url.protocol)) return "";

  // Google Drive: a file/d/<id> link is a download once it is rewritten.
  const drive =
    url.pathname.match(/\/file\/d\/([\w-]{10,})/) ||
    (url.hostname.includes("drive.google.com") && url.searchParams.get("id"));
  if (drive && drive[1]) {
    return `https://drive.google.com/uc?export=download&id=${drive[1]}`;
  }

  return url.href;
}

export function isDriveUrl(value) {
  return /drive\.google\.com/i.test(String(value || ""));
}

function markdownToHtml(text, baseUrl) {
  return String(text)
    .replace(/\[([^\]]{0,120})\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/<(https?:\/\/[^>\s]+)>/g, '<a href="$1">$1</a>')
    .replace(/\n{2,}/g, "\n")
    .replace(/\n/g, "<br>");
}

/* ---------- candidates ---------- */

function countPriced(sections) {
  return sections.reduce(
    (total, section) =>
      total + section.items.filter((item) => isPlausiblePrice(item.price, item.raw)).length,
    0
  );
}

function candidate(level, sections, extra = {}) {
  const priced = countPriced(sections);
  return {
    level,
    sections,
    priced,
    sectionsCount: sections.length,
    currency: extra.currency || "",
    note: extra.note || "",
    pageUrl: extra.pageUrl || "",
    score: priced + (sections.length > 1 ? 4 : 0) + (extra.bonus || 0),
  };
}

function structuredCandidates(html, pageUrl) {
  const out = [];
  if (!html) return out;

  const jsonLd = extractJsonLd(html);
  if (jsonLd.items >= 3) {
    out.push(
      candidate("structured data", jsonLd.sections, {
        currency: jsonLd.currency,
        note: `schema.org menu data on ${hostOf(pageUrl)}`,
        pageUrl,
        bonus: 25,
      })
    );
  }

  const microdata = extractMicrodata(html);
  if (microdata.items >= 3) {
    out.push(
      candidate("microdata", microdata.sections, {
        currency: microdata.currency,
        note: `schema.org microdata on ${hostOf(pageUrl)}`,
        pageUrl,
        bonus: 22,
      })
    );
  }

  return out;
}

function textCandidate(html, text, pageUrl, label) {
  const lines = html ? linesFromHtml(html) : linesFromText(text);
  const parsed = parseMenu(lines, { currency: "" });
  return candidate("page text", parsed.sections, {
    currency: parsed.currency,
    note: `${label} on ${hostOf(pageUrl)}`,
    pageUrl,
  });
}

async function pdfCandidate(bytes, pageUrl, label) {
  const parsed = await parsePdfBytes(bytes);
  return candidate("pdf", parsed.sections, {
    currency: parsed.currency,
    note: `${label} linked from ${hostOf(pageUrl)}`,
    pageUrl,
    bonus: 15,
  });
}

/* Open the page's own menu links, in the order they appear on the page. */
function pickLinks(html, pageUrl) {
  const found = findMenuLinks(html, pageUrl);
  const chosen = [];
  const seen = new Set();
  for (const link of found) {
    if (chosen.length >= MAX_LINKS) break;
    if (seen.has(link.url)) continue;
    seen.add(link.url);
    chosen.push(link);
  }
  return chosen.sort((a, b) => (a.order || 0) - (b.order || 0));
}

function linkLabel(link) {
  if (link.label) return link.label;
  if (isDriveUrl(link.url)) return "a Google Drive menu";
  return link.kind === "pdf" ? "a linked PDF" : "a linked page";
}

/* ---------- the scrape ---------- */

export async function scrapeRestaurant(rawUrl, onProgress = () => {}) {
  const startedAt = Date.now();
  const seedUrl = normaliseUrl(rawUrl);
  if (!seedUrl) {
    throw new ScrapeError("bad-url", "That does not look like a web address. Try something like thespoon.example/menu.");
  }

  const report = { tried: [], links: [], level: "", priced: 0 };
  const candidates = [];
  let seedHtml = "";
  let signals = null;

  onProgress({ step: "fetch", message: `Opening ${hostOf(seedUrl) || seedUrl}…` });

  const seed = await fetchThrough(seedUrl);
  report.tried.push({ url: seedUrl, via: seed.viaLabel, kind: seed.kind });

  if (seed.kind === "pdf") {
    onProgress({ step: "read", message: "Reading the PDF…" });
    candidates.push(await pdfCandidate(seed.bytes, seedUrl, "the PDF at that address"));
  } else {
    seedHtml = seed.kind === "html" ? seed.text : "";
    signals = pageSignals(seedHtml || seed.text);
    if (signals.blocked) {
      throw new ScrapeError(
        "blocked",
        `${hostOf(seedUrl)} is refusing automated visits (a bot check or Cloudflare page came back instead of the menu). Nothing was saved.`
      );
    }

    candidates.push(...structuredCandidates(seedHtml, seedUrl));
    candidates.push(
      textCandidate(seedHtml, seed.text, seedUrl, seed.kind === "html" ? "the page" : "the readable text")
    );

    const anchorSource = seedHtml || markdownToHtml(seed.text, seedUrl);
    const links = pickLinks(anchorSource, seedUrl);

    for (const link of links) {
      if (candidates.some((entry) => entry.priced >= 8 && entry.level !== "page text")) break;
      onProgress({ step: "follow", message: `Reading ${linkLabel(link)}…` });
      await sleep(REQUEST_GAP);
      const target = normaliseUrl(link.url);
      try {
        const got = await fetchThrough(target);
        report.tried.push({ url: link.url, via: got.viaLabel, kind: got.kind });
        report.links.push({ url: link.url, via: got.viaLabel, kind: got.kind });

        if (got.kind === "pdf") {
          candidates.push(await pdfCandidate(got.bytes, link.url, linkLabel(link)));
        } else {
          const html = got.kind === "html" ? got.text : "";
          const nested = pageSignals(html || got.text);
          if (nested.blocked) continue;
          candidates.push(...structuredCandidates(html, link.url));
          candidates.push(textCandidate(html, got.text, link.url, link.kind === "page" ? "a linked page" : "the readable text"));
        }
      } catch (error) {
        report.tried.push({ url: link.url, via: "", kind: "failed", error: error.message });
      }
    }
  }

  if (!candidates.length) {
    throw new ScrapeError(
      "empty",
      `Nothing readable came back from ${hostOf(seedUrl) || seedUrl}. The site may only work in a normal browser tab.`
    );
  }

  // The page Mango pasted is the page they meant, so prefer it when it
  // already reads like a menu; otherwise take the best linked source.
  const seedKey = seedUrl.replace(/\/+$/, "");
  const seedCandidates = candidates.filter(
    (entry) => entry.pageUrl.replace(/\/+$/, "") === seedKey
  );
  const seedBest = seedCandidates.reduce(
    (top, entry) => (!top || entry.score > top.score ? entry : top),
    null
  );
  const overall = candidates.reduce(
    (top, entry) => (!top || entry.score > top.score ? entry : top),
    null
  );
  const best = seedBest && seedBest.priced >= 5 ? seedBest : overall;

  report.level = best.level;
  report.priced = best.priced;
  report.sections = best.sectionsCount;
  report.ms = Date.now() - startedAt;

  const proseChars = signals ? signals.textChars : 0;
  const tooThin =
    best.priced < MIN_DISHES || (best.priced < 5 && proseChars > best.priced * PROSE_PER_DISH);

  if (tooThin) {
    return {
      ok: false,
      reason: describeRefusal(best, signals),
      found: {
        sections: best.sections,
        priced: best.priced,
        level: best.level,
      },
      report,
    };
  }

  const name =
    detectName(seedHtml, seedUrl).name || nameFromUrl(seedUrl) || "Untitled menu";
  const currency =
    best.currency ||
    detectCurrency(
      best.sections.flatMap((section) => section.items.map((item) => item.raw || ""))
    );

  const stats = menuStats({ sections: best.sections });
  const now = new Date();

  const menu = {
    name,
    slug: slugify(name),
    source: seedUrl,
    sourcePage: best.pageUrl && best.pageUrl !== seedUrl ? best.pageUrl : "",
    currency: /^[A-Z]{3}$/.test(currency) ? currency : "GBP",
    fetchedAt: now.toISOString(),
    updatedAt: now.toISOString().slice(0, 10),
    confidence: {
      level: best.level,
      note: `read from ${best.note || best.pageUrl} — ${best.priced} priced dishes in ${best.sectionsCount} section${best.sectionsCount === 1 ? "" : "s"}`,
      itemCount: stats.items,
      sectionCount: best.sectionsCount,
    },
    sections: best.sections,
  };

  onProgress({ step: "done", message: `Found ${stats.items} dishes.` });
  return { ok: true, menu, report };
}

function describeRefusal(best, signals) {
  if (signals && signals.menuImages > 0 && signals.textChars < 1500) {
    return "The menu on that site is a picture, not text, so there is nothing to read. Save the menu as a PDF and use the PDF route, or type it in.";
  }
  if (signals && signals.jsOnly) {
    return "That site builds its menu in JavaScript, so the page arrives empty. Open the restaurant's menu PDF instead, or type the menu in.";
  }
  if (best.priced === 0) {
    return "No prices were found on that page or the menu links it points to. It may be a news or booking page rather than the menu.";
  }
  if (best.priced < MIN_DISHES) {
    return `Only ${best.priced} dish${best.priced === 1 ? "" : "es"} with a price came back, which is not enough to call it a menu.`;
  }
  return `Only ${best.priced} priced dishes came back from a page with a lot of other text, so this looks like web copy rather than a menu.`;
}
