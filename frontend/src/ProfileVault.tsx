import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import {
  VAULT_DOCUMENT_TYPES,
  VAULT_EXPIRY_TYPES,
  downloadVaultDocument,
  listVaultDocuments,
  uploadVaultDocument,
  type VaultDocument,
} from "./api";
import { DocumentPreview } from "./documentPreview/DocumentPreview";
import { DocumentThumbnail } from "./documentPreview/DocumentThumbnail";
import { FeatureDialog } from "./FeatureWorkspace";
import { formatIsoDateUsa, formatTimestampDateUsa } from "./format";
import { PRIVATE_DETAILS_NOTE } from "./privateDetails";
import { uploadSizeError } from "./uploadLimits";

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
  const [previewing, setPreviewing] = useState<VaultDocument | null>(null);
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
                      <DocumentThumbnail
                        document={document}
                        membershipId={membershipId}
                        platform={platform}
                        onOpen={setPreviewing}
                      />
                    )}
                  </td>
                  <td>{document.document_type}</td>
                  <td>{formatTimestampDateUsa(document.uploaded_at)}</td>
                  <td>{document.uploaded_by_name}</td>
                  <td>
                    {document.restricted
                      ? "Hidden"
                      : document.expiry_date
                        ? formatIsoDateUsa(document.expiry_date)
                        : "—"}
                  </td>
                  <td>
                    {document.restricted ? (
                      <span className="muted">Not available</span>
                    ) : (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          downloadVaultDocument(
                            membershipId,
                            document.id,
                            platform,
                            document.original_filename,
                          )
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

      {previewing && (
        <DocumentPreview
          document={previewing}
          membershipId={membershipId}
          platform={platform}
          onClose={() => setPreviewing(null)}
        />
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
            <input value={formatTimestampDateUsa(new Date())} readOnly />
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
