import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";

import {
  adminTimesheetDecision,
  correctTimesheet,
  createTimesheetPolicy,
  createTimesheetSetup,
  deleteTimesheetPolicy,
  generateTimesheets,
  getTimesheet,
  listStaff,
  listTimesheetAssignments,
  listTimesheetDocuments,
  listTimesheetPolicies,
  listTimesheetSetups,
  listTimesheets,
  listWorkers,
  reviewTimesheet,
  saveTimesheetEntries,
  updateTimesheetPolicy,
  submitTimesheet,
  type GenerateTimesheetMode,
  type StaffMember,
  type Timesheet,
  type TimesheetDetail,
  type TimesheetEntry,
  type TimesheetPolicy,
  type Worker,
  replaceTimesheetDocument,
  uploadTimesheetDocument,
  withdrawTimesheet,
} from "./api";
import { useAuth } from "./auth";
import { companyWorkerVisible } from "./peopleScope";
import {
  FeatureConfirmDialog,
  FeatureDialog,
  FeatureHub,
  FeatureRecordList,
  FeatureRecordRow,
  formatFeatureCode,
  type FeatureTile,
} from "./FeatureWorkspace";
import { usesExcelTimesheet } from "./workforceTypes";
import { APP_LOCALE, formatIsoDateLabel, formatIsoDateUsa, formatIsoPeriodUsa } from "./format";
import { uploadSizeError } from "./uploadLimits";

const STATUS_LABELS: Record<string, string> = {
  PENDING_SUBMISSION: "Pending Submission",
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

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status.replaceAll("_", " ");
}

function hoursFromMinutes(minutes: number): string {
  return (Math.max(0, minutes) / 60).toFixed(2);
}

function minutesFromHoursInput(value: string): number {
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours < 0) return 0;
  return Math.round(hours * 60);
}

function isPdfFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith(".pdf") || file.type === "application/pdf";
}

/** Roles known to carry timesheets.approve (aligned with API EMPLOYER/CLIENT allow-lists). */
const REVIEWER_ROLE_FALLBACK = new Set([
  "COMPANY_ADMIN",
  "OPERATIONS_MANAGER",
  "TIMESHEET_APPROVER",
  "CLIENT_REVIEWER",
]);

/** New policies: employer-only only. Client routes need a deprecated CLIENT_REVIEWER path. */
const APPROVAL_ROUTE_OPTIONS = [
  { value: "EMPLOYER_ONLY", label: "Employer only (default)", disabled: false },
  {
    value: "CLIENT_ONLY",
    label: "Client only (unavailable)",
    disabled: true,
  },
  {
    value: "CLIENT_THEN_EMPLOYER",
    label: "Client then employer (unavailable)",
    disabled: true,
  },
  {
    value: "EMPLOYER_THEN_CLIENT",
    label: "Employer then client (unavailable)",
    disabled: true,
  },
] as const;

function canApproveTimesheets(member: StaffMember): boolean {
  const granted = new Set((member.permissions ?? []).map((item) => item.toLowerCase()));
  if (granted.has("timesheets.approve") || granted.has("timesheets.manage")) {
    return true;
  }
  return REVIEWER_ROLE_FALLBACK.has(member.role.toUpperCase());
}

function reviewerOptions(members: StaffMember[] | undefined) {
  return (members ?? []).filter(
    (member) => member.status === "ACTIVE" && canApproveTimesheets(member),
  );
}

