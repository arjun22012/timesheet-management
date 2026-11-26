import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { FormEvent } from "react";

import {
  createDocumentCategory,
  createLegalHold,
  createRetentionPolicy,
  downloadRepositoryDocument,
  listClients,
  listDisposalJobs,
  listDocumentCategories,
  listDocumentVersions,
  listExtractionJobs,
  listImplementations,
  listProjects,
  listRepositoryDocuments,
  listRetentionPolicies,
  listVendors,
  replaceRepositoryDocument,
  requestDocumentDisposal,
  retryDocumentExtraction,
  uploadRepositoryDocument,
} from "./api";

export function Documents() {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const categories = useQuery({ queryKey: ["document-categories"], queryFn: listDocumentCategories });
  const policies = useQuery({ queryKey: ["retention-policies"], queryFn: listRetentionPolicies });
  const documents = useQuery({
    queryKey: ["repository-documents", query],
    queryFn: () => listRepositoryDocuments(query),
  });
  const clients = useQuery({ queryKey: ["clients"], queryFn: listClients });
  const implementations = useQuery({ queryKey: ["implementations"], queryFn: () => listImplementations() });
  const vendors = useQuery({ queryKey: ["vendors"], queryFn: listVendors });
  const projects = useQuery({ queryKey: ["projects"], queryFn: listProjects });
  const versions = useQuery({
    queryKey: ["document-versions", selected],
    queryFn: () => listDocumentVersions(selected!),
    enabled: Boolean(selected),
  });
  const extractions = useQuery({
    queryKey: ["document-extractions", selected],
    queryFn: () => listExtractionJobs(selected!),
    enabled: Boolean(selected),
  });
  const disposals = useQuery({ queryKey: ["disposal-jobs"], queryFn: listDisposalJobs });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["repository-documents"] });
    queryClient.invalidateQueries({ queryKey: ["document-versions"] });
    queryClient.invalidateQueries({ queryKey: ["document-extractions"] });
    queryClient.invalidateQueries({ queryKey: ["disposal-jobs"] });
  };
  const upload = useMutation({
    mutationFn: uploadRepositoryDocument,
    onSuccess: (document) => {
      setSelected(document.id);
      refresh();
    },
  });
  const replace = useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => replaceRepositoryDocument(id, file),
    onSuccess: refresh,
  });
  const hold = useMutation({
    mutationFn: ({ id, reason, authority }: { id: string; reason: string; authority: string }) =>
      createLegalHold(id, reason, authority),
  });
  const disposal = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      requestDocumentDisposal(id, reason),
    onSuccess: refresh,
  });
  const retry = useMutation({
    mutationFn: retryDocumentExtraction,
    onSuccess: refresh,
  });

  const submitUpload = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    upload.mutate(new FormData(event.currentTarget));
  };
  const owners = [
    ...(projects.data ?? []).map((item) => ["PROJECT", item.id, item.name]),
    ...(clients.data ?? []).map((item) => ["CLIENT", item.id, item.display_name]),
    ...(implementations.data ?? []).map((item) => ["IMPLEMENTATION", item.id, item.name]),
    ...(vendors.data ?? []).map((item) => ["VENDOR", item.id, item.legal_name]),
  ];

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Document governance</p>
        <h1>Contracts repository</h1>
        <p>Tenant-scoped, versioned records with holds, retention, disposal, and reviewable extraction.</p>
      </div>

      {(!categories.data || categories.data.length === 0) && (
        <div className="card form-section empty-state">
          <div className="form-section-heading">
            <h2>Set up document categories</h2>
            <p className="muted">
              Categories are required before uploads. Defaults are created automatically on first visit;
              use the buttons below if the list is still empty.
            </p>
          </div>
          <div className="button-row">
            <button
              type="button"
              onClick={() =>
                Promise.all([
                  createDocumentCategory({
                    name: "Master Service Agreements",
                    allowed_document_types: ["MSA"],
                    expiry_required: false,
                    sensitivity: "CONFIDENTIAL",
                  }),
                  createDocumentCategory({
                    name: "Purchase Orders",
                    allowed_document_types: ["PO"],
                    expiry_required: true,
                    sensitivity: "CONFIDENTIAL",
                  }),
                  createDocumentCategory({
                    name: "Contracts",
                    allowed_document_types: ["OTHER_CONTRACT"],
                    expiry_required: true,
                    sensitivity: "CONFIDENTIAL",
                  }),
                ]).then(() => queryClient.invalidateQueries({ queryKey: ["document-categories"] }))
              }
            >
              Create default categories
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["document-categories"] })}
            >
              Refresh categories
            </button>
          </div>
        </div>
      )}

      <div className="workspace-grid">
        <form className="card form-section form-grid" onSubmit={submitUpload}>
          <div className="form-section-heading">
            <h2>1. Upload a document</h2>
            <p className="muted">Versioned intake with owner and category.</p>
          </div>
          <label className="field">Title<input name="title" minLength={2} required /></label>
          <label className="field">Category
            <select name="category_id" required defaultValue="">
              <option value="" disabled>Select category</option>
              {categories.data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="field">Document type
            <select name="document_type" defaultValue="MSA">
              <option value="MSA">MSA</option><option value="PO">PO</option>
              <option value="OTHER_CONTRACT">Other contract</option>
            </select>
          </label>
          <label className="field">Business owner
            <select
              required
              defaultValue=""
              onChange={(event) => {
                const [type, id] = event.currentTarget.value.split(":");
                const form = event.currentTarget.form!;
                (form.elements.namedItem("owner_type") as HTMLInputElement).value = type;
                (form.elements.namedItem("owner_id") as HTMLInputElement).value = id;
              }}
            >
              <option value="" disabled>Select owner</option>
              {owners.map(([type, id, name]) => <option key={`${type}-${id}`} value={`${type}:${id}`}>{type}: {name}</option>)}
            </select>
          </label>
          <input type="hidden" name="owner_type" />
          <input type="hidden" name="owner_id" />
          <label className="field">Retention policy
            <select name="retention_policy_id" defaultValue="">
              <option value="">No policy</option>
              {policies.data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="field">Expiration date<input name="expiration_date" type="date" /></label>
          <label className="field">Description<textarea name="description" maxLength={4000} /></label>
          <label className="field">Metadata (JSON)<textarea name="metadata_json" defaultValue="{}" /></label>
          <label className="field">PDF, PNG, or JPEG (max 20 MB)<input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg" required /></label>
          {upload.error && <p className="error">{upload.error.message}</p>}
          <button disabled={upload.isPending}>{upload.isPending ? "Validating…" : "Upload securely"}</button>
        </form>

        <div className="card form-section">
          <div className="form-section-heading">
            <h2>2. Repository</h2>
            <p className="muted">Search and open governed records.</p>
          </div>
          <label className="field">Search title or description
            <input value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          {documents.isLoading && <p className="muted">Loading…</p>}
          {documents.error && <p className="error">{documents.error.message}</p>}
          {documents.data?.map((document) => (
            <article className="application" key={document.id}>
              <div>
                <span className="badge">{document.status}</span>
                <h3>{document.title}</h3>
                <p>{document.document_type} · expires {document.expiration_date ?? "not set"}</p>
              </div>
              <div className="button-row">
                <button onClick={() => setSelected(document.id)}>Govern</button>
                <button className="secondary" onClick={() => downloadRepositoryDocument(document.id)}>Download</button>
              </div>
            </article>
          ))}
        </div>
      </div>

      {selected && (
        <div className="card form-section">
          <div className="form-section-heading">
            <h2>3. Document governance</h2>
            <p className="muted">Versions, holds, retention, and disposal for the selected record.</p>
          </div>
          <p><code>{selected}</code></p>
          <p>Versions: {versions.data?.map((item) => `v${item.version_number} (${item.original_filename})`).join(", ") || "loading"}</p>
          <p>Extraction: {extractions.data?.map((item) => `${item.status}, attempt ${item.attempts}`).join(", ") || "loading"}</p>
          <form className="review-actions" onSubmit={(event) => {
            event.preventDefault();
            const file = new FormData(event.currentTarget).get("replacement") as File;
            if (file.size) replace.mutate({ id: selected, file });
          }}>
            <label>Replacement file<input name="replacement" type="file" accept=".pdf,.png,.jpg,.jpeg" required /></label>
            <button>Upload new version</button>
          </form>
          <div className="button-row">
            <button onClick={() => {
              const reason = window.prompt("Legal hold reason");
              const authority = reason && window.prompt("Authority or case reference");
              if (reason && authority) hold.mutate({ id: selected, reason, authority });
            }}>Place legal hold</button>
            <button className="secondary" onClick={() => {
              const reason = window.prompt("Disposal reason");
              if (reason) disposal.mutate({ id: selected, reason });
            }}>Request disposal</button>
            <button className="secondary" onClick={() => retry.mutate(selected)}>Retry extraction</button>
          </div>
          {[replace.error, hold.error, disposal.error, retry.error].filter(Boolean).map((error, index) =>
            <p className="error" key={index}>{error?.message}</p>)}
        </div>
      )}

      <details className="card form-section">
        <summary>
          <strong>4. Repository configuration</strong>
          <span className="muted"> — categories, retention, disposal</span>
        </summary>
        <p className="muted">
          {categories.data?.length ?? 0} categor{(categories.data?.length ?? 0) === 1 ? "y" : "ies"} ·{" "}
          {policies.data?.length ?? 0} retention polic{(policies.data?.length ?? 0) === 1 ? "y" : "ies"} ·{" "}
          {disposals.data?.length ?? 0} disposal request(s).
        </p>
        <div className="button-row">
          <button
            type="button"
            onClick={() =>
              createDocumentCategory({
                name: `Custom contracts ${Date.now()}`,
                allowed_document_types: ["OTHER_CONTRACT"],
                expiry_required: false,
                sensitivity: "CONFIDENTIAL",
              }).then(() => queryClient.invalidateQueries({ queryKey: ["document-categories"] }))
            }
          >
            Add custom contract category
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() =>
              createRetentionPolicy({
                name: `Seven-year archive ${Date.now()}`,
                retention_days: 2557,
                disposal_action: "ARCHIVE",
                review_required: true,
              }).then(() => queryClient.invalidateQueries({ queryKey: ["retention-policies"] }))
            }
          >
            Add seven-year retention policy
          </button>
        </div>
      </details>
    </section>
  );
}
