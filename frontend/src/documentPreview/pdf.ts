// The legacy build carries the polyfills that browsers a year or two old need. With the modern
// build those browsers fail on every PDF.
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import pdfWorker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = pdfWorker;

/** Fonts, character maps and image decoders, fetched from our own site only when a PDF needs one. */
const assets = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(
      [
        "/node_modules/pdfjs-dist/cmaps/*.bcmap",
        "/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}",
        "/node_modules/pdfjs-dist/wasm/{openjpeg,jbig2,qcms_bg}.wasm",
      ],
      { eager: true, import: "default", query: "?url&no-inline" },
    ),
  ).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1), url]),
);

class SiteAssetFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = assets[filename];
    if (!url) throw new Error(`Missing PDF asset ${filename}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`PDF asset ${filename} failed to load`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

/** PDF pages are measured in points; the screen uses 96 pixels for every 72 points. */
export const CSS_UNITS = 96 / 72;

export interface OpenPdf {
  pdf: PDFDocumentProxy;
  release: () => void;
}

export async function openPdf(bytes: Uint8Array): Promise<OpenPdf> {
  const task = getDocument({
    // pdf.js takes ownership of the bytes it is given.
    data: bytes.slice(),
    BinaryDataFactory: SiteAssetFactory,
    useWorkerFetch: false,
    disableWorkerRendering: true,
  });
  const release = () => void task.destroy();
  try {
    return { pdf: await task.promise, release };
  } catch (cause) {
    release();
    throw cause;
  }
}

/** Phones refuse to draw a canvas with more pixels than this. */
const MAX_CANVAS_PIXELS = 16_000_000;

/** Draws one page. `scale` 1 is the page's real size on screen. */
export function drawPage(pdf: PDFDocumentProxy, pageNumber: number, scale: number) {
  let cancelled = false;
  let cancelRender: (() => void) | undefined;
  const promise = pdf.getPage(pageNumber).then(async (page) => {
    if (cancelled) return null;
    const size = page.getViewport({ scale: scale * CSS_UNITS });
    const sharpness = Math.min(
      window.devicePixelRatio || 1,
      Math.sqrt(MAX_CANVAS_PIXELS / (size.width * size.height)),
    );
    const viewport = page.getViewport({ scale: scale * CSS_UNITS * sharpness });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const render = page.render({ canvas, viewport });
    cancelRender = () => render.cancel();
    await render.promise;
    return cancelled ? null : canvas;
  });
  return {
    promise,
    cancel: () => {
      cancelled = true;
      cancelRender?.();
    },
  };
}
