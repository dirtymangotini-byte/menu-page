/* ------------------------------------------------------------------
   Paste a restaurant link, get a menu — in the browser, right now.

   fetch page (through a proxy when needed) → read structured data, or
   follow the site's own menu links to a menu page / PDF / Drive file →
   parse with the shared extractor → return sections, or a plain-English
   reason why it could not be done.

   Every route attempt is reported through onProgress as it starts, and
   the whole job runs against a deadline, so the page can always say
   what it is waiting for and can never wait forever.

   Nothing is written here. lib/storage.mjs keeps the result.
   ------------------------------------------------------------------ */

import { detectCurrency, isPlausiblePrice, menuStats, parseMenu, parsePrice, slugify } from "./extract.mjs";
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
/* Nothing waits on the network for longer than this, in total. */
const BUDGET = 45000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class ScrapeError extends Error {
  constructor(code, message, report) {
    super(message);
    this.code = code;
    this.report = report || null;
  }
}

/* The first clause of a fetch error, without the "Could not load…" lead. */
function shortError(error) {
  return String((error && error.message) || "failed").replace(/^Could not load [^.]*\.\s*/, "");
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

function isDocumentUrl(value) {
  return isDriveUrl(value) || /\.pdf(?:$|[?#])/i.test(String(value || ""));
}

const MEDIA = /\.(?:svg|png|jpe?g|webp|gif|ico|mp4|css|js)(?:$|[?#])/i;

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

/* A challenge page is short. A long page that happens to mention a
   captcha in its cookie banner, or "enable JavaScript" in a noscript
   tag, is a real page and must not be thrown away. */
const CHALLENGE = /just a moment|one moment,? please|attention required|access denied|are you a robot|are you a bot|checking your browser|verify you are (a )?human|captcha|request unsuccessful/i;

function blockedPage(text) {
  const value = String(text || "").slice(0, 4000);
  if (value.length > 2500) return false;
  return CHALLENGE.test(value);
}

function looksBlocked(text, signals) {
  const value = String(text || "");
  if (value.length >= 12000) return false;
  return Boolean(signals && signals.blocked) || blockedPage(value);
}

/* "FESTIVE SEASON - Cinnamon Bazaar" is the page, not the restaurant. */
const GENERIC_NAME = /^(menu|menus|our menus?|food|food menu|drinks?|home|homepage|welcome|restaurant|sample menu|festive season|christmas|order|book|reservations?)$/i;

function cleanName(value) {
  const parts = String(value || "")
    .split(/\s+[|–—-]\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const usable = parts.filter((part) => part && !GENERIC_NAME.test(part));
  return (usable[0] || parts[0] || "").trim();
}

function markdownToHtml(text) {
  return String(text)
    /* images first, so a logo is not mistaken for a menu link */
    .replace(/!\[[^\]]{0,160}\]\([^)\s]+\)/g, " ")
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
      items: section.items.filter(
        (item) => item && typeof item.name === "string" && /[a-z]{2}/i.test(item.name)
      ),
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
  const base = candidate("pdf", parsed.sections, {
    currency: parsed.currency,
    note: `${label} linked from ${hostOf(pageUrl)}`,
    pageUrl,
    bonus: 15,
  });
  if (base.priced >= MIN_DISHES) return base;
  // A set menu has no price beside each dish, so read its text that way.
  const set = setMenuCandidate(parsed.text || "", pageUrl, label);
  return set && set.priced > base.priced ? set : base;
}

/* ---------- set menus: one price for the whole thing ---------- */

const PER_PERSON = /(?:£|€|\$)\s?\d{1,4}(?:[.,]\d{1,2})?\s*(?:per person|per head|p\.?\s?p\.?|pp)\b/i;
const SET_HEADING = /^(starters?|to start|first course|small plates|nibbles|snacks|mains?|main courses?|to share|grills?|curries?|sides?|desserts?|puddings?|to finish|cheese|courses?|menu)\b/i;
const LEGEND = /contains gluten|allergen|minimum \d+ people|prices include vat|available on request|our suppliers|inform one of our team|specials? board|genetically modified|may contain small bones|may contain shot|all our ingredients/i;
/* Promo and contact lines that sit on the same page as the menu. */
const PROMO = /download our app|our app to|follow us|instagram|facebook|tiktok|@[a-z0-9_]{2,}|www\.|https?:|\.com\b|\.co\.uk\b|gift voucher|book now|sign up|join us|tag us/i;
/* A line that starts this way is the rest of the line above it. */
const CONTINUES = /^(with|and|or|plus|served|topped|finished|garnished|on a bed|in a |a |an |the |of |carom|chilli|herb|leaf|leaves|salad|sauce|oil|butter|cheese|bread|rice|cream|yoghurt|yogurt|pickle|chutney)\b/i;

/**
 * A festive or set menu lists its dishes without a price each and
 * states one price for the whole meal ("£75.00 per person"). The normal
 * per-line parser sees no prices at all there, so read it separately:
 * headings become sections, short lines become dishes, and the headline
 * price is attached to each of them.
 */
export function setMenuSections(text) {
  const lines = linesFromReadable(text);
  const body = lines.map((line) => line.text).join("\n");
  const priceMatch = body.match(PER_PERSON);
  if (!priceMatch) return null;

  const price = parsePrice(priceMatch[0]);
  if (!isPlausiblePrice(price, priceMatch[0])) return null;

  const headline = priceMatch[0].replace(/\s+/g, " ").trim();
  const sections = [];
  let current = null;

  const openSection = (name) => {
    const clean = String(name).replace(/\s*\([^)]{0,40}\)/g, "").trim();
    const existing = sections.find((section) => section.name.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;
    const created = { name: clean || "Menu", items: [] };
    sections.push(created);
    return created;
  };

  for (const line of lines) {
    const raw = line.text.replace(/\s+/g, " ").trim();
    if (!raw) continue;
    if (PER_PERSON.test(raw) || raw.includes(headline)) continue;
    if (LEGEND.test(raw) || PROMO.test(raw)) continue;
    if (!/[a-z]/i.test(raw)) continue;

    const words = raw.split(" ").filter(Boolean);
    const shouting = raw === raw.toUpperCase() && words.length <= 5;

    // A wrapped dish name continues the line above it.
    const openItem = current && current.items.length ? current.items[current.items.length - 1] : null;
    const cutOff = openItem && /(?:[,:;]|\b(?:with|and|or|plus|the|a|of|in|on))$/i.test(openItem.name);
    if (openItem && (cutOff || CONTINUES.test(raw)) && !line.heading && words.length <= 10) {
      if (cutOff) openItem.name = `${openItem.name} ${raw}`.replace(/,?\s+/g, " ").trim();
      else openItem.description = openItem.description ? `${openItem.description} ${raw}` : raw;
      continue;
    }

    if (words.length <= 6 && (line.heading || shouting || SET_HEADING.test(raw))) {
      current = openSection(raw);
      continue;
    }

    if (words.length < 2 || words.length > 16) continue;
    if (!/[a-z]{2}/i.test(raw)) continue;
    if (/^(minimum|please|our|all|we|book|call|email|www|@|\+)/i.test(raw)) continue;
    if (/[£€$]/.test(raw)) continue;
    // A sentence with a pronoun in it is the story of the menu, not a dish.
    if (words.length >= 8 && /\b(our|we|you|your|my|us)\b/i.test(raw)) continue;
    if (/;/.test(raw)) continue;

    if (!current) current = openSection("Menu");
    current.items.push({ name: raw, description: "", price, raw: headline });
  }

  const kept = sections.filter((section) => section.items.length > 0);
  const total = kept.reduce((count, section) => count + section.items.length, 0);
  if (total < MIN_DISHES) return null;
  return kept;
}

function setMenuCandidate(text, pageUrl, label) {
  const sections = setMenuSections(text);
  if (!sections) return null;
  return candidate("set menu", sections, {
    note: `${label}, with one set price`,
    pageUrl,
  });
}

/* Several PDFs usually mean several menus (festive, Christmas, New
   Year): keep them together, one section group each. */
function mergeDocuments(candidates) {
  const docs = candidates.filter((entry) => entry.level === "pdf" || entry.level === "set menu");
  if (docs.length < 2) return null;

  const seen = new Set();
  const sections = [];
  let currency = "";

  for (const doc of docs) {
    if (!currency && doc.currency) currency = doc.currency;
    for (const section of doc.sections) {
      let name = section.name;
      let suffix = 2;
      while (seen.has(name.toLowerCase())) {
        name = `${section.name} (${suffix})`;
        suffix += 1;
      }
      seen.add(name.toLowerCase());
      sections.push({ name, items: section.items });
    }
  }

  if (sections.length < 2) return null;

  return candidate("set menu", sections, {
    currency,
    note: `${docs.length} menu documents`,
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
    if (MEDIA.test(link.url)) continue;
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

/* ---------- failure wording ---------- */

/**
 * A sentence naming every route that was tried and why it did not work,
 * then what to do about it. "Nothing happens" is not an answer.
 */
function failureMessage(seedUrl, error, attemptsMade) {
  const host = hostOf(seedUrl) || seedUrl;
  const all = (error && error.routes) || [];
  // A route skipped because the clock ran out did not fail; the sentence
  // says the job hit its limit rather than blaming that route.
  const routes = all.filter((route) => !/out of time/.test(route.detail));
  const outOfTime = all.filter((route) => /out of time/.test(route.detail));
  const limit = Math.round(BUDGET / 1000);
  const list = routes.map((route) => `${route.label} — ${route.detail}`).join("; ");
  const timedOut = routes.filter((route) => /no answer/.test(route.detail)).length;
  const refused = routes.filter((route) => /blocked by the browser/.test(route.detail)).length;

  let tail = "Try again in a moment — the routes often work on a second attempt.";
  if (routes.length && refused === routes.length) {
    tail =
      "Every route was refused by this browser, which usually means the phone is offline or the proxies are down. Check the connection and try once more.";
  } else if (routes.length && timedOut === routes.length) {
    tail =
      "Nothing answered in time, so the connection is slow or the site is unresponsive. Try once more, or paste the address of the menu PDF, which is a smaller download.";
  } else if (timedOut) {
    tail = "Some routes timed out, so the connection is slow. Try once more, or paste the address of the menu PDF.";
  } else if (outOfTime.length) {
    tail = `It stopped at the ${limit}s limit. Try once more, or paste the address of the menu PDF, which is a smaller download.`;
  } else if (!routes.length && attemptsMade) {
    tail = "The network did not answer. Check the connection and try again.";
  }

  const lead = list ? `${host} did not load. Tried: ${list}.` : `${host} did not load.`;
  return `${lead} ${tail}`;
}

/* ---------- the scrape ---------- */

export async function scrapeRestaurant(rawUrl, onProgress = () => {}, options = {}) {
  const startedAt = Date.now();
  const deadline = startedAt + (options.budget || BUDGET);
  const signal = options.signal || null;

  const seedUrl = normaliseUrl(rawUrl);
  if (!seedUrl) {
    throw new ScrapeError(
      "bad-url",
      "That does not look like a web address. Try something like thespoon.example/menu."
    );
  }

  const report = { tried: [], links: [], level: "", priced: 0, ms: 0 };
  const candidates = [];
  let seedHtml = "";
  let signals = null;
  let pageUrl = seedUrl;

  onProgress({ step: "fetch", message: `Opening ${hostOf(seedUrl) || seedUrl}…` });

  let seed = null;
  let sawBlock = false;
  let lastError = null;

  for (const variant of urlVariants(seedUrl)) {
    try {
      const got = await fetchThrough(variant, {
        signal,
        deadline,
        onAttempt: (info) =>
          onProgress({ step: "route", message: `Trying ${info.label}…`, attempt: info }),
      });
      report.tried.push({ url: variant, via: got.viaLabel, kind: got.kind, routes: got.routes });

      if (got.kind === "pdf") {
        seed = got;
        pageUrl = variant;
        break;
      }

      const sig = pageSignals(got.text);
      if (looksBlocked(got.text, sig)) {
        sawBlock = true;
        report.tried.push({ url: variant, via: got.viaLabel, kind: "blocked", routes: got.routes });
        continue;
      }

      seed = got;
      pageUrl = variant;
      signals = sig;
      break;
    } catch (error) {
      if (error && error.stopped) {
        throw new ScrapeError("stopped", "Stopped before the page loaded. Nothing was saved.", report);
      }
      lastError = error;
      report.tried.push({
        url: variant,
        via: "",
        kind: "failed",
        error: shortError(error),
        routes: error.routes || [],
      });
    }
  }

  if (!seed) {
    if (sawBlock) {
      throw new ScrapeError(
        "blocked",
        `${hostOf(seedUrl)} answers with a bot check (or needs JavaScript) instead of the page, so there is no menu to read. Nothing was saved. Paste the address of the menu PDF — or a Google Drive menu link — and it can be read directly.`,
        report
      );
    }
    throw new ScrapeError(
      "fetch-failed",
      failureMessage(seedUrl, lastError, report.tried.length),
      report
    );
  }

  if (seed.kind === "pdf") {
    onProgress({ step: "read", message: `Reading the PDF from ${seed.viaLabel}…` });
    candidates.push(await pdfCandidate(seed.bytes, pageUrl, "the PDF at that address"));
  } else {
    seedHtml = seed.kind === "html" ? seed.text : "";
    onProgress({ step: "parse", message: `Found the page via ${seed.viaLabel}. Reading the dishes…` });
    candidates.push(...structuredCandidates(seedHtml, pageUrl));
    candidates.push(
      textCandidate(seedHtml, seed.text, pageUrl, seed.kind === "html" ? "the page" : "the readable text")
    );

    if (isDocumentUrl(seedUrl)) {
      const set = setMenuCandidate(seed.text, pageUrl, "the menu document");
      if (set) candidates.push(set);
    }

    const anchorSource = seedHtml || markdownToHtml(seed.text);
    const links = pickLinks(anchorSource, seedUrl);

    for (const link of links) {
      if (signal && signal.aborted) {
        throw new ScrapeError("stopped", "Stopped. Nothing was saved.", report);
      }

      // Stop early when the page Mango pasted already holds the menu, or
      // when three menu documents have been read; otherwise keep going,
      // because separate PDFs are usually separate menus.
      const seedKeyNow = seedUrl.replace(/\/+$/, "");
      const seedHasMenu = candidates.some(
        (entry) => entry.priced >= 8 && entry.pageUrl.replace(/\/+$/, "") === seedKeyNow
      );
      const documents = candidates.filter(
        (entry) => entry.level === "pdf" || entry.level === "set menu"
      ).length;
      if (seedHasMenu || documents >= 3) break;
      // No point opening another page when there is barely time to read
      // it; the deadline would cut it off mid-download.
      if (deadline - Date.now() < 6000) break;

      onProgress({ step: "follow", message: `Reading ${linkLabel(link)}…` });
      await sleep(REQUEST_GAP);
      const target = normaliseUrl(link.url);
      try {
        const got = await fetchThrough(target, {
          signal,
          deadline,
          onAttempt: (info) =>
            onProgress({
              step: "route",
              message: `Reading ${linkLabel(link)} — trying ${info.label}…`,
              attempt: info,
            }),
        });
        report.tried.push({ url: link.url, via: got.viaLabel, kind: got.kind, routes: got.routes });
        report.links.push({ url: link.url, via: got.viaLabel, kind: got.kind });

        if (got.kind === "pdf") {
          candidates.push(await pdfCandidate(got.bytes, link.url, linkLabel(link)));
          continue;
        }

        if (looksBlocked(got.text, pageSignals(got.text))) continue;

        const html = got.kind === "html" ? got.text : "";
        candidates.push(...structuredCandidates(html, link.url));
        candidates.push(
          textCandidate(html, got.text, link.url, got.kind === "html" ? "a linked page" : "the readable text")
        );

        if (isDocumentUrl(target)) {
          const set = setMenuCandidate(got.text, link.url, linkLabel(link));
          if (set) candidates.push(set);
        }
      } catch (error) {
        if (error && error.stopped) {
          throw new ScrapeError("stopped", "Stopped. Nothing was saved.", report);
        }
        report.tried.push({
          url: link.url,
          via: "",
          kind: "failed",
          error: shortError(error),
          routes: error.routes || [],
        });
      }
    }
  }

  if (!candidates.length) {
    throw new ScrapeError(
      "empty",
      `Nothing readable came back from ${hostOf(seedUrl) || seedUrl}. The site may only work in a normal browser tab.`,
      report
    );
  }

  onProgress({ step: "choose", message: "Comparing what the page and its menus contained…" });

  // One document, one reading: a PDF that also read as a set menu should
  // not arrive twice.
  const setMenus = new Map();
  for (const entry of candidates) {
    if (entry.level === "set menu") setMenus.set(entry.pageUrl, entry);
  }
  if (setMenus.size) {
    const deduped = candidates.filter((entry) => {
      if (entry.level !== "pdf") return true;
      const set = setMenus.get(entry.pageUrl);
      return !set || set.priced <= entry.priced;
    });
    candidates.length = 0;
    candidates.push(...deduped);
  }

  const merged = mergeDocuments(candidates);
  if (merged) candidates.push(merged);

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

  const name =
    cleanName(detectName(seedHtml || titleStub(seed.text), seedUrl).name) ||
    nameFromUrl(seedUrl) ||
    "Untitled menu";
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
      }, via ${seed.viaLabel}`,
      itemCount: stats.items,
      sectionCount: best.sectionsCount,
    },
    sections: best.sections,
  };

  onProgress({ step: "done", message: `Found ${stats.items} dishes.` });
  return { ok: true, menu, report };
}

/* The reader proxy reports the page title in its header; that is the
   only place a name comes from when the page arrives as markdown. */
function titleStub(text) {
  const match = String(text || "").match(/^Title:\s*(.+)$/m);
  return match ? `<title>${match[1].trim()}</title>` : "";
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
    return `Only ${best.priced} dish${
      best.priced === 1 ? "" : "es"
    } with a price came back, which is not enough to call it a menu. If the menu is a PDF or a Google Drive file, paste that address instead.`;
  }
  return `Only ${best.priced} priced dishes came back from a page with a lot of other text, so this looks like web copy rather than a menu. If the menu is a PDF or a Google Drive file, paste that address instead.`;
}