function datesBetween(start: string, end: string): string[] {
  const values: string[] = [];
  const current = new Date(`${start}T00:00:00Z`);
  const final = new Date(`${end}T00:00:00Z`);
  while (current <= final) {
    values.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return values;
}

function weekdayEntries(
  periodStart: string,
  periodEnd: string,
  defaultProjectCode = "",
): TimesheetEntry[] {
  return datesBetween(periodStart, periodEnd)
    .filter((value) => {
      const day = new Date(`${value}T00:00:00Z`).getUTCDay();
      return day !== 0 && day !== 6;
    })
    .map((work_date) => ({
      id: "",
      work_date,
      regular_minutes: 0,
      overtime_minutes: 0,
      other_minutes: 0,
      check_in: null,
      check_out: null,
      break_minutes: 0,
      description: "",
      project_code: defaultProjectCode,
      task_name: "",
    }));
}

function weekdayLabel(iso: string): string {
  return formatIsoDateLabel(iso);
}

export function TimesheetHoursEditor({
  sheet,
  userEmail,
  onChanged,
}: {
  sheet: TimesheetDetail;
  userEmail: string;
  onChanged: (sheet: TimesheetDetail) => void;
}) {
  const fillProjects = sheet.fill_projects ?? [];
  const defaultProjectCode =
    sheet.default_project_code || fillProjects[0]?.code || sheet.project_name || "";

  const seedEntries = () => {
    const weekdays = weekdayEntries(sheet.period_start, sheet.period_end, defaultProjectCode);
    if (!sheet.entries.length) return weekdays;
    const savedByDate = new Map(sheet.entries.map((entry) => [entry.work_date, entry]));
    return weekdays.map((row) => {
      const saved = savedByDate.get(row.work_date);
      if (!saved) return row;
      return {
        ...row,
        ...saved,
        // Hours-only mode: ignore clock fields and keep project default for save.
        check_in: null,
        check_out: null,
        break_minutes: 0,
        overtime_minutes: 0,
        other_minutes: 0,
        project_code: saved.project_code || defaultProjectCode,
      };
    });
  };

  const [entries, setEntries] = useState<TimesheetEntry[]>(seedEntries);
  const [anchorEtag, setAnchorEtag] = useState(sheet.etag);
  const [draftReady, setDraftReady] = useState(sheet.version.total_minutes > 0);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [clientUploadError, setClientUploadError] = useState<string | null>(null);

  useEffect(() => {
    setEntries(seedEntries());
    setAnchorEtag(sheet.etag);
    setDraftReady(sheet.version.total_minutes > 0 || sheet.entries.some((row) => row.regular_minutes > 0));
    setUploadNotice(null);
    setClientUploadError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reseed when sheet version changes
  }, [sheet.version.id, sheet.etag, sheet.period_start, sheet.period_end, sheet.default_project_code]);

  const workingSheet = sheet.etag === anchorEtag ? sheet : { ...sheet, etag: anchorEtag };

  const updateHours = (index: number, hoursValue: string) => {
    setEntries((prev) => {
      const next = [...prev];
      next[index] = {
        ...next[index],
        regular_minutes: minutesFromHoursInput(hoursValue),
        overtime_minutes: 0,
        other_minutes: 0,
        check_in: null,
        check_out: null,
        break_minutes: 0,
        project_code: next[index].project_code || defaultProjectCode,
      };
      return next;
    });
  };

  const save = useMutation({
    mutationFn: () => {
      const payload = entries
        .filter((entry) => entry.regular_minutes > 0)
        .map((entry) => ({
          work_date: entry.work_date,
          regular_minutes: entry.regular_minutes,
          overtime_minutes: 0,
          other_minutes: 0,
          check_in: null,
          check_out: null,
          break_minutes: 0,
          description: entry.description || null,
          project_code: entry.project_code || defaultProjectCode || null,
          task_name: entry.task_name || entry.project_code || defaultProjectCode || null,
        }));
      if (payload.length === 0) {
        throw new Error("Enter hours for at least one weekday before saving.");
      }
      return saveTimesheetEntries(workingSheet, payload, userEmail);
    },
    onSuccess: (detail) => {
      setAnchorEtag(detail.etag);
      setDraftReady(detail.version.total_minutes > 0);
      onChanged(detail);
    },
  });
  const submit = useMutation({
    mutationFn: () => submitTimesheet({ ...sheet, etag: anchorEtag }, userEmail),
    onSuccess: onChanged,
  });
  const documents = useQuery({
    queryKey: ["timesheet-documents", sheet.id, userEmail],
    queryFn: () => listTimesheetDocuments(sheet.id, userEmail),
  });
  const upload = useMutation({
    mutationFn: (file: File) => uploadTimesheetDocument(sheet.id, file, userEmail),
    onSuccess: () => {
      setUploadNotice("PDF attached.");
      setClientUploadError(null);
      void documents.refetch();
    },
  });
  const replaceDoc = useMutation({
    mutationFn: ({ documentId, file }: { documentId: string; file: File }) =>
      replaceTimesheetDocument(sheet.id, documentId, file, userEmail),
    onSuccess: () => {
      setUploadNotice("PDF replaced.");
      setClientUploadError(null);
      void documents.refetch();
    },
  });

  const editable =
    sheet.version.state === "DRAFT" &&
    ["PENDING_SUBMISSION", "DRAFT", "REVISION_REQUESTED"].includes(sheet.status);
  const displayRows = editable ? entries : sheet.entries.length ? sheet.entries : entries;
  const liveTotal = displayRows.reduce(
    (sum, entry) => sum + entry.regular_minutes + entry.overtime_minutes + entry.other_minutes,
    0,
  );

  return (
    <div className="timesheet-entry">
      <div className="timesheet-entry-scroll">
        <section className="timesheet-entry-section">
          <div className="timesheet-entry-section-head">
            <h3>Timesheet details</h3>
            <p>Period, employee, and current status for this sheet.</p>
          </div>
          <dl className="timesheet-entry-meta">
            <div>
              <dt>Period</dt>
              <dd>
                {formatIsoPeriodUsa(sheet.period_start, sheet.period_end)}
              </dd>
            </div>
            <div>
              <dt>Employee</dt>
              <dd>{sheet.employee_name || "—"}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{statusLabel(sheet.status)}</dd>
            </div>
            {sheet.employee_number ? (
              <div>
                <dt>Employee ID</dt>
                <dd>{sheet.employee_number}</dd>
              </div>
            ) : null}
            {sheet.department ? (
              <div>
                <dt>Department</dt>
                <dd>{sheet.department}</dd>
              </div>
            ) : null}
            <div>
              <dt>Total hours</dt>
              <dd>{hoursFromMinutes(liveTotal)}</dd>
            </div>
          </dl>
        </section>

        <section className="timesheet-entry-section">
          <div className="timesheet-entry-section-head">
            <h3>Daily hours</h3>
            <p>
              {editable
                ? "Enter hours for each weekday in this period, then save a draft."
                : "Hours recorded for each weekday in this period."}
            </p>
          </div>
          {displayRows.length === 0 ? (
            <p className="muted" role="status">
              No day rows yet for this period. Enter hours for weekdays below, then save draft.
            </p>
          ) : (
            <div className="timesheet-hours-grid" role="group" aria-label="Daily hours">
              {displayRows.map((entry, index) => (
                <div className="timesheet-hours-day" key={entry.work_date}>
                  <span className="timesheet-hours-weekday">{weekdayLabel(entry.work_date)}</span>
                  <span className="timesheet-hours-date">{formatIsoDateUsa(entry.work_date)}</span>
                  {editable ? (
                    <input
                      type="number"
                      min={0}
                      step={0.25}
                      inputMode="decimal"
                      aria-label={`Hours for ${entry.work_date}`}
                      value={entry.regular_minutes / 60}
                      onChange={(event) => updateHours(index, event.target.value)}
                    />
                  ) : (
                    <span className="timesheet-hours-value">
                      {hoursFromMinutes(
                        entry.regular_minutes + entry.overtime_minutes + entry.other_minutes,
                      )}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="timesheet-entry-section">
          <div className="timesheet-entry-section-head">
            <h3>PDF attachment</h3>
            <p>Optional supporting PDF, under 5 MB.</p>
          </div>
          {documents.data && documents.data.length > 0 ? (
            <ul className="timesheet-attachment-list">
              {documents.data.map((doc) => (
                <li key={doc.id}>
                  <div className="timesheet-attachment-copy">
                    <strong>{doc.filename}</strong>
                    <span className="muted">
                      {Math.max(1, Math.round(doc.byte_size / 1024))} KB
                    </span>
                  </div>
                  {editable ? (
                    <label className="timesheet-replace-file">
                      <span>Replace PDF</span>
                      <input
                        type="file"
                        accept=".pdf,application/pdf"
                        aria-label={`Replace ${doc.filename}`}
                        onChange={(event) => {
                          const input = event.target;
                          const file = input.files?.[0];
                          setUploadNotice(null);
                          setClientUploadError(null);
                          if (!file) return;
                          if (!isPdfFile(file)) {
                            setClientUploadError(
                              "Only PDF files are accepted for timesheet attachments",
                            );
                            input.value = "";
                            return;
                          }
                          const sizeError = uploadSizeError(file);
                          if (sizeError) {
                            setClientUploadError(sizeError);
                            input.value = "";
                            return;
                          }
                          replaceDoc.mutate(
                            { documentId: doc.id, file },
                            {
                              onSettled: () => {
                                input.value = "";
                              },
                            },
                          );
                        }}
                      />
                    </label>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No PDF attached yet.</p>
          )}
          {editable ? (
            <label className="timesheet-attach-file">
              <span>Attach PDF</span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                aria-label="Attach PDF (under 5 MB)"
                onChange={(event) => {
                  const input = event.target;
                  const file = input.files?.[0];
                  setUploadNotice(null);
                  setClientUploadError(null);
                  if (!file) return;
                  if (!isPdfFile(file)) {
                    setClientUploadError("Only PDF files are accepted for timesheet attachments");
                    input.value = "";
                    return;
                  }
                  const sizeError = uploadSizeError(file);
                  if (sizeError) {
                    setClientUploadError(sizeError);
                    input.value = "";
                    return;
                  }
                  upload.mutate(file, {
                    onSettled: () => {
                      input.value = "";
                    },
                  });
                }}
              />
            </label>
          ) : null}
        </section>
      </div>

      {editable ? (
        <div className="timesheet-entry-footer">
          <button type="button" onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save draft"}
          </button>
          <button
            type="button"
            onClick={() => submit.mutate()}
            disabled={submit.isPending || !draftReady}
            title={!draftReady ? "Save a populated draft before submitting" : undefined}
          >
            {submit.isPending ? "Submitting…" : "Submit"}
          </button>
          {uploadNotice ? <p className="success-note">{uploadNotice}</p> : null}
          {(save.error || submit.error || upload.error || replaceDoc.error || clientUploadError) && (
            <p className="error" role="alert">
              {clientUploadError ||
                (save.error || submit.error || upload.error || replaceDoc.error)?.message}
            </p>
          )}
        </div>
      ) : (
        <>
          {uploadNotice ? <p className="success-note">{uploadNotice}</p> : null}
          {(upload.error || replaceDoc.error || clientUploadError) && (
            <p className="error" role="alert">
              {clientUploadError || (upload.error || replaceDoc.error)?.message}
            </p>
          )}
        </>
      )}
    </div>
  );
}

export function Timesheets() {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const userEmail = session?.email ?? "";
  const persona = session?.persona;
  const role = (session?.membershipRole ?? "").toUpperCase();
  const isAdmin =
    role === "COMPANY_ADMIN" ||
    role === "OPERATIONS_MANAGER";
  const permissionSet = new Set((session?.permissions ?? []).map((item) => item.toLowerCase()));
  // MTWO-80: fill-only custom roles (e.g. EMP) must use the worker entry surface even when
  // membershipRole is not literally WORKER / persona drift exists.
  const isEmployee =
    persona === "employee" ||
    role === "WORKER" ||
    (permissionSet.has("timesheets.fill") &&
      !permissionSet.has("timesheets.manage") &&
      !isAdmin);
  const isReviewer =
    persona === "timesheet_reviewer" ||
    role === "CLIENT_REVIEWER" ||
    role === "TIMESHEET_APPROVER";

  const [searchParams, setSearchParams] = useSearchParams();
  const sheetFromUrl = searchParams.get("sheet");
  const workerFromUrl = searchParams.get("worker");
  const featureFromUrl = searchParams.get("feature");
  const [selectedId, setSelectedId] = useState<string | null>(sheetFromUrl);
  const [reviewComment, setReviewComment] = useState("");
  const now = new Date();
  const [generateMode, setGenerateMode] = useState<GenerateTimesheetMode>("MONTH");
  const [generateStart, setGenerateStart] = useState(() => {
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    return `${year}-${month}-01`;
  });
  const [generateEnd, setGenerateEnd] = useState(() => {
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const year = end.getFullYear();
    const month = String(end.getMonth() + 1).padStart(2, "0");
    const day = String(end.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  });
  // Monthly uses start_date only (API builds 4 weekly sheets); other modes need a full range.
  const needsGenerateRange = generateMode !== "MONTH";
  const monthlyFourWeekEnd = (() => {
    const start = new Date(`${generateStart}T00:00:00`);
    if (Number.isNaN(start.getTime())) return generateStart;
    start.setDate(start.getDate() + 27);
    const year = start.getFullYear();
    const month = String(start.getMonth() + 1).padStart(2, "0");
    const day = String(start.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  })();
  const [allEmployees, setAllEmployees] = useState(true);
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>([]);
  const [filterStatus, setFilterStatus] = useState("");
  const [filterWorkerId, setFilterWorkerId] = useState(workerFromUrl ?? "");
  const [filterStart, setFilterStart] = useState("");
  const [filterEnd, setFilterEnd] = useState("");
  const [generateNotice, setGenerateNotice] = useState<string | null>(null);
  const [generateConfirmOpen, setGenerateConfirmOpen] = useState(false);
  // BUG-OPEN-TS / MTWO-80: workers land on My timesheets (not an empty FeatureHub shell).
  // Staff deep-link from Employee 360: ?feature=manage&worker=<id>
  const [activeFeature, setActiveFeature] = useState<string | null>(() => {
    if (sheetFromUrl) return "sheet";
    if (featureFromUrl === "manage" || workerFromUrl) return "manage";
    return isEmployee ? "manage" : null;
  });

  const enabled = Boolean(userEmail && session?.tenantSlug);

  useEffect(() => {
    setSelectedId(sheetFromUrl);
    if (workerFromUrl) setFilterWorkerId(workerFromUrl);
    if (sheetFromUrl) {
      setActiveFeature("sheet");
      return;
    }
    if (featureFromUrl === "manage" || workerFromUrl) {
      setActiveFeature("manage");
      return;
    }
    // Keep workers on the list when the sheet query is cleared; admins return to hub.
    setActiveFeature((current) => {
      if (current === "sheet") return isEmployee ? "manage" : null;
      if (current == null && isEmployee) return "manage";
      return current;
    });
  }, [sheetFromUrl, workerFromUrl, featureFromUrl, isEmployee]);

  const selectSheet = (id: string | null) => {
    setSelectedId(id);
    const next = new URLSearchParams(searchParams);
    if (id) {
      next.set("sheet", id);
      setActiveFeature("sheet");
    } else {
      next.delete("sheet");
      setActiveFeature(isEmployee ? "manage" : null);
    }
    setSearchParams(next, { replace: true });
  };

  const closeFeature = () => {
    if (activeFeature === "sheet") {
      selectSheet(null);
      return;
    }
    setActiveFeature(null);
  };

  // PERF-01: load heavy lists only when the matching hub feature (or sheet) is open.
  // PERF-R1: idle hub must not prefetch overview/setups/sheets.
  const needSetups = activeFeature === "generate" || activeFeature === "assignment";
  const needSheets = activeFeature === "manage" || activeFeature === "sheet" || Boolean(selectedId);
  const needGenerate = activeFeature === "generate" || activeFeature === "manage";
  const needPolicy =
    activeFeature === "policy-create" ||
    activeFeature === "policy-list" ||
    activeFeature === "assignment" ||
    activeFeature === "generate";

  const sheets = useQuery({
    queryKey: [
      "timesheets",
      userEmail,
      session?.tenantSlug,
      filterStatus,
      filterWorkerId,
      filterStart,
      filterEnd,
    ],
    queryFn: () =>
      listTimesheets(userEmail, {
        status_filter: filterStatus || undefined,
        worker_id: filterWorkerId || undefined,
        period_start: filterStart || undefined,
        period_end: filterEnd || undefined,
      }),
    enabled: enabled && needSheets,
  });
  const workers = useQuery({
    queryKey: ["workers", session?.tenantSlug],
    queryFn: listWorkers,
    enabled: enabled && isAdmin && (needGenerate || needPolicy),
  });
  const selected = useQuery({
    queryKey: ["timesheet", selectedId, userEmail],
    queryFn: () => getTimesheet(selectedId!, userEmail),
    enabled: Boolean(selectedId && enabled),
  });
  const policies = useQuery({
    queryKey: ["timesheet-policies", userEmail, session?.tenantSlug],
    queryFn: () => listTimesheetPolicies(userEmail),
    enabled: enabled && isAdmin && needPolicy,
  });
  // P1-5: Manage uses sheets only — do not pull setups unless a setup-related tile is open.
  const setups = useQuery({
    queryKey: ["timesheet-setups", userEmail, session?.tenantSlug],
    queryFn: () => listTimesheetSetups(userEmail),
    enabled: enabled && needSetups,
  });
  const assignments = useQuery({
    queryKey: ["timesheet-assignments", userEmail, session?.tenantSlug],
    queryFn: () => listTimesheetAssignments(userEmail),
    enabled: enabled && isAdmin && needPolicy,
  });
  const staff = useQuery({
    queryKey: ["staff", userEmail, session?.tenantSlug],
    queryFn: () => listStaff(userEmail),
    enabled: enabled && isAdmin && (needGenerate || needPolicy),
  });
  const approverStaff = useMemo(() => reviewerOptions(staff.data), [staff.data]);
  const [connectPolicyId, setConnectPolicyId] = useState("");
  const [policyFormError, setPolicyFormError] = useState<string | null>(null);
  const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null);
  const [policyName, setPolicyName] = useState("");
  const [policyCadence, setPolicyCadence] = useState("WEEKLY");
  const [policyApprovalRoute, setPolicyApprovalRoute] = useState("EMPLOYER_ONLY");
  const [pendingPolicyDeleteId, setPendingPolicyDeleteId] = useState<string | null>(null);
  const [connectFormError, setConnectFormError] = useState<string | null>(null);
  const usablePolicies = useMemo(
    () => (policies.data ?? []).filter((item) => item.approval_route === "EMPLOYER_ONLY"),
    [policies.data],
  );
  const unusablePolicies = useMemo(
    () => (policies.data ?? []).filter((item) => item.approval_route !== "EMPLOYER_ONLY"),
    [policies.data],
  );
  const connectNeedsEmployer = Boolean(connectPolicyId);
  const refresh = (detail?: TimesheetDetail) => {
    if (detail) {
      queryClient.setQueryData(["timesheet", detail.id, userEmail], detail);
      selectSheet(detail.id);
    }
    queryClient.invalidateQueries({ queryKey: ["timesheets"] });
    queryClient.invalidateQueries({ queryKey: ["timesheet-setups"] });
  };

  const policyDefaults = {
    timezone: "America/New_York",
    week_start: 0,
    increment_minutes: 15,
    standard_weekly_minutes: 2400,
    standard_work_days: 5,
    standard_daily_minutes: 480,
    maximum_daily_minutes: 960,
    maximum_weekly_minutes: 4800,
    notes_required: false,
    project_code_required: false,
    submission_deadline_days: 2,
    grace_period_days: 1,
    reminder_days: [2, 1, 0],
    late_behavior: "ALLOW_WITH_WARNING",
    allow_withdrawal: true,
  };

  const resetPolicyForm = () => {
    setEditingPolicyId(null);
    setPolicyName("");
    setPolicyCadence("WEEKLY");
    setPolicyApprovalRoute("EMPLOYER_ONLY");
    setPolicyFormError(null);
  };

  const policyMutation = useMutation({
    mutationFn: (payload: {
      name: string;
      cadence: string;
      approval_route: string;
    }) =>
      createTimesheetPolicy(
        {
          ...policyDefaults,
          name: payload.name,
          cadence: payload.cadence,
          approval_route: payload.approval_route,
        },
        userEmail,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["timesheet-policies"] });
      resetPolicyForm();
    },
  });
  const updatePolicyMutation = useMutation({
    mutationFn: (payload: {
      id: string;
      name: string;
      cadence: string;
      approval_route: string;
      source: TimesheetPolicy;
    }) =>
      updateTimesheetPolicy(
        payload.id,
        {
          name: payload.name,
          cadence: payload.cadence,
          timezone: payload.source.timezone || policyDefaults.timezone,
          week_start: payload.source.week_start ?? policyDefaults.week_start,
          increment_minutes: payload.source.increment_minutes ?? policyDefaults.increment_minutes,
          standard_weekly_minutes:
            payload.source.standard_weekly_minutes ?? policyDefaults.standard_weekly_minutes,
          standard_work_days: payload.source.standard_work_days ?? policyDefaults.standard_work_days,
          standard_daily_minutes:
            payload.source.standard_daily_minutes ?? policyDefaults.standard_daily_minutes,
          maximum_daily_minutes:
            payload.source.maximum_daily_minutes ?? policyDefaults.maximum_daily_minutes,
          maximum_weekly_minutes:
            payload.source.maximum_weekly_minutes ?? policyDefaults.maximum_weekly_minutes,
          notes_required: payload.source.notes_required ?? policyDefaults.notes_required,
          project_code_required:
            payload.source.project_code_required ?? policyDefaults.project_code_required,
          submission_deadline_days:
            payload.source.submission_deadline_days ?? policyDefaults.submission_deadline_days,
          grace_period_days: payload.source.grace_period_days ?? policyDefaults.grace_period_days,
          reminder_days: payload.source.reminder_days ?? policyDefaults.reminder_days,
          late_behavior: payload.source.late_behavior || policyDefaults.late_behavior,
          approval_route: payload.approval_route,
          allow_withdrawal: payload.source.allow_withdrawal ?? policyDefaults.allow_withdrawal,
        },
        userEmail,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["timesheet-policies"] });
      resetPolicyForm();
    },
  });
  const deletePolicyMutation = useMutation({
    mutationFn: (policyId: string) => deleteTimesheetPolicy(policyId, userEmail),
    onSuccess: (_data, policyId) => {
      queryClient.invalidateQueries({ queryKey: ["timesheet-policies"] });
      setPendingPolicyDeleteId(null);
      if (editingPolicyId === policyId) resetPolicyForm();
    },
  });
  const pendingPolicyDelete = (policies.data ?? []).find(
    (item) => item.id === pendingPolicyDeleteId,
  );
  const beginEditPolicy = (policy: TimesheetPolicy) => {
    setEditingPolicyId(policy.id);
    setPolicyName(policy.name);
    setPolicyCadence(policy.cadence);
    setPolicyApprovalRoute("EMPLOYER_ONLY");
    setPolicyFormError(
      policy.approval_route === "EMPLOYER_ONLY"
        ? null
        : "This policy used an unavailable approval route. Saving will switch it to Employer only.",
    );
    policyMutation.reset();
    updatePolicyMutation.reset();
  };
  const policySavePending = policyMutation.isPending || updatePolicyMutation.isPending;
  const setupMutation = useMutation({
    mutationFn: (payload: {
      worker_project_assignment_id: string;
      policy_id: string;
      effective_start: string;
      effective_end: string | null;
      employer_reviewer_email: string;
    }) =>
      createTimesheetSetup(
        {
          ...payload,
          client_reviewer_email: null,
        },
        userEmail,
      ),
    onSuccess: () => {
      setConnectPolicyId("");
      setConnectFormError(null);
      queryClient.invalidateQueries({ queryKey: ["timesheet-setups"] });
      queryClient.invalidateQueries({ queryKey: ["timesheet-assignments"] });
    },
  });
  const review = useMutation({
    mutationFn: (decision: "APPROVE" | "REJECT" | "REQUEST_REVISION") =>
      reviewTimesheet(selected.data!, decision, reviewComment, userEmail),
    onSuccess: refresh,
  });
  const adminDecision = useMutation({
    mutationFn: (decision: "APPROVE" | "REJECT" | "REQUEST_REVISION") =>
      adminTimesheetDecision(selected.data!, decision, reviewComment, userEmail),
    onSuccess: refresh,
  });
  const policyWeekStart = policies.data?.[0]?.week_start ?? 0;
  const generate = useMutation({
    mutationFn: () =>
      generateTimesheets(
        {
          mode: generateMode,
          // Monthly = 4 weekly sheets from start_date (not a calendar-month sheet).
          start_date: generateMode === "MONTH" || needsGenerateRange ? generateStart : undefined,
          end_date: needsGenerateRange ? generateEnd : undefined,
          // GAP-02: send policy week_start instead of hard-coded Monday.
          week_start: policyWeekStart,
          all_employees: allEmployees,
          worker_ids: allEmployees ? undefined : selectedWorkerIds,
        },
        userEmail,
      ),
    onSuccess: (result) => {
      const periodLabel =
        generateMode === "WEEKLY"
          ? "weekly periods"
          : generateMode === "BIWEEKLY"
            ? "biweekly periods"
            : generateMode === "MONTH"
              ? "four weekly periods"
              : "custom range";
      const skipLines = (result.skip_reasons ?? []).map((item) => item.message);
      // BUG-09 / BUG-GEN-EMPTY: honest empty-generate messaging with exact skip reasons.
      if (result.created_count === 0) {
        if (result.existing_count) {
          setGenerateNotice(
            `No new timesheets created — ${result.existing_count} already existed for ${result.period_start} – ${result.period_end}.`,
          );
        } else if (skipLines.length) {
          setGenerateNotice(skipLines.join(" "));
        } else {
          setGenerateNotice(
            `No timesheets created for ${result.period_start} – ${result.period_end}. No qualifying active setups for the selected range.`,
          );
        }
      } else {
        const base =
          `Generated ${result.created_count} timesheet(s) (${periodLabel}) for ${result.period_start} – ${result.period_end}` +
          (result.existing_count ? ` (${result.existing_count} already existed)` : "");
        setGenerateNotice(skipLines.length ? `${base} Skipped: ${skipLines.join(" ")}` : base);
      }
      setGenerateConfirmOpen(false);
      refresh();
    },
  });
  const withdraw = useMutation({
    mutationFn: () => withdrawTimesheet(selected.data!, userEmail),
    onSuccess: refresh,
  });
  const correction = useMutation({
    mutationFn: () => correctTimesheet(selected.data!, userEmail),
    onSuccess: refresh,
  });

  const generateRangeBounds = useMemo(() => {
    if (generateMode === "MONTH") {
      // Monthly covers exactly four weeks from the start date.
      return { start: generateStart, end: monthlyFourWeekEnd };
    }
    return { start: generateStart, end: generateEnd };
  }, [generateMode, generateStart, generateEnd, monthlyFourWeekEnd]);

  const setupOverlapsGenerateRange = (setup: {
    active: boolean;
    effective_start: string;
    effective_end: string | null;
  }) => {
    if (!setup.active) return false;
    const { start, end } = generateRangeBounds;
    if (end < setup.effective_start) return false;
    if (setup.effective_end && start > setup.effective_end) return false;
    return true;
  };

  const workerGenerateStatus = useMemo(() => {
    const setupsList = setups.data ?? [];
    const assignmentsList = assignments.data ?? [];
    const statusByWorker = new Map<
      string,
      { qualifying: boolean; label: string }
    >();
    for (const worker of workers.data ?? []) {
      const workerSetups = setupsList.filter((item) => item.worker_id === worker.id);
      const qualifying = workerSetups.some(setupOverlapsGenerateRange);
      if (qualifying) {
        statusByWorker.set(worker.id, { qualifying: true, label: "Active setup in range" });
        continue;
      }
      const activeOutside = workerSetups.find((item) => item.active);
      const inactiveOnly = workerSetups.length > 0 && !workerSetups.some((item) => item.active);
      const assignment = assignmentsList.find((item) => item.worker_id === worker.id);
      if (inactiveOnly) {
        statusByWorker.set(worker.id, { qualifying: false, label: "Setup inactive" });
      } else if (activeOutside) {
        statusByWorker.set(worker.id, {
          qualifying: false,
          label: `Setup ${activeOutside.effective_start}${activeOutside.effective_end ? `–${activeOutside.effective_end}` : "+"} outside range`,
        });
      } else if (assignment) {
        statusByWorker.set(worker.id, {
          qualifying: false,
          label: `Assignment ${assignment.start_date}${assignment.end_date ? `–${assignment.end_date}` : "+"} — no setup`,
        });
      } else {
        statusByWorker.set(worker.id, { qualifying: false, label: "No setup or assignment" });
      }
    }
    return statusByWorker;
  }, [
    assignments.data,
    generateRangeBounds,
    setups.data,
    workers.data,
  ]);

  const eligibleGenerateCount = useMemo(() => {
    const setupsList = setups.data ?? [];
    const qualifyingWorkerIds = new Set(
      setupsList.filter(setupOverlapsGenerateRange).map((item) => item.worker_id),
    );
    if (allEmployees) return qualifyingWorkerIds.size;
    return selectedWorkerIds.filter((id) => qualifyingWorkerIds.has(id)).length;
  }, [allEmployees, selectedWorkerIds, setups.data, generateRangeBounds]);

  function toggleWorker(workerId: string) {
    setSelectedWorkerIds((current) =>
      current.includes(workerId)
        ? current.filter((id) => id !== workerId)
        : [...current, workerId],
    );
  }

  const generateModeLabel =
    generateMode === "WEEKLY"
      ? "weekly"
      : generateMode === "BIWEEKLY"
        ? "biweekly"
        : generateMode === "MONTH"
          ? "monthly"
          : "custom-range";
  const generatePeriodText =
    generateMode === "MONTH"
      ? `${generateStart} to ${monthlyFourWeekEnd} (4 weekly sheets)`
      : `${generateStart} to ${generateEnd}`;
  const generateWho = allEmployees
    ? "all eligible employees"
    : `${selectedWorkerIds.length} selected employee(s)`;
  function confirmGenerate() {
    if (eligibleGenerateCount === 0) {
      if (!allEmployees && selectedWorkerIds.length > 0) {
        const details = selectedWorkerIds
          .map((id) => workerGenerateStatus.get(id)?.label)
          .filter(Boolean)
          .join("; ");
        setGenerateNotice(
          details
            ? `No timesheets can be generated for the selection: ${details}. Create or adjust a timesheet setup first.`
            : "Selected employees have no active timesheet setups overlapping this range.",
        );
      } else {
        setGenerateNotice(
          "No eligible employees with active setups overlapping this range. Add a project setup or adjust dates before generating.",
        );
      }
      return;
    }
    setGenerateConfirmOpen(true);
  }

  function runGenerate() {
    setGenerateNotice(null);
    generate.mutate();
  }

  const featureTiles = useMemo((): FeatureTile[] => {
    if (isAdmin) {
      return [
        {
          id: "generate",
          title: "Generate timesheets",
          description: "Add",
        },
        {
          id: "manage",
          title: "Manage timesheets",
          description: "Manage",
          meta: sheets.data ? `${sheets.data.length} listed` : undefined,
        },
        {
          id: "policy-create",
          title: "Create policy",
          description: "Add",
        },
        {
          id: "policy-list",
          title: "Existing policies",
          description: "Manage",
          meta: policies.data ? `${policies.data.length} listed` : undefined,
        },
        {
          id: "assignment",
          title: "Connect assignment",
          description: "Connect",
        },
      ];
    }
    if (isEmployee) {
      return [
        {
          id: "manage",
          title: "My timesheets",
          description: "Enter hours",
          meta: sheets.data ? `${sheets.data.length} sheet(s)` : undefined,
        },
      ];
    }
    return [
      {
        id: "manage",
        title: "Review timesheets",
        description: "Review",
        meta: sheets.data ? `${sheets.data.length} listed` : undefined,
      },
    ];
  }, [isAdmin, isEmployee, policies.data, sheets.data]);

  if (!session) {
    return (
      <section className="page-stack">
        <div className="page-heading">
          <h1>Timesheet workspace</h1>
        </div>
      </section>
    );
  }

  return (
    <section className="page-stack">
      <div className="page-heading">
        <h1>{isEmployee ? "My timesheets" : "Timesheet workspace"}</h1>
      </div>

      <FeatureHub tiles={featureTiles} activeId={activeFeature} onSelect={setActiveFeature} />

      {isAdmin && (
        <FeatureDialog
          open={activeFeature === "generate"}
          title="Generate timesheets"
          description="Create weekly or monthly timesheets for employees with an active setup."
          onClose={closeFeature}
          wide
          panelClassName="timesheet-generate-dialog"
        >
          <div className="timesheet-generate">
            <div className="timesheet-generate-scroll">
              <section className="timesheet-generate-section">
                <h3>Period</h3>
                <div className="form-grid">
                  <label className="field">
                    <span>Period type</span>
                    <select
                      value={generateMode}
                      onChange={(event) => setGenerateMode(event.target.value as GenerateTimesheetMode)}
                    >
                      <option value="WEEKLY">Weekly</option>
                      <option value="BIWEEKLY">Biweekly</option>
                      <option value="MONTH">Monthly (4 weeks from start)</option>
                      <option value="CUSTOM">Custom range (weekly split if needed)</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Start date</span>
                    <input
                      type="date"
                      value={generateStart}
                      onChange={(event) => setGenerateStart(event.target.value)}
                    />
                  </label>
                  {generateMode === "MONTH" ? null : (
                    <label className="field">
                      <span>End date</span>
                      <input
                        type="date"
                        value={generateEnd}
                        onChange={(event) => setGenerateEnd(event.target.value)}
                      />
                    </label>
                  )}
                </div>
              </section>
              <section className="timesheet-generate-section">
                <h3>Employees</h3>
                <div className="form-grid">
                  <label className="field form-span">
                    <span>Who receives timesheets</span>
                    <select
                      value={allEmployees ? "ALL" : "SELECTED"}
                      onChange={(event) => {
                        const all = event.target.value === "ALL";
                        setAllEmployees(all);
                        if (all) setSelectedWorkerIds([]);
                      }}
                    >
                      <option value="ALL">All employees with active timesheet setups</option>
                      <option value="SELECTED">Specific employees</option>
                    </select>
                  </label>
                </div>
                {!allEmployees && (
                  <>
                    {(workers.data ?? []).length > 0 ? (
                      <FeatureRecordList label="Select employees">
                        {(workers.data ?? [])
                          .filter((worker) => companyWorkerVisible(worker, staff.data))
                          .map((worker) => {
                          const status = workerGenerateStatus.get(worker.id);
                          return (
                            <FeatureRecordRow
                              key={worker.id}
                              title={`${worker.legal_first_name} ${worker.legal_last_name}`}
                              meta={[
                                { label: "ID", value: worker.employee_number },
                                {
                                  label: "Setup",
                                  value: status?.label ?? "Unknown",
                                },
                              ]}
                              actions={
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${worker.legal_first_name} ${worker.legal_last_name}`}
                                  checked={selectedWorkerIds.includes(worker.id)}
                                  onChange={() => toggleWorker(worker.id)}
                                />
                              }
                            />
                          );
                        })}
                      </FeatureRecordList>
                    ) : (
                      <p className="muted">No employees found.</p>
                    )}
                  </>
                )}
              </section>
              <section className="timesheet-generate-section">
                <h3>Summary</h3>
                <dl className="timesheet-generate-summary">
                  <div>
                    <dt>Period</dt>
                    <dd>{generatePeriodText}</dd>
                  </div>
                  <div>
                    <dt>Employees</dt>
                    <dd>
                      {eligibleGenerateCount} with an active setup in this range
                      {!allEmployees && selectedWorkerIds.length > eligibleGenerateCount
                        ? ` (${selectedWorkerIds.length - eligibleGenerateCount} selected without a qualifying setup)`
                        : ""}
                    </dd>
                  </div>
                </dl>
              </section>
            </div>
            <div className="timesheet-generate-footer">
              <button
                type="button"
                onClick={confirmGenerate}
                disabled={
                  generate.isPending ||
                  eligibleGenerateCount === 0 ||
                  (!allEmployees && selectedWorkerIds.length === 0)
                }
              >
                {generate.isPending ? "Generating…" : "Generate timesheets"}
              </button>
              {generateNotice && (
                <p
                  className={
                    generateNotice.startsWith("Generated") ? "success-note" : "muted"
                  }
                  role="status"
                >
                  {generateNotice}
                </p>
              )}
              {generate.error && (
                <p className="error" role="alert">
                  {generate.error.message}
                </p>
              )}
            </div>
          </div>
        </FeatureDialog>
      )}

      <FeatureDialog
        open={generateConfirmOpen}
        title="Confirm generate"
        description={`Generate ${generateModeLabel} timesheets for ${generateWho} covering ${generatePeriodText}.`}
        onClose={() => setGenerateConfirmOpen(false)}
      >
        <p>About {eligibleGenerateCount} employee(s) with active setups will be included.</p>
        <div className="button-row">
          <button type="button" disabled={generate.isPending} onClick={runGenerate}>
            {generate.isPending ? "Generating…" : "Confirm generate"}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={generate.isPending}
            onClick={() => setGenerateConfirmOpen(false)}
          >
            Cancel
          </button>
        </div>
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "manage"}
        title={isAdmin ? "Manage timesheets" : isEmployee ? "My timesheets" : "Review timesheets"}
        onClose={closeFeature}
        wide
      >
        {isAdmin && (
          <div className="form-grid">
            <label className="field">
              <span>Status</span>
              <select value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)}>
                <option value="">All statuses</option>
                {Object.keys(STATUS_LABELS).map((status) => (
                  <option key={status} value={status}>
                    {statusLabel(status)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Employee</span>
              <select
                value={filterWorkerId}
                onChange={(event) => setFilterWorkerId(event.target.value)}
              >
                <option value="">All employees</option>
                {(workers.data ?? [])
                  .filter((worker) => companyWorkerVisible(worker, staff.data))
                  .map((worker) => (
                  <option key={worker.id} value={worker.id}>
                    {worker.legal_first_name} {worker.legal_last_name} ({worker.employee_number})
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
          </div>
        )}
        {sheets.isLoading && <p className="muted">Loading timesheets…</p>}
        {sheets.data?.length === 0 && (
          <p className="muted">
            {isEmployee
              ? "No timesheets yet. Ask your admin to generate your period."
              : "No timesheets match these filters. Generate timesheets to create employee periods."}
          </p>
        )}
        {isAdmin && sheets.data && sheets.data.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>ID</th>
                  <th>Department / project</th>
                  <th>Period</th>
                  <th>Hours</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sheets.data.map((sheet: Timesheet) => (
                  <tr key={sheet.id}>
                    <td>{sheet.employee_name ?? "—"}</td>
                    <td>{sheet.employee_number ?? sheet.worker_id.slice(0, 8)}</td>
                    <td>{sheet.department ?? "—"}</td>
                    <td>
                      {formatIsoPeriodUsa(sheet.period_start, sheet.period_end)}
                    </td>
                    <td>{((sheet.total_minutes ?? 0) / 60).toFixed(2)}</td>
                    <td>
                      <span className={`badge ${sheet.status.toLowerCase()}`}>
                        {statusLabel(sheet.status)}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="ghost-ink"
                        onClick={() => selectSheet(sheet.id)}
                      >
                        {selectedId === sheet.id ? "Selected" : "Open"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : sheets.data && sheets.data.length > 0 ? (
          <FeatureRecordList label="Timesheets">
            {sheets.data.map((sheet) => (
              <FeatureRecordRow
                key={sheet.id}
                title={formatIsoPeriodUsa(sheet.period_start, sheet.period_end)}
                meta={[
                  { label: "Status", value: statusLabel(sheet.status) },
                  {
                    label: "Hours",
                    value: ((sheet.total_minutes ?? 0) / 60).toFixed(2),
                  },
                  ...(sheet.department
                    ? [{ label: "Department", value: sheet.department }]
                    : []),
                ]}
                actions={
                  <button type="button" className="ghost-ink" onClick={() => selectSheet(sheet.id)}>
                    {selectedId === sheet.id ? "Selected" : "Open"}
                  </button>
                }
              />
            ))}
          </FeatureRecordList>
        ) : null}
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "sheet" && Boolean(selectedId)}
        title={
          selected.data
            ? formatIsoPeriodUsa(selected.data.period_start, selected.data.period_end)
            : "Timesheet"
        }
        description={
          selected.data
            ? `${selected.data.employee_name} — ${statusLabel(selected.data.status)}. Enter weekday hours, attach an optional PDF, then save or submit.`
            : selected.isLoading
              ? "Loading timesheet…"
              : selected.isError
                ? "Could not open this timesheet."
                : undefined
        }
        onClose={closeFeature}
        wide
        panelClassName="timesheet-entry-dialog"
      >
        {selected.isLoading && !selected.data ? (
          <p className="muted">Loading timesheet…</p>
        ) : null}
        {selected.isError && !selected.data ? (
          <p className="error" role="alert">
            {(selected.error as Error)?.message ||
              "Timesheet could not be opened. Return to My timesheets and try again."}
          </p>
        ) : null}
        {selected.data && (
          <>
            <TimesheetHoursEditor
              key={selected.data.version.id}
              sheet={selected.data}
              userEmail={userEmail}
              onChanged={refresh}
            />
            {isEmployee && ["SUBMITTED", "IN_REVIEW"].includes(selected.data.status) && (
              <button
                type="button"
                className="secondary"
                onClick={() => withdraw.mutate()}
                disabled={withdraw.isPending}
              >
                Withdraw into new draft
              </button>
            )}
            {["APPROVED", "REJECTED"].includes(selected.data.status) && (isEmployee || isAdmin) && (
              <button
                type="button"
                className="secondary"
                onClick={() => correction.mutate()}
                disabled={correction.isPending}
              >
                Add correction version
              </button>
            )}
            {isAdmin && ["SUBMITTED", "IN_REVIEW"].includes(selected.data.status) && (
              <div className="review-actions">
                <label>
                  Admin decision comment
                  <textarea
                    value={reviewComment}
                    onChange={(event) => setReviewComment(event.target.value)}
                  />
                </label>
                <div className="button-row">
                  <button type="button" onClick={() => adminDecision.mutate("APPROVE")}>
                    Approve
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={reviewComment.length < 3}
                    onClick={() => adminDecision.mutate("REJECT")}
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={reviewComment.length < 3}
                    onClick={() => adminDecision.mutate("REQUEST_REVISION")}
                  >
                    Request revision
                  </button>
                </div>
              </div>
            )}
            {isReviewer && !isAdmin && ["SUBMITTED", "IN_REVIEW"].includes(selected.data.status) && (
              <div className="review-actions">
                <label>
                  Review comment
                  <textarea
                    value={reviewComment}
                    onChange={(event) => setReviewComment(event.target.value)}
                  />
                </label>
                <div className="button-row">
                  <button type="button" onClick={() => review.mutate("APPROVE")}>
                    Approve
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={reviewComment.length < 3}
                    onClick={() => review.mutate("REJECT")}
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={reviewComment.length < 3}
                    onClick={() => review.mutate("REQUEST_REVISION")}
                  >
                    Request revision
                  </button>
                </div>
              </div>
            )}
            {(review.error || adminDecision.error || withdraw.error || correction.error) && (
              <p className="error" role="alert">
                {(review.error || adminDecision.error || withdraw.error || correction.error)?.message}
              </p>
            )}
          </>
        )}
      </FeatureDialog>

      {isAdmin && (
        <>
          <FeatureDialog
            open={activeFeature === "policy-create"}
            title="Create policy"
            description="Define how timesheets are scheduled and who approves them. Use this policy in Connect assignment, then generate timesheets."
            wide
            panelClassName="policy-create-dialog"
            onClose={() => {
              if (policyMutation.isPending) return;
              policyMutation.reset();
              resetPolicyForm();
              closeFeature();
            }}
          >
            <form
              className="policy-create"
              onSubmit={(event) => {
                event.preventDefault();
                setPolicyFormError(null);
                policyMutation.reset();
                if (policyApprovalRoute !== "EMPLOYER_ONLY") {
                  setPolicyFormError(
                    "Client-only and dual approval routes are unavailable. Choose Employer only.",
                  );
                  return;
                }
                const name = policyName.trim();
                if (name.length < 2) {
                  setPolicyFormError("Enter a policy name (at least 2 characters).");
                  return;
                }
                policyMutation.mutate({
                  name,
                  cadence: policyCadence,
                  approval_route: "EMPLOYER_ONLY",
                });
              }}
            >
              <div className="policy-create-scroll">
                <section className="policy-create-section">
                  <div className="policy-create-section-head">
                    <h3>Identity</h3>
                    <p>Give this policy a clear name so Connect assignment and Existing policies stay readable.</p>
                  </div>
                  <label className="policy-create-row">
                    <span className="policy-create-label">Name</span>
                    <input
                      name="name"
                      required
                      minLength={2}
                      placeholder="Example: Weekly employer policy"
                      value={policyName}
                      onChange={(event) => setPolicyName(event.target.value)}
                    />
                  </label>
                </section>

                <section className="policy-create-section">
                  <div className="policy-create-section-head">
                    <h3>Schedule</h3>
                    <p>Choose how often employee timesheets are generated for this policy.</p>
                  </div>
                  <label className="policy-create-row">
                    <span className="policy-create-label">Cadence</span>
                    <select
                      name="cadence"
                      value={policyCadence}
                      onChange={(event) => setPolicyCadence(event.target.value)}
                    >
                      <option value="WEEKLY">Weekly</option>
                      <option value="BIWEEKLY">Biweekly</option>
                      <option value="MONTHLY">Monthly</option>
                    </select>
                  </label>
                </section>

                <section className="policy-create-section">
                  <div className="policy-create-section-head">
                    <h3>Approval</h3>
                    <p>Employer only is the available approval route for Connect assignment.</p>
                  </div>
                  <label className="policy-create-row">
                    <span className="policy-create-label">Approval route</span>
                    <select
                      name="approval_route"
                      value={policyApprovalRoute}
                      onChange={(event) => setPolicyApprovalRoute(event.target.value)}
                    >
                      {APPROVAL_ROUTE_OPTIONS.map((option) => (
                        <option
                          key={option.value}
                          value={option.value}
                          disabled={option.disabled}
                        >
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </section>

                <section className="policy-create-section">
                  <div className="policy-create-section-head">
                    <h3>Defaults applied</h3>
                    <p>New policies start with standard full-time defaults. You can refine later from Existing policies.</p>
                  </div>
                  <dl className="policy-create-summary">
                    <div>
                      <dt>Standard week</dt>
                      <dd>40 hours / 5 days</dd>
                    </div>
                    <div>
                      <dt>Time zone</dt>
                      <dd>America/New_York</dd>
                    </div>
                    <div>
                      <dt>Week starts</dt>
                      <dd>Sunday</dd>
                    </div>
                    <div>
                      <dt>Increment</dt>
                      <dd>15 minutes</dd>
                    </div>
                  </dl>
                </section>
              </div>

              <div className="policy-create-footer">
                <button type="submit" disabled={policyMutation.isPending}>
                  {policyMutation.isPending ? "Adding policy…" : "Add policy"}
                </button>
                {policyFormError || policyMutation.isError ? (
                  <p className="error" role="alert">
                    {policyFormError || (policyMutation.error as Error | null)?.message}
                  </p>
                ) : null}
                {policyMutation.isSuccess ? (
                  <p className="success-note" role="status">
                    Policy created. Open Existing policies to review it, or continue in Connect
                    assignment.
                  </p>
                ) : null}
              </div>
            </form>
          </FeatureDialog>

          <FeatureDialog
            open={activeFeature === "policy-list"}
            title="Existing policies"
            description="Edit or delete timing policies already in this workspace."
            wide
            panelClassName="policy-list-dialog"
            onClose={() => {
              if (policySavePending || deletePolicyMutation.isPending) return;
              updatePolicyMutation.reset();
              deletePolicyMutation.reset();
              resetPolicyForm();
              closeFeature();
            }}
          >
            {editingPolicyId ? (
              <form
                className="form-grid"
                onSubmit={(event) => {
                  event.preventDefault();
                  setPolicyFormError(null);
                  updatePolicyMutation.reset();
                  if (policyApprovalRoute !== "EMPLOYER_ONLY") {
                    setPolicyFormError(
                      "Client-only and dual approval routes are unavailable. Choose Employer only.",
                    );
                    return;
                  }
                  const name = policyName.trim();
                  if (name.length < 2) {
                    setPolicyFormError("Enter a policy name (at least 2 characters).");
                    return;
                  }
                  const source = (policies.data ?? []).find((item) => item.id === editingPolicyId);
                  if (!source) {
                    setPolicyFormError("That policy is no longer available. Refresh and try again.");
                    return;
                  }
                  updatePolicyMutation.mutate({
                    id: editingPolicyId,
                    name,
                    cadence: policyCadence,
                    approval_route: "EMPLOYER_ONLY",
                    source,
                  });
                }}
              >
                <label className="field">
                  <span>Name</span>
                  <input
                    name="name"
                    required
                    minLength={2}
                    value={policyName}
                    onChange={(event) => setPolicyName(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Cadence</span>
                  <select
                    name="cadence"
                    value={policyCadence}
                    onChange={(event) => setPolicyCadence(event.target.value)}
                  >
                    <option value="WEEKLY">WEEKLY</option>
                    <option value="BIWEEKLY">BIWEEKLY</option>
                    <option value="MONTHLY">MONTHLY</option>
                  </select>
                </label>
                <label className="field">
                  <span>Approval route</span>
                  <select
                    name="approval_route"
                    value={policyApprovalRoute}
                    onChange={(event) => setPolicyApprovalRoute(event.target.value)}
                  >
                    {APPROVAL_ROUTE_OPTIONS.map((option) => (
                      <option
                        key={option.value}
                        value={option.value}
                        disabled={option.disabled}
                      >
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="muted form-span">Employer only is the available approval route.</p>
                {policyFormError || updatePolicyMutation.isError ? (
                  <p className="error form-span" role="alert">
                    {policyFormError || (updatePolicyMutation.error as Error | null)?.message}
                  </p>
                ) : null}
                {updatePolicyMutation.isSuccess ? (
                  <p className="muted form-span" role="status">
                    Policy updated.
                  </p>
                ) : null}
                <div className="button-row form-span">
                  <button type="submit" disabled={updatePolicyMutation.isPending}>
                    {updatePolicyMutation.isPending ? "Saving…" : "Save changes"}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={updatePolicyMutation.isPending}
                    onClick={() => {
                      updatePolicyMutation.reset();
                      resetPolicyForm();
                    }}
                  >
                    Cancel edit
                  </button>
                </div>
              </form>
            ) : null}
            <div className="feature-record-block">
              {policies.isLoading ? <p className="muted">Loading policies…</p> : null}
              {policies.data?.length ? (
                <div className="policy-list-grid" role="table" aria-label="Existing policies">
                  <div className="policy-list-grid-head" role="row">
                    <span role="columnheader">Name</span>
                    <span role="columnheader">Cadence</span>
                    <span role="columnheader">Approval</span>
                    <span role="columnheader">Edit</span>
                    <span role="columnheader">Delete</span>
                  </div>
                  <ul className="policy-list-grid-body">
                    {policies.data.map((item) => (
                      <li key={item.id} className="policy-list-grid-row feature-record-row" role="row">
                        <span className="feature-record-title policy-list-grid-name" role="cell">
                          {item.name}
                        </span>
                        <span
                          className="policy-list-grid-cell policy-list-grid-cadence"
                          data-label="Cadence"
                          role="cell"
                        >
                          {item.cadence}
                        </span>
                        <span
                          className="policy-list-grid-cell policy-list-grid-approval"
                          data-label="Approval"
                          role="cell"
                        >
                          {formatFeatureCode(item.approval_route)}
                        </span>
                        <span className="policy-list-grid-action policy-list-grid-edit" role="cell">
                          <button
                            type="button"
                            className="ghost-ink"
                            disabled={
                              policySavePending ||
                              deletePolicyMutation.isPending ||
                              editingPolicyId === item.id
                            }
                            onClick={() => beginEditPolicy(item)}
                          >
                            {editingPolicyId === item.id ? "Editing" : "Edit"}
                          </button>
                        </span>
                        <span className="policy-list-grid-action policy-list-grid-delete" role="cell">
                          <button
                            type="button"
                            className="ghost-ink"
                            disabled={
                              policySavePending ||
                              deletePolicyMutation.isPending ||
                              pendingPolicyDeleteId === item.id
                            }
                            onClick={() => {
                              deletePolicyMutation.reset();
                              setPendingPolicyDeleteId(item.id);
                            }}
                          >
                            Delete
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                !policies.isLoading && (
                  <p className="muted">No policies yet. Open Create policy to add one.</p>
                )
              )}
            </div>
            <FeatureConfirmDialog
              open={Boolean(pendingPolicyDeleteId)}
              title="Delete timing policy"
              description={
                pendingPolicyDelete
                  ? `Remove ${pendingPolicyDelete.name}? This cannot be undone.`
                  : "Remove this timing policy?"
              }
              confirmLabel="Delete policy"
              busy={deletePolicyMutation.isPending}
              error={deletePolicyMutation.error?.message}
              onConfirm={() => {
                if (pendingPolicyDeleteId) deletePolicyMutation.mutate(pendingPolicyDeleteId);
              }}
              onClose={() => {
                if (!deletePolicyMutation.isPending) {
                  setPendingPolicyDeleteId(null);
                  deletePolicyMutation.reset();
                }
              }}
            />
          </FeatureDialog>

          <FeatureDialog
            open={activeFeature === "assignment"}
            title="Connect assignment"
            onClose={() => {
              if (setupMutation.isPending) return;
              setConnectPolicyId("");
              setConnectFormError(null);
              setupMutation.reset();
              closeFeature();
            }}
            wide
          >
            <form
              className="form-grid"
              onSubmit={(event) => {
                event.preventDefault();
                setConnectFormError(null);
                setupMutation.reset();
                const data = new FormData(event.currentTarget);
                const policyId = String(data.get("policy_id") || "");
                const selected = usablePolicies.find((item) => item.id === policyId);
                if (!selected) {
                  setConnectFormError(
                    "Choose an Employer only policy. Client-only policies are unusable (deprecated Client reviewer role). Create one under Create policy.",
                  );
                  return;
                }
                const employerEmail = String(data.get("employer_reviewer_email") || "").trim();
                if (!employerEmail) {
                  setConnectFormError("Select an employer reviewer.");
                  return;
                }
                const assignmentId = String(data.get("assignment_id") || "");
                const effectiveStart = String(data.get("effective_start") || "");
                if (!assignmentId || !effectiveStart) {
                  setConnectFormError("Assignment and effective start are required.");
                  return;
                }
                const effectiveEndRaw = String(data.get("effective_end") || "").trim();
                setupMutation.mutate(
                  {
                    worker_project_assignment_id: assignmentId,
                    policy_id: policyId,
                    effective_start: effectiveStart,
                    effective_end: effectiveEndRaw || null,
                    employer_reviewer_email: employerEmail,
                  },
                  {
                    onSuccess: () => {
                      event.currentTarget.reset();
                      setConnectPolicyId("");
                    },
                  },
                );
              }}
            >
              <label className="field">
                <span>Employee / project assignment</span>
                <select name="assignment_id" required>
                  <option value="">Select assignment</option>
                  {assignments.data
                    ?.filter((item) => {
                      const worker = (workers.data ?? []).find((row: Worker) => row.id === item.worker_id);
                      const signIn = (staff.data ?? []).find(
                        (row: StaffMember) =>
                          worker && row.email.toLowerCase() === worker.work_email.toLowerCase(),
                      );
                      return !usesExcelTimesheet(signIn?.workforce_type);
                    })
                    .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.role_title} (from {item.start_date})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Policy (Employer only)</span>
                <select
                  name="policy_id"
                  required
                  value={connectPolicyId}
                  onChange={(event) => {
                    setConnectPolicyId(event.target.value);
                    setConnectFormError(null);
                  }}
                >
                  <option value="">Select employer-only policy</option>
                  {usablePolicies.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.cadence.toLowerCase()})
                    </option>
                  ))}
                </select>
              </label>
              {unusablePolicies.length > 0 ? (
                <p className="muted form-span">
                  {unusablePolicies.length} older client-route polic
                  {unusablePolicies.length === 1 ? "y is" : "ies are"} unusable and hidden here
                  (e.g.{" "}
                  {unusablePolicies
                    .slice(0, 2)
                    .map((item) => item.name)
                    .join(", ")}
                  ). Create an Employer only policy under Create policy, then connect.
                </p>
              ) : null}
              {!usablePolicies.length && !policies.isLoading ? (
                <p className="error form-span" role="alert">
                  No Employer only policies yet. Open Create policy, create one with Approval
                  route Employer only, then return here.
                </p>
              ) : null}
              <label className="field">
                <span>Effective start</span>
                <input name="effective_start" type="date" required />
              </label>
              <label className="field">
                <span>Effective end (optional)</span>
                <input name="effective_end" type="date" />
              </label>
              {connectNeedsEmployer ? (
                <label className="field">
                  <span>Employer reviewer</span>
                  <select name="employer_reviewer_email" required defaultValue={userEmail}>
                    <option value="" disabled>
                      {approverStaff.length
                        ? "Select employer reviewer"
                        : "No active employer reviewers"}
                    </option>
                    {approverStaff.map((member) => (
                      <option key={member.membership_id} value={member.email}>
                        {member.display_name} ({member.email})
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {staff.isError ? (
                <p className="error form-span" role="alert">
                  Could not load staff reviewers. Open Staff and ensure reviewers are invited and
                  active.
                </p>
              ) : null}
              {connectFormError || setupMutation.isError ? (
                <p className="error form-span" role="alert">
                  {connectFormError || (setupMutation.error as Error).message}
                </p>
              ) : null}
              {setupMutation.isSuccess ? (
                <p className="muted form-span" role="status">
                  Setup created. Generate timesheets next.
                </p>
              ) : null}
              <button
                type="submit"
                disabled={
                  setupMutation.isPending ||
                  !usablePolicies.length ||
                  !approverStaff.length
                }
              >
                {setupMutation.isPending ? "Adding setup…" : "Add setup"}
              </button>
            </form>
          </FeatureDialog>
        </>
      )}
    </section>
  );

}
