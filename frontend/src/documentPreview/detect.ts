export type PreviewKind =
  | "pdf"
  | "image"
  | "word"
  | "sheet"
  | "csv"
  | "text"
  | "audio"
  | "video"
  /** Recognised, but only offered as a download. */
  | "none";

export interface DetectedFile {
  kind: PreviewKind;
  mime: string;
  /** Reads naturally after "this is", such as "a PDF". */
  label: string;
}

/** A failure whose message is written for the person looking at the preview. */
export class PreviewProblem extends Error {}

export const DAMAGED = "This file couldn't be opened. It may be damaged or incomplete.";
/** Vault files are under 5 MB, so a much larger unpacked size means a zip bomb. */
const MAX_UNPACKED_BYTES = 150 * 1024 * 1024;

const EXTENSION_KIND: Record<string, PreviewKind> = {
  pdf: "pdf",
  jpg: "image",
  jpeg: "image",
  png: "image",
  gif: "image",
  webp: "image",
  bmp: "image",
  avif: "image",
  docx: "word",
  xlsx: "sheet",
  csv: "csv",
  tsv: "csv",
  txt: "text",
  mp3: "audio",
  wav: "audio",
  m4a: "audio",
  mp4: "video",
  webm: "video",
};

export function fileExtension(filename: string): string {
  return /\.([a-z0-9]{1,8})$/i.exec(filename)?.[1].toLowerCase() ?? "";
}

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));

const startsWith = (bytes: Uint8Array, ...signature: number[]) =>
  signature.every((value, index) => bytes[index] === value);

const image = (mime: string, label: string): DetectedFile => ({ kind: "image", mime, label });
const audio = (mime: string): DetectedFile => ({ kind: "audio", mime, label: "an audio file" });
const video = (mime: string): DetectedFile => ({ kind: "video", mime, label: "a video" });
const none = (label: string): DetectedFile => ({
  kind: "none",
  mime: "application/octet-stream",
  label,
});

interface ZipEntry {
  name: string;
  size: number;
}

/** Reads the listing at the end of a zip file. Returns null when it is missing or cut off. */
function zipEntries(bytes: Uint8Array): ZipEntry[] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const earliest = Math.max(0, bytes.length - 22 - 0xffff);
  let end = bytes.length - 22;
  while (end >= earliest && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < earliest) return null;
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) return null;
    const nameLength = view.getUint16(offset + 28, true);
    entries.push({
      name: ascii(bytes, offset + 46, nameLength),
      size: view.getUint32(offset + 24, true),
    });
    offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  return entries;
}

function detectZip(bytes: Uint8Array, extension: string): DetectedFile {
  const entries = zipEntries(bytes);
  if (!entries) {
    if (EXTENSION_KIND[extension]) throw new PreviewProblem(DAMAGED);
    return none("a zip file");
  }
  const has = (prefix: string) => entries.some((entry) => entry.name.startsWith(prefix));
  const office = has("[Content_Types].xml");
  let found = none("a zip file");
  if (office && has("word/")) {
    found = {
      kind: "word",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      label: "a Word document",
    };
  } else if (office && has("xl/workbook.bin")) {
    found = none("a binary Excel workbook (.xlsb)");
  } else if (office && has("xl/")) {
    found = {
      kind: "sheet",
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      label: "an Excel workbook",
    };
  } else if (office && has("ppt/")) {
    found = none("a PowerPoint file");
  } else if (has("META-INF/manifest.xml")) {
    found = none("an OpenDocument file");
  }
  if (
    found.kind !== "none" &&
    entries.reduce((total, entry) => total + entry.size, 0) > MAX_UNPACKED_BYTES
  ) {
    throw new PreviewProblem("This file is too large to preview once it is unpacked.");
  }
  return found;
}

/** Word, Excel and PowerPoint 97–2003 share one container, and so do locked modern files. */
function detectOldOffice(extension: string): DetectedFile {
  if (extension === "doc") return none("an older Word file (.doc)");
  if (extension === "xls") return none("an older Excel file (.xls)");
  if (extension === "ppt") return none("an older PowerPoint file (.ppt)");
  return none("an older or password-protected Office file");
}

function detectMediaBox(bytes: Uint8Array): DetectedFile {
  const brand = ascii(bytes, 8, 4);
  if (/^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(brand)) return none("an iPhone photo (HEIC)");
  if (/^avi[fs]$/.test(brand)) return image("image/avif", "an image");
  if (/^M4[AB] $/.test(brand)) return audio("audio/mp4");
  // Browsers refuse "video/quicktime" even when they can play the file inside.
  return video("video/mp4");
}

