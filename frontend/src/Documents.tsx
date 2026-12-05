import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

import { FeatureDialog, FeatureHub, type FeatureTile } from "./FeatureWorkspace";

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

function DocumentPageLinks({ current }: { current: "upload" | "repository" | "settings" }) {
  return (
    <nav className="doc-page-links" aria-label="Document pages">
      <Link to="/documents/upload" className={current === "upload" ? "active" : undefined}>
        Upload
      </Link>
      <Link to="/documents" className={current === "repository" ? "active" : undefined}>
        Repository
      </Link>
      <Link to="/documents/settings" className={current === "settings" ? "active" : undefined}>
        Settings
      </Link>
    </nav>
  );
}

function CategoriesEmptyState() {
  const queryClient = useQueryClient();
  return (
    <div className="card form-section empty-state">
      <div className="form-section-heading">
        <h2>Set up document categories</h2>
        <p className="muted">
          Categories are required before uploads. Defaults are created automatically on first visit; use the
          buttons below if the list is still empty.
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
        <Link className="button-link" to="/documents/settings">
          Open doc settings
        </Link>
      </div>
    </div>
  );
}

export function DocumentUpload() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // BUG-10: share cache with Mapping/Operations via acme-demo prefix.
  const categories = useQuery({ queryKey: ["document-categories"], queryFn: listDocumentCategories });
  const policies = useQuery({ queryKey: ["retention-policies"], queryFn: listRetentionPolicies });
  const clients = useQuery({ queryKey: ["acme-demo", "clients"], queryFn: listClients });
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations"],
    queryFn: () => listImplementations(),
  });
  const vendors = useQuery({ queryKey: ["acme-demo", "vendors"], queryFn: listVendors });
  const projects = useQuery({ queryKey: ["acme-demo", "projects"], queryFn: listProjects });

  const upload = useMutation({
    mutationFn: uploadRepositoryDocument,
    onSuccess: (document) => {
      queryClient.invalidateQueries({ queryKey: ["repository-documents"] });
      navigate(`/documents?selected=${encodeURIComponent(document.id)}`);
    },
  });

  const submitUpload = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    upload.mutate(new FormData(event.currentTarget));
  };

  const owners = [
    ...(projects.data ?? []).map((item) => ["PROJECT", item.id, item.name] as const),
    ...(clients.data ?? []).map((item) => ["CLIENT", item.id, item.display_name] as const),
    ...(implementations.data ?? []).map((item) => ["IMPLEMENTATION", item.id, item.name] as const),
    ...(vendors.data ?? []).map((item) => ["VENDOR", item.id, item.legal_name] as const),
  ];

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Document governance</p>
        <h1>Upload a document</h1>
        <p>Versioned intake with owner, category, and retention.</p>
        <DocumentPageLinks current="upload" />
      </div>

      {(!categories.data || categories.data.length === 0) && <CategoriesEmptyState />}

      <form className="card form-section form-grid" onSubmit={submitUpload}>
        <div className="form-section-heading">
          <h2>Secure upload</h2>
          <p className="muted">PDF, PNG, or JPEG — max 20 MB.</p>
        </div>
        <label className="field">
          Title
          <input name="title" minLength={2} required />
        </label>
        <label className="field">
          Category
          <select name="category_id" required defaultValue="">
            <option value="" disabled>
              Select category
            </option>
            {categories.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Document type
          <select name="document_type" defaultValue="MSA">
            <option value="MSA">MSA</option>
            <option value="PO">PO</option>
            <option value="OTHER_CONTRACT">Other contract</option>
          </select>
        </label>
        <label className="field">
          Business owner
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
            <option value="" disabled>
              Select owner
            </option>
            {owners.map(([type, id, name]) => (
              <option key={`${type}-${id}`} value={`${type}:${id}`}>
                {type}: {name}
              </option>
            ))}
          </select>
        </label>
        <input type="hidden" name="owner_type" />
        <input type="hidden" name="owner_id" />
        <label className="field">
          Retention policy
          <select name="retention_policy_id" defaultValue="">
            <option value="">No policy</option>
            {policies.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Expiration date
          <input name="expiration_date" type="date" />
        </label>
        <label className="field form-span">
          Description
          <textarea name="description" maxLength={4000} />
        </label>
        <label className="field form-span">
          Metadata (JSON)
          <textarea name="metadata_json" defaultValue="{}" />
        </label>
        <label className="field form-span">
          File
          <input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg" required />
        </label>
        {upload.error && <p className="error form-span">{upload.error.message}</p>}
        <button className="form-span" disabled={upload.isPending}>
          {upload.isPending ? "Validating…" : "Upload securely"}
        </button>
      </form>
    </section>
  );
}

