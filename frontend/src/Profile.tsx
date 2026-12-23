import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";

import {
  getMyUserProfile,
  getPlatformUserProfile,
  getStaffUserProfile,
  updateMyUserProfile,
  updatePlatformUserProfile,
  updateStaffUserProfile,
  type UserProfileUpdate,
} from "./api";
import { useAuth } from "./auth";
import { getAuthSession, setAuthSession } from "./authSession";
import { useCompanyAlias } from "./useCompanyAlias";

const EMPTY_FORM: UserProfileUpdate = {
  preferred_name: "",
  legal_first_name: "",
  legal_last_name: "",
  employee_number: "",
  phone: "",
  address_line1: "",
  address_line2: "",
  city: "",
  region: "",
  postal_code: "",
  country: "",
};

function fieldValue(value: string | null | undefined): string {
  return value?.trim() ? value : "";
}

export function Profile() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const membershipId = searchParams.get("membership");
  const email = session?.email ?? "";
  const isPlatformAdmin =
    Boolean(session?.isPlatformAdmin) || session?.persona === "platform_admin";
  const canManageUsers = Boolean(session?.permissions?.includes("users.manage"));
  const viewingOther = Boolean(membershipId && canManageUsers && !isPlatformAdmin);
  const ready = Boolean(
    email && (isPlatformAdmin || session?.tenantSlug) && (!membershipId || viewingOther),
  );
  const companyAlias = useCompanyAlias();
  const [form, setForm] = useState<UserProfileUpdate>(EMPTY_FORM);
  const [notice, setNotice] = useState<string | null>(null);

  const profile = useQuery({
    queryKey: ["user-profile", email, session?.tenantSlug, membershipId, isPlatformAdmin],
    queryFn: () => {
      if (isPlatformAdmin) return getPlatformUserProfile();
      if (viewingOther && membershipId) return getStaffUserProfile(membershipId);
      return getMyUserProfile();
    },
    enabled: ready,
  });

  useEffect(() => {
    const data = profile.data;
    if (!data) return;
    setForm({
      preferred_name: fieldValue(data.preferred_name),
      legal_first_name: fieldValue(data.legal_first_name),
      legal_last_name: fieldValue(data.legal_last_name),
      employee_number: fieldValue(data.employee_number),
      phone: fieldValue(data.phone),
      address_line1: fieldValue(data.address_line1),
      address_line2: fieldValue(data.address_line2),
      city: fieldValue(data.city),
      region: fieldValue(data.region),
      postal_code: fieldValue(data.postal_code),
      country: fieldValue(data.country),
    });
  }, [profile.data]);

  const save = useMutation({
    mutationFn: (payload: UserProfileUpdate) => {
      if (isPlatformAdmin) return updatePlatformUserProfile(payload);
      if (viewingOther && membershipId) return updateStaffUserProfile(membershipId, payload);
      return updateMyUserProfile(payload);
    },
    onSuccess: (data) => {
      setNotice("Profile saved.");
      queryClient.setQueryData(
        ["user-profile", email, session?.tenantSlug, membershipId, isPlatformAdmin],
        data,
      );
      if (!viewingOther) {
        const current = getAuthSession();
        const nextName = data.preferred_name || current?.displayName;
        if (current && nextName && current.displayName !== nextName) {
          setAuthSession({ ...current, displayName: nextName });
        }
      }
    },
  });

  const data = profile.data;
  const homePath = isPlatformAdmin ? "/platform" : "/home";
  const workEmail = data?.work_email || (viewingOther ? "" : email) || "—";
  const canEdit = Boolean(data?.can_edit);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(null);
    save.mutate(form);
  };

  const setField = (key: keyof UserProfileUpdate, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  return (
    <section className="consultant-profile">
      <div className="staff-home-toolbar">
        <nav className="staff-breadcrumb" aria-label="Breadcrumb">
          <Link to={homePath}>Home</Link>
          <span aria-hidden="true">/</span>
          <span>Profile</span>
        </nav>
      </div>

      <header className="staff-welcome consultant-page-head">
        <h1>User profile</h1>
        <p>
          Personal, contact, and mailing details for this sign-in. Editable fields can be saved
          here. Work email and status stay read-only.
        </p>
      </header>

      {!isPlatformAdmin && !session?.tenantSlug && (
        <p className="muted">Select a company from the top bar to view your profile.</p>
      )}

      {membershipId && !viewingOther && (
        <p className="error" role="alert">
          You can only edit another user profile as a company admin.
        </p>
      )}

      {profile.isLoading && <p className="muted">Loading profile…</p>}
      {profile.error && (
        <p className="error" role="alert">
          {(profile.error as Error).message}
        </p>
      )}

      {ready && !profile.isLoading && data && (
        <form onSubmit={onSubmit}>
          {!data.linked && !isPlatformAdmin && (
            <p className="staff-inline-note" role="status">
              No workforce consultant record is linked to {workEmail}. You can still edit and save
              the basic profile below.
            </p>
          )}

          <div className="consultant-profile-grid">
            <section className="gft-surface home-panel consultant-panel">
              <header className="home-panel-head">
                <h2>Personal</h2>
              </header>
              <div className="consultant-profile-fields">
                <label className="field">
                  <span>Preferred name</span>
                  <input
                    value={form.preferred_name ?? ""}
                    onChange={(event) => setField("preferred_name", event.target.value)}
                    disabled={!canEdit}
                  />
                </label>
                <label className="field">
                  <span>Legal first name</span>
                  <input
                    value={form.legal_first_name ?? ""}
                    onChange={(event) => setField("legal_first_name", event.target.value)}
                    disabled={!canEdit}
                  />
                </label>
                <label className="field">
                  <span>Legal last name</span>
                  <input
                    value={form.legal_last_name ?? ""}
                    onChange={(event) => setField("legal_last_name", event.target.value)}
                    disabled={!canEdit}
                  />
                </label>
                <label className="field">
                  <span>Employee number</span>
                  <input
                    value={form.employee_number ?? ""}
                    onChange={(event) => setField("employee_number", event.target.value)}
                    disabled={!canEdit}
                  />
                </label>
                <div>
                  <dt>Status</dt>
                  <dd>{data.status || "—"}</dd>
                </div>
                {!isPlatformAdmin && (
                  <div>
                    <dt>Company</dt>
                    <dd>{companyAlias}</dd>
                  </div>
                )}
              </div>
            </section>

            <section className="gft-surface home-panel consultant-panel">
              <header className="home-panel-head">
                <h2>Contact</h2>
              </header>
              <div className="consultant-profile-fields">
                <div>
                  <dt>Work email</dt>
                  <dd>{workEmail}</dd>
                </div>
                <label className="field">
                  <span>Phone</span>
                  <input
                    value={form.phone ?? ""}
                    onChange={(event) => setField("phone", event.target.value)}
                    disabled={!canEdit}
                  />
                </label>
              </div>
            </section>

            <section className="gft-surface home-panel consultant-panel">
              <header className="home-panel-head">
                <h2>Mailing address</h2>
              </header>
              <div className="consultant-profile-fields">
                <label className="field">
                  <span>Address line 1</span>
                  <input
                    value={form.address_line1 ?? ""}
                    onChange={(event) => setField("address_line1", event.target.value)}
                    disabled={!canEdit}
                  />
                </label>
                <label className="field">
                  <span>Address line 2</span>
                  <input
                    value={form.address_line2 ?? ""}
                    onChange={(event) => setField("address_line2", event.target.value)}
                    disabled={!canEdit}
                  />
                </label>
                <label className="field">
                  <span>City</span>
                  <input
                    value={form.city ?? ""}
                    onChange={(event) => setField("city", event.target.value)}
                    disabled={!canEdit}
                  />
                </label>
                <label className="field">
                  <span>State / region</span>
                  <input
                    value={form.region ?? ""}
                    onChange={(event) => setField("region", event.target.value)}
                    disabled={!canEdit}
                  />
                </label>
                <label className="field">
                  <span>ZIP / postal</span>
                  <input
                    value={form.postal_code ?? ""}
                    onChange={(event) => setField("postal_code", event.target.value)}
                    disabled={!canEdit}
                  />
                </label>
                <label className="field">
                  <span>Country</span>
                  <input
                    value={form.country ?? ""}
                    onChange={(event) => setField("country", event.target.value)}
                    disabled={!canEdit}
                    maxLength={2}
                  />
                </label>
              </div>
            </section>
          </div>

          {canEdit && (
            <div className="consultant-profile-actions">
              <button type="submit" disabled={save.isPending}>
                {save.isPending ? "Saving…" : "Save profile"}
              </button>
              {notice && (
                <p className="success-note" role="status">
                  {notice}
                </p>
              )}
              {save.error && (
                <p className="error" role="alert">
                  {(save.error as Error).message}
                </p>
              )}
            </div>
          )}
        </form>
      )}
    </section>
  );
}
