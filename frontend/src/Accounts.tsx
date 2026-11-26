import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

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
import { useAuth } from "./auth";

const identities = {
  finance: "finance@acme-demo.local",
  administrator: "owner@acme.local",
  client: "client-reviewer@acme-demo.local",
};

const money = (minor: number, currency = "GBP") =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minor / 100);

export function Accounts() {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const email = session?.email ?? identities.finance;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const entities = useQuery({
    queryKey: ["legal-entities", email],
    queryFn: () => listLegalEntities(email),
  });
  const eligible = useQuery({
    queryKey: ["eligible-invoice-sources", email],
    queryFn: () => listEligibleInvoiceSources(email),
  });
  const invoices = useQuery({
    queryKey: ["invoices", email],
    queryFn: () => listInvoices(email),
  });
  const selected = useQuery({
    queryKey: ["invoice", selectedId, email],
    queryFn: () => getInvoice(selectedId!, email),
    enabled: Boolean(selectedId),
  });
  const payments = useQuery({
    queryKey: ["payments", email],
    queryFn: () => listPayments(email),
  });
  const history = useQuery({
    queryKey: ["payment-history", email],
    queryFn: () => getPaymentHistory(email),
  });
  const outstanding = useQuery({
    queryKey: ["outstanding", email],
    queryFn: () => getOutstandingBalances(email),
  });
  const aging = useQuery({
    queryKey: ["invoice-aging", email],
    queryFn: () => fetchInvoiceAging(email),
  });
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: listProjects,
  });
  const assignments = useQuery({
    queryKey: ["billing-assignments", email],
    queryFn: () => listTimesheetAssignments(email),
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
  const isFinance = true;

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Accounts receivable</p>
        <h1>Invoices and payments</h1>
        <p>Approved-time billing, immutable issue snapshots, credits, allocations, and reversals.</p>
        {session?.email && <p className="session-inline">Signed in as {email}</p>}
      </div>

      {isFinance && (entities.data?.length ?? 0) === 0 && (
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
                    registered_name: "New Legal Entity Ltd",
                    registration_number: `REG-${Date.now()}`,
                    jurisdiction: "GB",
                    tax_identifier: "GB-PENDING",
                    address_line1: "1 Finance Square",
                    city: "London",
                    postal_code: "EC1A 1AA",
                    country: "GB",
                    base_currency: "GBP",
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
              onClick={() => {
                const panel = document.getElementById("billing-setup");
                if (panel instanceof HTMLDetailsElement) panel.open = true;
                panel?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              Jump to billing setup
            </button>
          </div>
        </div>
      )}

      <div className="workspace-grid">
        <div className="card form-section">
          <div className="form-section-heading">
            <h2>1. Invoice register</h2>
            <p className="muted">Draft through issued invoices for this workspace.</p>
          </div>
          {invoices.data?.map((invoice) => (
            <article className="application" key={invoice.id}>
              <div>
                <span className="badge">{invoice.status}</span>
                <h3>{invoice.invoice_number ?? `Draft ${invoice.id.slice(0, 8)}`}</h3>
                <p>{money(invoice.total_minor, invoice.currency)} · due {invoice.due_date ?? "on issue"}</p>
              </div>
              <button onClick={() => setSelectedId(invoice.id)}>Open</button>
            </article>
          ))}
          {invoices.error && <p className="error">{invoices.error.message}</p>}
        </div>

        {isFinance && (
          <div className="card form-section">
            <div className="form-section-heading">
              <h2>Approved job sheets</h2>
              <p className="muted">Select approved time to calculate a draft invoice.</p>
            </div>
            {eligible.data?.map((source) => (
              <label className="checkbox" key={source.version_id}>
                <input
                  type="checkbox"
                  checked={selectedSources.includes(source.version_id)}
                  onChange={(event) => setSelectedSources((prior) =>
                    event.target.checked
                      ? [...prior, source.version_id]
                      : prior.filter((id) => id !== source.version_id))}
                />
                <span>{source.period_start}–{source.period_end} · {source.total_minutes / 60}h</span>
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
          </div>
        )}
      </div>

      {selected.data && (
        <div className="card form-section">
          <div className="form-section-heading">
            <h2>2. Selected invoice</h2>
            <p className="muted">Review, issue, credit, or download the active record.</p>
          </div>
          <span className="badge">{selected.data.status}</span>
          <h3>{selected.data.invoice_number ?? "Draft invoice"}</h3>
          <p>
            Net {money(selected.data.subtotal_minor, selected.data.currency)} · tax{" "}
            {money(selected.data.tax_minor, selected.data.currency)} · total{" "}
            {money(selected.data.total_minor, selected.data.currency)}
          </p>
          <p>
            Paid {money(selected.data.allocated_minor, selected.data.currency)} · credited{" "}
            {money(selected.data.credited_minor, selected.data.currency)} · outstanding{" "}
            {money(selected.data.outstanding_minor, selected.data.currency)}
          </p>
          {selected.data.lines.map((line) => (
            <p key={line.id}>{line.description} · {line.quantity_minutes / 60}h · {money(line.gross_minor)}</p>
          ))}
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
                    <button className="secondary" onClick={() => {
                      const reason = window.prompt("Credit note reason");
                      const amount = reason && window.prompt("Credit amount, excluding tax (minor units)");
                      if (reason && amount) createCreditNote(selected.data.id, {
                        reason,
                        net_minor: Number(amount),
                        tax_minor: 0,
                      }, email).then(() => refresh());
                    }}>Issue credit note</button>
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
        </div>
      )}

      {isFinance && (
        <div className="workspace-grid">
          <form className="card form-section form-grid" onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            createPayment({
              client_id: data.get("client_id"),
              received_date: data.get("received_date"),
              currency: "GBP",
              amount_minor: Number(data.get("amount_minor")),
              method: "BANK_TRANSFER",
              external_reference: data.get("reference"),
            }, email).then(() => refresh());
          }}>
            <div className="form-section-heading">
              <h2>3. Record payment</h2>
              <p className="muted">Post a bank transfer against a client balance.</p>
            </div>
            <label className="field">Client ID<input name="client_id" required /></label>
            <label className="field">Received date<input name="received_date" type="date" required /></label>
            <label className="field">Amount (minor units)<input name="amount_minor" type="number" min={1} required /></label>
            <label className="field">Bank reference<input name="reference" required /></label>
            <button>Post payment</button>
          </form>
          <div className="card form-section">
            <div className="form-section-heading">
              <h2>4. Payment ledger</h2>
              <p className="muted">Allocations and reversals for posted payments.</p>
            </div>
            {payments.data?.map((payment) => (
              <article className="application" key={payment.id}>
                <div>
                  <span className="badge">{payment.status}</span>
                  <strong>{money(payment.amount_minor, payment.currency)}</strong>
                  <p>{payment.external_reference}</p>
                </div>
                {payment.status === "POSTED" && selected.data?.invoice_number && (
                  <div className="button-row">
                    <button onClick={() => {
                      const amount = window.prompt("Allocation amount (minor units)");
                      if (amount) allocatePayment(payment.id, [{
                        invoice_id: selected.data!.id,
                        amount_minor: Number(amount),
                      }], email).then(() => refresh());
                    }}>Allocate</button>
                    <button className="secondary" onClick={() => {
                      const reason = window.prompt("Reversal reason");
                      if (reason) reversePayment(payment.id, reason, email).then(() => refresh());
                    }}>Reverse</button>
                  </div>
                )}
              </article>
            ))}
            <p>{history.data?.length ?? 0} payment history record(s)</p>
            <p>{outstanding.data?.length ?? 0} invoice(s) with outstanding balances</p>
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
          </div>
        </div>
      )}

      {isFinance && (
        <details className="card form-section" id="billing-setup" open={(entities.data?.length ?? 0) === 0}>
          <summary>
            <strong>5. Billing setup</strong>
            <span className="muted"> — legal entities, terms, and rates</span>
          </summary>
          <p className="muted">{entities.data?.length ?? 0} legal entity record(s), {projects.data?.length ?? 0} project(s), {assignments.data?.length ?? 0} assignment(s).</p>
          <button onClick={() => createLegalEntity({
            code: `ENTITY${Date.now()}`,
            registered_name: "New Legal Entity Ltd",
            registration_number: `SYNTH-${Date.now()}`,
            jurisdiction: "GB",
            tax_identifier: "GB-SYNTHETIC",
            address_line1: "1 Finance Square",
            city: "London",
            postal_code: "EC1A 1AA",
            country: "GB",
            base_currency: "GBP",
          }, email).then((entity) => {
            createInvoiceSettings({
              legal_entity_id: entity.id,
              invoice_prefix: "INV",
              credit_prefix: "CN",
              default_payment_terms_days: 30,
              bank_instructions: "Configure production bank details securely.",
            }, email);
            queryClient.invalidateQueries({ queryKey: ["legal-entities"] });
          })}>Add legal entity with numbering</button>
          <button className="secondary" onClick={() => {
            const project = projects.data?.[0];
            const entity = entities.data?.[0];
            if (!project || !entity) return;
            createBillingTerms({
              project_id: project.id,
              legal_entity_id: entity.id,
              currency: "GBP",
              payment_terms_days: 30,
              tax_rate_basis_points: 2000,
              purchase_order_reference: "PO-REFERENCE",
              billing_recipient_email: "billing@example.com",
            }, email);
          }}>Configure first project billing terms</button>
          <button className="secondary" onClick={() => {
            const assignment = assignments.data?.[0];
            if (!assignment) return;
            Promise.all([
              ["REGULAR", 10000],
              ["OVERTIME", 15000],
              ["OTHER", 8000],
            ].map(([rate_type, amount_minor]) => createBillingRate({
              worker_project_assignment_id: assignment.id,
              rate_type,
              amount_minor,
              currency: "GBP",
              effective_start: assignment.start_date,
              effective_end: assignment.end_date,
            }, email)));
          }}>Configure first assignment rates</button>
        </details>
      )}
    </section>
  );
}
