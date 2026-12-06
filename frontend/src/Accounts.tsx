import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import {
  allocatePayment,
  createBillingRate,
  createBillingTerms,
  createCreditNote,
  createInvoiceDraft,
  createInvoiceSettings,
  createLegalEntity,
  createPayment,
  downloadInvoiceArtifact,
  fetchInvoiceAging,
  getInvoice,
  getOutstandingBalances,
  getPaymentHistory,
  issueInvoice,
  listEligibleInvoiceSources,
  listInvoices,
  listLegalEntities,
  listPayments,
  listProjects,
  listTimesheetAssignments,
  reviewInvoice,
  reversePayment,
  sendInvoice,
  submitInvoiceReview,
  type InvoiceDetail,
} from "./api";
import { sessionHasAnyPermission, sessionHasPermission } from "./authSession";
import {
  FeatureDialog,
  FeatureHub,
  FeatureRecordList,
  FeatureRecordRow,
  formatFeatureCode,
  type FeatureTile,
} from "./FeatureWorkspace";
import { useAuth } from "./auth";
import { formatMoney } from "./format";

const money = (minor: number, currency = "USD") => formatMoney(minor, currency);

export function Accounts() {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  // BUG-01: never impersonate a hard-coded finance mailbox when the session is missing.
  const email = session?.email ?? "";
  const canViewAccounts = sessionHasAnyPermission(session, ["accounts.read", "accounts.manage"]);
  // BUG-01: mutation/setup UI requires accounts.manage (elevated + FINANCE_MANAGER legacy).
  const isFinance = sessionHasPermission(session, "accounts.manage");
  const accountsEnabled = Boolean(email) && canViewAccounts;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  const [creditForm, setCreditForm] = useState({ reason: "", amount: "" });
  const [allocateAmount, setAllocateAmount] = useState("");
  const [reverseReason, setReverseReason] = useState("");
  const [promptKind, setPromptKind] = useState<"credit" | "allocate" | "reverse" | null>(null);
  const [promptPaymentId, setPromptPaymentId] = useState<string | null>(null);
  // PERF-02: only fetch billing lists for the open hub feature.
  const wantRegister = activeFeature === "register" || activeFeature === "invoice";
  const wantCalculateSheet = activeFeature === "calculate";
  const wantPayment = activeFeature === "payment";
  const wantLedger = activeFeature === "ledger";
  const wantSetup = activeFeature === "setup";
  // Rates/projects needed for calculate + setup; entities also for calculate draft (P0-1).
  const wantBillingGraph = wantCalculateSheet || wantSetup;
  const entities = useQuery({
    queryKey: ["legal-entities", email],
    queryFn: () => listLegalEntities(email),
    enabled: accountsEnabled && isFinance && (wantSetup || wantCalculateSheet),
  });
  const eligible = useQuery({
    queryKey: ["eligible-invoice-sources", email],
    queryFn: () => listEligibleInvoiceSources(email),
    enabled: accountsEnabled && isFinance && wantCalculateSheet,
  });
  const invoices = useQuery({
    queryKey: ["invoices", email],
    queryFn: () => listInvoices(email),
    enabled: accountsEnabled && wantRegister,
  });
  const selected = useQuery({
    queryKey: ["invoice", selectedId, email],
    queryFn: () => getInvoice(selectedId!, email),
    enabled: accountsEnabled && Boolean(selectedId) && wantRegister,
  });
  const payments = useQuery({
    queryKey: ["payments", email],
    queryFn: () => listPayments(email),
    enabled: accountsEnabled && isFinance && (wantPayment || wantLedger),
  });
  const history = useQuery({
    queryKey: ["payment-history", email],
    queryFn: () => getPaymentHistory(email),
    enabled: accountsEnabled && isFinance && wantLedger,
  });
  const outstanding = useQuery({
    queryKey: ["outstanding", email],
    queryFn: () => getOutstandingBalances(email),
    enabled: accountsEnabled && isFinance && wantLedger,
  });
  const aging = useQuery({
    queryKey: ["invoice-aging", email],
    queryFn: () => fetchInvoiceAging(email),
    enabled: accountsEnabled && isFinance && wantLedger,
  });
  const projects = useQuery({
    queryKey: ["acme-demo", "projects"],
    queryFn: listProjects,
    enabled: accountsEnabled && isFinance && wantBillingGraph,
  });
  const assignments = useQuery({
    queryKey: ["timesheet-assignments", email],
    queryFn: () => listTimesheetAssignments(email),
    enabled: accountsEnabled && isFinance && wantBillingGraph,
  });
  const refresh = (invoice?: InvoiceDetail) => {
    if (invoice) queryClient.setQueryData(["invoice", invoice.id, email], invoice);
    queryClient.invalidateQueries({ queryKey: ["invoices"] });
    queryClient.invalidateQueries({ queryKey: ["eligible-invoice-sources"] });
    queryClient.invalidateQueries({ queryKey: ["payments"] });
    queryClient.invalidateQueries({ queryKey: ["payment-history"] });
    queryClient.invalidateQueries({ queryKey: ["outstanding"] });
  };
  const submitReview = useMutation({
    mutationFn: () => submitInvoiceReview(selected.data!, email),
    onSuccess: refresh,
  });
  const review = useMutation({
    mutationFn: (decision: "APPROVE" | "REJECT") =>
      reviewInvoice(selected.data!, decision, comment, email),
    onSuccess: refresh,
  });
  const issue = useMutation({
    mutationFn: () => issueInvoice(selected.data!, email),
    onSuccess: refresh,
  });
  const send = useMutation({
    mutationFn: () => sendInvoice(selected.data!.id, email),
    onSuccess: refresh,
  });

  const accountTiles = useMemo(
    (): FeatureTile[] => [
      {
        id: "register",
        title: "Invoice register",
        description: "Browse draft through issued invoices for this workspace.",
        meta: invoices.data ? `${invoices.data.length} invoices` : undefined,
      },
      {
        id: "calculate",
        title: "Approved job sheets",
        description: "Select approved time and calculate a draft invoice.",
      },
      {
        id: "invoice",
        title: "Selected invoice",
        description: "Review, issue, credit, or download the active record.",
        meta: selectedId ? "Open" : "None selected",
      },
      {
        id: "payment",
        title: "Record payment",
        description: "Post a bank transfer against a client balance.",
      },
      {
        id: "ledger",
        title: "Payment ledger",
        description: "Allocations and reversals for posted payments.",
      },
      ...(isFinance
        ? [
            {
              id: "setup",
              title: "Billing setup",
              description: "Legal entities, invoice numbering, terms, and rates.",
              meta: entities.data ? `${entities.data.length} entities` : undefined,
            } satisfies FeatureTile,
          ]
        : []),
    ],
    [invoices.data, selectedId, isFinance, entities.data],
  );

  if (!session?.email) {
    return (
      <section className="page-stack">
        <div className="page-heading">
          <p className="eyebrow">Accounts receivable</p>
          <h1>Invoices and payments</h1>
          <p>Sign in to view billing for your company workspace.</p>
        </div>
      </section>
    );
  }

  if (!canViewAccounts) {
    return (
      <section className="page-stack">
        <div className="page-heading">
          <p className="eyebrow">Accounts receivable</p>
          <h1>Invoices and payments</h1>
          <p>Your role does not include accounts access for this workspace.</p>
          <p className="session-inline">Signed in as {email}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Accounts receivable</p>
        <h1>Invoices and payments</h1>
        <p>Choose a billing feature below to work with invoices, payments, or setup.</p>
        <p className="session-inline">Signed in as {email}</p>
      </div>

      <FeatureHub
        tiles={accountTiles}
        activeId={activeFeature}
        onSelect={(id) => {
          setActiveFeature(id);
          if (id === "invoice" && !selectedId && invoices.data?.[0]) {
            setSelectedId(invoices.data[0].id);
          }
        }}
      />

      {isFinance && entities.isSuccess && entities.data.length === 0 && (
        <div className="card form-section empty-state">
          <div className="form-section-heading">
            <h2>Billing setup required</h2>
            <p className="muted">
              This workspace has no legal entity yet. Create one to unlock invoice drafts, numbering,
              and payment posting. You can refine bank details after the first entity exists.
            </p>
          </div>
          <ol className="setup-steps">
            <li>Add a legal entity with invoice numbering.</li>
            <li>Configure billing terms on a project.</li>
            <li>Set assignment rates, then calculate drafts from approved timesheets.</li>
          </ol>
          <div className="button-row">
            <button
              type="button"
              onClick={() =>
                createLegalEntity(
                  {
                    code: `ENTITY${Date.now()}`,
                    registered_name: "New Legal Entity LLC",
                    registration_number: "12-3456789",
                    jurisdiction: "US",
                    tax_identifier: "12-3456789",
                    address_line1: "1 Finance Square",
                    city: "New York",
                    postal_code: "10001",
                    country: "US",
                    base_currency: "USD",
                  },
                  email,
                ).then((entity) => {
                  createInvoiceSettings(
                    {
                      legal_entity_id: entity.id,
                      invoice_prefix: "INV",
                      credit_prefix: "CN",
                      default_payment_terms_days: 30,
                      bank_instructions: "Configure production bank details securely.",
                    },
                    email,
                  );
                  queryClient.invalidateQueries({ queryKey: ["legal-entities"] });
                })
              }
            >
              Create legal entity + numbering
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setActiveFeature("setup")}
            >
              Open billing setup
            </button>
          </div>
        </div>
      )}

      <FeatureDialog
        open={activeFeature === "register"}
        title="Invoice register"
        description="Draft through issued invoices for this workspace."
        onClose={() => setActiveFeature(null)}
      >
        {invoices.data && invoices.data.length > 0 ? (
          <FeatureRecordList label="Invoices">
            {invoices.data.map((invoice) => (
              <FeatureRecordRow
                key={invoice.id}
                title={invoice.invoice_number ?? `Draft ${invoice.id.slice(0, 8)}`}
                meta={[
                  { label: "Status", value: formatFeatureCode(invoice.status) },
                  {
                    label: "Total",
                    value: money(invoice.total_minor, invoice.currency),
                  },
                  {
                    label: "Due",
                    value: invoice.due_date ?? "On issue",
                  },
                ]}
                actions={
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(invoice.id);
                      setActiveFeature("invoice");
                    }}
                  >
                    Open
                  </button>
                }
              />
            ))}
          </FeatureRecordList>
        ) : (
          <p className="muted">No invoices yet.</p>
        )}
        {invoices.error && <p className="error">{invoices.error.message}</p>}
      </FeatureDialog>

        {isFinance && (
          <FeatureDialog
            open={activeFeature === "calculate"}
            title="Approved job sheets"
            description="Select approved time to calculate a draft invoice."
            onClose={() => setActiveFeature(null)}
          >
            {eligible.data?.map((source) => (
              <label className="checkbox" key={source.version_id}>
                <input
                  type="checkbox"
                  checked={selectedSources.includes(source.version_id)}
                  onChange={(event) =>
                    setSelectedSources((prior) =>
                      event.target.checked
                        ? [...prior, source.version_id]
                        : prior.filter((id) => id !== source.version_id),
                    )
                  }
                />
                <span>
                  Period {source.period_start} to {source.period_end}
                  <span className="muted"> — {(source.total_minutes / 60).toFixed(2)} hours</span>
                </span>
              </label>
            ))}
            <button disabled={!selectedSources.length || !entities.data?.length} onClick={() => {
              const source = eligible.data?.find((item) => selectedSources.includes(item.version_id));
              if (!source || !entities.data?.[0]) return;
              createInvoiceDraft({
                legal_entity_id: entities.data[0].id,
                project_id: source.project_id,
                timesheet_version_ids: selectedSources,
                adjustment_minor: 0,
              }, email).then((invoice) => {
                setSelectedId(invoice.id);
                setSelectedSources([]);
                refresh(invoice);
              });
            }}>Calculate invoice draft</button>
          </FeatureDialog>
        )}

      <FeatureDialog
        open={activeFeature === "invoice" && Boolean(selected.data)}
        title="Selected invoice"
        description="Review, issue, credit, or download the active record."
        onClose={() => setActiveFeature(null)}
        wide
      >
      {selected.data && (
        <>
          <FeatureRecordList label="Invoice summary">
            <FeatureRecordRow
              title={selected.data.invoice_number ?? "Draft invoice"}
              meta={[
                { label: "Status", value: formatFeatureCode(selected.data.status) },
                {
                  label: "Net",
                  value: money(selected.data.subtotal_minor, selected.data.currency),
                },
                {
                  label: "Tax",
                  value: money(selected.data.tax_minor, selected.data.currency),
                },
                {
                  label: "Total",
                  value: money(selected.data.total_minor, selected.data.currency),
                },
                {
                  label: "Outstanding",
                  value: money(selected.data.outstanding_minor, selected.data.currency),
                },
              ]}
            />
          </FeatureRecordList>
          {selected.data.lines.length > 0 && (
            <FeatureRecordList label="Line items">
              {selected.data.lines.map((line) => (
                <FeatureRecordRow
                  key={line.id}
                  title={line.description}
                  meta={[
                    {
                      label: "Hours",
                      value: (line.quantity_minutes / 60).toFixed(2),
                    },
                    {
                      label: "Gross",
                      value: money(line.gross_minor),
                    },
                  ]}
                />
              ))}
            </FeatureRecordList>
          )}
          {isFinance && (
            <>
              <label className="field">Accounts comment
                <textarea value={comment} onChange={(event) => setComment(event.target.value)} />
              </label>
              <div className="button-row">
                {selected.data.status === "DRAFT" && (
                  <button onClick={() => submitReview.mutate()}>Submit to Accounts review</button>
                )}
                {selected.data.status === "PENDING_REVIEW" && (
                  <>
                    <button onClick={() => review.mutate("APPROVE")}>Approve for issue</button>
                    <button className="secondary" disabled={comment.length < 3} onClick={() => review.mutate("REJECT")}>Reject draft</button>
                  </>
                )}
                {selected.data.status === "APPROVED_FOR_ISSUE" && (
                  <button onClick={() => issue.mutate()}>Allocate number and issue PDF</button>
                )}
                {selected.data.invoice_number && (
                  <>
                    <button onClick={() => send.mutate()}>Send securely</button>
                    <button
                      className="secondary"
                      onClick={() => {
                        setCreditForm({ reason: "", amount: "" });
                        setPromptKind("credit");
                      }}
                    >
                      Issue credit note
                    </button>
                  </>
                )}
              </div>
            </>
          )}
          {selected.data.invoice_number && (
            <button className="secondary" onClick={() => downloadInvoiceArtifact(selected.data.id, email)}>
              Download verified PDF
            </button>
          )}
          {[submitReview.error, review.error, issue.error, send.error].filter(Boolean).map((error, index) =>
            <p className="error" key={index}>{error?.message}</p>)}
        </>
      )}
      </FeatureDialog>

      {isFinance && (
        <>
          <FeatureDialog
            open={activeFeature === "payment"}
            title="Record payment"
            description="Post a bank transfer against a client balance."
            onClose={() => setActiveFeature(null)}
          >
          <form className="form-grid" onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            createPayment({
              client_id: data.get("client_id"),
              received_date: data.get("received_date"),
              currency: "USD",
              amount_minor: Number(data.get("amount_minor")),
              method: "BANK_TRANSFER",
              external_reference: data.get("reference"),
            }, email).then(() => refresh());
          }}>
            <label className="field">Client ID<input name="client_id" required /></label>
            <label className="field">Received date<input name="received_date" type="date" required /></label>
            <label className="field">Amount (minor units)<input name="amount_minor" type="number" min={1} required /></label>
            <label className="field">Bank reference<input name="reference" required /></label>
            <button>Post payment</button>
          </form>
          </FeatureDialog>
          <FeatureDialog
            open={activeFeature === "ledger"}
            title="Payment ledger"
            description="Allocations and reversals for posted payments."
            onClose={() => setActiveFeature(null)}
            wide
          >
            {payments.data?.length ? (
              <FeatureRecordList label="Payments">
                {payments.data.map((payment) => (
                  <FeatureRecordRow
                    key={payment.id}
                    title={money(payment.amount_minor, payment.currency)}
                    meta={[
                      { label: "Status", value: formatFeatureCode(payment.status) },
                      { label: "Reference", value: payment.external_reference || "—" },
                    ]}
                    actions={
                      payment.status === "POSTED" && selected.data?.invoice_number ? (
                        <div className="button-row">
                          <button
                            type="button"
                            onClick={() => {
                              setPromptPaymentId(payment.id);
                              setAllocateAmount("");
                              setPromptKind("allocate");
                            }}
                          >
                            Allocate
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => {
                              setPromptPaymentId(payment.id);
                              setReverseReason("");
                              setPromptKind("reverse");
                            }}
                          >
                            Reverse
                          </button>
                        </div>
                      ) : null
                    }
                  />
                ))}
              </FeatureRecordList>
            ) : (
              <p className="muted">No payments posted yet.</p>
            )}
            <dl className="feature-record-meta">
              <div className="feature-record-meta-item">
                <dt>History</dt>
                <dd>{history.data?.length ?? 0} record(s)</dd>
              </div>
              <div className="feature-record-meta-item">
                <dt>Outstanding</dt>
                <dd>{outstanding.data?.length ?? 0} invoice(s)</dd>
              </div>
            </dl>
            {aging.data && (
              <div className="aging-grid" style={{ marginTop: "1rem" }}>
                {aging.data.buckets.map((bucket) => (
                  <article key={bucket.label} className="aging-bucket">
                    <p className="metric-label">{bucket.label}</p>
                    <p className="metric-value">{bucket.count}</p>
                    <p>{money(bucket.outstanding_minor, aging.data.currency)}</p>
                  </article>
                ))}
              </div>
            )}
          </FeatureDialog>
        </>
      )}

      {isFinance && (
        <FeatureDialog
          open={activeFeature === "setup"}
          title="Billing setup"
          description="Legal entities, invoice numbering, project terms, and assignment rates."
          onClose={() => setActiveFeature(null)}
        >
          <p className="muted">
            {entities.data?.length ?? 0} legal entity record(s), {projects.data?.length ?? 0}{" "}
            project(s), {assignments.data?.length ?? 0} assignment(s).
          </p>
          <div className="button-row">
            <button
              type="button"
              onClick={() =>
                createLegalEntity(
                  {
                    code: `ENTITY${Date.now()}`,
                    registered_name: "New Legal Entity LLC",
                    registration_number: "98-7654321",
                    jurisdiction: "US",
                    tax_identifier: "98-7654321",
                    address_line1: "1 Finance Square",
                    city: "New York",
                    postal_code: "10001",
                    country: "US",
                    base_currency: "USD",
                  },
                  email,
                ).then((entity) => {
                  createInvoiceSettings(
                    {
                      legal_entity_id: entity.id,
                      invoice_prefix: "INV",
                      credit_prefix: "CN",
                      default_payment_terms_days: 30,
                      bank_instructions: "Configure production bank details securely.",
                    },
                    email,
                  );
                  queryClient.invalidateQueries({ queryKey: ["legal-entities"] });
                })
              }
            >
              Add legal entity with numbering
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                const project = projects.data?.[0];
                const entity = entities.data?.[0];
                if (!project || !entity) return;
                createBillingTerms(
                  {
                    project_id: project.id,
                    legal_entity_id: entity.id,
                    currency: "USD",
                    payment_terms_days: 30,
                    tax_rate_basis_points: 0,
                    purchase_order_reference: "PO-REFERENCE",
                    billing_recipient_email: "billing@example.com",
                  },
                  email,
                );
              }}
            >
              Configure first project billing terms
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                const assignment = assignments.data?.[0];
                if (!assignment) return;
                Promise.all(
                  (
                    [
                      ["REGULAR", 10000],
                      ["OVERTIME", 15000],
                      ["OTHER", 8000],
                    ] as const
                  ).map(([rate_type, amount_minor]) =>
                    createBillingRate(
                      {
                        worker_project_assignment_id: assignment.id,
                        rate_type,
                        amount_minor,
                        currency: "USD",
                        effective_start: assignment.start_date,
                        effective_end: assignment.end_date,
                      },
                      email,
                    ),
                  ),
                );
              }}
            >
              Configure first assignment rates
            </button>
          </div>
        </FeatureDialog>
      )}

      <FeatureDialog
        open={promptKind === "credit"}
        title="Issue credit note"
        description="Enter the credit reason and net amount in minor units (excluding tax)."
        onClose={() => setPromptKind(null)}
      >
        <form
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            if (!selected.data || !creditForm.reason.trim() || !creditForm.amount) return;
            createCreditNote(
              selected.data.id,
              {
                reason: creditForm.reason.trim(),
                net_minor: Number(creditForm.amount),
                tax_minor: 0,
              },
              email,
            ).then(() => {
              setPromptKind(null);
              refresh();
            });
          }}
        >
          <label className="field">
            Reason
            <input
              value={creditForm.reason}
              onChange={(event) =>
                setCreditForm((current) => ({ ...current, reason: event.target.value }))
              }
              required
            />
          </label>
          <label className="field">
            Amount (minor units, excl. tax)
            <input
              type="number"
              min={1}
              value={creditForm.amount}
              onChange={(event) =>
                setCreditForm((current) => ({ ...current, amount: event.target.value }))
              }
              required
            />
          </label>
          <div className="button-row">
            <button type="submit">Create credit note</button>
            <button type="button" className="secondary" onClick={() => setPromptKind(null)}>
              Cancel
            </button>
          </div>
        </form>
      </FeatureDialog>

      <FeatureDialog
        open={promptKind === "allocate"}
        title="Allocate payment"
        description="Apply this payment to the selected invoice."
        onClose={() => setPromptKind(null)}
      >
        <form
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            if (!promptPaymentId || !selected.data || !allocateAmount) return;
            allocatePayment(
              promptPaymentId,
              [{ invoice_id: selected.data.id, amount_minor: Number(allocateAmount) }],
              email,
            ).then(() => {
              setPromptKind(null);
              refresh();
            });
          }}
        >
          <label className="field">
            Allocation amount (minor units)
            <input
              type="number"
              min={1}
              value={allocateAmount}
              onChange={(event) => setAllocateAmount(event.target.value)}
              required
            />
          </label>
          <div className="button-row">
            <button type="submit">Allocate</button>
            <button type="button" className="secondary" onClick={() => setPromptKind(null)}>
              Cancel
            </button>
          </div>
        </form>
      </FeatureDialog>

      <FeatureDialog
        open={promptKind === "reverse"}
        title="Reverse payment"
        description="Provide a reason for reversing this posted payment."
        onClose={() => setPromptKind(null)}
      >
        <form
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            if (!promptPaymentId || !reverseReason.trim()) return;
            reversePayment(promptPaymentId, reverseReason.trim(), email).then(() => {
              setPromptKind(null);
              refresh();
            });
          }}
        >
          <label className="field">
            Reversal reason
            <input
              value={reverseReason}
              onChange={(event) => setReverseReason(event.target.value)}
              required
            />
          </label>
          <div className="button-row">
            <button type="submit">Reverse payment</button>
            <button type="button" className="secondary" onClick={() => setPromptKind(null)}>
              Cancel
            </button>
          </div>
        </form>
      </FeatureDialog>
    </section>
  );
}
