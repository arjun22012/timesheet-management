export type WorkerReply<T> = { ok: true; value: T } | { ok: false };

/** Runs inside a worker: reads the one file it is sent and posts the result. */
export function answer<T>(read: (buffer: ArrayBuffer) => Promise<T>): void {
  self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
    let reply: WorkerReply<T>;
    try {
      reply = { ok: true, value: await read(event.data) };
    } catch {
      reply = { ok: false };
    }
    self.postMessage(reply);
  };
}
