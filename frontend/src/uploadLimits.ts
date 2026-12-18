/** Shared upload size: files 5 MB or larger are rejected. */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const UPLOAD_TOO_LARGE = "Uploaded file must be under 5 MB.";

export function uploadSizeError(file: File): string | null {
  return file.size >= MAX_UPLOAD_BYTES ? UPLOAD_TOO_LARGE : null;
}
