import { useState } from "react";

import { openStoredDocument, type StoredDocument } from "./api";

export function StoredDocumentList({
  documents,
  hiddenCount = 0,
  hiddenNote,
  emptyMessage = "No files uploaded yet.",
}: {
  documents: StoredDocument[];
  hiddenCount?: number;
  hiddenNote?: string;
  emptyMessage?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const open = async (documentId: string) => {
    setOpeningId(documentId);
    setError(null);
    try {
      await openStoredDocument(documentId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open this file");
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <div className="stored-document-list">
      {documents.length === 0 && hiddenCount === 0 ? <p className="muted">{emptyMessage}</p> : null}
      {documents.length > 0 ? (
        <ul>
          {documents.map((document) => (
            <li key={document.id}>
              <span>
                {document.original_filename} · {document.document_type}
              </span>
              {document.can_open ? (
                <button
                  type="button"
                  disabled={openingId === document.id}
                  onClick={() => void open(document.id)}
                >
                  {openingId === document.id ? "Opening…" : "Open"}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {hiddenCount > 0 && hiddenNote ? <p className="muted">{hiddenNote}</p> : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function OpenStoredDocumentButton({
  documentId,
  allowed,
}: {
  documentId: string;
  allowed: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  if (!allowed) return null;
  return (
    <div className="stored-document-open">
      <button
        type="button"
        disabled={opening}
        onClick={() => {
          setOpening(true);
          setError(null);
          void openStoredDocument(documentId)
            .catch((cause: unknown) => {
              setError(cause instanceof Error ? cause.message : "Could not open this file");
            })
            .finally(() => setOpening(false));
        }}
      >
        {opening ? "Opening…" : "Open"}
      </button>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
