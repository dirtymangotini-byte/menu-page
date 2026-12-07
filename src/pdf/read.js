import * as pdfjs from '../../vendor/pdfjs/pdf.min.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).toString();

const IMAGE_OPS = new Set(
  ['paintImageXObject', 'paintJpegXObject', 'paintInlineImageXObject', 'paintImageMaskXObject']
    .map((name) => pdfjs.OPS?.[name])
    .filter(Boolean),
);

/**
 * The one adapter from pdf.js text content to parser items. Keep the full
 * geometry: width and height drive the row/column pairing, and fontName is
 * carried through so the browser and the fixture harness see the same shape.
 */
export function itemsFromTextContent(content) {
  const items = [];
  for (const item of content?.items || []) {
    if (!item.str || !item.str.trim()) continue;
    items.push({
      str: item.str,
      transform: item.transform,
      width: item.width,
      height: item.height,
      fontName: item.fontName,
    });
  }
  return items;
}

export async function readPdfDocument(doc) {
  const items = [];
  let textChars = 0;

  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageItems = itemsFromTextContent(content);
    for (const item of pageItems) textChars += item.str.trim().length;
    items.push(...pageItems);
  }

  let firstPageHasImage = false;
  try {
    const first = await doc.getPage(1);
    const ops = await first.getOperatorList();
    firstPageHasImage = ops.fnArray.some((fn) => IMAGE_OPS.has(fn));
  } catch {
    firstPageHasImage = false;
  }

  return { doc, items, pageCount: doc.numPages, textChars, firstPageHasImage };
}

export async function readPdfFile(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...data.slice(0, 4)) !== '%PDF') {
    return { error: 'not a PDF' };
  }

  const doc = await pdfjs.getDocument({ data }).promise;
  return readPdfDocument(doc);
}

export async function drawFirstPage(doc, canvas) {
  const page = await doc.getPage(1);
  const viewport = page.getViewport({ scale: 1.4 });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const canvasContext = canvas.getContext('2d');
  await page.render({ canvasContext, viewport }).promise;
  return canvas;
}
