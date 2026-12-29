import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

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
  updateRepositoryDocument,
  uploadRepositoryDocument,
} from "./api";
import {
  FeatureDialog,
  FeatureHub,
  FeatureManageableRecords,
  FeatureRecordList,
  FeatureRecordRow,
  formatFeatureCode,
  type FeatureTile,
} from "./FeatureWorkspace";
import { formatTimestampDateUsa } from "./format";
import { PRIVATE_DETAILS_NOTE } from "./privateDetails";
import { uploadSizeError } from "./uploadLimits";

function formatGovernDate(value?: string | null): string {
  if (!value) return "Not set";
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (iso) return `${iso[2]}/${iso[3]}/${iso[1]}`;
  return value;
}

function documentTypeTone(type: string): "msa" | "po" | "other" | undefined {
  if (type === "MSA") return "msa";
  if (type === "PO") return "po";
  if (type === "OTHER_CONTRACT") return "other";
  return undefined;
}

function nextNumberedName(base: string, existing: string[] | undefined): string {
  const used = new Set(existing ?? []);
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

function CategoriesEmptyState() {
  const queryClient = useQueryClient();
  return (
    <div className="gft-surface card form-section empty-state">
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
          Add default categories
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
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  // BUG-10: share cache with Mapping/Operations via acme-demo prefix.
  // PERF-R4: category catalog only when upload form is open.
  const needForm = activeFeature === "upload";
  const categories = useQuery({
    queryKey: ["document-categories"],
    queryFn: listDocumentCategories,
    enabled: needForm,
  });
  const policies = useQuery({
    queryKey: ["retention-policies"],
    queryFn: listRetentionPolicies,
    enabled: needForm,
  });
  const clients = useQuery({
    queryKey: ["acme-demo", "clients"],
    queryFn: listClients,
    enabled: needForm,
  });
  const implementations = useQuery({
    queryKey: ["acme-demo", "implementations"],
    queryFn: () => listImplementations(),
    enabled: needForm,
  });
  const vendors = useQuery({
    queryKey: ["acme-demo", "vendors"],
    queryFn: listVendors,
    enabled: needForm,
  });
  const projects = useQuery({
    queryKey: ["acme-demo", "projects"],
    queryFn: listProjects,
    enabled: needForm,
  });

  const [sizeError, setSizeError] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: uploadRepositoryDocument,
    onSuccess: (document) => {
      queryClient.invalidateQueries({ queryKey: ["repository-documents"] });
      navigate(`/documents?selected=${encodeURIComponent(document.id)}`);
    },
  });

  const submitUpload = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("file");
    if (file instanceof File) {
      const nextError = uploadSizeError(file);
      if (nextError) {
        setSizeError(nextError);
        upload.reset();
        return;
      }
    }
    setSizeError(null);
    upload.mutate(data);
  };

  const owners = [
    ...(projects.data ?? []).map((item) => ["PROJECT", item.id, item.name] as const),
    ...(clients.data ?? []).map((item) => ["CLIENT", item.id, item.display_name] as const),
    ...(implementations.data ?? []).map((item) => ["IMPLEMENTATION", item.id, item.name] as const),
    ...(vendors.data ?? []).map((item) => ["VENDOR", item.id, item.legal_name] as const),
  ];

  const uploadTiles = useMemo(
    (): FeatureTile[] => [
      {
        id: "upload",
        title: "Secure upload",
        description: "Upload",
        meta: `${categories.data?.length ?? 0} categories`,
      },
    ],
    [categories.data?.length],
  );

  return (
    <section className="page-stack">
      <div className="page-heading">
        <h1>Upload a document</h1>
      </div>

      <FeatureHub tiles={uploadTiles} activeId={activeFeature} onSelect={setActiveFeature} />

      {(!categories.data || categories.data.length === 0) && <CategoriesEmptyState />}

      <FeatureDialog
        open={activeFeature === "upload"}
        title="Secure upload"
        description="PDF, PNG, or JPEG · under 5 MB"
        onClose={() => setActiveFeature(null)}
        wide
      >
      <form className="form-grid" onSubmit={submitUpload}>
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
            <option value="MSA">MSA — Master Service Agreement</option>
            <option value="PO">PO — Purchase Order</option>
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
        {sizeError && (
          <p className="error form-span" role="alert">
            {sizeError}
          </p>
        )}
        {upload.error && <p className="error form-span">{upload.error.message}</p>}
        <button className="form-span" disabled={upload.isPending}>
          {upload.isPending ? "Validating…" : "Upload securely"}
        </button>
      </form>
      </FeatureDialog>
    </section>
  );
}

