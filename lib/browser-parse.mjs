/* ------------------------------------------------------------------
   Browser entry point for menu extraction: read the PDF text, then
   hand it to the shared heuristics in lib/extract.mjs.
   ------------------------------------------------------------------ */

import { readPdfItems } from "./pdf-browser.mjs";
import { extractMenuFromItems } from "./extract.mjs";

export async function parsePdfFile(file) {
  const items = await readPdfItems(file);
  const result = extractMenuFromItems(items);
  return { ...result, textItems: items.length };
}
