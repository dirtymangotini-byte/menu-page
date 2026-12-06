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

/* Sites put a bot check in front of some paths and not others, so a
   page is tried with and without its trailing slash. */
function urlVariants(url) {
  const list = [url];
  try {
    const parsed = new URL(url);
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
      const bare = new URL(url);
      bare.pathname = bare.pathname.replace(/\/+$/, "");
      list.push(bare.href);
    }
  } catch (error) {
    /* keep the single variant */
  }
  return list;
}

function blockedPage(text) {
  return /just a moment|one moment|attention required|access denied|are you a robot|are you a bot|checking your browser|verify you are (a )?human|captcha|request unsuccessful|enable javascript/i.test(
    String(text || "").slice(0, 4000)
  );
}

function markdownToHtml(text) {
  return String(text)
    .replace(/\[([^\]]{0,120})\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/<(https?:\/\/[^>\s]+)>/g, '<a href="$1">$1</a>')
    .replace(/\n{2,}/g, "\n")
    .replace(/\n/g, "<br>");
}

/* ---------- readable text (the proxy returns markdown, not HTML) ---------- */

/**
 * Text from a reader proxy as parseMenu() lines. The reader adds a
 * header (Title, URL Source, Pages…) before "Markdown Content:", which
 * would otherwise be read as dishes, and marks headings with #.
 */
export function linesFromReadable(text) {
  let body = String(text || "");
  const marker = body.indexOf("Markdown Content:");
  if (marker >= 0) body = body.slice(marker + "Markdown Content:".length);

  const lines = [];
  for (const raw of body.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;

    let heading = null;
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      heading = `h${headingMatch[1].length}`;
      line = headingMatch[2].trim();
    }

    line = line
      .replace(/^>\s*/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/\*\*/g, "")
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .trim();

    if (!line) continue;
    lines.push({ text: line, segments: [line], heading, page: 0 });
  }
  return lines;
}

/* ---------- candidates ---------- */

/* A name with no letters in it ("Number of Pages: 1", "11.50  59.00")
   is page furniture, not a dish. */
function tidy(sections) {
  return sections
    .map((section) => ({
      name: section.name,
      items: section.items.filter((item) => item && typeof item.name === "string" && /[a-z]{2}/i.test(item.name)),
    }))
    .filter((section) => section.items.length > 0);
}

function countPriced(sections) {
  return sections.reduce(
    (total, section) =>
      total + section.items.filter((item) => isPlausiblePrice(item.price, item.raw)).length,
    0
  );
}

function candidate(level, sections, extra = {}) {
  const clean = tidy(sections);
  const priced = countPriced(clean);
  return {
    level,
    sections: clean,
    priced,
    sectionsCount: clean.length,
    currency: extra.currency || "",
    note: extra.note || "",
    pageUrl: extra.pageUrl || "",
    score: priced + (clean.length > 1 ? 4 : 0) + (extra.bonus || 0),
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
  const lines = html ? linesFromHtml(html) : linesFromReadable(text);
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
    throw new ScrapeError(
      "bad-url",
      "That does not look like a web address. Try something like thespoon.example/menu."
    );
  }

  const report = { tried: [], links: [], level: "", priced: 0 };
  const candidates = [];
  let seedHtml = "";
  let signals = null;
  let pageUrl = seedUrl;

  onProgress({ step: "fetch", message: `Opening ${hostOf(seedUrl) || seedUrl}…` });

  let seed = null;
  let sawBlock = false;

  for (const variant of urlVariants(seedUrl)) {
    try {
      const got = await fetchThrough(variant);
      report.tried.push({ url: variant, via: got.viaLabel, kind: got.kind });

      if (got.kind === "pdf") {
        seed = got;
        pageUrl = variant;
        break;
      }

      const sig = pageSignals(got.kind === "html" ? got.text : got.text);
      const blocked = sig.blocked || blockedPage(got.text);
      if (blocked) {
        sawBlock = true;
        continue;
      }

      seed = got;
      pageUrl = variant;
      signals = sig;
      break;
    } catch (error) {
      report.tried.push({ url: variant, via: "", kind: "failed", error: error.message });
    }
  }

  if (!seed) {
    if (sawBlock) {
      throw new ScrapeError(
        "blocked",
        `${hostOf(seedUrl)} is answering with a bot check (or needs JavaScript) instead of the page, so there is no menu to read. Nothing was saved. Paste the address of the menu PDF — or a Google Drive menu link — and it can be read directly.`
      );
    }
    const failures = report.tried.filter((t) => t.error).map((t) => t.error);
    throw new ScrapeError(
      "fetch-failed",
      `That site would not load from this page. ${
        failures.length ? failures[0].replace(/^Could not load [^.]*\. /, "") : ""
      } Try again in a moment, or paste the address of the menu PDF (or a Google Drive menu link) — those can be read directly.`
    );
  }

  if (seed.kind === "pdf") {
    onProgress({ step: "read", message: "Reading the PDF…" });
    candidates.push(await pdfCandidate(seed.bytes, pageUrl, "the PDF at that address"));
  } else {
    seedHtml = seed.kind === "html" ? seed.text : "";
    candidates.push(...structuredCandidates(seedHtml, pageUrl));
    candidates.push(
      textCandidate(seedHtml, seed.text, pageUrl, seed.kind === "html" ? "the page" : "the readable text")
    );

    const anchorSource = seedHtml || markdownToHtml(seed.text);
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
          if (blockedPage(got.text)) continue;
          candidates.push(...structuredCandidates(html, link.url));
          candidates.push(
            textCandidate(html, got.text, link.url, got.kind === "html" ? "a linked page" : "the readable text")
          );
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
  const seedCandidates = candidates.filter((entry) => entry.pageUrl.replace(/\/+$/, "") === seedKey);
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

  const name = detectName(seedHtml, seedUrl).name || nameFromUrl(seedUrl) || "Untitled menu";
  const currency =
    best.currency ||
    detectCurrency(best.sections.flatMap((section) => section.items.map((item) => item.raw || "")));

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
      note: `read from ${best.note || best.pageUrl} — ${best.priced} priced dishes in ${best.sectionsCount} section${
        best.sectionsCount === 1 ? "" : "s"
      }`,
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
    return `Only ${best.priced} dish${best.priced === 1 ? "" : "es"} with a price came back, which is not enough to call it a menu. If the menu is a PDF or a Google Drive file, paste that address instead.`;
  }
  return `Only ${best.priced} priced dishes came back from a page with a lot of other text, so this looks like web copy rather than a menu. If the menu is a PDF or a Google Drive file, paste that address instead.`;
}
