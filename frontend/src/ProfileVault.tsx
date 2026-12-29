import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useEffect, useRef, useState, type FormEvent } from "react";

GlobalWorkerOptions.workerSrc = pdfWorker;

import {
  VAULT_DOCUMENT_TYPES,
  VAULT_EXPIRY_TYPES,
  downloadVaultDocument,
  fetchVaultDocumentBlob,
  listVaultDocuments,
  uploadVaultDocument,
  type VaultDocument,
} from "./api";
import { FeatureDialog } from "./FeatureWorkspace";
import { PRIVATE_DETAILS_NOTE } from "./privateDetails";
import { uploadSizeError } from "./uploadLimits";

function formatUsDate(value?: string | null): string {
  if (!value) return "—";
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (iso) return `${iso[2]}/${iso[3]}/${iso[1]}`;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    timeZone: "America/New_York",
  });
}

function todayUsDate(): string {
  return new Date().toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    timeZone: "America/New_York",
  });
}

function PdfCanvasPreview({ url, label }: { url: string; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      const pdf = await getDocument({ url, disableWorkerRendering: true }).promise;
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 0.45 });
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      if (!canvas || !context || cancelled) return;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, canvasContext: context, viewport }).promise;
    };
    render().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (failed) {
    return (
      <iframe className="vault-preview-frame" title={label} src={url} />
    );
  }
  return <canvas ref={canvasRef} className="vault-preview-image" aria-label={label} />;
}

