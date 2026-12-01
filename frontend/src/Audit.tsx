import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { downloadAuditExport, listAuditEvents, type AuditEvent } from "./api";
import { useAuth } from "./auth";
import { formatDateTime } from "./format";

export function Audit() {
  const { session } = useAuth();
  const email = session?.email ?? "";
  const [action, setAction] = useState("");
  const [resourceType, setResourceType] = useState("");
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const events = useQuery({
    queryKey: ["audit-events", email, action, resourceType],
    queryFn: () =>
      listAuditEvents(email, {
        action: action.trim() || undefined,
        resourceType: resourceType.trim() || undefined,
      }),
    enabled: Boolean(email),
  });

  const actions = useMemo(() => {
    const values = new Set((events.data ?? []).map((row) => row.action));
    return Array.from(values).sort();
  }, [events.data]);

  const resourceTypes = useMemo(() => {
    const values = new Set((events.data ?? []).map((row) => row.resource_type));
    return Array.from(values).sort();
  }, [events.data]);

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Governance</p>
        <h1>Audit log</h1>
        <p>Tenant-scoped activity history with CSV export for compliance review.</p>
      </div>

      <div className="card form-section">
        <div className="form-section-heading">
          <h2>1. Filters</h2>
          <p className="muted">Narrow the event stream before export.</p>
        </div>
      <div className="form-grid">
        <label className="field">
          <span className="field-label">Action</span>
          <select
            aria-label="Filter by action"
            value={action}
            onChange={(event) => setAction(event.target.value)}
          >
            <option value="">All actions</option>
            {actions.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Resource type</span>
          <select
            aria-label="Filter by resource type"
            value={resourceType}
            onChange={(event) => setResourceType(event.target.value)}
          >
            <option value="">All resources</option>
            {resourceTypes.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={exporting || !email}
          onClick={async () => {
            setExportError(null);
            setExporting(true);
            try {
              await downloadAuditExport(email, {
                action: action.trim() || undefined,
                resourceType: resourceType.trim() || undefined,
              });
            } catch (error) {
              setExportError(error instanceof Error ? error.message : "Export failed");
            } finally {
              setExporting(false);
            }
          }}
        >
          {exporting ? "Exporting…" : "Export CSV"}
        </button>
        {exportError && <p className="error" role="alert">{exportError}</p>}
      </div>
      </div>

      <div className="card form-section">
        <div className="form-section-heading">
          <h2>2. Event log</h2>
          <p className="muted">Immutable activity for this company workspace.</p>
        </div>
        {events.isLoading && <p className="muted">Loading audit events…</p>}
        {events.error && <p className="error" role="alert">{events.error.message}</p>}
        {events.data?.length === 0 && <p className="muted">No audit events match the current filters.</p>}
        {events.data && events.data.length > 0 && (
          <div className="table-wrap audit-table-wrap">
            <table className="audit-table data-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Action</th>
                  <th>Resource</th>
                  <th>Actor</th>
                  <th>Outcome</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {events.data.map((row) => (
                  <AuditRow key={row.id} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

function AuditRow({ row }: { row: AuditEvent }) {
  return (
    <tr>
      <td>{formatDateTime(row.created_at)}</td>
      <td>
        <code>{row.action}</code>
      </td>
      <td>
        {row.resource_type}
        <small> · {row.resource_id.slice(0, 8)}</small>
      </td>
      <td>{row.actor_email ?? "system"}</td>
      <td>
        <span className={`badge ${row.outcome.toLowerCase()}`}>{row.outcome}</span>
      </td>
      <td>{row.reason ?? "—"}</td>
    </tr>
  );
}
