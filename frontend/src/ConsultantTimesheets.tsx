import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";

import {
  correctTimesheet,
  ensureTimesheetPeriod,
  getTimesheet,
  getTimesheetDashboard,
  listTimesheetSetups,
  listTimesheets,
  type Timesheet,
  type TimesheetDetail,
  withdrawTimesheet,
} from "./api";
import { useAuth } from "./auth";
import { TimesheetHoursEditor } from "./Timesheets";

const STATUS_LABELS: Record<string, string> = {
  PENDING_SUBMISSION: "Not Submitted",
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  IN_REVIEW: "In Review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  REVISION_REQUESTED: "Revision Requested",
  WITHDRAWN: "Withdrawn",
  LOCKED: "Locked",
  INVOICED: "Invoiced",
};

const PENDING_STATUSES = new Set([
  "DRAFT",
  "PENDING_SUBMISSION",
  "REJECTED",
  "REVISION_REQUESTED",
]);

const FILTER_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "PENDING_SUBMISSION", label: "Not Submitted" },
  { value: "DRAFT", label: "Draft" },
  { value: "SUBMITTED", label: "Submitted" },
  { value: "IN_REVIEW", label: "In Review" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
  { value: "REVISION_REQUESTED", label: "Revision Requested" },
];

type ConsultantTab = "all" | "pending" | "hours";

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status.replaceAll("_", " ");
}

function formatPeriod(start: string, end: string): string {
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split("-");
    return `${m}/${d}/${y?.slice(2) ?? ""}`;
  };
  return `${fmt(start)} - ${fmt(end)}`;
}

function hoursFromMinutes(minutes: number | null | undefined): string {
  return ((Math.max(0, minutes ?? 0)) / 60).toFixed(2);
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="home-empty consultant-empty" role="status">
      <svg viewBox="0 0 120 80" aria-hidden="true" className="home-empty-art">
        <ellipse cx="60" cy="58" rx="34" ry="10" fill="#e4eef2" />
        <path
          d="M38 48c0-12 10-22 22-22s22 10 22 22v2H38v-2z"
          fill="#d5e4ea"
          stroke="#9aadb8"
          strokeWidth="1.5"
        />
        <circle cx="78" cy="34" r="12" fill="#f7fafb" stroke="#2563a8" strokeWidth="1.8" />
        <path d="M86 42l8 8" stroke="#2563a8" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
      <p>{label}</p>
    </div>
  );
}

