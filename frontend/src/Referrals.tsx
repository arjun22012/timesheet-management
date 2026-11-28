import { FormEvent, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import {
  createReferral,
  listReferrals,
  updateReferralStatus,
  type Referral,
} from "./api";
import { useAuth } from "./auth";

const STATUS_OPTIONS: Referral["status"][] = [
  "SUBMITTED",
  "CONTACTED",
  "HIRED",
  "DECLINED",
  "WITHDRAWN",
];

function statusLabel(status: string): string {
  return status.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

export function Referrals() {
  const { session } = useAuth();
  const email = session?.email ?? "";
  const role = (session?.membershipRole ?? "").toUpperCase();
  const isAdmin =
    session?.isPlatformAdmin ||
    ["COMPANY_ADMIN", "OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"].includes(role);
  const queryClient = useQueryClient();

  const [candidateName, setCandidateName] = useState("");
  const [candidateEmail, setCandidateEmail] = useState("");
  const [candidatePhone, setCandidatePhone] = useState("");
  const [roleInterest, setRoleInterest] = useState("");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [formOk, setFormOk] = useState<string | null>(null);

  const referrals = useQuery({
    queryKey: ["referrals", email, session?.tenantSlug, isAdmin ? "all" : "mine"],
    queryFn: () => listReferrals(email, isAdmin ? "all" : "mine"),
    enabled: Boolean(email && session?.tenantSlug),
  });

  const create = useMutation({
    mutationFn: () =>
      createReferral(
        {
          candidate_name: candidateName.trim(),
          candidate_email: candidateEmail.trim(),
          candidate_phone: candidatePhone.trim() || null,
          role_interest: roleInterest.trim(),
          notes: notes.trim() || null,
        },
        email,
      ),
    onSuccess: (row) => {
      setCandidateName("");
      setCandidateEmail("");
      setCandidatePhone("");
      setRoleInterest("");
      setNotes("");
      setFormError(null);
      setFormOk(`Referral submitted for ${row.candidate_name}`);
      void queryClient.invalidateQueries({ queryKey: ["referrals"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-count"] });
    },
    onError: (error: Error) => {
      setFormOk(null);
      setFormError(error.message);
    },
  });

  const update = useMutation({
    mutationFn: (args: { id: string; status: Referral["status"] }) =>
      updateReferralStatus(args.id, { status: args.status }, email),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["referrals"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-count"] });
    },
  });

  const rows = useMemo(() => referrals.data ?? [], [referrals.data]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!candidateName.trim() || !candidateEmail.trim() || !roleInterest.trim()) {
      setFormError("Name, email, and role interest are required.");
      return;
    }
    create.mutate();
  }

  return (
    <section className="staff-page">
      <div className="staff-home-toolbar">
        <nav className="staff-breadcrumb" aria-label="Breadcrumb">
          <Link to="/home">Home</Link>
          <span aria-hidden="true"> / </span>
          <span>Referrals</span>
        </nav>
      </div>

      <header className="staff-welcome">
        <h1>Refer a Friend and Earn</h1>
        <p>
          Submit candidates for open roles. Talent reviews each referral, and you can track status
          here. Know someone great for GFT? Send them in.
        </p>
      </header>

      <div className="staff-page-grid">
        <section className="home-panel">
          <header className="home-panel-head accent-green">
            <h2>New referral</h2>
          </header>
          <form className="panel-body form-grid aligned-form" onSubmit={onSubmit}>
            <label className="field">
              <span>Candidate name</span>
              <input
                required
                value={candidateName}
                onChange={(event) => setCandidateName(event.target.value)}
                placeholder="Full name"
              />
            </label>
            <label className="field">
              <span>Candidate email</span>
              <input
                required
                type="email"
                value={candidateEmail}
                onChange={(event) => setCandidateEmail(event.target.value)}
                placeholder="name@example.com"
              />
            </label>
            <label className="field">
              <span>Phone (optional)</span>
              <input
                value={candidatePhone}
                onChange={(event) => setCandidatePhone(event.target.value)}
                placeholder="+4477…"
              />
            </label>
            <label className="field">
              <span>Role interest</span>
              <input
                required
                value={roleInterest}
                onChange={(event) => setRoleInterest(event.target.value)}
                placeholder="e.g. React engineer"
              />
            </label>
            <label className="field form-span">
              <span>Notes</span>
              <textarea
                rows={3}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="How you know them, strengths, availability"
              />
            </label>
            {formError && (
              <p className="error form-span" role="alert">
                {formError}
              </p>
            )}
            {formOk && (
              <p className="success-note form-span" role="status">
                {formOk}
              </p>
            )}
            <div className="form-span refer-strip-actions">
              <button type="submit" className="staff-cta" disabled={create.isPending}>
                {create.isPending ? "Submitting…" : "Submit referral"}
              </button>
            </div>
          </form>
        </section>

        <section className="home-panel">
          <header className="home-panel-head accent-green">
            <h2>{isAdmin ? "All referrals" : "My referrals"}</h2>
          </header>
          {referrals.isLoading && <p className="muted home-panel-pad">Loading referrals…</p>}
          {referrals.error && (
            <p className="error home-panel-pad">{(referrals.error as Error).message}</p>
          )}
          {!referrals.isLoading && rows.length === 0 ? (
            <p className="announce-empty">No referrals yet. Submit your first candidate.</p>
          ) : (
            <div className="home-table-wrap">
              <table className="home-table">
                <thead>
                  <tr>
                    <th>Candidate</th>
                    <th>Role</th>
                    {isAdmin && <th>Referrer</th>}
                    <th>Status</th>
                    <th>Submitted</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.candidate_name}</strong>
                        <div className="muted">{row.candidate_email}</div>
                      </td>
                      <td>{row.role_interest}</td>
                      {isAdmin && <td>{row.referrer_name || row.referrer_email || "—"}</td>}
                      <td>
                        <span className={`status-chip status-${row.status.toLowerCase()}`}>
                          {statusLabel(row.status)}
                        </span>
                      </td>
                      <td>{new Date(row.created_at).toLocaleDateString()}</td>
                      <td>
                        {isAdmin ? (
                          <select
                            aria-label={`Update status for ${row.candidate_name}`}
                            value={row.status}
                            disabled={update.isPending}
                            onChange={(event) =>
                              update.mutate({
                                id: row.id,
                                status: event.target.value as Referral["status"],
                              })
                            }
                          >
                            {STATUS_OPTIONS.map((option) => (
                              <option key={option} value={option}>
                                {statusLabel(option)}
                              </option>
                            ))}
                          </select>
                        ) : row.status === "SUBMITTED" || row.status === "CONTACTED" ? (
                          <button
                            type="button"
                            className="ghost-ink"
                            disabled={update.isPending}
                            onClick={() => update.mutate({ id: row.id, status: "WITHDRAWN" })}
                          >
                            Withdraw
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {update.error && (
            <p className="error home-panel-pad">{(update.error as Error).message}</p>
          )}
        </section>
      </div>
    </section>
  );
}
