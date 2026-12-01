import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import {
  getNotificationPreferences,
  getUnreadNotificationCount,
  listInboxNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  updateNotificationPreferences,
  type InboxNotification,
  type NotificationPreference,
} from "./api";
import { useAuth } from "./auth";
import { formatDateTime } from "./format";

export function Notifications() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const email = session?.email ?? "";
  const notifications = useQuery({
    queryKey: ["inbox-notifications", email],
    queryFn: () => listInboxNotifications(email),
    enabled: Boolean(email),
  });
  const unread = useQuery({
    queryKey: ["inbox-unread", email],
    queryFn: () => getUnreadNotificationCount(email),
    enabled: Boolean(email),
  });
  const preferences = useQuery({
    queryKey: ["notification-preferences", email],
    queryFn: () => getNotificationPreferences(email),
    enabled: Boolean(email),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["inbox-notifications"] });
    queryClient.invalidateQueries({ queryKey: ["inbox-unread"] });
    queryClient.invalidateQueries({ queryKey: ["notification-preferences"] });
  };

  const markRead = useMutation({
    mutationFn: (id: string) => markNotificationRead(id, email),
    onSuccess: refresh,
  });
  const markAll = useMutation({
    mutationFn: () => markAllNotificationsRead(email),
    onSuccess: refresh,
  });
  const savePreferences = useMutation({
    mutationFn: (rows: NotificationPreference[]) => updateNotificationPreferences(rows, email),
    onSuccess: refresh,
  });

  const togglePreference = (eventType: string, field: "email_enabled" | "in_app_enabled") => {
    if (!preferences.data) return;
    const next = preferences.data.map((row) =>
      row.event_type === eventType ? { ...row, [field]: !row[field] } : row,
    );
    savePreferences.mutate(next);
  };

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Notifications</p>
        <h1>Inbox and preferences</h1>
        <p>
          Tenant-scoped alerts for timesheets, documents, invoices, and security events.
          {unread.data ? ` ${unread.data.unread} unread.` : ""}
        </p>
      </div>

      <div className="workspace-grid">
        <div className="card form-section">
          <div className="button-row" style={{ justifyContent: "space-between", marginBottom: "0.75rem" }}>
            <div className="form-section-heading">
              <h2>1. Inbox</h2>
              <p className="muted">Unread alerts for this workspace.</p>
            </div>
            <button
              type="button"
              className="secondary"
              disabled={!unread.data?.unread || markAll.isPending}
              onClick={() => markAll.mutate()}
            >
              Mark all read
            </button>
          </div>
          {notifications.isLoading && <p className="muted">Loading notifications…</p>}
          {notifications.error && <p className="error" role="alert">{notifications.error.message}</p>}
          {notifications.data?.length === 0 && <p className="muted">No notifications yet.</p>}
          <ul className="notification-list">
            {notifications.data?.map((item) => (
              <NotificationRow
                key={item.id}
                item={item}
                onRead={() => markRead.mutate(item.id)}
                pending={markRead.isPending}
              />
            ))}
          </ul>
        </div>

        <div className="card form-section">
          <div className="form-section-heading">
            <h2>2. Delivery preferences</h2>
            <p className="muted">Quiet hours and SMS are deferred. Mandatory security alerts stay on.</p>
          </div>
          {preferences.isLoading && <p className="muted">Loading preferences…</p>}
          {preferences.error && <p className="error" role="alert">{preferences.error.message}</p>}
          <ul className="preference-list">
            {preferences.data?.map((row) => (
              <li key={row.event_type}>
                <strong>{row.event_type}</strong>
                <label>
                  <input
                    type="checkbox"
                    checked={row.in_app_enabled}
                    disabled={savePreferences.isPending}
                    onChange={() => togglePreference(row.event_type, "in_app_enabled")}
                  />
                  In-app
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={row.email_enabled}
                    disabled={savePreferences.isPending}
                    onChange={() => togglePreference(row.event_type, "email_enabled")}
                  />
                  Email
                </label>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

function NotificationRow({
  item,
  onRead,
  pending,
}: {
  item: InboxNotification;
  onRead: () => void;
  pending: boolean;
}) {
  return (
    <li className={`notification-item ${item.status.toLowerCase()}`}>
      <div>
        <p className="eyebrow">{item.event_type}</p>
        <h3>{item.title}</h3>
        <p>{item.body}</p>
        <small>{formatDateTime(item.created_at)}</small>
        {item.link_path && (
          <p>
            <Link to={item.link_path}>Open related workspace</Link>
          </p>
        )}
      </div>
      {item.status === "UNREAD" && (
        <button type="button" disabled={pending} onClick={onRead}>
          Mark read
        </button>
      )}
    </li>
  );
}