function VaultPreview({
  membershipId,
  platform,
  document,
}: {
  membershipId?: string | null;
  platform: boolean;
  document: VaultDocument;
}) {
  const [preview, setPreview] = useState<{ url: string; mime: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    fetchVaultDocumentBlob(membershipId, document.id, true, platform)
      .then(({ blob, mime }) => {
        if (cancelled) return;
        const previewMime =
          document.detected_mime && document.detected_mime !== "application/octet-stream"
            ? document.detected_mime
            : mime;
        const typed =
          blob.type === previewMime ? blob : new Blob([blob], { type: previewMime });
        objectUrl = URL.createObjectURL(typed);
        setPreview({ url: objectUrl, mime: previewMime });
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Preview unavailable");
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [membershipId, platform, document.id, document.detected_mime]);

  if (error) {
    return <span className="muted">{error}</span>;
  }
  if (!preview) {
    return <span className="muted">Loading preview…</span>;
  }
  if (preview.mime.startsWith("image/")) {
    return (
      <img
        className="vault-preview-image"
        src={preview.url}
        alt={`Preview of ${document.original_filename}`}
      />
    );
  }
  if (preview.mime === "application/pdf") {
    return (
      <PdfCanvasPreview
        url={preview.url}
        label={`Preview of ${document.original_filename}`}
      />
    );
  }
  return (
    <div className="vault-preview-file">
      <span>{document.original_filename}</span>
      <span className="muted">{preview.mime}</span>
    </div>
  );
}

export function ProfileVault({
  membershipId,
  platform = false,
  canUpload,
  uploadedByName,
  ready,
  addOpen,
  onAddOpenChange,
}: {
  membershipId?: string | null;
  /** Open the vault through the superadmin routes. */
  platform?: boolean;
  canUpload: boolean;
  uploadedByName: string;
  ready: boolean;
  addOpen: boolean;
  onAddOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["vault-documents", membershipId ?? "me"];
  const [documentType, setDocumentType] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const needsExpiry = VAULT_EXPIRY_TYPES.has(documentType);

  const documents = useQuery({
    queryKey,
    queryFn: () => listVaultDocuments(membershipId, platform),
    enabled: ready,
  });

  const upload = useMutation({
    mutationFn: () => {
      if (!file) throw new Error("Choose a file to upload");
      if (!documentType) throw new Error("Select a document type");
      if (needsExpiry && !expiryDate) throw new Error("Expiry date is required");
      return uploadVaultDocument(
        membershipId,
        {
          document_type: documentType,
          expiry_date: needsExpiry ? expiryDate : undefined,
          file,
        },
        platform,
      );
    },
    onSuccess: () => {
      onAddOpenChange(false);
      setDocumentType("");
      setExpiryDate("");
      setFile(null);
      setFormError(null);
      queryClient.invalidateQueries({ queryKey });
    },
  });

  const closeDialog = () => {
    onAddOpenChange(false);
    setDocumentType("");
    setExpiryDate("");
    setFile(null);
    setFormError(null);
    upload.reset();
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (file) {
      const sizeError = uploadSizeError(file);
      if (sizeError) {
        setFormError(sizeError);
        return;
      }
    }
    setFormError(null);
    upload.mutate();
  };

  return (
    <section className="gft-surface home-panel consultant-panel vault-panel">
      <header className="home-panel-head vault-panel-head">
        <h2>Document vault</h2>
      </header>

      {documents.isLoading && <p className="muted home-panel-pad">Loading documents…</p>}
      {documents.error && (
        <p className="error home-panel-pad" role="alert">
          {(documents.error as Error).message}
        </p>
      )}
      {!documents.isLoading && (documents.data?.length ?? 0) === 0 && (
        <p className="announce-empty home-panel-pad">No documents in this vault yet.</p>
      )}
      {documents.data?.some((document) => document.restricted) && (
        <p className="muted home-panel-pad">{PRIVATE_DETAILS_NOTE}</p>
      )}
      {(documents.data?.length ?? 0) > 0 && (
        <div className="table-wrap vault-table-wrap">
          <table className="data-table vault-table">
            <thead>
              <tr>
                <th scope="col">Preview</th>
                <th scope="col">Document type</th>
                <th scope="col">Date uploaded</th>
                <th scope="col">Uploaded by</th>
                <th scope="col">Expiry date</th>
                <th scope="col">Download</th>
              </tr>
            </thead>
            <tbody>
              {(documents.data ?? []).map((document) => (
                <tr key={document.id}>
                  <td>
                    {document.restricted ? (
                      <span className="muted">Hidden for your role</span>
                    ) : (
                      <VaultPreview
                        membershipId={membershipId}
                        platform={platform}
                        document={document}
                      />
                    )}
                  </td>
                  <td>{document.document_type}</td>
                  <td>{formatUsDate(document.uploaded_at)}</td>
                  <td>{document.uploaded_by_name}</td>
                  <td>{document.restricted ? "Hidden" : formatUsDate(document.expiry_date)}</td>
                  <td>
                    {document.restricted ? (
                      <span className="muted">Not available</span>
                    ) : (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          downloadVaultDocument(membershipId, document.id, platform)
                        }
                      >
                        Download
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <FeatureDialog
        open={canUpload && addOpen}
        title="Add document"
        description="PDF or any format · under 5 MB"
        onClose={closeDialog}
        wide
      >
        <form className="form-grid vault-upload-form" onSubmit={onSubmit}>
          <label className="field">
            <span>Document type</span>
            <select
              value={documentType}
              onChange={(event) => {
                setDocumentType(event.target.value);
                setExpiryDate("");
              }}
              required
            >
              <option value="">Select document type</option>
              {VAULT_DOCUMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>File upload</span>
            <input
              type="file"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              required
            />
          </label>
          {needsExpiry && (
            <label className="field">
              <span>Expiry date</span>
              <input
                type="date"
                value={expiryDate}
                onChange={(event) => setExpiryDate(event.target.value)}
                required
              />
            </label>
          )}
          <label className="field">
            <span>Date uploaded</span>
            <input value={todayUsDate()} readOnly />
          </label>
          <label className="field">
            <span>Uploaded by</span>
            <input value={uploadedByName} readOnly />
          </label>
          <div className="button-row">
            <button type="submit" disabled={upload.isPending}>
              {upload.isPending ? "Saving…" : "Save document"}
            </button>
            <button type="button" className="ghost-ink" onClick={closeDialog}>
              Cancel
            </button>
          </div>
          {formError && (
            <p className="error" role="alert">
              {formError}
            </p>
          )}
          {upload.error && (
            <p className="error" role="alert">
              {(upload.error as Error).message}
            </p>
          )}
        </form>
      </FeatureDialog>
    </section>
  );
}
