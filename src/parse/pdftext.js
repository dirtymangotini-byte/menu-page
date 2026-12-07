import { parsePrice, parsePriceCell } from './prices.js';
import { emptyMenu } from '../store/schema.js';
import { buildDish } from './dish.js';
import { cleanName, isBoilerplate, isUiLabel, looksLikeDescription, looksLikeHeading, looksLikeName, normaliseSpaced, stripLeadingSection, stripNoteSentences } from './wording.js';
import { detectCurrency } from './currency.js';

/** Debug helper: one string per visual row, cells left to right. */
export function linesFromItems(items, yTolerance = 3) {
  const rows = [];
  for (const item of items || []) {
    const str = String(item?.str ?? '');
    if (!str.trim()) continue;
    const x = item.transform ? item.transform[4] : 0;
    const y = item.transform ? item.transform[5] : 0;
    let row = rows.find((candidate) => Math.abs(candidate.y - y) <= yTolerance);
    if (!row) {
      row = { y, cells: [] };
      rows.push(row);
    }
    row.cells.push({ x, str });
  }

  rows.sort((a, b) => b.y - a.y);
  return rows.map((row) =>
    row.cells
      .sort((a, b) => a.x - b.x)
      .map((cell) => cell.str.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim(),
  ).filter(Boolean);
}

function cellsOf(items) {
  const cells = [];
  const seen = new Set();
  for (const item of items || []) {
    const transform = item.transform || [1, 0, 0, 1, 0, 0];
    const raw = String(item.str ?? '');
    let str = raw.replace(/\s+/g, ' ').trim();
    if (!str) continue;
    // "$ 1 0" is a price whose digits were placed as separate glyphs.
    if (/[£$€]/.test(str)) str = str.replace(/(?<=\d)\s+(?=\d)/g, '');
    const x = Number(transform[4]) || 0;
    const y = Number(transform[5]) || 0;
    // Some PDFs draw the same decoration twice (a shadow layer); identical
    // text at the same baseline is one cell.
    const key = `${str}|${x.toFixed(1)}|${y.toFixed(1)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const width = Number(item.width) || 0;
    const height = Math.abs(Number(item.height) || Number(transform[3]) || 10) || 10;
    cells.push({
      str,
      x,
      y,
      xEnd: x + width,
      height,
      leadSpace: /^\s/.test(raw),
      trailSpace: /\s$/.test(raw),
    });
  }
  return cells;
}

/**
 * Rejoin a letter-spacing run that the PDF emitted as separate items, such as
 * "S" + "now Crab C" + "law" + "s". The join is by geometry: a tiny gap or a
 * small overlap, no space glyph at the boundary, and letter characters on both
 * sides. A normal word space is wider than this, so words are not glued.
 */
function joinFragments(cells) {
  const sorted = [...cells].sort((a, b) => a.x - b.x);
  const out = [];
  for (const cell of sorted) {
    const prev = out[out.length - 1];
    if (prev) {
      const gap = cell.x - prev.xEnd;
      const limit = Math.max(1.2, Math.min(prev.height, cell.height) * 0.12);
      const overlap = Math.max(2, Math.min(prev.height, cell.height) * 0.4);
      if (
        gap <= limit && gap >= -overlap
        && !prev.trailSpace && !cell.leadSpace
        && /[A-Za-z]$/.test(prev.str) && /^[A-Za-z]/.test(cell.str)
      ) {
        prev.str += cell.str;
        prev.xEnd = Math.max(prev.xEnd, cell.xEnd);
        prev.trailSpace = cell.trailSpace;
        prev.height = Math.max(prev.height, cell.height);
        continue;
      }
    }
    out.push({ ...cell });
  }
  return out;
}

function rowsOf(cells) {
  const rows = [];
  for (const cell of cells) {
    const tolerance = Math.max(2.5, cell.height * 0.35);
    const row = rows.find((candidate) => Math.abs(candidate.y - cell.y) <= tolerance);
    if (row) {
      row.cells.push(cell);
      row.y = (row.y * (row.cells.length - 1) + cell.y) / row.cells.length;
      row.height = Math.max(row.height, cell.height);
    } else {
      rows.push({ y: cell.y, height: cell.height, cells: [cell] });
    }
  }
  return rows
    .map((row) => ({ ...row, cells: joinFragments(row.cells) }))
    .sort((a, b) => b.y - a.y);
}

function priceColumns(rows) {
  const hits = [];
  for (const row of rows) {
    for (const cell of row.cells) {
      const price = parsePriceCell(cell.str, { allowBare: true });
      if (price) hits.push({ xEnd: cell.xEnd, price });
    }
  }
  hits.sort((a, b) => a.xEnd - b.xEnd);
  const clusters = [];
  for (const hit of hits) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(last.xEnd - hit.xEnd) <= 8) {
      last.members.push(hit);
      last.xEnd = last.xEnd * 0.7 + hit.xEnd * 0.3;
    } else {
      clusters.push({ xEnd: hit.xEnd, members: [hit] });
    }
  }
  return clusters.filter((cluster) => cluster.members.length >= 2);
}

function looksPriced(cell) {
  return Boolean(parsePrice(cell.str) || parsePriceCell(cell.str, { allowBare: true })) || /[£$€]\s?\d/.test(cell.str);
}

/** A real gutter has dish names and prices on both sides, not just a wide
 *  name-to-price gap inside a single column. */
function gutterIsReal(cells, boundary) {
  const left = cells.filter((cell) => cell.x < boundary);
  const right = cells.filter((cell) => cell.x >= boundary);
  const letters = (list) => list.filter((cell) => /[A-Za-z]{2}/.test(cell.str)).length;
  const prices = (list) => list.filter(looksPriced).length;
  return letters(left) >= 3 && letters(right) >= 3 && prices(left) >= 3 && prices(right) >= 3;
}

function findGutter(cells, width) {
  const low = Math.floor(width * 0.2);
  const high = Math.ceil(width * 0.8);
  let bestCrossings = Infinity;
  const candidates = [];

  for (let boundary = low; boundary <= high; boundary += 1) {
    let crossings = 0;
    for (const cell of cells) {
      if (cell.x < boundary && cell.xEnd > boundary) crossings += 1;
    }
    if (crossings > bestCrossings) continue;
    if (!gutterIsReal(cells, boundary)) continue;
    if (crossings < bestCrossings) {
      bestCrossings = crossings;
      candidates.length = 0;
    }
    candidates.push(boundary);
  }

  if (!candidates.length) return null;
  // Centered banners cross any gutter; refusing when too many cells do keeps a
  // single-column menu from being cut in half.
  const cap = Math.max(8, Math.round(cells.length * 0.25));
  if (bestCrossings > cap) return null;
  return candidates[Math.floor(candidates.length / 2)];
}

function columnBounds(cells, width) {
  const boundary = findGutter(cells, width);
  return boundary == null ? [] : [boundary];
}

function rowSegments(cells, allowBareAt) {
  const segments = [];
  let buffer = [];
  let startX = cells[0]?.x ?? 0;

  const bufferText = () => buffer.map((cell) => cell.str).join(' ');

  const emit = (text, price, x, xEnd) => {
    segments.push({ text: text.trim(), price, x, xEnd });
    buffer = [];
  };

  for (const cell of cells) {
    if (/^[\s|•·▪▫–—-]+$/.test(cell.str)) continue;

    const whole = parsePriceCell(cell.str, { allowBare: allowBareAt(cell) });
    if (whole) {
      emit(bufferText(), whole, startX, cell.xEnd);
      startX = cell.xEnd;
      continue;
    }

    const tail = parsePrice(cell.str);
    if (tail) {
      const before = cell.str.slice(0, tail.index).trim();
      // "Chicken $10, Salmon $12, Shrimp $14" is a list of add-on prices,
      // not the price of the dish above it.
      if (/[£$€]\s?\d|\d\s?[£$€]/.test(before)) {
        // "14oz Ribeye $69 | 14oz New York $56" packs several dishes into one
        // cell: split on the bar and keep each pair.
        if (cell.str.includes('|')) {
          for (const part of cell.str.split('|')) {
            const piece = parsePrice(part);
            if (piece) {
              const text = part.slice(0, piece.index).trim();
              if (text) emit(text, piece, startX, cell.xEnd);
            } else if (part.trim()) {
              emit(part.trim(), null, startX, cell.xEnd);
            }
          }
          startX = cell.xEnd;
        } else {
          buffer.push(cell);
        }
        continue;
      }
      if (before) buffer.push({ str: before, x: cell.x, xEnd: cell.x + before.length });
      emit(bufferText(), tail, startX, cell.xEnd);
      startX = cell.xEnd;
      continue;
    }

    if (buffer.length) {
      const gap = cell.x - buffer[buffer.length - 1].xEnd;
      if (gap > 40) emit(bufferText(), null, startX, buffer[buffer.length - 1].xEnd);
    }
    if (!buffer.length) startX = cell.x;
    buffer.push(cell);
  }

  return { segments, tail: bufferText().trim() };
}

function splitNameDescription(text) {
  const value = String(text || '').trim();
  const match = /^(.{2,60}?[.!?])\s+(.+)$/.exec(value);
  if (match) {
    const name = match[1].replace(/[.!?]$/, '').trim();
    if (looksLikeName(name) && looksLikeDescription(match[2])) return { name, description: match[2].trim() };
  }
  const comma = value.indexOf(', ');
  if (comma > 2 && comma < 45) {
    const name = value.slice(0, comma).trim();
    const rest = value.slice(comma + 2).trim();
    if (name.split(/\s+/).length >= 2 && looksLikeName(name) && rest.split(/\s+/).length >= 3) {
      return { name, description: rest };
    }
  }
  if (value.length > 90) {
    const cut = value.indexOf('. ');
    if (cut > 4 && cut < 70) {
      const name = value.slice(0, cut).trim();
      if (looksLikeName(name)) return { name, description: value.slice(cut + 2).trim() };
    }
  }
  return { name: value, description: null };
}

function medianHeight(rows) {
  const heights = rows.map((row) => row.height).sort((a, b) => a - b);
  return heights.length ? heights[Math.floor(heights.length / 2)] : 10;
}

function buildColumn(rows, allowBareAt, currency, nearBottomAt = () => false) {
  const sections = [];
  let section = null;
  let heading = 'Menu';
  let pending = null;
  let last = null;
  let candidates = 0;
  let priced = 0;
  const median = medianHeight(rows);

  const ensure = () => {
    if (!section || section.name !== heading) {
      section = { id: crypto.randomUUID(), name: heading, sourceFile: null, dishes: [] };
      sections.push(section);
    }
    return section;
  };

  const push = (name, price, description = null) => {
    let clean = stripLeadingSection(cleanName(name));
    // "7 OZ." rows under a cut heading belong to that cut.
    if (/^\d{1,3}\s*(?:oz|g|kg|ml|cl|pcs?|pieces?)\.?$/i.test(clean) && heading && heading !== 'Menu') {
      clean = `${heading} ${clean}`.trim();
    }
    if (!clean || clean.length < 2 || isUiLabel(clean)) return null;
    if (isBoilerplate(clean, { priced: Boolean(price) })) return null;
    const body = stripNoteSentences(description);
    if (!price && !body) return null;
    const dish = buildDish({ name: clean, price, description: body, currency: currency?.symbol ?? null });
    ensure().dishes.push(dish);
    last = dish;
    candidates += 1;
    if (dish.price) priced += 1;
    return dish;
  };

  const flush = () => {
    if (!pending) return;
    const block = pending;
    pending = null;
    // An unpriced block is a heading or a fragment; keeping it would steal the
    // price that belongs to the description rows underneath it.
    if (!block.price) return;
    push(block.name, block.price, block.description.join(' ') || null);
  };

  const onText = (text, nearBottom = false) => {
    const value = cleanName(text);
    if (!value || isUiLabel(value)) return;
    if (isBoilerplate(value, { nearBottom })) return;
    if (!pending && /^(all served|served with|choice of|ask your server|please (?:ask|inform|note))/i.test(value)) return;
    if (looksLikeHeading(value, { allowTitle: false })) {
      flush();
      heading = normaliseSpaced(value);
      last = null;
      return;
    }
    if (pending && !pending.price) {
      if (pending.description.length || looksLikeDescription(value) || /[.!?]$/.test(value) || value.split(/\s+/).length >= 4 || !looksLikeName(value)) {
        pending.description.push(value);
        return;
      }
      if (pending.name.length + value.length < 65) {
        pending.name = `${pending.name} ${value}`;
        return;
      }
    }
    if (looksLikeDescription(value) && last && !last.description) {
      last.description = value;
      return;
    }
    flush();
    if (looksLikeName(value)) pending = { name: value, description: [], price: null };
    else candidates += 1;
  };

  for (const row of rows) {
    const { segments, tail } = rowSegments(row.cells, allowBareAt);
    const nearBottom = nearBottomAt(row.y);
    if (!segments.length) {
      onText(tail, nearBottom);
      continue;
    }

    const named = segments.filter((segment) => segment.text);
    const moneyOnly = segments.filter((segment) => !segment.text);

    if (!named.length) {
      const price = moneyOnly[0]?.price;
      if (!price) continue;
      if (pending && !pending.price) {
        pending.price = price;
        flush();
      } else if (last && !last.price) {
        last.price = price.amount;
        last.currency = price.currency || last.currency;
        if (price.raw) last.priceNote = price.raw;
        priced += 1;
      } else if (last && moneyOnly.length > 1) {
        last.priceNote = last.priceNote || `also ${moneyOnly.map((segment) => segment.price.raw).join(', ')}`;
      }
      continue;
    }

    for (const segment of named) {
      // Footer wording and menu notes are page furniture, not dishes.
      if (isBoilerplate(segment.text, { nearBottom, priced: Boolean(segment.price) })) continue;
      // A heading cell can share a row with a side's price ("S I D E S $10");
      // it is a heading, not a dish.
      if (segment.text && looksLikeHeading(cleanName(segment.text), { allowTitle: false })) {
        flush();
        heading = normaliseSpaced(cleanName(segment.text));
        last = null;
        continue;
      }
      if (
        pending && !pending.price
        && (pending.description.length
          || looksLikeDescription(segment.text)
          || /[.!?]$/.test(segment.text)
          || segment.text.split(/\s+/).length >= 6
          || !looksLikeName(segment.text))
      ) {
        pending.description.push(segment.text);
        pending.price = segment.price;
        flush();
        continue;
      }
      const { name, description } = splitNameDescription(segment.text);
      flush();
      if (!name || isUiLabel(name)) continue;
      push(name, segment.price, description);
      if (moneyOnly.length > 1 && last) {
        last.priceNote = last.priceNote || `also ${moneyOnly.map((item) => item.price.raw).join(', ')}`;
      }
    }
  }

  flush();
  return { sections: sections.filter((candidate) => candidate.dishes.length), candidates, priced };
}

/**
 * Build a menu from pdf.js text items by position, not by line of text:
 * rows are found by baseline, menu columns by where their prices align, and
 * each price is paired with the name text beside it (or the block above it).
 */
export function parsePdfItems(items, { sourceUrl = null } = {}) {
  const cells = cellsOf(items);
  if (!cells.length) {
    return { menu: emptyMenu('Menu'), stats: { candidates: 0, priced: 0 }, currency: null };
  }

  const currency = detectCurrency({ text: cells.map((cell) => cell.str).join(' '), url: sourceUrl });
  // Layout (rows, columns, gutter) is computed from every cell, notes included,
  // so recognising a note never changes how dishes are paired. Notes are only
  // skipped when they would become dish text.
  const rows = rowsOf(cells);
  const ys = rows.map((row) => row.y);
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 0;
  const bottomBand = Math.max(12, (maxY - minY) * 0.12);
  const nearBottomAt = (y) => y - minY <= bottomBand;
  const clusters = priceColumns(rows);
  const width = cells.length
    ? Math.max(...cells.map((cell) => cell.xEnd)) - Math.min(...cells.map((cell) => cell.x))
    : 0;
  const bounds = columnBounds(cells, width || 600);
  const allowBareAt = (cell) => clusters.some((cluster) => Math.abs(cluster.xEnd - cell.xEnd) <= 8);
  const columnCount = bounds.length + 1;
  const columns = Array.from({ length: columnCount }, () => []);

  for (const row of rows) {
    const perColumn = Array.from({ length: columnCount }, () => []);
    for (const cell of row.cells) {
      let index = 0;
      while (index < bounds.length && cell.x >= bounds[index]) index += 1;
      perColumn[index].push(cell);
    }
    perColumn.forEach((columnCells, index) => {
      if (columnCells.length) {
        columns[index].push({ y: row.y, height: row.height, cells: columnCells.sort((a, b) => a.x - b.x) });
      }
    });
  }

  const menu = emptyMenu('Menu');
  let candidates = 0;
  let priced = 0;
  for (const column of columns) {
    const built = buildColumn(column, allowBareAt, currency, nearBottomAt);
    menu.sections.push(...built.sections);
    candidates += built.candidates;
    priced += built.priced;
  }

  if (!menu.sections.length) {
    menu.sections.push({ id: crypto.randomUUID(), name: 'Menu', sourceFile: null, dishes: [] });
  }
  return { menu, stats: { candidates: Math.max(candidates, priced), priced }, currency };
}
