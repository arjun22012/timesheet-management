import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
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
import { FeatureDialog, FeatureHub, type FeatureTile } from "./FeatureWorkspace";
import { formatDateTime } from "./format";

export function Notifications() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const email = session?.email ?? "";
  const [activeFeature, setActiveFeature] = useState<string | null>(null);

  const notifications = useQuery({
    queryKey: ["inbox-notifications", email],
    queryFn: () => listInboxNotifications(email),
    enabled: Boolean(email) && (activeFeature === "inbox" || activeFeature === null),
  });
  const unread = useQuery({
    queryKey: ["inbox-unread", email],
    queryFn: () => getUnreadNotificationCount(email),
    enabled: Boolean(email),
  });
  const preferences = useQuery({
    queryKey: ["notification-preferences", email],
    queryFn: () => getNotificationPreferences(email),
    enabled: Boolean(email) && activeFeature === "preferences",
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

  const tiles = useMemo(
    (): FeatureTile[] => [
      {
        id: "inbox",
        title: "Inbox",
        description: "Unread alerts for timesheets, documents, invoices, and security.",
        meta: unread.data ? `${unread.data.unread} unread` : undefined,
      },
      {
        id: "preferences",
        title: "Delivery preferences",
        description: "Choose in-app and email channels per event type.",
      },
    ],
    [unread.data],
  );

  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Notifications</p>
        <h1>Inbox and preferences</h1>
        <p>
          Choose a feature below to review alerts or adjust delivery.
          {unread.data ? ` ${unread.data.unread} unread.` : ""}
        </p>
      </div>

      <FeatureHub tiles={tiles} activeId={activeFeature} onSelect={setActiveFeature} />

      <FeatureDialog
        open={activeFeature === "inbox"}
        title="Inbox"
        description="Unread alerts for this workspace."
        onClose={() => setActiveFeature(null)}
        wide
      >
        <div className="button-row" style={{ justifyContent: "flex-end", marginBottom: "0.75rem" }}>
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
        {notifications.error && (
          <p className="error" role="alert">
            {notifications.error.message}
          </p>
        )}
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
      </FeatureDialog>

      <FeatureDialog
        open={activeFeature === "preferences"}
        title="Delivery preferences"
        description="Quiet hours and SMS are deferred. Mandatory security alerts stay on."
        onClose={() => setActiveFeature(null)}
      >
        {preferences.isLoading && <p className="muted">Loading preferences…</p>}
        {preferences.error && (
          <p className="error" role="alert">
            {preferences.error.message}
          </p>
        )}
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
      </FeatureDialog>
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
