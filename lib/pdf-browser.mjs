/* ------------------------------------------------------------------
   Browser-side PDF text reading.

   pdf.js is vendored at vendor/pdfjs/ and loaded on demand with a
   script tag, so the library is fetched only when someone actually
   parses a PDF. No CDN, no network beyond this origin.
   ------------------------------------------------------------------ */

let loading = null;

function resolvePdfjs() {
  return (
    (typeof window !== "undefined" && (window.pdfjsLib || window["pdfjs-dist/build/pdf"])) || null
  );
}

export function loadPdfjs() {
  const existing = resolvePdfjs();
  if (existing) return Promise.resolve(existing);
  if (loading) return loading;

  loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = new URL("../vendor/pdfjs/pdf.min.js", import.meta.url).href;
    script.async = true;
    script.onload = () => {
      const pdfjs = resolvePdfjs();
      if (!pdfjs) {
        reject(new Error("The PDF reader loaded but did not start."));
        return;
      }
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "../vendor/pdfjs/pdf.worker.min.js",
        import.meta.url
      ).href;
      resolve(pdfjs);
    };
    script.onerror = () => {
      loading = null;
      reject(
        new Error(
          "The PDF reader is not in this repository yet. Run the \u201cVendor pdf.js\u201d workflow once, then reload this page."
        )
      );
    };
    document.head.append(script);
  });

  return loading;
}

/** Returns [{ text, x, y, width, height, page }] for every text item. */
export async function readPdfItems(file) {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;

  try {
    const items = [];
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
    return items;
  } finally {
    await doc.destroy();
  }
}
