import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";

import {
  getMyUserProfile,
  getPlatformPersonProfile,
  getStaffUserProfile,
  updateMyUserProfile,
  updatePlatformPersonProfile,
  updateStaffUserProfile,
  type InhouseStudent,
  type UserProfile,
  type UserProfileUpdate,
} from "./api";
import { useAuth } from "./auth";
import { getAuthSession, setAuthSession } from "./authSession";
import { COMPANY_PEOPLE_KEY } from "./peopleScope";
import { PRIVATE_DETAILS_NOTE } from "./privateDetails";
import { PhoneInput } from "./PhoneInput";
import { isBlankPhone, isSavedPhone } from "./phone";
import { ProfileVault } from "./ProfileVault";
import { useCompanyAlias } from "./useCompanyAlias";
import { workforceTypeLabel } from "./workforceTypes";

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

function displayOrDash(value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : "—";
}

function formFromProfile(data: UserProfile): UserProfileUpdate {
  return {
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
  };
}

/** `person` shows an Inhouse employee or student to the superadmin or their company admin. */
export function Profile({ person }: { person?: InhouseStudent }) {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const email = session?.email ?? "";
  const isPlatformAdmin =
    Boolean(session?.isPlatformAdmin) || session?.persona === "platform_admin";
  const platformPerson = isPlatformAdmin ? person : undefined;
  const membershipId = platformPerson
    ? null
    : (person?.membership_id ?? searchParams.get("membership"));
  const canManageUsers = Boolean(session?.permissions?.includes("users.manage"));
  const viewingOther = Boolean(membershipId && canManageUsers && !isPlatformAdmin);
  const vaultMembershipId = person?.membership_id ?? (viewingOther ? membershipId : null);
  const ready = Boolean(
    email && (person || session?.tenantSlug) && (!membershipId || viewingOther),
  );
  const companyAlias = useCompanyAlias();
  const profileKey = [
    "user-profile",
    email,
    session?.tenantSlug,
    person?.membership_id ?? membershipId,
    isPlatformAdmin,
  ];
  const [form, setForm] = useState<UserProfileUpdate>(EMPTY_FORM);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [vaultAddOpen, setVaultAddOpen] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneFocused, setPhoneFocused] = useState(false);

  const profile = useQuery({
    queryKey: profileKey,
    queryFn: () => {
      if (platformPerson) return getPlatformPersonProfile(platformPerson.membership_id);
      if (viewingOther && membershipId) return getStaffUserProfile(membershipId);
      return getMyUserProfile();
    },
    enabled: ready,
  });

  useEffect(() => {
    const data = profile.data;
    if (!data) return;
    setForm(formFromProfile(data));
    setEditing(false);
  }, [profile.data]);

  const save = useMutation({
    mutationFn: (payload: UserProfileUpdate) => {
      if (platformPerson) return updatePlatformPersonProfile(platformPerson.membership_id, payload);
      if (viewingOther && membershipId) return updateStaffUserProfile(membershipId, payload);
      return updateMyUserProfile(payload);
    },
    onSuccess: (data) => {
      setNotice("Profile saved.");
      setEditing(false);
      queryClient.setQueryData(profileKey, data);
      if (person) {
        void queryClient.invalidateQueries({
          queryKey: platformPerson ? ["platform", "inhouse-students"] : [COMPANY_PEOPLE_KEY],
        });
      } else if (!viewingOther) {
        const current = getAuthSession();
        const nextName = data.preferred_name || current?.displayName;
        if (current && nextName && current.displayName !== nextName) {
          setAuthSession({ ...current, displayName: nextName });
        }
      }
    },
  });

  const data = profile.data;
  const workEmail = data?.work_email || (viewingOther || person ? "" : email) || "—";
  const canEdit = Boolean(data?.can_edit);
  const canAddVaultDocument = Boolean(person || (canManageUsers && !isPlatformAdmin));

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    setNotice(null);
    const originalPhone = fieldValue(data?.phone);
    const nextPhone = fieldValue(form.phone);
    if (
      nextPhone &&
      nextPhone !== originalPhone &&
      !isBlankPhone(nextPhone) &&
      !isSavedPhone(nextPhone)
    ) {
      setNotice(null);
      save.reset();
      setPhoneError("Use a valid phone number for the selected country.");
      return;
    }
    setPhoneError(null);
    if (!data?.address_hidden) {
      save.mutate(form);
      return;
    }
    const { preferred_name, legal_first_name, legal_last_name, employee_number, phone } = form;
    save.mutate({ preferred_name, legal_first_name, legal_last_name, employee_number, phone });
  };

  const setField = (key: keyof UserProfileUpdate, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const startEdit = () => {
    setNotice(null);
    setEditing(true);
  };

  const cancelEdit = () => {
    if (data) setForm(formFromProfile(data));
    setNotice(null);
    setEditing(false);
  };

  const renderField = (label: string, key: keyof UserProfileUpdate) => {
    if (!editing) {
      return (
        <div>
          <dt>{label}</dt>
          <dd>{displayOrDash(form[key])}</dd>
        </div>
      );
    }
    return (
      <label className="field">
        <span>{label}</span>
        <input
          value={form[key] ?? ""}
          onChange={(event) => setField(key, event.target.value)}
          maxLength={key === "country" ? 2 : undefined}
        />
      </label>
    );
  };

  return (
    <section className="consultant-profile">
      <header className="staff-welcome consultant-page-head profile-page-head">
        <h1>{person ? person.display_name : "User profile"}</h1>
        {ready && !profile.isLoading && data && (canEdit || canAddVaultDocument) && (
          <div className="profile-page-actions">
            {canEdit &&
              (editing ? (
                <>
                  <button type="submit" form="user-profile-form" disabled={save.isPending}>
                    {save.isPending ? "Saving…" : "Save profile"}
                  </button>
                  <button type="button" className="ghost-ink" onClick={cancelEdit}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" onClick={startEdit}>
                  Edit
                </button>
              ))}
            {canAddVaultDocument && (
              <button type="button" onClick={() => setVaultAddOpen(true)}>
                Add document
              </button>
            )}
          </div>
        )}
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
        <>
          {(notice || save.error) && (
            <div className="profile-page-status">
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
          <form id="user-profile-form" onSubmit={onSubmit}>
            <div className="consultant-profile-grid">
              <section className="gft-surface home-panel consultant-panel">
                <header className="home-panel-head">
                  <h2>Personal</h2>
                </header>
                <div className="consultant-profile-fields">
                  {renderField("Preferred name", "preferred_name")}
                  {renderField("Legal first name", "legal_first_name")}
                  {renderField("Legal last name", "legal_last_name")}
                  {renderField("Employee number", "employee_number")}
                  <div>
                    <dt>Status</dt>
                    <dd>{data.status || "—"}</dd>
                  </div>
                  <div>
                    <dt>Company</dt>
                    <dd>{person ? person.tenant_name : companyAlias}</dd>
                  </div>
                  {person && (
                    <div>
                      <dt>Type</dt>
                      <dd>{workforceTypeLabel(person.workforce_type)}</dd>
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
                  {editing ? (
                    <label
                      className="field"
                      onFocus={() => setPhoneFocused(true)}
                      onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                          setPhoneFocused(false);
                          const nextPhone = fieldValue(form.phone);
                          const originalPhone = fieldValue(data?.phone);
                          if (
                            nextPhone &&
                            nextPhone !== originalPhone &&
                            !isSavedPhone(nextPhone)
                          ) {
                            setPhoneError("Use a valid phone number for the selected country.");
                          } else {
                            setPhoneError(null);
                          }
                        }
                      }}
                    >
                      <span>Phone</span>
                      <PhoneInput
                        label="Phone"
                        value={form.phone ?? ""}
                        onChange={(value) => setField("phone", value)}
                      />
                      {phoneFocused && (
                        <small className="field-hint">
                          Choose a country and enter a phone number in that country's format.
                        </small>
                      )}
                      {!phoneFocused && phoneError && <small role="alert">{phoneError}</small>}
                    </label>
                  ) : (
                    renderField("Phone", "phone")
                  )}
                </div>
              </section>

              <section className="gft-surface home-panel consultant-panel">
                <header className="home-panel-head">
                  <h2>Mailing address</h2>
                </header>
                {data.address_hidden ? (
                  <p className="muted home-panel-pad">{PRIVATE_DETAILS_NOTE}</p>
                ) : (
                  <div className="consultant-profile-fields">
                    {renderField("Address line 1", "address_line1")}
                    {renderField("Address line 2", "address_line2")}
                    {renderField("City", "city")}
                    {renderField("State / region", "region")}
                    {renderField("ZIP / postal", "postal_code")}
                    {renderField("Country", "country")}
                  </div>
                )}
              </section>
            </div>
          </form>
          <ProfileVault
            membershipId={vaultMembershipId}
            platform={Boolean(platformPerson)}
            canUpload={canAddVaultDocument}
            uploadedByName={session?.displayName || email}
            ready={ready}
            addOpen={vaultAddOpen}
            onAddOpenChange={setVaultAddOpen}
          />
        </>
      )}
    </section>
  );
}
