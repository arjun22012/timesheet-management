import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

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
  type LegalEntity,
  type Project,
  type WorkerAssignment,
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

type WizardStep = 1 | 2 | 3;

function BillingBootstrapWizard({
  email,
  step,
  entity,
  projects,
  assignments,
  busy,
  error,
  onStep,
  onBusy,
  onError,
  onEntityCreated,
  onTermsCreated,
  onRatesCreated,
  onOpenSetup,
}: {
  email: string;
  step: WizardStep;
  entity: LegalEntity | null;
  projects: Project[] | undefined;
  assignments: WorkerAssignment[] | undefined;
  busy: boolean;
  error: string | null;
  onStep: (step: WizardStep) => void;
  onBusy: (busy: boolean) => void;
  onError: (message: string | null) => void;
  onEntityCreated: (entity: LegalEntity) => void;
  onTermsCreated: () => void;
  onRatesCreated: () => void;
  onOpenSetup: () => void;
}) {
  const [entityForm, setEntityForm] = useState({
    code: "US01",
    registered_name: "",
    ein: "",
    address_line1: "",
    city: "",
    region: "NY",
    postal_code: "",
  });
  const [termsForm, setTermsForm] = useState({
    project_id: "",
    payment_terms_days: "30",
    tax_rate_basis_points: "0",
    purchase_order_reference: "",
    billing_recipient_email: "",
  });
  const [ratesForm, setRatesForm] = useState({
    assignment_id: "",
    regular: "10000",
    overtime: "15000",
    other: "8000",
  });

  useEffect(() => {
    if (!termsForm.project_id && projects?.[0]) {
      setTermsForm((current) => ({ ...current, project_id: projects[0].id }));
    }
  }, [projects, termsForm.project_id]);

  useEffect(() => {
    if (!ratesForm.assignment_id && assignments?.[0]) {
      setRatesForm((current) => ({ ...current, assignment_id: assignments[0].id }));
    }
  }, [assignments, ratesForm.assignment_id]);

  const selectedAssignment =
    assignments?.find((item) => item.id === ratesForm.assignment_id) ?? assignments?.[0];

  return (
    <div className="gft-surface card form-section empty-state" data-testid="billing-bootstrap-wizard">
      <div className="form-section-heading">
        <h2>First-run billing setup</h2>
        <p className="muted">
          Create a legal entity, project billing terms, and assignment rates before calculating
          invoices from approved timesheets.
        </p>
      </div>
      <ol className="billing-wizard-progress" aria-label="Billing setup progress">
        <li className={step === 1 ? "is-current" : step > 1 ? "is-done" : undefined}>
          1. Legal entity
        </li>
        <li className={step === 2 ? "is-current" : step > 2 ? "is-done" : undefined}>
          2. Billing terms
        </li>
        <li className={step === 3 ? "is-current" : undefined}>3. Rates</li>
      </ol>

      {step === 1 && (
        <form
          className="form-grid billing-wizard-step"
          onSubmit={(event) => {
            event.preventDefault();
            const ein = entityForm.ein.trim();
            onBusy(true);
            onError(null);
            createLegalEntity(
              {
                code: entityForm.code.trim() || `US${Date.now().toString().slice(-4)}`,
                registered_name: entityForm.registered_name.trim(),
                registration_number: ein,
                jurisdiction: "US",
                tax_identifier: ein,
                address_line1: entityForm.address_line1.trim(),
                city: entityForm.city.trim(),
                postal_code: entityForm.postal_code.trim(),
                country: "US",
                base_currency: "USD",
              },
              email,
            )
              .then((created) =>
                createInvoiceSettings(
                  {
                    legal_entity_id: created.id,
                    invoice_prefix: "INV",
                    credit_prefix: "CN",
                    default_payment_terms_days: 30,
                    bank_instructions: "Configure production bank details securely.",
                  },
                  email,
                ).then(() => created),
              )
              .then((created) => {
                onBusy(false);
                onEntityCreated(created);
                onStep(2);
              })
              .catch((err: Error) => {
                onBusy(false);
                onError(err.message);
              });
          }}
        >
          <label className="field">
            Entity code
            <input
              value={entityForm.code}
              onChange={(event) =>
                setEntityForm((current) => ({ ...current, code: event.target.value }))
              }
              required
            />
          </label>
          <label className="field">
            Registered legal name
            <input
              value={entityForm.registered_name}
              onChange={(event) =>
                setEntityForm((current) => ({ ...current, registered_name: event.target.value }))
              }
              required
            />
          </label>
          <label className="field">
            EIN
            <input
              value={entityForm.ein}
              onChange={(event) =>
                setEntityForm((current) => ({ ...current, ein: event.target.value }))
              }
              placeholder="12-3456789"
              required
            />
          </label>
          <label className="field">
            Address
            <input
              value={entityForm.address_line1}
              onChange={(event) =>
                setEntityForm((current) => ({ ...current, address_line1: event.target.value }))
              }
              required
            />
          </label>
          <label className="field">
            City
            <input
              value={entityForm.city}
              onChange={(event) =>
                setEntityForm((current) => ({ ...current, city: event.target.value }))
              }
              required
            />
          </label>
          <label className="field">
            State
            <input
              value={entityForm.region}
              onChange={(event) =>
                setEntityForm((current) => ({ ...current, region: event.target.value }))
              }
              maxLength={2}
              required
            />
          </label>
          <label className="field">
            ZIP
            <input
              value={entityForm.postal_code}
              onChange={(event) =>
                setEntityForm((current) => ({ ...current, postal_code: event.target.value }))
              }
              required
            />
          </label>
          <div className="button-row form-span">
            <button type="submit" disabled={busy}>
              Save entity and continue
            </button>
            <button type="button" className="secondary" onClick={onOpenSetup}>
              Open advanced setup
            </button>
          </div>
        </form>
      )}

      {step === 2 && (
        <div className="billing-wizard-step">
          {!projects?.length ? (
            <p className="muted" data-testid="wizard-projects-blocker">
              No projects yet. Create a client project in Operations, then return here to set billing
              terms.
            </p>
          ) : (
            <form
              className="form-grid"
              onSubmit={(event) => {
                event.preventDefault();
                if (!entity) return;
                onBusy(true);
                onError(null);
                createBillingTerms(
                  {
                    project_id: termsForm.project_id,
                    legal_entity_id: entity.id,
                    currency: entity.base_currency || "USD",
                    payment_terms_days: Number(termsForm.payment_terms_days) || 30,
                    tax_rate_basis_points: Number(termsForm.tax_rate_basis_points) || 0,
                    purchase_order_reference: termsForm.purchase_order_reference.trim() || null,
                    billing_recipient_email: termsForm.billing_recipient_email.trim(),
                  },
                  email,
                )
                  .then(() => {
                    onBusy(false);
                    onTermsCreated();
                    onStep(3);
                  })
                  .catch((err: Error) => {
                    onBusy(false);
                    onError(err.message);
                  });
              }}
            >
              <label className="field form-span">
                Project
                <select
                  value={termsForm.project_id}
                  onChange={(event) =>
                    setTermsForm((current) => ({ ...current, project_id: event.target.value }))
                  }
                  required
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.code} — {project.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Payment terms (days)
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={termsForm.payment_terms_days}
                  onChange={(event) =>
                    setTermsForm((current) => ({
                      ...current,
                      payment_terms_days: event.target.value,
                    }))
                  }
                  required
                />
              </label>
              <label className="field">
                Tax rate (basis points)
                <input
                  type="number"
                  min={0}
                  max={10000}
                  value={termsForm.tax_rate_basis_points}
                  onChange={(event) =>
                    setTermsForm((current) => ({
                      ...current,
                      tax_rate_basis_points: event.target.value,
                    }))
                  }
                  required
                />
              </label>
              <label className="field">
                PO reference
                <input
                  value={termsForm.purchase_order_reference}
                  onChange={(event) =>
                    setTermsForm((current) => ({
                      ...current,
                      purchase_order_reference: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="field">
                Billing recipient email
                <input
                  type="email"
                  value={termsForm.billing_recipient_email}
                  onChange={(event) =>
                    setTermsForm((current) => ({
                      ...current,
                      billing_recipient_email: event.target.value,
                    }))
                  }
                  required
                />
              </label>
              <div className="button-row form-span">
                <button type="submit" disabled={busy || !entity}>
                  Save terms and continue
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="billing-wizard-step">
          {!assignments?.length ? (
            <p className="muted" data-testid="wizard-assignments-blocker">
              No worker assignments yet. Assign a worker to a project in Workforce, then set rates
              here.
            </p>
          ) : (
            <form
              className="form-grid"
              onSubmit={(event) => {
                event.preventDefault();
                if (!selectedAssignment || !entity) return;
                const currency = entity.base_currency || "USD";
                onBusy(true);
                onError(null);
                Promise.all(
                  (
                    [
                      ["REGULAR", Number(ratesForm.regular)],
                      ["OVERTIME", Number(ratesForm.overtime)],
                      ["OTHER", Number(ratesForm.other)],
                    ] as const
                  ).map(([rate_type, amount_minor]) =>
                    createBillingRate(
                      {
                        worker_project_assignment_id: selectedAssignment.id,
                        rate_type,
                        amount_minor,
                        currency,
                        effective_start: selectedAssignment.start_date,
                        effective_end: selectedAssignment.end_date,
                      },
                      email,
                    ),
                  ),
                )
                  .then(() => {
                    onBusy(false);
                    onRatesCreated();
                  })
                  .catch((err: Error) => {
                    onBusy(false);
                    onError(err.message);
                  });
              }}
            >
              <label className="field form-span">
                Assignment
                <select
                  value={ratesForm.assignment_id}
                  onChange={(event) =>
                    setRatesForm((current) => ({ ...current, assignment_id: event.target.value }))
                  }
                  required
                >
                  {assignments.map((assignment) => (
                    <option key={assignment.id} value={assignment.id}>
                      {assignment.role_title} ({assignment.id.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Regular rate (minor units / hour)
                <input
                  type="number"
                  min={1}
                  value={ratesForm.regular}
                  onChange={(event) =>
                    setRatesForm((current) => ({ ...current, regular: event.target.value }))
                  }
                  required
                />
              </label>
              <label className="field">
                Overtime rate (minor units / hour)
                <input
                  type="number"
                  min={1}
                  value={ratesForm.overtime}
                  onChange={(event) =>
                    setRatesForm((current) => ({ ...current, overtime: event.target.value }))
                  }
                  required
                />
              </label>
              <label className="field">
                Other rate (minor units / hour)
                <input
                  type="number"
                  min={1}
                  value={ratesForm.other}
                  onChange={(event) =>
                    setRatesForm((current) => ({ ...current, other: event.target.value }))
                  }
                  required
                />
              </label>
              <div className="button-row form-span">
                <button type="submit" disabled={busy}>
                  Save rates and finish
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {error && <p className="error">{error}</p>}
    </div>
  );
}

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
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [bootstrapActive, setBootstrapActive] = useState(false);
  const [wizardEntity, setWizardEntity] = useState<LegalEntity | null>(null);
  const [wizardBusy, setWizardBusy] = useState(false);
  const [wizardError, setWizardError] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);

  // PERF-02: only fetch billing lists for the open hub feature (except entities for gate/wizard).
  const wantRegister = activeFeature === "register" || activeFeature === "invoice";
  const wantCalculateSheet = activeFeature === "calculate";
  const wantPayment = activeFeature === "payment";
  const wantLedger = activeFeature === "ledger";
  const wantSetup = activeFeature === "setup";
  const wantBillingGraph = wantCalculateSheet || wantSetup || bootstrapActive;

  const entities = useQuery({
    queryKey: ["legal-entities", email],
    queryFn: () => listLegalEntities(email),
    // R-ACC-1: always load entities for finance so empty bootstrap + Calculate gating work on land.
    enabled: accountsEnabled && isFinance,
  });
  const eligible = useQuery({
    queryKey: ["eligible-invoice-sources", email],
    queryFn: () => listEligibleInvoiceSources(email),
    enabled: accountsEnabled && isFinance && wantCalculateSheet && Boolean(entities.data?.length),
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

  const hasLegalEntity = Boolean(entities.data?.length);
  const billingReady = entities.isSuccess && hasLegalEntity;

  useEffect(() => {
    if (entities.isSuccess && entities.data.length === 0) {
      setBootstrapActive(true);
      setWizardStep(1);
      setWizardEntity(null);
    }
  }, [entities.isSuccess, entities.data]);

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
        description: "Browse",
        meta: invoices.data ? `${invoices.data.length} invoices` : undefined,
      },
      {
        id: "calculate",
        title: "Approved job sheets",
        description: !entities.isSuccess
          ? "Loading"
          : billingReady
            ? "Calculate"
            : "Setup required",
        meta: !entities.isSuccess ? undefined : billingReady ? undefined : "Locked",
        disabled: isFinance && entities.isSuccess && !hasLegalEntity,
      },
      {
        id: "invoice",
        title: "Selected invoice",
        description: "Review",
        meta: selectedId ? "Open" : "None selected",
        disabled: isFinance && entities.isSuccess && !hasLegalEntity && !selectedId,
      },
      {
        id: "payment",
        title: "Record payment",
        description: "Record",
      },
      {
        id: "ledger",
        title: "Payment ledger",
        description: "Ledger",
      },
      ...(isFinance
        ? [
            {
              id: "setup",
              title: "Billing setup",
              description: "Setup",
              meta: entities.data ? `${entities.data.length} entities` : undefined,
            } satisfies FeatureTile,
          ]
        : []),
    ],
    [invoices.data, selectedId, isFinance, entities.data, entities.isSuccess, billingReady, hasLegalEntity],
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

      {isFinance && bootstrapActive && (
        <BillingBootstrapWizard
          email={email}
          step={wizardStep}
          entity={wizardEntity ?? entities.data?.[0] ?? null}
          projects={projects.data}
          assignments={assignments.data}
          busy={wizardBusy}
          error={wizardError}
          onStep={(next) => {
            setWizardError(null);
            setWizardStep(next);
          }}
          onBusy={setWizardBusy}
          onError={setWizardError}
          onEntityCreated={(created) => {
            setWizardEntity(created);
            queryClient.invalidateQueries({ queryKey: ["legal-entities"] });
          }}
          onTermsCreated={() => undefined}
          onRatesCreated={() => {
            setBootstrapActive(false);
            queryClient.invalidateQueries({ queryKey: ["legal-entities"] });
            queryClient.invalidateQueries({ queryKey: ["eligible-invoice-sources"] });
          }}
          onOpenSetup={() => setActiveFeature("setup")}
        />
      )}

      {isFinance && entities.isSuccess && !hasLegalEntity && !bootstrapActive && (
        <div className="gft-surface card form-section empty-state">
          <div className="form-section-heading">
            <h2>Billing setup required</h2>
            <p className="muted">
              Calculate and invoice actions stay locked until a legal entity exists.
            </p>
          </div>
          <div className="button-row">
            <button type="button" onClick={() => setBootstrapActive(true)}>
              Start first-run wizard
            </button>
          </div>
        </div>
      )}

      <FeatureDialog
        open={activeFeature === "register"}
        title="Invoice register"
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
          onClose={() => setActiveFeature(null)}
        >
          {!billingReady ? (
            <p className="muted" data-testid="calculate-locked-message">
              Create a legal entity in the first-run wizard before calculating invoice drafts.
            </p>
          ) : (
            <>
              {!eligible.data?.length && (
                <p className="muted" data-testid="calculate-no-sources">
                  No approved timesheet versions are eligible to invoice yet. Approve job sheets
                  first, then return here.
                </p>
              )}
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
              <button
                type="button"
                disabled={!selectedSources.length || !entities.data?.length}
                onClick={() => {
                  const source = eligible.data?.find((item) =>
                    selectedSources.includes(item.version_id),
                  );
                  if (!source || !entities.data?.[0]) return;
                  setDraftError(null);
                  createInvoiceDraft(
                    {
                      legal_entity_id: entities.data[0].id,
                      project_id: source.project_id,
                      timesheet_version_ids: selectedSources,
                      adjustment_minor: 0,
                    },
                    email,
                  )
                    .then((invoice) => {
                      setSelectedId(invoice.id);
                      setSelectedSources([]);
                      refresh(invoice);
                      setActiveFeature("invoice");
                    })
                    .catch((err: Error) => setDraftError(err.message));
                }}
              >
                Calculate invoice draft
              </button>
              {draftError && <p className="error">{draftError}</p>}
            </>
          )}
        </FeatureDialog>
      )}

      <FeatureDialog
        open={activeFeature === "invoice" && Boolean(selected.data)}
        title="Selected invoice"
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
                <label className="field">
                  Accounts comment
                  <textarea value={comment} onChange={(event) => setComment(event.target.value)} />
                </label>
                <div className="button-row">
                  {selected.data.status === "DRAFT" && (
                    <button type="button" onClick={() => submitReview.mutate()}>
                      Submit to Accounts review
                    </button>
                  )}
                  {selected.data.status === "PENDING_REVIEW" && (
                    <>
                      <button type="button" onClick={() => review.mutate("APPROVE")}>
                        Approve for issue
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        disabled={comment.length < 3}
                        onClick={() => review.mutate("REJECT")}
                      >
                        Reject draft
                      </button>
                    </>
                  )}
                  {selected.data.status === "APPROVED_FOR_ISSUE" && (
                    <button type="button" onClick={() => issue.mutate()}>
                      Allocate number and issue PDF
                    </button>
                  )}
                  {selected.data.invoice_number && (
                    <>
                      <button type="button" onClick={() => send.mutate()}>
                        Send securely
                      </button>
                      <button
                        type="button"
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
              <button
                type="button"
                className="secondary"
                onClick={() => downloadInvoiceArtifact(selected.data.id, email)}
              >
                Download verified PDF
              </button>
            )}
            {[submitReview.error, review.error, issue.error, send.error]
              .filter(Boolean)
              .map((error, index) => (
                <p className="error" key={index}>
                  {error?.message}
                </p>
              ))}
          </>
        )}
      </FeatureDialog>

      {isFinance && (
        <>
          <FeatureDialog
            open={activeFeature === "payment"}
            title="Record payment"
            onClose={() => setActiveFeature(null)}
          >
            <form
              className="form-grid"
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                createPayment(
                  {
                    client_id: data.get("client_id"),
                    received_date: data.get("received_date"),
                    currency: "USD",
                    amount_minor: Number(data.get("amount_minor")),
                    method: "BANK_TRANSFER",
                    external_reference: data.get("reference"),
                  },
                  email,
                ).then(() => refresh());
              }}
            >
              <label className="field">
                Client ID
                <input name="client_id" required />
              </label>
              <label className="field">
                Received date
                <input name="received_date" type="date" required />
              </label>
              <label className="field">
                Amount (minor units)
                <input name="amount_minor" type="number" min={1} required />
              </label>
              <label className="field">
                Bank reference
                <input name="reference" required />
              </label>
              <button type="submit">Post payment</button>
            </form>
          </FeatureDialog>
          <FeatureDialog
            open={activeFeature === "ledger"}
            title="Payment ledger"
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
          onClose={() => setActiveFeature(null)}
        >
          <p className="muted">
            {entities.data?.length ?? 0} legal entity record(s), {projects.data?.length ?? 0}{" "}
            project(s), {assignments.data?.length ?? 0} assignment(s).
          </p>
          <div className="button-row">
            <button
              type="button"
              onClick={() => {
                setBootstrapActive(true);
                setWizardStep(1);
                setActiveFeature(null);
              }}
            >
              Restart first-run wizard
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
                    currency: entity.base_currency || "USD",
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
                const entity = entities.data?.[0];
                if (!assignment || !entity) return;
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
                        currency: entity.base_currency || "USD",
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