export function DocumentRepository() {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [selected, setSelected] = useState<string | null>(searchParams.get("selected"));
  const [holdForm, setHoldForm] = useState({ reason: "", authority: "" });
  const [disposalReason, setDisposalReason] = useState("");
  const [promptKind, setPromptKind] = useState<"hold" | "disposal" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [replaceSizeError, setReplaceSizeError] = useState<string | null>(null);
  const [editBlocked, setEditBlocked] = useState(false);
  const [editForm, setEditForm] = useState({
    title: "",
    description: "",
    expiration_date: "",
    category_id: "",
    document_type: "MSA",
  });

  const documents = useQuery({
    queryKey: ["repository-documents"],
    queryFn: () => listRepositoryDocuments(""),
  });
  const selectedDocument = documents.data?.find((item) => item.id === selected) ?? null;
  const categories = useQuery({
    queryKey: ["document-categories"],
    queryFn: listDocumentCategories,
    enabled: Boolean(editingId || selected),
  });
  const policies = useQuery({
    queryKey: ["retention-policies"],
    queryFn: listRetentionPolicies,
    enabled: Boolean(selected),
  });
  const disposals = useQuery({
    queryKey: ["disposal-jobs"],
    queryFn: listDisposalJobs,
    enabled: Boolean(selected),
  });
  const versions = useQuery({
    queryKey: ["document-versions", selected],
    queryFn: () => listDocumentVersions(selected!),
    enabled: Boolean(selectedDocument && !selectedDocument.restricted),
  });
  const extractions = useQuery({
    queryKey: ["document-extractions", selected],
    queryFn: () => listExtractionJobs(selected!),
    enabled: Boolean(selected),
  });
  const selectedPolicy =
    policies.data?.find((item) => item.id === selectedDocument?.retention_policy_id) ?? null;
  const selectedCategory =
    categories.data?.find((item) => item.id === selectedDocument?.category_id) ?? null;
  const selectedDisposals = (disposals.data ?? []).filter((item) => item.document_id === selected);
  const closeGovern = () => {
    setSelected(null);
    setPromptKind(null);
    setReplaceSizeError(null);
  };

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
  const updateDocument = useMutation({
    mutationFn: () =>
      updateRepositoryDocument(editingId!, {
        title: editForm.title,
        description: editForm.description || null,
        expiration_date: editForm.expiration_date || null,
        category_id: editForm.category_id || null,
        document_type: editForm.document_type,
      }),
    onSuccess: () => {
      setEditingId(null);
      refresh();
    },
  });

  return (
    <section className="page-stack">
      <div className="page-heading">
        <h1>Contracts repository</h1>
      </div>

      <div className="feature-onpage-list">
        {documents.isLoading && <p className="muted">Loading…</p>}
        {documents.error && <p className="error">{documents.error.message}</p>}
        {editBlocked && (
          <p className="muted" role="status">
            {PRIVATE_DETAILS_NOTE}
          </p>
        )}
        {!documents.isLoading && (
          <FeatureManageableRecords
            label="Contracts repository"
            emptyMessage="No documents yet. Add a document to get started."
            addLabel="Add document"
            searchPlaceholder="Search title or description"
            onAdd={() => {
              window.location.assign("/documents/upload");
            }}
            onEdit={(id) => {
              const document = documents.data?.find((item) => item.id === id);
              if (!document) return;
              setEditBlocked(Boolean(document.restricted));
              if (document.restricted) return;
              setEditingId(id);
              setEditForm({
                title: document.title ?? "",
                description: document.description ?? "",
                expiration_date: document.expiration_date ?? "",
                category_id: document.category_id ?? "",
                document_type: document.document_type,
              });
            }}
            rowActions={(id) => (
              <>
                <button type="button" onClick={() => setSelected(id)}>
                  Govern
                </button>
                {documents.data?.find((item) => item.id === id)?.restricted ? (
                  <span className="muted">File hidden for your role</span>
                ) : (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => downloadRepositoryDocument(id)}
                  >
                    Download
                  </button>
                )}
              </>
            )}
            records={(documents.data ?? []).map((document) => ({
              id: document.id,
              title: document.title ?? "Untitled document",
              meta: [
                { label: "Status", value: formatFeatureCode(document.status) },
                {
                  label: "Document type",
                  value: formatFeatureCode(document.document_type),
                  tone: documentTypeTone(document.document_type),
                },
                {
                  label: "Expires",
                  value: document.restricted
                    ? "Hidden for your role"
                    : (document.expiration_date ?? "Not set"),
                },
                {
                  label: "Description",
                  value: document.description ?? "",
                },
              ],
            }))}
          />
        )}

      </div>

      <FeatureDialog
        open={Boolean(selected)}
        title="Govern"
        description={
          selectedDocument?.title
            ? `${selectedDocument.title} — status, retention, versions, and disposal for this document.`
            : "Status, retention, versions, and disposal for this document."
        }
        onClose={closeGovern}
        extraWide
        panelClassName="govern-dialog"
      >
        {!selectedDocument && documents.isLoading ? <p className="muted">Loading…</p> : null}
        {selectedDocument ? (
          <div className="govern-popout">
            <section className="govern-section" aria-labelledby="govern-status-heading">
              <h3 id="govern-status-heading">Status</h3>
              <dl className="govern-detail-grid">
                <div>
                  <dt>Title</dt>
                  <dd>{selectedDocument.title ?? "Untitled document"}</dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>{formatFeatureCode(selectedDocument.status)}</dd>
                </div>
                <div>
                  <dt>Document type</dt>
                  <dd>{formatFeatureCode(selectedDocument.document_type)}</dd>
                </div>
                <div>
                  <dt>Category</dt>
                  <dd>{selectedCategory?.name ?? "Not set"}</dd>
                </div>
                <div>
                  <dt>Expiration</dt>
                  <dd>
                    {selectedDocument.restricted
                      ? "Hidden for your role"
                      : formatGovernDate(selectedDocument.expiration_date)}
                  </dd>
                </div>
                <div>
                  <dt>Uploaded</dt>
                  <dd>{formatTimestampDateUsa(selectedDocument.uploaded_at)}</dd>
                </div>
                <div className="is-wide">
                  <dt>Description</dt>
                  <dd>
                    {selectedDocument.restricted
                      ? "Hidden for your role"
                      : selectedDocument.description?.trim() || "No description"}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="govern-section" aria-labelledby="govern-retention-heading">
              <h3 id="govern-retention-heading">Retention</h3>
              <dl className="govern-detail-grid">
                <div>
                  <dt>Policy</dt>
                  <dd>{selectedPolicy?.name ?? "No policy"}</dd>
                </div>
                <div>
                  <dt>Retention days</dt>
                  <dd>{selectedPolicy ? `${selectedPolicy.retention_days} days` : "Not set"}</dd>
                </div>
                <div>
                  <dt>Disposal action</dt>
                  <dd>
                    {selectedPolicy ? formatFeatureCode(selectedPolicy.disposal_action) : "Not set"}
                  </dd>
                </div>
                <div>
                  <dt>Review required</dt>
                  <dd>
                    {selectedPolicy ? (selectedPolicy.review_required ? "Yes" : "No") : "Not set"}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="govern-section" aria-labelledby="govern-versions-heading">
              <h3 id="govern-versions-heading">Versions</h3>
              {versions.isLoading ? <p className="muted">Loading versions…</p> : null}
              {versions.data && versions.data.length > 0 ? (
                <ul className="govern-plain-list">
                  {versions.data.map((item) => (
                    <li key={item.id} className="file-name">
                      Version {item.version_number}: {item.original_filename}
                    </li>
                  ))}
                </ul>
              ) : (
                !versions.isLoading && (
                  <p className="muted">
                    {selectedDocument.restricted ? PRIVATE_DETAILS_NOTE : "No versions yet."}
                  </p>
                )
              )}
              <form
                className="govern-replace-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!selected) return;
                  const file = new FormData(event.currentTarget).get("replacement") as File;
                  const nextSizeError = file ? uploadSizeError(file) : null;
                  if (nextSizeError) {
                    setReplaceSizeError(nextSizeError);
                    replace.reset();
                    return;
                  }
                  setReplaceSizeError(null);
                  if (file?.size) replace.mutate({ id: selected, file });
                }}
              >
                <label className="field">
                  Replacement file
                  <input name="replacement" type="file" accept=".pdf,.png,.jpg,.jpeg" required />
                </label>
                {replaceSizeError ? (
                  <p className="error" role="alert">
                    {replaceSizeError}
                  </p>
                ) : null}
                <button type="submit" disabled={replace.isPending}>
                  {replace.isPending ? "Uploading…" : "Upload new version"}
                </button>
              </form>
            </section>

            <section className="govern-section" aria-labelledby="govern-extraction-heading">
              <h3 id="govern-extraction-heading">Extraction</h3>
              {extractions.isLoading ? <p className="muted">Loading extraction…</p> : null}
              {extractions.data && extractions.data.length > 0 ? (
                <ul className="govern-plain-list">
                  {extractions.data.map((item) => (
                    <li key={item.id}>
                      {formatFeatureCode(item.status)}, attempt {item.attempts}
                      {item.last_error ? ` — ${item.last_error}` : ""}
                    </li>
                  ))}
                </ul>
              ) : (
                !extractions.isLoading && <p className="muted">No extraction jobs yet.</p>
              )}
              <div className="button-row">
                <button
                  type="button"
                  className="secondary"
                  disabled={!selected || retry.isPending}
                  onClick={() => selected && retry.mutate(selected)}
                >
                  {retry.isPending ? "Retrying…" : "Retry extraction"}
                </button>
              </div>
            </section>

            <section className="govern-section" aria-labelledby="govern-hold-heading">
              <h3 id="govern-hold-heading">Legal hold</h3>
              <p>Place a legal hold to stop disposal while a review or case is open.</p>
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
              </div>
            </section>

            <section className="govern-section" aria-labelledby="govern-disposal-heading">
              <h3 id="govern-disposal-heading">Disposal</h3>
              {selectedDisposals.length > 0 ? (
                <ul className="govern-plain-list">
                  {selectedDisposals.map((item) => (
                    <li key={item.id}>
                      {formatFeatureCode(item.status)}
                      {item.reason ? ` — ${item.reason}` : ""}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No disposal request for this document yet.</p>
              )}
              <div className="button-row">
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
              </div>
            </section>

            {[replace.error, hold.error, disposal.error, retry.error]
              .filter(Boolean)
              .map((error, index) => (
                <p className="error" key={index}>
                  {error?.message}
                </p>
              ))}
          </div>
        ) : null}
      </FeatureDialog>

      <FeatureDialog
        open={Boolean(editingId)}
        title="Edit document"
        description="Update the title, type, category, expiration, and description. File versions stay under Govern."
        onClose={() => setEditingId(null)}
        wide
      >
        <form
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            if (!editingId) return;
            updateDocument.mutate();
          }}
        >
          <label className="field">
            Title
            <input
              value={editForm.title}
              minLength={2}
              required
              onChange={(event) =>
                setEditForm((current) => ({ ...current, title: event.target.value }))
              }
            />
          </label>
          <label className="field">
            Category
            <select
              value={editForm.category_id}
              onChange={(event) =>
                setEditForm((current) => ({ ...current, category_id: event.target.value }))
              }
            >
              <option value="">Unchanged or none</option>
              {categories.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Document type
            <select
              value={editForm.document_type}
              onChange={(event) =>
                setEditForm((current) => ({ ...current, document_type: event.target.value }))
              }
            >
              <option value="MSA">MSA — Master Service Agreement</option>
              <option value="PO">PO — Purchase Order</option>
              <option value="OTHER_CONTRACT">Other contract</option>
              <option value="VISA">VISA</option>
              <option value="PASSPORT">PASSPORT</option>
              <option value="TIMESHEET_SUPPORT">Timesheet support</option>
              <option value="INVOICE_PDF">Invoice PDF</option>
            </select>
          </label>
          <label className="field">
            Expiration date
            <input
              type="date"
              value={editForm.expiration_date}
              onChange={(event) =>
                setEditForm((current) => ({ ...current, expiration_date: event.target.value }))
              }
            />
          </label>
          <label className="field form-span">
            Description
            <textarea
              maxLength={4000}
              value={editForm.description}
              onChange={(event) =>
                setEditForm((current) => ({ ...current, description: event.target.value }))
              }
            />
          </label>
          {updateDocument.error && (
            <p className="error form-span">{updateDocument.error.message}</p>
          )}
          <div className="button-row form-span">
            <button type="submit" disabled={updateDocument.isPending}>
              {updateDocument.isPending ? "Saving…" : "Save document"}
            </button>
            <button type="button" className="secondary" onClick={() => setEditingId(null)}>
              Cancel
            </button>
          </div>
        </form>
      </FeatureDialog>

      <FeatureDialog
        open={promptKind === "hold"}
        title="Place legal hold"
        description="Record the reason and authority for this hold."
        onClose={() => setPromptKind(null)}
        panelClassName="govern-dialog"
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
          <label className="field form-span">
            Reason
            <input
              value={holdForm.reason}
              onChange={(event) =>
                setHoldForm((current) => ({ ...current, reason: event.target.value }))
              }
              required
            />
          </label>
          <label className="field form-span">
            Authority or case reference
            <input
              value={holdForm.authority}
              onChange={(event) =>
                setHoldForm((current) => ({ ...current, authority: event.target.value }))
              }
              required
            />
          </label>
          <div className="button-row form-span">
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
        panelClassName="govern-dialog"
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
          <label className="field form-span">
            Disposal reason
            <input
              value={disposalReason}
              onChange={(event) => setDisposalReason(event.target.value)}
              required
            />
          </label>
          <div className="button-row form-span">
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
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  const wantCategories = activeFeature === "categories";
  const wantRetention = activeFeature === "retention";
  const wantDisposal = activeFeature === "disposal";
  const categories = useQuery({
    queryKey: ["document-categories"],
    queryFn: listDocumentCategories,
    enabled: wantCategories || wantRetention,
  });
  const policies = useQuery({
    queryKey: ["retention-policies"],
    queryFn: listRetentionPolicies,
    enabled: wantRetention,
  });
  const disposals = useQuery({
    queryKey: ["disposal-jobs"],
    queryFn: listDisposalJobs,
    enabled: wantDisposal,
  });

  const settingsTiles = useMemo(
    (): FeatureTile[] => [
      {
        id: "categories",
        title: "Categories",
        description: "Types",
        meta: categories.data ? `${categories.data.length} categories` : undefined,
      },
      {
        id: "retention",
        title: "Retention policies",
        description: "Policies",
        meta: policies.data ? `${policies.data.length} policies` : undefined,
      },
      {
        id: "disposal",
        title: "Disposal requests",
        description: "Requests",
        meta: disposals.data ? `${disposals.data.length} requests` : undefined,
      },
    ],
    [categories.data, policies.data, disposals.data],
  );

  return (
    <section className="page-stack">
      <div className="page-heading">
        <h1>Document settings</h1>
      </div>

      <FeatureHub tiles={settingsTiles} activeId={activeFeature} onSelect={setActiveFeature} />

      {(!categories.data || categories.data.length === 0) && activeFeature === "categories" && (
        <CategoriesEmptyState />
      )}

      <FeatureDialog
        open={activeFeature === "categories"}
        title="Categories"
        onClose={() => setActiveFeature(null)}
      >
        <div className="feature-dialog-toolbar">
          <button
            type="button"
            onClick={() =>
              createDocumentCategory({
                name: nextNumberedName(
                  "Custom contracts",
                  categories.data?.map((item) => item.name),
                ),
                allowed_document_types: ["OTHER_CONTRACT"],
                expiry_required: false,
                sensitivity: "CONFIDENTIAL",
              }).then(() => queryClient.invalidateQueries({ queryKey: ["document-categories"] }))
            }
          >
            Add custom contract category
          </button>
        </div>
        <p className="feature-dialog-section-label">Configured categories</p>
        {categories.data && categories.data.length > 0 ? (
          <FeatureRecordList>
            {categories.data.map((item) => (
              <FeatureRecordRow
                key={item.id}
                title={item.name}
                meta={[
                  {
                    label: "Document type",
                    value: item.allowed_document_types.map(formatFeatureCode).join(", "),
                  },
                  {
                    label: "Sensitivity",
                    value: formatFeatureCode(item.sensitivity),
                  },
                ]}
              />
            ))}
          </FeatureRecordList>
        ) : (
          <p className="muted">No categories yet.</p>
        )}
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "retention"}
        title="Retention policies"
        onClose={() => setActiveFeature(null)}
      >
        <div className="feature-dialog-toolbar">
          <button
            type="button"
            onClick={() =>
              createRetentionPolicy({
                name: nextNumberedName(
                  "Seven-year archive",
                  policies.data?.map((item) => item.name),
                ),
                retention_days: 2557,
                disposal_action: "ARCHIVE",
                review_required: true,
              }).then(() => queryClient.invalidateQueries({ queryKey: ["retention-policies"] }))
            }
          >
            Add seven-year retention policy
          </button>
        </div>
        <p className="feature-dialog-section-label">Configured policies</p>
        {policies.data && policies.data.length > 0 ? (
          <FeatureRecordList>
            {policies.data.map((item) => (
              <FeatureRecordRow
                key={item.id}
                title={item.name}
                meta={[
                  {
                    label: "Retention",
                    value: `${item.retention_days} days`,
                  },
                  {
                    label: "Disposal action",
                    value: formatFeatureCode(item.disposal_action),
                  },
                ]}
              />
            ))}
          </FeatureRecordList>
        ) : (
          <p className="muted">No retention policies yet.</p>
        )}
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "disposal"}
        title="Disposal requests"
        onClose={() => setActiveFeature(null)}
      >
        <p className="feature-dialog-section-label">Outstanding requests</p>
        {disposals.isLoading && <p className="muted">Loading disposal requests…</p>}
        {disposals.data && disposals.data.length > 0 ? (
          <FeatureRecordList>
            {disposals.data.map((item) => (
              <FeatureRecordRow
                key={item.id}
                title={formatFeatureCode(item.status)}
                meta={[
                  {
                    label: "Request",
                    value: item.id.slice(0, 8),
                  },
                  ...(item.reason
                    ? [
                        {
                          label: "Reason",
                          value: item.reason,
                        },
                      ]
                    : []),
                ]}
              />
            ))}
          </FeatureRecordList>
        ) : (
          <p className="muted">No disposal requests.</p>
        )}
      </FeatureDialog>
    </section>
  );
}

/** @deprecated Prefer DocumentRepository — kept for any residual imports. */
export function Documents() {
  return <DocumentRepository />;
}
