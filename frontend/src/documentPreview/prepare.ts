import type { PDFDocumentProxy } from "pdfjs-dist";

import {
  DAMAGED,
  decodeText,
  detectFile,
  mismatchNote,
  PreviewProblem,
  type DetectedFile,
} from "./detect";
import type { SheetTable } from "./table";
import type { WorkerReply } from "./workerAnswer";

export interface PageSize {
  width: number;
  height: number;
}

export type PreviewContent =
  | { kind: "pdf"; pdf: PDFDocumentProxy; pages: PageSize[] }
  | { kind: "image" | "audio" | "video"; url: string }
  | { kind: "word"; content: DocumentFragment }
  | { kind: "table"; sheets: SheetTable[] }
  | { kind: "text"; text: string; cut: boolean }
  | { kind: "none"; message: string };

export interface PreparedPreview {
  content: PreviewContent;
  /** Shown when the file name doesn't match what is inside. */
  note: string | null;
  /** Frees the file, its link and any reader. */
  release: () => void;
}

const MAX_TEXT = 500_000;
const READ_TIMEOUT_MS = 30_000;
const nothing = () => {};

function readInWorker<T>(worker: Worker, bytes: Uint8Array, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const finish = (settle: () => void) => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      worker.terminate();
      settle();
    };
    const fail = (message: string) => finish(() => reject(new PreviewProblem(message)));
    const stop = () => finish(() => reject(new DOMException("Closed", "AbortError")));
    const timer = window.setTimeout(
      () => fail("This file took too long to open. Download it to see everything."),
      READ_TIMEOUT_MS,
    );
    signal.addEventListener("abort", stop);
    worker.onmessage = (event: MessageEvent<WorkerReply<T>>) => {
      const reply = event.data;
      if (reply.ok) finish(() => resolve(reply.value));
      else fail(DAMAGED);
    };
    worker.onerror = () => fail("The viewer couldn't start. Check your connection and try again.");
    const buffer = bytes.slice().buffer;
    worker.postMessage(buffer, [buffer]);
  });
}

async function preparePdf(bytes: Uint8Array, signal: AbortSignal) {
  const { CSS_UNITS, openPdf } = await import("./pdf");
  signal.throwIfAborted();
  let opened;
  try {
    opened = await openPdf(bytes);
  } catch (cause) {
    if (cause instanceof Error && cause.name === "PasswordException") {
      const message = "This PDF is locked with a password. Download it, then open it with the password.";
      return { content: { kind: "none", message } as const, release: nothing };
    }
    throw new PreviewProblem(DAMAGED);
  }
  const { pdf, release } = opened;
  try {
    const pages = await Promise.all(
      Array.from({ length: pdf.numPages }, async (_, index) => {
        const { width, height } = (await pdf.getPage(index + 1)).getViewport({ scale: CSS_UNITS });
        return { width, height };
      }),
    );
    return { content: { kind: "pdf", pdf, pages } as const, release };
  } catch {
    release();
    throw new PreviewProblem(DAMAGED);
  }
}

async function prepareContent(
  bytes: Uint8Array,
  file: DetectedFile,
  signal: AbortSignal,
): Promise<{ content: PreviewContent; release: () => void }> {
  switch (file.kind) {
    case "pdf":
      return preparePdf(bytes, signal);
    case "image":
    case "audio":
    case "video": {
      // Labelled with the detected type, so the browser can never treat the file as a web page.
      const url = URL.createObjectURL(new Blob([bytes.slice()], { type: file.mime }));
      return { content: { kind: file.kind, url }, release: () => URL.revokeObjectURL(url) };
    }
    case "word": {
      const worker = new Worker(new URL("./wordWorker.ts", import.meta.url), { type: "module" });
      const html = await readInWorker<string>(worker, bytes, signal);
      const { cleanWordHtml } = await import("./cleanHtml");
      return { content: { kind: "word", content: cleanWordHtml(html) }, release: nothing };
    }
    case "sheet": {
      const worker = new Worker(new URL("./sheetWorker.ts", import.meta.url), { type: "module" });
      const sheets = await readInWorker<SheetTable[]>(worker, bytes, signal);
      return { content: { kind: "table", sheets }, release: nothing };
    }
    case "csv": {
      const { readCsv } = await import("./csv");
      return { content: { kind: "table", sheets: readCsv(decodeText(bytes)) }, release: nothing };
    }
    case "text": {
      const text = decodeText(bytes);
      return {
        content: { kind: "text", text: text.slice(0, MAX_TEXT), cut: text.length > MAX_TEXT },
        release: nothing,
      };
    }
    case "none":
      return {
        content: {
          kind: "none",
          message: `There's no preview for this file because it is ${file.label}. Download it to open it on your device.`,
        },
        release: nothing,
      };
  }
}

export async function preparePreview(
  blob: Blob,
  filename: string,
  signal: AbortSignal,
): Promise<PreparedPreview> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  signal.throwIfAborted();
  const file = detectFile(bytes, filename);
  const { content, release } = await prepareContent(bytes, file, signal);
  if (signal.aborted) {
    release();
    signal.throwIfAborted();
  }
  return { content, note: mismatchNote(filename, file), release };
}
