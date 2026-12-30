/** One icon per menu entry, shared by the menu and the superadmin page headers. */
export const NAV_ICONS: Record<string, { tone: string; path: string }> = {
  "/platform": {
    tone: "rail-platform",
    path: "M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5z",
  },
  "/platform/invite": {
    tone: "rail-users",
    path: "M15 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm10-3v6m-3-3h6",
  },
  "/platform/timesheets": {
    tone: "rail-calendar",
    path: "M7 3v2M17 3v2M4 8h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm2 7h2v2H8v-2zm5 0h2v2h-2v-2zm-5 4h2v2H8v-2zm5 0h2v2h-2v-2z",
  },
  "/platform/companies": {
    tone: "rail-ops",
    path: "M3 21h18M5 21V8l7-4 7 4v13M9 21v-6h6v6",
  },
  "/platform/credentials": {
    tone: "rail-settings",
    path: "M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zm2 0V8a4 4 0 0 1 8 0v3",
  },
  "/platform/applications": {
    tone: "rail-docs",
    path: "M4 5a2 2 0 0 1 2-2h7l5 5v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5zm9-1v5h5",
  },
  "/platform/inhouse-students": {
    tone: "rail-workforce",
    path: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M17 8a2.5 2.5 0 1 0 0-5",
  },
  "/home": {
    tone: "rail-home",
    path: "M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1v-10.5z",
  },
  "/staff": {
    tone: "rail-users",
    path: "M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1m13.5-9a3 3 0 1 0-6 0 3 3 0 0 0 6 0zm5.5 9v-1a3.5 3.5 0 0 0-2.6-3.4M16.5 7.2a2.5 2.5 0 0 1 0 4.6",
  },
  "/inhouse-students": {
    tone: "rail-workforce",
    path: "M12 4 2 9l10 5 10-5-10-5zM6 11.5V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5M22 9v6",
  },
  "/timesheets/inhouse-students": {
    tone: "rail-calendar",
    path: "M7 3v2M17 3v2M4 8h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm2 7h2v2H8v-2zm5 0h2v2h-2v-2zm-5 4h2v2H8v-2zm5 0h2v2h-2v-2z",
  },
  "/employees": {
    tone: "rail-workforce",
    path: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M17 8a2.5 2.5 0 1 0 0-5",
  },
  "/operations/clients": {
    tone: "rail-ops",
    path: "M3 21h18M5 21V8l7-4 7 4v13M9 21v-6h6v6",
  },
  "/operations/vendors": {
    tone: "rail-ops",
    path: "M4 7h16v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7zm4-4h8l2 4H6l2-4zm4 8v5m-3-2.5h6",
  },
  "/operations/implementations": {
    tone: "rail-ops",
    path: "M4 19h16M7 19V9l5-4 5 4v10M10 19v-4h4v4",
  },
  "/operations/mapping": {
    tone: "rail-ops",
    path: "M12 3v3m0 12v3M3 12h3m12 0h3M6.2 6.2l2.1 2.1m7.4 7.4 2.1 2.1m0-11.6-2.1 2.1M8.3 15.7l-2.1 2.1M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8z",
  },
  "/operations": {
    tone: "rail-ops",
    path: "M12 3v3m0 12v3M3 12h3m12 0h3M6.2 6.2l2.1 2.1m7.4 7.4 2.1 2.1m0-11.6-2.1 2.1M8.3 15.7l-2.1 2.1M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8z",
  },
  "/workforce": {
    tone: "rail-workforce",
    path: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7-1a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM4 19v-1a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4v1m3-5h1.5A3.5 3.5 0 0 1 22 18.5V19",
  },
  "/documents": {
    tone: "rail-docs",
    path: "M4 5a2 2 0 0 1 2-2h7l5 5v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5zm9-1v5h5",
  },
  "/documents/upload": {
    tone: "rail-upload",
    path: "M12 16V7m0 0 4 4m-4-4-4 4M5 19h14",
  },
  "/documents/settings": {
    tone: "rail-settings",
    path: "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9c.3.6.9 1 1.5 1.1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  },
  "/timesheets": {
    tone: "rail-calendar",
    path: "M7 3v2M17 3v2M4 8h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm2 7h2v2H8v-2zm5 0h2v2h-2v-2zm-5 4h2v2H8v-2zm5 0h2v2h-2v-2z",
  },
  "/profile": {
    tone: "rail-users",
    path: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1",
  },
  "/accounts": {
    tone: "rail-accounts",
    path: "M4 7h16v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7zm0 0V5a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v2M8 13h4m-4 3h8",
  },
  "/notifications": {
    tone: "rail-alerts",
    path: "M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 1 0-12 0v3.2c0 .5-.2 1-.6 1.4L4 17h5m6 0v1a3 3 0 1 1-6 0v-1",
  },
  "/audit": {
    tone: "rail-audit",
    path: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m-6 9 2 2 4-4",
  },
  "/": {
    tone: "rail-apply",
    path: "M12 5v14m0-14 5 5m-5-5-5 5",
  },
};
