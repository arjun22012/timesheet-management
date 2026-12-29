import { memo, useEffect, useRef, useState } from "react";

import { fetchVaultDocumentBlob, type VaultDocument } from "../api";
import { fileExtension } from "./detect";
import "./documentPreview.css";

/** Large scans take real memory to draw, so thumbnails are made one at a time. */
let queue: Promise<unknown> = Promise.resolve();

function FileIcon({ extension }: { extension: string }) {
  return (
    <span className="doc-thumb-icon">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 2.75h8.5L19 7.25v14H6z" />
        <path d="M14.25 2.75v4.75H19M9 12h7M9 15h7M9 18h4.5" />
      </svg>
      <span>{extension ? extension.toUpperCase() : "FILE"}</span>
    </span>
  );
}

/** The Preview cell: a picture for images and PDFs, a file icon for the rest. */
export const DocumentThumbnail = memo(function DocumentThumbnail({
  document,
  membershipId,
  platform,
  onOpen,
}: {
  document: VaultDocument;
  membershipId?: string | null;
  platform: boolean;
  onOpen: (document: VaultDocument) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  const { id, detected_mime: mime, original_filename: filename } = document;
  const hasPicture = mime === "application/pdf" || mime.startsWith("image/");

  useEffect(() => {
    const button = buttonRef.current;
    if (!hasPicture || !button) return;
    let closed = false;
    const draw = async () => {
      if (closed) return;
      const [{ blob }, { drawThumbnail }] = await Promise.all([
        fetchVaultDocumentBlob(membershipId, id, true, platform),
        import("./drawThumbnail"),
      ]);
      if (closed || !canvasRef.current) return;
      await drawThumbnail(blob, filename, canvasRef.current);
      if (!closed) setDrawn(true);
    };
    // The icon stays when a file can't be drawn; opening it explains why.
    const start = () => {
      queue = queue.then(draw).catch(() => {});
    };
    if (typeof IntersectionObserver === "undefined") {
      start();
      return () => {
        closed = true;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        start();
      },
      { rootMargin: "200px" },
    );
    observer.observe(button);
    return () => {
      closed = true;
      observer.disconnect();
    };
  }, [hasPicture, membershipId, platform, id, filename]);

  return (
    <button
      ref={buttonRef}
      type="button"
      className="ghost-ink doc-thumb"
      aria-label={`Preview ${document.document_type}: ${filename}`}
      aria-haspopup="dialog"
      onClick={(event) => {
        // Safari doesn't focus a clicked button, and closing returns the keyboard here.
        event.currentTarget.focus();
        onOpen(document);
      }}
    >
      <span className="doc-thumb-picture">
        {hasPicture && <canvas ref={canvasRef} hidden={!drawn} />}
        {!drawn && <FileIcon extension={fileExtension(filename)} />}
      </span>
      <span className="doc-thumb-action">Preview</span>
    </button>
  );
});