function detectBinary(bytes: Uint8Array, extension: string): DetectedFile | null {
  // Some scanners put a few stray bytes before the PDF starts, which readers allow.
  if (ascii(bytes, 0, extension === "pdf" ? 1024 : 5).includes("%PDF-")) {
    return { kind: "pdf", mime: "application/pdf", label: "a PDF" };
  }
  if (startsWith(bytes, 0xff, 0xd8, 0xff)) return image("image/jpeg", "a JPEG image");
  if (startsWith(bytes, 0x89, 0x50, 0x4e, 0x47)) return image("image/png", "a PNG image");
  if (/^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return image("image/gif", "a GIF image");
  if (startsWith(bytes, 0x50, 0x4b, 0x03, 0x04)) return detectZip(bytes, extension);
  if (startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) return detectOldOffice(extension);
  if (ascii(bytes, 0, 5) === "{\\rtf") return none("a rich text file (.rtf)");
  if (startsWith(bytes, 0x49, 0x49, 0x2a, 0x00) || startsWith(bytes, 0x4d, 0x4d, 0x00, 0x2a)) {
    return none("a TIFF image");
  }
  if (ascii(bytes, 0, 4) === "RIFF") {
    const type = ascii(bytes, 8, 4);
    if (type === "WEBP") return image("image/webp", "a WebP image");
    if (type === "WAVE") return audio("audio/wav");
    return none("a video this browser can't play");
  }
  // "BM" alone could start a sentence; a real bitmap also states its own length.
  if (ascii(bytes, 0, 2) === "BM" && bytes[6] === 0 && bytes[7] === 0) {
    return image("image/bmp", "a BMP image");
  }
  if (ascii(bytes, 4, 4) === "ftyp") return detectMediaBox(bytes);
  if (startsWith(bytes, 0x1a, 0x45, 0xdf, 0xa3)) return video("video/webm");
  if (ascii(bytes, 0, 4) === "OggS") return audio("audio/ogg");
  if (ascii(bytes, 0, 4) === "fLaC") return audio("audio/flac");
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return audio("audio/aac");
  if (ascii(bytes, 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2)) {
    return audio("audio/mpeg");
  }
  return null;
}

export function decodeText(bytes: Uint8Array): string {
  if (startsWith(bytes, 0xff, 0xfe)) return new TextDecoder("utf-16le").decode(bytes);
  if (startsWith(bytes, 0xfe, 0xff)) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function looksLikeText(text: string): boolean {
  const sample = text.slice(0, 20_000);
  let control = 0;
  for (let index = 0; index < sample.length; index += 1) {
    const code = sample.charCodeAt(index);
    if (code === 0) return false;
    if (code < 32 && ![9, 10, 12, 13, 27].includes(code)) control += 1;
  }
  return control <= sample.length / 100;
}

const WEB_PAGE = /^\s*(?:<\?xml[^>]*>\s*|<!--[\s\S]*?-->\s*)*<(?:!doctype\s+)?(html|svg|head|body|script|iframe)\b/i;

/** Decides the type from the content. The file name only settles what the content can't. */
export function detectFile(bytes: Uint8Array, filename: string): DetectedFile {
  const extension = fileExtension(filename);
  const binary = detectBinary(bytes, extension);
  if (binary) return binary;

  const text = decodeText(bytes);
  if (looksLikeText(text)) {
    const page = WEB_PAGE.exec(text)?.[1].toLowerCase();
    if (page === "svg" || extension === "svg") return none("an SVG drawing");
    if (page || /^(x?html?|xht|mhtml?|hta)$/.test(extension)) return none("a web page");
    if (EXTENSION_KIND[extension] === "csv") {
      return { kind: "csv", mime: "text/csv", label: "a table of values" };
    }
    return { kind: "text", mime: "text/plain", label: "a plain text file" };
  }
  if (EXTENSION_KIND[extension]) throw new PreviewProblem(DAMAGED);
  return none("a type of file that can't be shown here");
}

/** Explains a file name that promises something else, such as a PDF named photo.jpg. */
export function mismatchNote(filename: string, file: DetectedFile): string | null {
  const extension = fileExtension(filename);
  const expected = EXTENSION_KIND[extension];
  if (!expected || expected === file.kind) return null;
  return `The file name ends in .${extension}, but this is ${file.label}.`;
}
