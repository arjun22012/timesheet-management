import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Controller, useForm, useWatch, type Resolver } from "react-hook-form";
import { Link, Navigate, useLocation } from "react-router";
import { z } from "zod";

import {
  createWorker,
  getWorkerPrivate,
  inviteStaff,
  listStaff,
  listTenantRoles,
  listWorkers,
  resendStaffInvite,
  updateWorker,
  type StaffMember,
  type Worker,
} from "./api";
import { AddEmployeeDialog } from "./AddEmployeeDialog";
import { useAuth } from "./auth";
import { permissionsForSession, sessionHasPermission } from "./authSession";
import { invitationNotice } from "./invitationNotice";
import { PASSWORD_HINT, passwordPolicyErrors } from "./passwordPolicy";
import { countLabel, matchesType, personType } from "./platformData";
import { companyWorkerVisible } from "./peopleScope";
import { TypeFilter } from "./platformUi";
import { PhoneInput } from "./PhoneInput";
import { isSavedPhone } from "./phone";
import { canReadPrivateDetails, PRIVATE_DETAILS_NOTE } from "./privateDetails";
import {
  COMPANY_INVITE_TYPE_OPTIONS,
  COMPANY_LIST_TYPE_OPTIONS,
  showsWorkforceType,
  workforceTypeLabel,
} from "./workforceTypes";
import {
  FeatureDialog,
  FeatureHub,
  FeatureRecordList,
  FeatureRecordRow,
  type FeatureTile,
} from "./FeatureWorkspace";

const phone = z
  .string()
  .refine((value) => !value || isSavedPhone(value), "Use a valid phone number for the selected country")
  .or(z.literal(""));
const workerSchema = z.object({
  employee_number: z.string().min(2),
  legal_first_name: z.string().min(1),
  legal_last_name: z.string().min(1),
  preferred_name: z.string(),
  work_email: z.email(),
  phone,
  technology_skills_text: z.string().min(1),
  university: z.string(),
  status: z.enum(["DRAFT", "ACTIVE", "INACTIVE"]),
  address_line1: z.string(),
  address_line2: z.string(),
  city: z.string(),
  region: z.string(),
  postal_code: z.string(),
  country: z.string().regex(/^[A-Za-z]{2}$/).or(z.literal("")),
  passport_number: z.string(),
  passport_expiry_date: z.string(),
  visa_status: z.string(),
  visa_expiry_date: z.string(),
});

const PRIVATE_FIELDS = {
  address_line1: true,
  address_line2: true,
  city: true,
  region: true,
  postal_code: true,
  country: true,
  passport_number: true,
  passport_expiry_date: true,
  visa_status: true,
  visa_expiry_date: true,
} as const;
const publicWorkerSchema = workerSchema.omit(PRIVATE_FIELDS);

type WorkerForm = z.infer<typeof workerSchema>;

type PersonRow = {
  key: string;
  email: string;
  displayName: string;
  membership: StaffMember | null;
  worker: Worker | null;
};

/** Administration first, then employees/consultants — stable ranks within each group. */
const ADMINISTRATION_ROLE_RANK: Record<string, number> = {
  COMPANY_ADMIN: 0,
  OPERATIONS_MANAGER: 1,
  FINANCE_MANAGER: 2,
  ACCOUNTANT: 2,
  ACC: 2,
  COMPLIANCE_MANAGER: 3,
  TIMESHEET_APPROVER: 4,
  CLIENT_REVIEWER: 5,
};

const EMPLOYEE_ROLE_CODES = new Set([
  "WORKER",
  "CONSULTANT",
  "CON",
  "PERMANENT_CONSULTANT",
  "CLIENT_WORKER",
  "EMPLOYEE",
]);

const ADMIN_PERMISSION_HINTS = new Set([
  "users.manage",
  "company.configure",
  "accounts.manage",
  "audit.read",
  "roles.manage",
]);

function personRoleCode(person: PersonRow): string {
  return (person.membership?.role_code || person.membership?.role || "").trim().toUpperCase();
}

function isAdministrationPerson(person: PersonRow): boolean {
  if (!person.membership) return false;
  const code = personRoleCode(person);
  if (code in ADMINISTRATION_ROLE_RANK) return true;
  if (EMPLOYEE_ROLE_CODES.has(code)) return false;
  const label = (person.membership.role_label || person.membership.role || "").toLowerCase();
  if (
    /\b(administrator|accountant|finance|compliance|operations manager|approver|human resources)\b/.test(
      label,
    ) ||
    /\bhr\b/.test(label)
  ) {
    return true;
  }
  if (/\b(worker|consultant|employee)\b/.test(label)) return false;
  const permissions = person.membership.permissions ?? [];
  return permissions.some((item) => ADMIN_PERMISSION_HINTS.has(item.toLowerCase()));
}