export function DocumentRepository() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(searchParams.get("selected"));
  const [activeFeature, setActiveFeature] = useState<string | null>(
    searchParams.get("selected") ? "browse" : null,
  );
  const [holdForm, setHoldForm] = useState({ reason: "", authority: "" });
  const [disposalReason, setDisposalReason] = useState("");
  const [promptKind, setPromptKind] = useState<"hold" | "disposal" | null>(null);

  const documents = useQuery({
    queryKey: ["repository-documents", query],
    queryFn: () => listRepositoryDocuments(query),
    enabled: activeFeature === "browse" || activeFeature === null || Boolean(selected),
  });
  const versions = useQuery({
    queryKey: ["document-versions", selected],
    queryFn: () => listDocumentVersions(selected!),
    enabled: Boolean(selected) && activeFeature === "browse",
  });
  const extractions = useQuery({
    queryKey: ["document-extractions", selected],
    queryFn: () => listExtractionJobs(selected!),
    enabled: Boolean(selected) && activeFeature === "browse",
  });
  const repoTiles = useMemo(
    (): FeatureTile[] => [
      {
        id: "browse",
        title: "Repository",
        description: "Search, open, and govern stored contract files.",
        meta: `${documents.data?.length ?? 0} documents`,
      },
      {
        id: "upload-link",
        title: "Upload",
        description: "Open the secure upload page for a new document.",
      },
      {
        id: "settings-link",
        title: "Settings",
        description: "Categories, retention, and disposal configuration.",
      },
    ],
    [documents.data?.length],
  );

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["repository-documents"] });
    queryClient.invalidateQueries({ queryKey: ["document-versions"] });
    queryClient.invalidateQueries({ queryKey: ["document-extractions"] });
    queryClient.invalidateQueries({ queryKey: ["disposal-jobs"] });
  };

  const replace = useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => replaceRepositoryDocument(id, file),
    onSuccess: refresh,
  });
  const hold = useMutation({
    mutationFn: ({ id, reason, authority }: { id: string; reason: string; authority: string }) =>
      createLegalHold(id, reason, authority),
  });
  const disposal = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => requestDocumentDisposal(id, reason),
    onSuccess: refresh,
  });
  const retry = useMutation({
    mutationFn: retryDocumentExtraction,
    onSuccess: refresh,
  });

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Document governance</p>
        <h1>Contracts repository</h1>
        <p>Choose a feature below to search records or open upload and settings.</p>
        <DocumentPageLinks current="repository" />
      </div>

      <FeatureHub
        tiles={repoTiles}
        activeId={activeFeature}
        onSelect={(id) => {
          if (id === "upload-link") {
            navigate("/documents/upload");
            return;
          }
          if (id === "settings-link") {
            navigate("/documents/settings");
            return;
          }
          setActiveFeature(id);
        }}
      />

      <FeatureDialog
        open={activeFeature === "browse"}
        title="Repository"
        description="Search and open governed records."
        onClose={() => {
          setActiveFeature(null);
          setSelected(null);
        }}
        wide
      >
        <label className="field">
          Search title or description
          <input value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        {documents.isLoading && <p className="muted">Loading…</p>}
        {documents.error && <p className="error">{documents.error.message}</p>}
        <div className="doc-repository-list">
          {documents.data?.map((document) => (
            <article className="application" key={document.id}>
              <div>
                <span className="badge">{document.status}</span>
                <h3>{document.title}</h3>
                <p>
                  {document.document_type} · expires {document.expiration_date ?? "not set"}
                </p>
              </div>
              <div className="button-row">
                <button
                  type="button"
                  onClick={() => setSelected(document.id)}
                >
                  Govern
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => downloadRepositoryDocument(document.id)}
                >
                  Download
                </button>
              </div>
            </article>
          ))}
        </div>

        {selected && (
          <div className="stack-gap" style={{ marginTop: "1rem" }}>
            <h3>Document governance</h3>
            <p>
              <code>{selected}</code>
            </p>
            <p>
              Versions:{" "}
              {versions.data
                ?.map((item) => `v${item.version_number} (${item.original_filename})`)
                .join(", ") || "loading"}
            </p>
            <p>
              Extraction:{" "}
              {extractions.data
                ?.map((item) => `${item.status}, attempt ${item.attempts}`)
                .join(", ") || "loading"}
            </p>
            <form
              className="review-actions"
              onSubmit={(event) => {
                event.preventDefault();
                const file = new FormData(event.currentTarget).get("replacement") as File;
                if (file.size) replace.mutate({ id: selected, file });
              }}
            >
              <label>
                Replacement file
                <input name="replacement" type="file" accept=".pdf,.png,.jpg,.jpeg" required />
              </label>
              <button type="submit">Upload new version</button>
            </form>
            <div className="button-row">
              <button
                type="button"
                onClick={() => {
                  setHoldForm({ reason: "", authority: "" });
                  setPromptKind("hold");
                }}
              >
                Place legal hold
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setDisposalReason("");
                  setPromptKind("disposal");
                }}
              >
                Request disposal
              </button>
              <button type="button" className="secondary" onClick={() => retry.mutate(selected)}>
                Retry extraction
              </button>
              <button type="button" className="secondary" onClick={() => setSelected(null)}>
                Clear selection
              </button>
            </div>
            {[replace.error, hold.error, disposal.error, retry.error]
              .filter(Boolean)
              .map((error, index) => (
                <p className="error" key={index}>
                  {error?.message}
                </p>
              ))}
          </div>
        )}
      </FeatureDialog>

      <FeatureDialog
        open={promptKind === "hold"}
        title="Place legal hold"
        description="Record the reason and authority for this hold."
        onClose={() => setPromptKind(null)}
      >
        <form
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            if (!selected || !holdForm.reason.trim() || !holdForm.authority.trim()) return;
            hold.mutate({
              id: selected,
              reason: holdForm.reason.trim(),
              authority: holdForm.authority.trim(),
            });
            setPromptKind(null);
          }}
        >
          <label className="field">
            Reason
            <input
              value={holdForm.reason}
              onChange={(event) =>
                setHoldForm((current) => ({ ...current, reason: event.target.value }))
              }
              required
            />
          </label>
          <label className="field">
            Authority or case reference
            <input
              value={holdForm.authority}
              onChange={(event) =>
                setHoldForm((current) => ({ ...current, authority: event.target.value }))
              }
              required
            />
          </label>
          <div className="button-row">
            <button type="submit">Place hold</button>
            <button type="button" className="secondary" onClick={() => setPromptKind(null)}>
              Cancel
            </button>
          </div>
        </form>
      </FeatureDialog>

      <FeatureDialog
        open={promptKind === "disposal"}
        title="Request disposal"
        description="Provide a reason for the disposal request."
        onClose={() => setPromptKind(null)}
      >
        <form
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            if (!selected || !disposalReason.trim()) return;
            disposal.mutate({ id: selected, reason: disposalReason.trim() });
            setPromptKind(null);
          }}
        >
          <label className="field">
            Disposal reason
            <input
              value={disposalReason}
              onChange={(event) => setDisposalReason(event.target.value)}
              required
            />
          </label>
          <div className="button-row">
            <button type="submit">Request disposal</button>
            <button type="button" className="secondary" onClick={() => setPromptKind(null)}>
              Cancel
            </button>
          </div>
        </form>
      </FeatureDialog>
    </section>
  );
}

