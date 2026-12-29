import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import { AuthProvider } from "./auth";
import { clearAuthSession } from "./authSession";

const PASSWORD = "Typed-Password-2026!";
const CONNECTING = "Connecting to GFT Connect. This can take up to a minute.";
const OFFLINE = /^You're offline\. Check your internet connection\. We'll continue/;
const FAILED = "We couldn't connect. Check your internet connection and try again.";

type Reply = () => Promise<Response>;
const dropped: Reply = () => Promise.reject(new TypeError("Failed to fetch"));
const json =
  (status: number, body: unknown): Reply =>
  () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
const healthy = json(200, { status: "ok" });
const wrongPassword = json(401, { detail: "Invalid email or password" });
const signedIn: Reply = () => {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  return json(200, {
    email: "admin@example.com",
    display_name: "Example Admin",
    persona: "platform_admin",
    is_platform_admin: true,
    tenant_slug: null,
    membership_role: null,
    memberships: [],
    access_token: `${payload}.sig`,
    token_type: "bearer",
    app_name: "GFT Connect",
  })();
};

let health: Reply;
let posts: Reply[];
let sent: Array<{ path: string; body: string }>;
let healthChecks: string[];

function setOnline(online: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  if (online) window.dispatchEvent(new Event("online"));
}

async function wait(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function signIn() {
  fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "admin@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: PASSWORD } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await wait();
}

function expectTypedValuesKept() {
  expect(screen.getByLabelText("Work email")).toHaveValue("admin@example.com");
  expect(screen.getByLabelText("Password")).toHaveValue(PASSWORD);
}

function expectPasswordNotStored() {
  for (const store of [localStorage, sessionStorage]) {
    for (let index = 0; index < store.length; index += 1) {
      expect(store.getItem(store.key(index)!)).not.toContain(PASSWORD);
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  clearAuthSession();
  health = healthy;
  posts = [];
  sent = [];
  healthChecks = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      if (init?.method !== "POST") {
        if (!url.endsWith("/health")) return json(200, [])();
        healthChecks.push(url);
        return health();
      }
      sent.push({ path: url.replace("/api/v1", ""), body: String(init.body) });
      return (posts.shift() ?? dropped)();
    }),
  );
});

afterEach(() => {
  clearAuthSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("signing in when the server can't be reached", () => {
  it.each(["/login", "/forgot-password", "/reset-password/example-token"])(
    "wakes the server when %s opens",
    async (path) => {
      open(path);
      await wait();
      expect(healthChecks).toEqual(["/api/v1/health"]);
      expect(sent).toHaveLength(0);
    },
  );

  it("says the browser is offline and continues when the connection returns", async () => {
    posts = [dropped, signedIn];
    open("/login");
    await wait();
    setOnline(false);
    await signIn();

    expect(screen.getByRole("status")).toHaveTextContent(OFFLINE);
    expect(screen.getByRole("button", { name: "Waiting for internet…" })).toBeDisabled();
    expectTypedValuesKept();
    await wait(10 * 60_000);
    expect(sent).toHaveLength(1);
    expect(healthChecks).toHaveLength(1);

    setOnline(true);
    await wait();
    await wait();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(screen.getByRole("heading", { name: "Welcome Example Admin" })).toBeVisible();
    expectPasswordNotStored();
  });

  it("waits for a waking server, then signs in with one retry", async () => {
    posts = [dropped, signedIn];
    health = dropped;
    open("/login");
    await signIn();

    expect(screen.getByRole("status")).toHaveTextContent(CONNECTING);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expectTypedValuesKept();
    await wait(40_000);
    expect(sent).toHaveLength(1);

    health = healthy;
    await wait(3_000);
    await wait();
    expect(sent).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Welcome Example Admin" })).toBeVisible();
  });

  it("explains a sign-in that is only slow, without sending it again", async () => {
    let answer: (response: Response) => void = () => {};
    posts = [() => new Promise((resolve) => (answer = resolve))];
    open("/login");
    await signIn();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await wait(5_000);
    expect(screen.getByRole("status")).toHaveTextContent(CONNECTING);

    answer(await signedIn());
    await wait();
    await wait();
    expect(sent).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Welcome Example Admin" })).toBeVisible();
  });

  it("stops after one failed retry and offers Try again", async () => {
    open("/login");
    await signIn();
    await wait();
    await wait(5 * 60_000);

    expect(sent).toHaveLength(2);
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expectTypedValuesKept();
    expectPasswordNotStored();

    posts = [signedIn];
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await wait();
    await wait();
    expect(sent).toHaveLength(3);
    expect(screen.getByRole("heading", { name: "Welcome Example Admin" })).toBeVisible();
  });

  it("gives up after 90 seconds without sending again if the server never wakes", async () => {
    health = dropped;
    open("/login");
    await signIn();
    await wait(80_000);
    expect(screen.getByRole("status")).toHaveTextContent(CONNECTING);
    await wait(10_000);

    expect(sent).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED);
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    const checks = healthChecks.length;
    await wait(60_000);
    expect(healthChecks).toHaveLength(checks);
  });

  it("sends nothing more after the person leaves the page", async () => {
    health = dropped;
    open("/login");
    await signIn();
    fireEvent.click(screen.getByRole("link", { name: "Forgot password?" }));
    health = healthy;
    await wait(60_000);
    expect(sent).toHaveLength(1);
  });
});

describe("signing in when the server answers", () => {
  it.each([
    ["a wrong password", wrongPassword, "Invalid email or password"],
    [
      "too many attempts",
      json(429, { detail: "Too many attempts. Please wait and try again." }),
      "Too many attempts. Please wait and try again.",
    ],
    [
      "a server error",
      json(500, { detail: "Something went wrong on our side. Reference: 7F3A2C1B" }),
      "Something went wrong on our side. Reference: 7F3A2C1B",
    ],
    [
      "a server error with no details",
      () => Promise.resolve(new Response("oops", { status: 500 })),
      "Something went wrong on our side. Please try again.",
    ],
  ])("never repeats %s", async (_name, reply, message) => {
    posts = [reply];
    open("/login");
    await signIn();
    await wait(2 * 60_000);

    expect(sent).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expectTypedValuesKept();
  });

  it("does not repeat an answer that was cut off", async () => {
    posts = [
      () => {
        const response = new Response("{}", { status: 200 });
        vi.spyOn(response, "text").mockRejectedValue(new TypeError("network error"));
        return Promise.resolve(response);
      },
    ];
    open("/login");
    await signIn();
    await wait(2 * 60_000);
    expect(sent).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED);
  });

  it("shows a wrong password found on the retry, and stops there", async () => {
    posts = [dropped, wrongPassword];
    open("/login");
    await signIn();
    await wait(2 * 60_000);
    expect(sent).toHaveLength(2);
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid email or password");
  });
});

describe("password reset pages", () => {
  it("uses the plain wording on Forgot password and never sends a second email by itself", async () => {
    open("/forgot-password");
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "a@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    await wait(2 * 60_000);

    expect(sent).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED);
    expect(screen.getByLabelText("Work email")).toHaveValue("a@example.com");

    setOnline(false);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await wait();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "You're offline. Check your internet connection and try again.",
    );
  });

  it("explains a used link when the first reset may have been saved", async () => {
    posts = [dropped, json(404, { detail: "Reset link is invalid or expired" })];
    open("/reset-password/example-token");
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: PASSWORD } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
    await wait(2 * 60_000);
    expect(sent).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await wait();
    expect(sent).toHaveLength(2);
    expect(screen.getByRole("alert")).toHaveTextContent(/new password may already be saved/);
    expectPasswordNotStored();
  });
});