function comparePeopleByRoleGroup(a: PersonRow, b: PersonRow): number {
  const aAdmin = isAdministrationPerson(a);
  const bAdmin = isAdministrationPerson(b);
  if (aAdmin !== bAdmin) return aAdmin ? -1 : 1;
  if (aAdmin) {
    const aRank = ADMINISTRATION_ROLE_RANK[personRoleCode(a)] ?? 40;
    const bRank = ADMINISTRATION_ROLE_RANK[personRoleCode(b)] ?? 40;
    if (aRank !== bRank) return aRank - bRank;
  }
  const byName = a.displayName.localeCompare(b.displayName, "en-US", { sensitivity: "base" });
  if (byName !== 0) return byName;
  return a.email.localeCompare(b.email, "en-US", { sensitivity: "base" });
}

function formatStatus(status: string | null | undefined): string {
  if (!status) return "Not invited";
  const normalized = status.toUpperCase();
  if (normalized === "ACTIVE") return "Active login";
  if (normalized === "INVITED") return "Pending invitation";
  return status
    .toLowerCase()
    .split(/[_\s]+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatHrStatus(worker: Worker | null): string {
  if (!worker) return "No HR record";
  const normalized = worker.status.toUpperCase();
  if (normalized === "DRAFT") return "HR draft";
  if (normalized === "ACTIVE") return "HR active";
  if (normalized === "INACTIVE") return "HR inactive";
  return worker.status;
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {error && <small role="alert">{error}</small>}
    </label>
  );
}

function emptyWorkerForm(overrides?: Partial<WorkerForm>): WorkerForm {
  return {
    employee_number: "",
    legal_first_name: "",
    legal_last_name: "",
    preferred_name: "",
    work_email: "",
    phone: "",
    technology_skills_text: "",
    university: "",
    status: "DRAFT",
    address_line1: "",
    address_line2: "",
    city: "",
    region: "",
    postal_code: "",
    country: "",
    passport_number: "",
    passport_expiry_date: "",
    visa_status: "",
    visa_expiry_date: "",
    ...overrides,
  };
}

function missingPrivateFields(value: WorkerForm): string[] {
  const missing: string[] = [];
  if (
    !(value.address_line1 ?? "").trim() ||
    !(value.city ?? "").trim() ||
    !(value.postal_code ?? "").trim() ||
    !(value.country ?? "").trim()
  ) {
    missing.push("Address");
  }
  if (!(value.passport_number ?? "").trim()) missing.push("Passport");
  if (!(value.visa_status ?? "").trim()) missing.push("Visa");
  return missing;
}

function toWorkerPayload(value: WorkerForm) {
  return {
    ...value,
    technology_skills: value.technology_skills_text
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
    technology_skills_text: undefined,
    phone: value.phone || null,
    preferred_name: value.preferred_name || null,
    university: value.university || null,
    address_line2: value.address_line2 || null,
    region: value.region || null,
    passport_expiry_date: value.passport_expiry_date || null,
    visa_expiry_date: value.visa_expiry_date || null,
  };
}

function withoutPrivateFields(payload: ReturnType<typeof toWorkerPayload>) {
  return Object.fromEntries(
    Object.entries(payload).filter(([key]) => !(key in PRIVATE_FIELDS)),
  );
}

function mergePeople(staff: StaffMember[] | undefined, workers: Worker[] | undefined): PersonRow[] {
  const byEmail = new Map<string, PersonRow>();

  for (const member of staff ?? []) {
    if (member.status === "DISABLED") continue;
    const email = member.email.trim().toLowerCase();
    if (!email) continue;
    byEmail.set(email, {
      key: `m-${member.membership_id}`,
      email,
      displayName: member.display_name || member.email,
      membership: member,
      worker: null,
    });
  }

  for (const worker of workers ?? []) {
    if (!companyWorkerVisible(worker, staff)) continue;
    const email = worker.work_email.trim().toLowerCase();
    if (!email) continue;
    const existing = byEmail.get(email);
    const displayName =
      [worker.legal_first_name, worker.legal_last_name].filter(Boolean).join(" ") ||
      worker.preferred_name ||
      worker.work_email;
    if (existing) {
      existing.worker = worker;
      if (!existing.membership) {
        existing.displayName = displayName;
      }
      existing.key = `w-${worker.id}`;
    } else {
      byEmail.set(email, {
        key: `w-${worker.id}`,
        email,
        displayName,
        membership: null,
        worker,
      });
    }
  }

  return [...byEmail.values()].sort(comparePeopleByRoleGroup);
}

export function Employee360() {
  const { session } = useAuth();
  const location = useLocation();
  const email = session?.email ?? "";
  const queryClient = useQueryClient();
  const granted = permissionsForSession(session);
  const canInvite = granted.has("users.manage");
  // F-EP-3: staff listing is invite/HR capability — not timesheets.manage.
  const canListStaff = canInvite || granted.has("workforce.manage");
  const canManageHr = granted.has("workforce.manage");
  const canReadHr = granted.has("workforce.read") || canManageHr;
  const canReadPrivate = canReadPrivateDetails(session);
  // F-EP-4: timesheet-only company_admin must not deep-link into Employee 360.
  const canAccessEmployee360 = canInvite || canReadHr;
  // MTWO-80: staff path to that employee's timesheet list (no Generate inside 360).
  const canOpenTimesheets =
    granted.has("timesheets.manage") ||
    granted.has("timesheets.read") ||
    granted.has("timesheets.approve");

  const [activeFeature, setActiveFeature] = useState<string | null>("directory");
  const [selected, setSelected] = useState<PersonRow | null>(null);
  const [filter, setFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [role, setRole] = useState("");
  const [workforceType, setWorkforceType] = useState("CLIENT");
  const [inviteMethod, setInviteMethod] = useState<"password" | "invite">("invite");
  const [invitePassword, setInvitePassword] = useState("");
  const [invitePasswordErrors, setInvitePasswordErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [lastInviteEmail, setLastInviteEmail] = useState<string | null>(null);
  const [hrNotice, setHrNotice] = useState<string | null>(null);
  const [addEmployeeOpen, setAddEmployeeOpen] = useState(false);

  const staff = useQuery({
    queryKey: ["employee-360", "staff", email, session?.tenantSlug],
    queryFn: () => listStaff(email),
    enabled: Boolean(email && session?.tenantSlug) && canListStaff,
    retry: false,
  });

  const workers = useQuery({
    queryKey: ["employee-360", "workers", session?.tenantSlug],
    queryFn: listWorkers,
    enabled: Boolean(session?.tenantSlug) && canReadHr,
  });

  const roles = useQuery({
    queryKey: ["tenant-roles", email, session?.tenantSlug],
    queryFn: () => listTenantRoles(email),
    // Prefetch so Invite opens with role options ready (avoids "No active roles" flash).
    enabled: Boolean(email && session?.tenantSlug) && canInvite,
  });

  const roleOptions = useMemo(
    () =>
      (roles.data ?? [])
        .filter((item) => item.is_active)
        .map((item) => ({
          value: item.code,
          label: item.is_elevated
            ? `${item.display_name} (elevated)`
            : `${item.display_name} (${item.permissions.length} permissions)`,
        })),
    [roles.data],
  );

  useEffect(() => {
    if (!roleOptions.some((option) => option.value === role) && roleOptions[0]) {
      setRole(roleOptions[0].value);
    }
  }, [roleOptions, role]);

  const people = useMemo(
    () =>
      mergePeople(canListStaff ? staff.data : undefined, canReadHr ? workers.data : undefined),
    [canListStaff, canReadHr, staff.data, workers.data],
  );

  const filteredPeople = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return people.filter(
      (person) =>
        matchesType(person.membership, typeFilter) &&
        [
          person.displayName,
          person.email,
          person.membership?.role_label || person.membership?.role || "",
          person.worker?.employee_number ?? "",
        ].some((text) => text.toLowerCase().includes(q)),
    );
  }, [filter, people, typeFilter]);

  const administrationPeople = useMemo(
    () => filteredPeople.filter((person) => isAdministrationPerson(person)),
    [filteredPeople],
  );
  const employeePeople = useMemo(
    () => filteredPeople.filter((person) => !isAdministrationPerson(person)),
    [filteredPeople],
  );

  function renderPersonRow(person: PersonRow) {
    const showHrMeta = !isAdministrationPerson(person);
    const type = personType(person.membership);
    return (
      <FeatureRecordRow
        key={person.key}
        title={person.displayName}
        meta={[
          { label: "Email", value: person.email },
          {
            label: "Login",
            value: formatStatus(person.membership?.status),
          },
          {
            label: "Role",
            value: person.membership?.role_label || person.membership?.role || "—",
          },
          ...(type ? [{ label: "Type", value: workforceTypeLabel(type) }] : []),
          ...(showHrMeta
            ? [
                { label: "HR", value: formatHrStatus(person.worker) },
                ...(person.worker?.employee_number
                  ? [{ label: "Emp #", value: person.worker.employee_number }]
                  : []),
              ]
            : []),
        ]}
        actions={
          <>
            <button type="button" className="ghost-ink" onClick={() => openPerson(person)}>
              Open 360
            </button>
            {canInvite && !person.membership && (
              <button type="button" onClick={() => startInviteFor(person)}>
                Invite
              </button>
            )}
            {canInvite && person.membership?.status === "INVITED" && (
              <button
                type="button"
                disabled={resend.isPending}
                onClick={() => resend.mutate(person.membership!.membership_id)}
              >
                Resend
              </button>
            )}
          </>
        }
      />
    );
  }

  const tiles = useMemo((): FeatureTile[] => {
    const next: FeatureTile[] = [
      {
        id: "directory",
        title: "People directory",
        description: "Directory",
        meta: `${people.length} people`,
      },
    ];
    if (canInvite) {
      next.push({
        id: "invite",
        title: "Invite person",
        description: "Invite",
      });
    }
    return next;
  }, [canInvite, people.length]);

  // A new HR record still takes these details; an existing one can't show them.
  const hidePrivateFields = Boolean(selected?.worker) && !canReadPrivate;
  const privateDetails = useQuery({
    queryKey: ["employee-360", "private", selected?.worker?.id],
    queryFn: () => getWorkerPrivate(selected!.worker!.id),
    enabled:
      Boolean(selected?.worker?.id) &&
      canReadPrivate &&
      Boolean(selected && !isAdministrationPerson(selected)),
  });

  const form = useForm<WorkerForm>({
    resolver: hidePrivateFields
      ? (zodResolver(publicWorkerSchema) as unknown as Resolver<WorkerForm>)
      : zodResolver(workerSchema),
    defaultValues: emptyWorkerForm(),
  });
  const watchedWorker = useWatch({ control: form.control });

  useEffect(() => {
    if (!selected) return;
    setHrNotice(null);
    const worker = selected.worker;
    const member = selected.membership;
    if (!worker) {
      const nameParts = (member?.display_name || "").trim().split(/\s+/).filter(Boolean);
      form.reset(
        emptyWorkerForm({
          work_email: selected.email,
          legal_first_name: nameParts[0] ?? "",
          legal_last_name: nameParts.slice(1).join(" "),
          preferred_name: member?.display_name ?? "",
        }),
      );
      return;
    }
    form.reset(
      emptyWorkerForm({
        employee_number: worker.employee_number,
        legal_first_name: worker.legal_first_name,
        legal_last_name: worker.legal_last_name,
        preferred_name: worker.preferred_name ?? "",
        work_email: worker.work_email,
        phone: worker.phone ?? "",
        technology_skills_text: (worker.technology_skills ?? []).join(", "),
        university: worker.university ?? "",
        status: (worker.status as WorkerForm["status"]) || "DRAFT",
      }),
    );
  }, [selected, form]);

  useEffect(() => {
    if (!selected?.worker || !canReadPrivate || !privateDetails.data) return;
    const privateData = privateDetails.data;
    form.setValue("address_line1", privateData.address_line1 ?? "");
    form.setValue("address_line2", privateData.address_line2 ?? "");
    form.setValue("city", privateData.city ?? "");
    form.setValue("region", privateData.region ?? "");
    form.setValue("postal_code", privateData.postal_code ?? "");
    form.setValue("country", privateData.country ?? "");
    form.setValue("passport_number", privateData.passport_number ?? "");
    form.setValue("passport_expiry_date", privateData.passport_expiry_date?.slice(0, 10) ?? "");
    form.setValue("visa_status", privateData.visa_status ?? "");
    form.setValue("visa_expiry_date", privateData.visa_expiry_date?.slice(0, 10) ?? "");
  }, [selected?.worker, canReadPrivate, privateDetails.data, form]);

  const invite = useMutation({
    mutationFn: () =>
      inviteStaff(email, {
        email: inviteEmail.trim(),
        display_name: displayName.trim(),
        role,
        password: inviteMethod === "password" ? invitePassword : undefined,
        workforce_type: showsWorkforceType(role, roles.data ?? []) ? workforceType : "CLIENT",
      }),
    onSuccess: (result) => {
      setDisplayName("");
      setInviteEmail("");
      setWorkforceType("CLIENT");
      setInvitePassword("");
      setInvitePasswordErrors([]);
      setLastInviteEmail(result.email);
      setInviteLink(result.invite_url ?? result.invitation_preview ?? null);
      if (inviteMethod === "password" || result.status === "ACTIVE") {
        setNotice(`Account created for ${result.email}. They can sign in with the password you set.`);
      } else {
        setNotice(invitationNotice(result));
      }
      void queryClient.invalidateQueries({ queryKey: ["employee-360", "staff"] });
      void queryClient.invalidateQueries({ queryKey: ["staff"] });
    },
  });

  const resend = useMutation({
    mutationFn: (membershipId: string) => resendStaffInvite(email, membershipId),
    onSuccess: (result) => {
      setNotice(invitationNotice(result, true));
      setInviteLink(result.invite_url ?? result.invitation_preview ?? null);
      void queryClient.invalidateQueries({ queryKey: ["employee-360", "staff"] });
    },
  });

  const saveHr = useMutation({
    mutationFn: async (value: WorkerForm) => {
      const payload = toWorkerPayload(value);
      if (selected?.worker?.id) {
        const changes = hidePrivateFields ? withoutPrivateFields(payload) : { ...payload };
        if (selected.worker.status === "ACTIVE") delete changes.status;
        return updateWorker(selected.worker.id, changes);
      }
      return createWorker(payload);
    },
    onSuccess: (worker) => {
      setHrNotice((current) => {
        const saved = selected?.worker ? "Employee details updated." : "Employee HR record created.";
        return current?.startsWith("Still empty:") ? `${saved} ${current}` : saved;
      });
      void queryClient.invalidateQueries({ queryKey: ["employee-360", "workers"] });
      void queryClient.invalidateQueries({ queryKey: ["acme-demo", "workers"] });
      setSelected((current) =>
        current
          ? {
              ...current,
              worker,
              displayName:
                [worker.legal_first_name, worker.legal_last_name].filter(Boolean).join(" ") ||
                current.displayName,
              key: `w-${worker.id}`,
            }
          : current,
      );
    },
  });

  function onInviteSubmit(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setInviteLink(null);
    if (inviteMethod === "password") {
      const errors = passwordPolicyErrors(invitePassword);
      setInvitePasswordErrors(errors);
      if (errors.length > 0) {
        return;
      }
    } else {
      setInvitePasswordErrors([]);
    }
    invite.mutate();
  }

  function openPerson(person: PersonRow) {
    setSelected(person);
    setActiveFeature("directory");
  }

  function startInviteFor(person?: PersonRow) {
    if (person) {
      setDisplayName(person.displayName);
      setInviteEmail(person.email);
    }
    setNotice(null);
    setInviteLink(null);
    setActiveFeature("invite");
  }

  const listLoading =
    (canListStaff && staff.isLoading) || (canReadHr && workers.isLoading);
  const listError =
    (canListStaff && staff.error && !(staff.error as Error).message.match(/403|forbidden|admin/i)
      ? (staff.error as Error).message
      : null) ||
    (canReadHr && workers.error ? (workers.error as Error).message : null);

  if (!canAccessEmployee360) {
    // Prefer timesheets home for timesheet-capable sessions; otherwise company home.
    const fallback =
      granted.has("timesheets.read") ||
      granted.has("timesheets.manage") ||
      granted.has("timesheets.fill") ||
      granted.has("timesheets.approve")
        ? "/timesheets"
        : "/home";
    return <Navigate to={fallback} replace />;
  }

  return (
    <section className="page-stack">
      <div className="page-heading">
        <h1>Employee 360</h1>
        {location.pathname.startsWith("/staff") && sessionHasPermission(session, "users.manage") && (
          <p>
            <Link to="/staff">Back to Users</Link>
          </p>
        )}
      </div>

      <FeatureHub
        tiles={tiles}
        activeId={activeFeature}
        onSelect={(id) => {
          setActiveFeature(id);
          if (id === "directory") setSelected(null);
        }}
      />

      <div className="gft-surface card form-section">
        <div className="form-section-heading">
          <h2>Directory</h2>
        </div>
        {canManageHr && (
          <div className="feature-dialog-toolbar feature-grid-toolbar">
            <button
              type="button"
              className="ghost-ink"
              onClick={() => {
                setSelected(null);
                setAddEmployeeOpen(true);
              }}
            >
              Add employee
            </button>
          </div>
        )}
        <div className="form-grid" style={{ marginBottom: "0.75rem" }}>
          <label className={canListStaff ? "field" : "field form-span"}>
            <span>Search</span>
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Name, email, role, or employee number"
              aria-label="Search employees"
            />
          </label>
          {canListStaff && (
            <TypeFilter
              value={typeFilter}
              onChange={setTypeFilter}
              options={COMPANY_LIST_TYPE_OPTIONS}
            />
          )}
        </div>
        {!listLoading && people.length > 0 && (
          <p className="muted" role="status">
            {countLabel(filteredPeople.length, "person", "people")}
          </p>
        )}
        {listLoading && <p className="muted">Loading people…</p>}
        {listError && <p className="error">{listError}</p>}
        {!listLoading && people.length > 0 && filteredPeople.length === 0 && (
          <p className="muted">No person matches these filters.</p>
        )}
        {!listLoading && people.length === 0 && (
          <p className="muted">
            No people yet.{" "}
            {canManageHr
              ? "Use Add employee to create a workforce profile, or Invite person to create a login."
              : canInvite
                ? "Use Invite person to create the first membership."
                : "Ask an admin to invite users."}
          </p>
        )}
        {filteredPeople.length > 0 && (
          <div className="employee360-directory-groups">
            {administrationPeople.length > 0 && (
              <FeatureRecordList label="Administration">
                {administrationPeople.map((person) => renderPersonRow(person))}
              </FeatureRecordList>
            )}
            {employeePeople.length > 0 && (
              <FeatureRecordList label="Employees & consultants">
                {employeePeople.map((person) => renderPersonRow(person))}
              </FeatureRecordList>
            )}
          </div>
        )}
        {notice && !inviteLink && !/^Created role .+/i.test(notice) && (
          <p className="success-note" role="status">
            {notice}
          </p>
        )}
      </div>

      <AddEmployeeDialog
        open={addEmployeeOpen && canManageHr}
        onClose={() => setAddEmployeeOpen(false)}
        onCreated={() => {
          setNotice("Employee created. Assign them to a project in Workforce.");
          void queryClient.invalidateQueries({ queryKey: ["employee-360", "workers"] });
          void queryClient.invalidateQueries({ queryKey: ["employee-360", "staff"] });
        }}
      />

      <FeatureDialog
        open={activeFeature === "invite" && canInvite}
        title="Invite person"
        onClose={() => setActiveFeature("directory")}
      >
        <form onSubmit={onInviteSubmit}>
          <div className="form-grid">
            <label className="field">
              <span>Full name</span>
              <input
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                required
                minLength={2}
              />
            </label>
            <label className="field">
              <span>Work email</span>
              <input
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
                type="email"
                required
              />
            </label>
            <label className="field">
              <span>Role</span>
              <select value={role} onChange={(event) => setRole(event.target.value)} required>
                {roleOptions.length === 0 && <option value="">No active roles</option>}
                {roleOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {showsWorkforceType(role, roles.data ?? []) && (
              <label className="field">
                <span>Type</span>
                <select
                  value={workforceType}
                  onChange={(event) => setWorkforceType(event.target.value)}
                  required
                >
                  {COMPANY_INVITE_TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <fieldset className="field form-span">
              <legend>Sign-in method</legend>
              <label className="checkbox">
                <input
                  type="radio"
                  name="employee-invite-method"
                  value="password"
                  checked={inviteMethod === "password"}
                  onChange={() => {
                    setInviteMethod("password");
                    setInviteLink(null);
                  }}
                />
                <span>Set a password</span>
              </label>
              <label className="checkbox">
                <input
                  type="radio"
                  name="employee-invite-method"
                  value="invite"
                  checked={inviteMethod === "invite"}
                  onChange={() => {
                    setInviteMethod("invite");
                    setInvitePassword("");
                    setInvitePasswordErrors([]);
                  }}
                />
                <span>Send an invitation link</span>
              </label>
            </fieldset>
            {inviteMethod === "password" && (
              <>
                <label className="field form-span">
                  <span>Password</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    value={invitePassword}
                    onChange={(event) => setInvitePassword(event.target.value)}
                    required
                    aria-describedby="employee-invite-password-hint"
                  />
                </label>
                <small id="employee-invite-password-hint" className="field-hint form-span">
                  {PASSWORD_HINT}
                </small>
                {invitePasswordErrors.length > 0 && (
                  <ul className="error form-span field-errors" role="alert">
                    {invitePasswordErrors.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {invite.error && (
              <p className="error form-span" role="alert">
                {(invite.error as Error).message}
              </p>
            )}
            {notice && !/^Created role .+/i.test(notice) && (
              <p className="success-note form-span" role="status">
                {notice}
              </p>
            )}
            {inviteLink && (
              <div className="field form-span">
                <span>Enrollment link</span>
                <input value={inviteLink} readOnly onFocus={(e) => e.target.select()} />
                <div className="row-actions" style={{ marginTop: "0.5rem" }}>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(inviteLink);
                        setNotice("Enrollment link copied.");
                      } catch {
                        setNotice("Select the enrollment link and copy it manually.");
                      }
                    }}
                  >
                    Copy link
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const subject = encodeURIComponent("Your GFT Connect enrollment link");
                      const body = encodeURIComponent(
                        `Use this link to finish enrollment:\n\n${inviteLink}`,
                      );
                      window.location.href = `mailto:${lastInviteEmail || ""}?subject=${subject}&body=${body}`;
                    }}
                  >
                    Email link
                  </button>
                </div>
              </div>
            )}
            <div className="form-actions form-span">
              <button
                type="submit"
                disabled={
                  invite.isPending ||
                  displayName.trim().length < 2 ||
                  !role ||
                  (inviteMethod === "password" && invitePassword.length === 0)
                }
              >
                {invite.isPending
                  ? inviteMethod === "password"
                    ? "Creating account…"
                    : "Sending invitation…"
                  : inviteMethod === "password"
                    ? "Create account"
                    : "Send invitation"}
              </button>
            </div>
          </div>
        </form>
      </FeatureDialog>

      <FeatureDialog
        open={Boolean(selected)}
        title={selected ? selected.displayName : "Employee 360"}
        onClose={() => setSelected(null)}
        wide
      >
        {selected && (
          <div className="onboarding-stack">
            <section className="gft-surface card form-section">
              <div className="form-section-heading">
                <h2>1. Credential & invite</h2>
              </div>
              <dl className="feature-record-meta">
                <div className="feature-record-meta-item">
                  <dt>Email</dt>
                  <dd>{selected.email}</dd>
                </div>
                <div className="feature-record-meta-item">
                  <dt>Login status</dt>
                  <dd>{formatStatus(selected.membership?.status)}</dd>
                </div>
                <div className="feature-record-meta-item">
                  <dt>Role</dt>
                  <dd>{selected.membership?.role_label || selected.membership?.role || "—"}</dd>
                </div>
                <div className="feature-record-meta-item">
                  <dt>Invited</dt>
                  <dd>
                    {selected.membership?.invited_at
                      ? new Date(selected.membership.invited_at).toLocaleDateString("en-US")
                      : "—"}
                  </dd>
                </div>
                <div className="feature-record-meta-item">
                  <dt>Accepted</dt>
                  <dd>
                    {selected.membership?.accepted_at
                      ? new Date(selected.membership.accepted_at).toLocaleDateString("en-US")
                      : "—"}
                  </dd>
                </div>
              </dl>
              <div className="row-actions" style={{ marginTop: "0.75rem" }}>
                {canInvite && !selected.membership && (
                  <button type="button" onClick={() => startInviteFor(selected)}>
                    Invite login
                  </button>
                )}
                {canInvite && selected.membership?.status === "INVITED" && (
                  <button
                    type="button"
                    disabled={resend.isPending}
                    onClick={() => resend.mutate(selected.membership!.membership_id)}
                  >
                    {resend.isPending ? "Resending…" : "Resend invitation"}
                  </button>
                )}
                {canOpenTimesheets && selected.worker && !isAdministrationPerson(selected) ? (
                  <Link
                    className="ghost-ink"
                    to={`/timesheets?feature=manage&worker=${encodeURIComponent(selected.worker.id)}`}
                  >
                    View timesheets
                  </Link>
                ) : null}
              </div>
            </section>

            {!isAdministrationPerson(selected) ? (
              <form
                className="onboarding-stack"
                onSubmit={form.handleSubmit((value) => {
                  const missing = hidePrivateFields ? [] : missingPrivateFields(value);
                  setHrNotice(
                    missing.length
                      ? `Still empty: ${missing.join(", ")}. The record can still be saved.`
                      : null,
                  );
                  saveHr.mutate(value);
                })}
              >
                <section className="gft-surface card form-section">
                  <div className="form-section-heading">
                    <h2>2. Workforce employee details</h2>
                    <p className="muted">
                      {selected.worker
                        ? "Update the HR profile linked to this email."
                        : "No HR record yet — create one to complete onboarding."}
                    </p>
                  </div>
                  {!canManageHr && (
                    <p className="muted">
                      You can review HR status here. Workforce manage permission is required to edit
                      details.
                    </p>
                  )}
                  {canManageHr && privateDetails.isLoading && selected.worker && (
                    <p className="muted">Loading private HR fields…</p>
                  )}
                  {canManageHr && (
                    <div className="form-grid">
                      <Field label="Employee number" error={form.formState.errors.employee_number?.message}>
                        <input {...form.register("employee_number")} />
                      </Field>
                      <Field label="Status">
                        {selected?.worker?.status === "ACTIVE" ? (
                          <>
                            <input value="Active" disabled readOnly />
                            <p className="muted">
                              Active status is locked. Soft-delete from Employees to deactivate.
                            </p>
                          </>
                        ) : (
                          <select {...form.register("status")}>
                            <option value="DRAFT">Draft</option>
                            <option value="ACTIVE">Active</option>
                            <option value="INACTIVE">Inactive</option>
                          </select>
                        )}
                      </Field>
                      <Field label="Legal first name">
                        <input {...form.register("legal_first_name")} />
                      </Field>
                      <Field label="Legal last name">
                        <input {...form.register("legal_last_name")} />
                      </Field>
                      <Field label="Preferred name">
                        <input {...form.register("preferred_name")} />
                      </Field>
                      <Field label="Work email" error={form.formState.errors.work_email?.message}>
                        <input {...form.register("work_email")} type="email" />
                      </Field>
                      <Field label="Phone" error={form.formState.errors.phone?.message}>
                        <Controller
                          name="phone"
                          control={form.control}
                          render={({ field }) => (
                            <PhoneInput
                              label="Phone"
                              value={field.value}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                            />
                          )}
                        />
                      </Field>
                      <Field label="Technology skills (comma-separated)">
                        <input {...form.register("technology_skills_text")} />
                      </Field>
                      <Field label="University">
                        <input {...form.register("university")} />
                      </Field>
                      {hidePrivateFields ? (
                        <p className="muted form-span">{PRIVATE_DETAILS_NOTE}</p>
                      ) : (
                        <>
                          <Field label="Address line 1">
                            <input {...form.register("address_line1")} />
                          </Field>
                          <Field label="Address line 2">
                            <input {...form.register("address_line2")} />
                          </Field>
                          <Field label="City">
                            <input {...form.register("city")} />
                          </Field>
                          <Field label="State">
                            <input {...form.register("region")} maxLength={2} />
                          </Field>
                          <Field label="ZIP code">
                            <input {...form.register("postal_code")} />
                          </Field>
                          <Field label="Country (ISO-2)">
                            <input {...form.register("country")} maxLength={2} />
                          </Field>
                          <Field label="Passport number">
                            <input {...form.register("passport_number")} autoComplete="off" />
                          </Field>
                          <Field label="Passport expiry">
                            <input {...form.register("passport_expiry_date")} type="date" />
                          </Field>
                          <Field label="Visa status">
                            <input {...form.register("visa_status")} />
                          </Field>
                          <Field label="Visa expiry">
                            <input {...form.register("visa_expiry_date")} type="date" />
                          </Field>
                        </>
                      )}
                      {!selected.worker && canReadPrivate && (
                        <p className="muted form-span" role="status">
                          Still empty: {missingPrivateFields(watchedWorker as WorkerForm).join(", ") || "none"}.
                          The record can still be saved.
                        </p>
                      )}
                      {saveHr.error && (
                        <p className="error form-span" role="alert">
                          {(saveHr.error as Error).message}
                        </p>
                      )}
                      {hrNotice && (
                        <p className="success-note form-span" role="status">
                          {hrNotice}
                        </p>
                      )}
                      <div className="form-actions form-span">
                        <button type="submit" disabled={saveHr.isPending}>
                          {saveHr.isPending
                            ? "Saving…"
                            : selected.worker
                              ? "Save employee details"
                              : "Add employee record"}
                        </button>
                      </div>
                    </div>
                  )}
                  {!canManageHr && selected.worker && (
                    <p className="muted">
                      HR record: {formatHrStatus(selected.worker)}
                      {selected.worker.employee_number
                        ? ` · Emp # ${selected.worker.employee_number}`
                        : ""}
                    </p>
                  )}
                </section>
              </form>
            ) : (
              <p className="muted">
                HR details apply to consultants and workforce employees only.
              </p>
            )}
          </div>
        )}
      </FeatureDialog>
    </section>
  );
}