export function DocumentSettings() {
  const queryClient = useQueryClient();
  const categories = useQuery({ queryKey: ["document-categories"], queryFn: listDocumentCategories });
  const policies = useQuery({ queryKey: ["retention-policies"], queryFn: listRetentionPolicies });
  const disposals = useQuery({ queryKey: ["disposal-jobs"], queryFn: listDisposalJobs });

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Document governance</p>
        <h1>Document settings</h1>
        <p>Categories, retention policies, and disposal requests for this tenant.</p>
        <DocumentPageLinks current="settings" />
      </div>

      {(!categories.data || categories.data.length === 0) && <CategoriesEmptyState />}

      <div className="card form-section">
        <div className="form-section-heading">
          <h2>Repository configuration</h2>
          <p className="muted">
            {categories.data?.length ?? 0} categor{(categories.data?.length ?? 0) === 1 ? "y" : "ies"} ·{" "}
            {policies.data?.length ?? 0} retention polic{(policies.data?.length ?? 0) === 1 ? "y" : "ies"} ·{" "}
            {disposals.data?.length ?? 0} disposal request(s).
          </p>
        </div>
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

        {categories.data && categories.data.length > 0 && (
          <div className="doc-config-list">
            <h3>Categories</h3>
            <ul>
              {categories.data.map((item) => (
                <li key={item.id}>
                  <strong>{item.name}</strong>
                  <span className="muted">
                    {" "}
                    · {item.allowed_document_types.join(", ")} · {item.sensitivity}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {policies.data && policies.data.length > 0 && (
          <div className="doc-config-list">
            <h3>Retention policies</h3>
            <ul>
              {policies.data.map((item) => (
                <li key={item.id}>
                  <strong>{item.name}</strong>
                  <span className="muted">
                    {" "}
                    · {item.retention_days} days · {item.disposal_action}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

/** @deprecated Prefer DocumentRepository — kept for any residual imports. */
export function Documents() {
  return <DocumentRepository />;
}
