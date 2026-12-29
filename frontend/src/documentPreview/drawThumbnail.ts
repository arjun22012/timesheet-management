import { detectFile } from "./detect";

/** Twice the size on screen, so it stays sharp on high-density displays. */
const WIDTH = 240;
const HEIGHT = 144;

async function readImage(blob: Blob): Promise<ImageBitmap | HTMLCanvasElement> {
  return createImageBitmap(blob);
}

async function readPdfPage(bytes: Uint8Array): Promise<HTMLCanvasElement | null> {
  const { drawPage, openPdf } = await import("./pdf");
  const { pdf, release } = await openPdf(bytes);
  try {
    return await drawPage(pdf, 1, 0.5).promise;
  } finally {
    release();
  }
}

/** Draws a small picture of the file, then lets go of the file itself. */
export async function drawThumbnail(
  blob: Blob,
  filename: string,
  target: HTMLCanvasElement,
): Promise<void> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const file = detectFile(bytes, filename);
  let picture: ImageBitmap | HTMLCanvasElement | null = null;
  if (file.kind === "image") picture = await readImage(new Blob([bytes], { type: file.mime }));
  if (file.kind === "pdf") picture = await readPdfPage(bytes);
  const context = target.getContext("2d");
  if (!picture || !context) throw new Error("No thumbnail for this file");

  const scale = Math.min(WIDTH / picture.width, HEIGHT / picture.height, 1);
  target.width = Math.max(1, Math.round(picture.width * scale));
  target.height = Math.max(1, Math.round(picture.height * scale));
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, 0, 0, target.width, target.height);
  if ("close" in picture) picture.close();
}
