import { useCallback, useEffect, useRef, useState } from "react";

import { checkHealth, ConnectionError } from "./api";

export type ConnectionState = "offline" | "connecting";

export const CONNECTION_NOTE: Record<ConnectionState, string> = {
  offline: "You're offline. Check your internet connection. We'll continue when it's back.",
  connecting: "Connecting to GFT Connect. This can take up to a minute.",
};

const WAIT_LIMIT_MS = 90_000;
const CHECK_EVERY_MS = 3_000;
/** A sleeping server can hold a request open, so give up on one check and ask again. */
const CHECK_TIMEOUT_MS = 10_000;
const SLOW_REQUEST_MS = 5_000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = window.setTimeout(done, ms);
    window.addEventListener("online", done);
    signal.addEventListener("abort", done);
  });
}

async function healthyWithin(ms: number, signal: AbortSignal): Promise<boolean> {
  const check = new AbortController();
  const stop = () => check.abort();
  const timer = window.setTimeout(stop, ms);
  signal.addEventListener("abort", stop);
  try {
    return await checkHealth(check.signal);
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

/** Time spent offline doesn't count toward the limit. */
async function waitForServer(
  signal: AbortSignal,
  onState: (state: ConnectionState) => void,
): Promise<boolean> {
  let deadline = Date.now() + WAIT_LIMIT_MS;
  while (!signal.aborted) {
    if (navigator.onLine === false) {
      onState("offline");
      await pause(CHECK_EVERY_MS, signal);
      deadline = Date.now() + WAIT_LIMIT_MS;
      continue;
    }
    onState("connecting");
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    if (await healthyWithin(Math.min(CHECK_TIMEOUT_MS, remaining), signal)) return !signal.aborted;
    await pause(Math.min(CHECK_EVERY_MS, Math.max(0, deadline - Date.now())), signal);
  }
  return false;
}

/**
 * Sends once and, only if the server never answered, waits for it and sends once more.
 * Use it only for requests that are safe to repeat.
 */
async function sendWithOneRetry<T>(
  send: () => Promise<T>,
  signal: AbortSignal,
  onState: (state: ConnectionState) => void,
): Promise<T> {
  try {
    return await send();
  } catch (cause) {
    if (!(cause instanceof ConnectionError) || cause.answered) throw cause;
    if (!(await waitForServer(signal, onState))) throw new ConnectionError();
    return send();
  }
}

/** Wakes the server when a signed-out page opens and explains any wait on that page. */
export function useServerConnection() {
  const [state, setState] = useState<ConnectionState | null>(null);
  const current = useRef<AbortController | null>(null);

  useEffect(() => {
    void checkHealth();
    return () => current.current?.abort();
  }, []);

  const run = useCallback(
    async <T,>(send: () => Promise<T>, options: { retryOnce: boolean }): Promise<T> => {
      current.current?.abort();
      const controller = new AbortController();
      current.current = controller;
      const slow = window.setTimeout(
        () => setState((value) => value ?? "connecting"),
        SLOW_REQUEST_MS,
      );
      try {
        return options.retryOnce
          ? await sendWithOneRetry(send, controller.signal, setState)
          : await send();
      } finally {
        window.clearTimeout(slow);
        setState(null);
      }
    },
    [],
  );

  return { note: state && CONNECTION_NOTE[state], state, run };
}