export function ConsultantTimesheets() {
  const { session } = useAuth();
  const userEmail = session?.email ?? "";
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const sheetFromUrl = searchParams.get("sheet");
  const tabFromUrl = searchParams.get("tab");

  const initialTab: ConsultantTab =
    tabFromUrl === "pending" || tabFromUrl === "hours" || tabFromUrl === "all"
      ? tabFromUrl
      : "pending";

  const [tab, setTab] = useState<ConsultantTab>(initialTab);
  const [filterStatus, setFilterStatus] = useState("");
  const [filterStart, setFilterStart] = useState("");
  const [filterEnd, setFilterEnd] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(sheetFromUrl);
  const [periodDate, setPeriodDate] = useState(() => new Date().toISOString().slice(0, 10));

  useEffect(() => {
    if (sheetFromUrl) setSelectedId(sheetFromUrl);
  }, [sheetFromUrl]);

  useEffect(() => {
    if (tabFromUrl === "pending" || tabFromUrl === "hours" || tabFromUrl === "all") {
      setTab(tabFromUrl);
    }
  }, [tabFromUrl]);

  const ready = Boolean(userEmail && session?.tenantSlug);

  const dashboard = useQuery({
    queryKey: ["timesheet-dashboard", userEmail, session?.tenantSlug],
    queryFn: () => getTimesheetDashboard(userEmail),
    enabled: ready,
  });

  const setups = useQuery({
    queryKey: ["timesheet-setups", userEmail, session?.tenantSlug],
    queryFn: () => listTimesheetSetups(userEmail),
    enabled: ready,
  });

  const sheets = useQuery({
    queryKey: [
      "consultant-timesheets",
      userEmail,
      session?.tenantSlug,
      filterStatus,
      filterStart,
      filterEnd,
    ],
    queryFn: () =>
      listTimesheets(userEmail, {
        status_filter: filterStatus || undefined,
        period_start: filterStart || undefined,
        period_end: filterEnd || undefined,
      }),
    enabled: ready,
  });

  const selected = useQuery({
    queryKey: ["timesheet", selectedId, userEmail],
    queryFn: () => getTimesheet(selectedId!, userEmail),
    enabled: ready && Boolean(selectedId),
  });

  const openPeriod = useMutation({
    mutationFn: ({ setupId, anchor }: { setupId: string; anchor: string }) =>
      ensureTimesheetPeriod(setupId, anchor, userEmail),
    onSuccess: (detail) => {
      void queryClient.invalidateQueries({ queryKey: ["consultant-timesheets"] });
      void queryClient.invalidateQueries({ queryKey: ["timesheet-dashboard"] });
      selectSheet(detail.id);
    },
  });

  const withdraw = useMutation({
    mutationFn: () => withdrawTimesheet(selected.data!, userEmail),
    onSuccess: (detail) => {
      void refresh(detail);
    },
  });

  const correction = useMutation({
    mutationFn: () => correctTimesheet(selected.data!, userEmail),
    onSuccess: (detail) => {
      void refresh(detail);
    },
  });

  const mySetups = setups.data ?? [];

  const visibleSheets = useMemo(() => {
    const rows = sheets.data ?? [];
    if (tab === "pending") {
      return rows.filter((sheet) => PENDING_STATUSES.has(sheet.status));
    }
    return rows;
  }, [sheets.data, tab]);

  const pendingCount = useMemo(
    () => (sheets.data ?? []).filter((sheet) => PENDING_STATUSES.has(sheet.status)).length,
    [sheets.data],
  );

  const hoursTotal = useMemo(
    () => visibleSheets.reduce((sum, sheet) => sum + (sheet.total_minutes ?? 0), 0),
    [visibleSheets],
  );

  function setTabAndUrl(next: ConsultantTab) {
    setTab(next);
    const params = new URLSearchParams(searchParams);
    params.set("tab", next);
    if (next !== "all" && next !== "pending") {
      params.delete("sheet");
      setSelectedId(null);
    }
    setSearchParams(params, { replace: true });
  }

  function selectSheet(id: string) {
    setSelectedId(id);
    const params = new URLSearchParams(searchParams);
    params.set("sheet", id);
    if (tab === "hours") params.set("tab", "all");
    setSearchParams(params, { replace: true });
    if (tab === "hours") setTab("all");
  }

  function clearSheet() {
    setSelectedId(null);
    const params = new URLSearchParams(searchParams);
    params.delete("sheet");
    setSearchParams(params, { replace: true });
  }

  function refresh(detail?: TimesheetDetail) {
    void queryClient.invalidateQueries({ queryKey: ["consultant-timesheets"] });
    void queryClient.invalidateQueries({ queryKey: ["timesheet-dashboard"] });
    if (detail) {
      queryClient.setQueryData(["timesheet", detail.id, userEmail], detail);
    } else if (selectedId) {
      void queryClient.invalidateQueries({ queryKey: ["timesheet", selectedId, userEmail] });
    }
  }

  function summaryHours(sheet: TimesheetDetail | Timesheet | undefined): string {
    if (!sheet) return "0.00";
    if ("version" in sheet && sheet.version) {
      return hoursFromMinutes(sheet.version.total_minutes);
    }
    return hoursFromMinutes(sheet.total_minutes);
  }

  return (
    <section className="consultant-timesheets">
      <div className="staff-home-toolbar">
        <nav className="staff-breadcrumb" aria-label="Breadcrumb">
          <Link to="/home">Home</Link>
          <span aria-hidden="true">/</span>
          <span>Timesheets</span>
        </nav>
      </div>

      <header className="staff-welcome consultant-page-head">
        <h1>Timesheets</h1>
        <p>Review pending periods, open a sheet to enter hours, or view your hours report.</p>
      </header>

      <div className="consultant-tabs" role="tablist" aria-label="Timesheet views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "all"}
          className={tab === "all" ? "active" : undefined}
          onClick={() => setTabAndUrl("all")}
        >
          All timesheets
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "pending"}
          className={tab === "pending" ? "active" : undefined}
          onClick={() => setTabAndUrl("pending")}
        >
          Pending ({pendingCount || dashboard.data?.pending_timesheets.length || 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "hours"}
          className={tab === "hours" ? "active" : undefined}
          onClick={() => setTabAndUrl("hours")}
        >
          Hours report
        </button>
      </div>

      {tab !== "hours" && (
        <div className="consultant-filters gft-surface">
          <label className="field">
            <span>Status</span>
            <select value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)}>
              {FILTER_OPTIONS.map((option) => (
                <option key={option.value || "all"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>From</span>
            <input
              type="date"
              value={filterStart}
              onChange={(event) => setFilterStart(event.target.value)}
            />
          </label>
          <label className="field">
            <span>To</span>
            <input
              type="date"
              value={filterEnd}
              onChange={(event) => setFilterEnd(event.target.value)}
            />
          </label>
          {mySetups.length > 0 && (
            <>
              <label className="field">
                <span>Open period</span>
                <input
                  type="date"
                  value={periodDate}
                  onChange={(event) => setPeriodDate(event.target.value)}
                />
              </label>
              <div className="consultant-filter-actions">
                <button
                  type="button"
                  className="staff-cta"
                  disabled={openPeriod.isPending || !periodDate || mySetups.length === 0}
                  onClick={() =>
                    openPeriod.mutate({ setupId: mySetups[0].id, anchor: periodDate })
                  }
                >
                  {openPeriod.isPending ? "Opening…" : "Open period"}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {tab === "hours" ? (
        <section className="gft-surface home-panel consultant-panel">
          <header className="home-panel-head">
            <h2>Hours report</h2>
          </header>
          <p className="home-panel-lead">
            Totals for your timesheet periods. Open a period to see day-level detail.
          </p>
          <div className="consultant-filters inline-filters">
            <label className="field">
              <span>Status</span>
              <select value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)}>
                {FILTER_OPTIONS.map((option) => (
                  <option key={option.value || "all"} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>From</span>
              <input
                type="date"
                value={filterStart}
                onChange={(event) => setFilterStart(event.target.value)}
              />
            </label>
            <label className="field">
              <span>To</span>
              <input
                type="date"
                value={filterEnd}
                onChange={(event) => setFilterEnd(event.target.value)}
              />
            </label>
            <p className="consultant-hours-total">
              Total hours: <strong>{hoursFromMinutes(hoursTotal)}</strong>
            </p>
          </div>
          {sheets.isLoading && <p className="muted home-panel-pad">Loading hours report…</p>}
          {!sheets.isLoading && visibleSheets.length === 0 ? (
            <EmptyState label="No timesheet hours to display." />
          ) : (
            <div className="home-table-wrap">
              <table className="home-table">
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Project</th>
                    <th>Period</th>
                    <th>Status</th>
                    <th>Hours</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {visibleSheets.map((sheet) => (
                    <tr key={sheet.id}>
                      <td>{sheet.client_name ?? "—"}</td>
                      <td>{sheet.project_name ?? sheet.department ?? "—"}</td>
                      <td>{formatPeriod(sheet.period_start, sheet.period_end)}</td>
                      <td>
                        <span className={`badge ${sheet.status.toLowerCase()}`}>
                          {statusLabel(sheet.status)}
                        </span>
                      </td>
                      <td>{hoursFromMinutes(sheet.total_minutes)}</td>
                      <td>
                        <button
                          type="button"
                          className="period-link ghost-ink"
                          onClick={() => selectSheet(sheet.id)}
                        >
                          Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <div className={`consultant-split${selectedId ? " has-detail" : ""}`}>
          <section className="gft-surface home-panel consultant-panel">
            <header className="home-panel-head">
              <h2>{tab === "pending" ? "Pending timesheets" : "My timesheets"}</h2>
            </header>
            <p className="home-panel-lead">
              {tab === "pending"
                ? "Open and rejected timesheets that still need your attention. Click a period to enter hours."
                : "All of your timesheet periods. Use status filters to narrow the list."}
            </p>
            {sheets.isLoading && <p className="muted home-panel-pad">Loading timesheets…</p>}
            {sheets.error && (
              <p className="error home-panel-pad">{(sheets.error as Error).message}</p>
            )}
            {openPeriod.error && (
              <p className="error home-panel-pad">{(openPeriod.error as Error).message}</p>
            )}
            {!sheets.isLoading && visibleSheets.length === 0 ? (
              <EmptyState
                label={
                  tab === "pending"
                    ? "No pending timesheets."
                    : "No timesheets yet. Ask your admin to generate a period, or open one from an active setup."
                }
              />
            ) : visibleSheets.length > 0 ? (
              <div className="home-table-wrap">
                <table className="home-table">
                  <thead>
                    <tr>
                      <th>Client</th>
                      <th>Project</th>
                      <th>Timesheet Period</th>
                      <th>Status</th>
                      <th>Hours</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSheets.map((sheet) => (
                      <tr
                        key={sheet.id}
                        className={selectedId === sheet.id ? "is-selected" : undefined}
                      >
                        <td>{sheet.client_name ?? "—"}</td>
                        <td>{sheet.project_name ?? sheet.department ?? "—"}</td>
                        <td>
                          <button
                            type="button"
                            className="period-link"
                            onClick={() => selectSheet(sheet.id)}
                          >
                            {formatPeriod(sheet.period_start, sheet.period_end)}
                          </button>
                        </td>
                        <td>
                          <span className={`badge ${sheet.status.toLowerCase()}`}>
                            {statusLabel(sheet.status)}
                          </span>
                        </td>
                        <td>{hoursFromMinutes(sheet.total_minutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>

          {selectedId ? (
            <section className="gft-surface home-panel consultant-panel consultant-detail">
              <header className="home-panel-head consultant-detail-head">
                <h2>Project details + Summary</h2>
                <button type="button" className="staff-cta ghost-cta" onClick={clearSheet}>
                  Close
                </button>
              </header>
              {selected.isLoading && <p className="muted home-panel-pad">Loading sheet…</p>}
              {selected.error && (
                <p className="error home-panel-pad">
                  {(selected.error as Error).message || "Could not open this timesheet."}
                </p>
              )}
              {selected.data && (
                <div className="consultant-detail-body">
                  <dl className="consultant-summary">
                    <div>
                      <dt>Client</dt>
                      <dd>{selected.data.client_name ?? "—"}</dd>
                    </div>
                    <div>
                      <dt>Project</dt>
                      <dd>{selected.data.project_name ?? selected.data.department ?? "—"}</dd>
                    </div>
                    <div>
                      <dt>Period</dt>
                      <dd>
                        {formatPeriod(selected.data.period_start, selected.data.period_end)}
                      </dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd>{statusLabel(selected.data.status)}</dd>
                    </div>
                    <div>
                      <dt>Hours</dt>
                      <dd>{summaryHours(selected.data)}</dd>
                    </div>
                    {selected.data.employee_number ? (
                      <div>
                        <dt>Employee ID</dt>
                        <dd>{selected.data.employee_number}</dd>
                      </div>
                    ) : null}
                  </dl>

                  <TimesheetHoursEditor
                    key={selected.data.version.id}
                    sheet={selected.data}
                    userEmail={userEmail}
                    onChanged={(detail) => refresh(detail)}
                  />

                  {["SUBMITTED", "IN_REVIEW"].includes(selected.data.status) && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => withdraw.mutate()}
                      disabled={withdraw.isPending}
                    >
                      Withdraw into new draft
                    </button>
                  )}
                  {["APPROVED", "REJECTED"].includes(selected.data.status) && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => correction.mutate()}
                      disabled={correction.isPending}
                    >
                      Create correction version
                    </button>
                  )}
                  {(withdraw.error || correction.error) && (
                    <p className="error" role="alert">
                      {(withdraw.error || correction.error)?.message}
                    </p>
                  )}
                </div>
              )}
            </section>
          ) : null}
        </div>
      )}

      {tab === "hours" && selectedId && selected.data ? (
        <section className="gft-surface home-panel consultant-panel consultant-detail">
          <header className="home-panel-head consultant-detail-head">
            <h2>Project details + Summary</h2>
            <button type="button" className="staff-cta ghost-cta" onClick={clearSheet}>
              Close
            </button>
          </header>
          <div className="consultant-detail-body">
            <dl className="consultant-summary">
              <div>
                <dt>Client</dt>
                <dd>{selected.data.client_name ?? "—"}</dd>
              </div>
              <div>
                <dt>Project</dt>
                <dd>{selected.data.project_name ?? selected.data.department ?? "—"}</dd>
              </div>
              <div>
                <dt>Period</dt>
                <dd>{formatPeriod(selected.data.period_start, selected.data.period_end)}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>{statusLabel(selected.data.status)}</dd>
              </div>
              <div>
                <dt>Hours</dt>
                <dd>{summaryHours(selected.data)}</dd>
              </div>
            </dl>
            <TimesheetHoursEditor
              key={selected.data.version.id}
              sheet={selected.data}
              userEmail={userEmail}
              onChanged={(detail) => refresh(detail)}
            />
          </div>
        </section>
      ) : null}
    </section>
  );
}
