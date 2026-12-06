/* ------------------------------------------------------------------
   Browser entry point for menu extraction: read PDF bytes, then hand
   the text to the shared heuristics in lib/extract.mjs.

   Works for a file from the input (File) and for bytes fetched from a
   URL (ArrayBuffer / Uint8Array), which is how live menus arrive.
   ------------------------------------------------------------------ */

import { readPdfItems } from "./pdf-browser.mjs";
import { extractMenuFromItems } from "./extract.mjs";

export async function parsePdfBytes(bytes) {
  const items = await readPdfItems(bytes);
  const result = extractMenuFromItems(items);
  // The raw text is kept too: a set menu states one price for the whole
  // thing, which the per-line parser cannot see.
  const text = items.map((item) => item.text).join("\n");
  return { ...result, textItems: items.length, text };
}

export async function parsePdfFile(file) {
  return parsePdfBytes(await file.arrayBuffer());
}
