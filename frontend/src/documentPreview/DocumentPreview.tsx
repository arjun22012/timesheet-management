import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { downloadVaultDocument, fetchVaultDocumentBlob, type VaultDocument } from "../api";
import { FeatureDialog } from "../FeatureWorkspace";
import { formatIsoDateUsa, formatTimestampDateUsa } from "../format";
import "./documentPreview.css";
import { DAMAGED, PreviewProblem } from "./detect";
import type { PreparedPreview } from "./prepare";

type Viewers = typeof import("./viewers") & typeof import("./prepare");

type PreviewState =
  | { step: "loading" }
  | { step: "ready"; preview: PreparedPreview; Viewer: Viewers["PreviewViewer"] }
  | { step: "error"; message: string };

/** The API's own messages are worth showing; a dropped connection only gives a TypeError. */
const messageOf = (cause: unknown, problem: string) =>
  cause instanceof Error && !(cause instanceof TypeError) && cause.message
    ? cause.message
    : `${problem} Check your connection and try again.`;

const importViewers = async (): Promise<Viewers> => {
  try {
    const [viewers, prepare] = await Promise.all([import("./viewers"), import("./prepare")]);
    return { ...viewers, ...prepare };
  } catch {
    throw new PreviewProblem("The viewer couldn't load. Check your connection and try again.");
  }
};

async function loadPreview(
  document: VaultDocument,
  membershipId: string | null | undefined,
  platform: boolean,
  signal: AbortSignal,
): Promise<PreviewState> {
  let viewers: Viewers;
  let blob: Blob;
  try {
    [viewers, { blob }] = await Promise.all([
      importViewers(),
      fetchVaultDocumentBlob(membershipId, document.id, true, platform),
    ]);
  } catch (cause) {
    return { step: "error", message: messageOf(cause, "This file couldn't be loaded.") };
  }
  try {
    const preview = await viewers.preparePreview(blob, document.original_filename, signal);
    return { step: "ready", preview, Viewer: viewers.PreviewViewer };
  } catch (cause) {
    return { step: "error", message: cause instanceof PreviewProblem ? cause.message : DAMAGED };
  }
}

/** The pop-up for one vault document. Mount it to open; unmounting frees the file. */
export function DocumentPreview({
  document: vaultDocument,
  membershipId,
  platform,
  onClose,
}: {
  document: VaultDocument;
  membershipId?: string | null;
  platform: boolean;
  onClose: () => void;
}) {
  const [state, setState] = useState<PreviewState>({ step: "loading" });
  const [attempt, setAttempt] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closing = new AbortController();
    let release = () => {};
    void loadPreview(vaultDocument, membershipId, platform, closing.signal).then((next) => {
      if (next.step === "ready") release = next.preview.release;
      if (closing.signal.aborted) release();
      else setState(next);
    });
    return () => {
      closing.abort();
      release();
    };
    // A list refresh gives the same document a new object; only a different file reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultDocument.id, membershipId, platform, attempt]);

  // Runs in a frame so the dialog has already noted which button to return the keyboard to.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => stageRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (state.step === "ready" && stage && window.document.activeElement === stage) {
      stage.querySelector<HTMLElement>("[data-preview-scroller]")?.focus();
    }
  }, [state.step]);

  const download = useMutation({
    mutationFn: () =>
      downloadVaultDocument(membershipId, vaultDocument.id, platform, vaultDocument.original_filename),
  });

  const tryAgain = () => {
    stageRef.current?.focus();
    setState({ step: "loading" });
    setAttempt((count) => count + 1);
  };
  const note = state.step === "ready" ? state.preview.note : null;

  return (
    <FeatureDialog
      open
      title={vaultDocument.document_type}
      onClose={onClose}
      extraWide
      panelClassName="doc-preview-dialog"
    >
      <div className="doc-preview-details">
        <dl>
          <div className="is-name">
            <dt>File name</dt>
            <dd>{vaultDocument.original_filename}</dd>
          </div>
          <div>
            <dt>Date uploaded</dt>
            <dd>{formatTimestampDateUsa(vaultDocument.uploaded_at)}</dd>
          </div>
          <div>
            <dt>Expiry date</dt>
            <dd>{vaultDocument.expiry_date ? formatIsoDateUsa(vaultDocument.expiry_date) : "None"}</dd>
          </div>
        </dl>
        <button type="button" disabled={download.isPending} onClick={() => download.mutate()}>
          {download.isPending ? "Downloading…" : "Download"}
        </button>
      </div>
      {download.error && (
        <p className="error doc-preview-note" role="alert">
          {messageOf(download.error, "The download failed.")}
        </p>
      )}
      {note && (
        <p className="doc-preview-note" role="status">
          {note}
        </p>
      )}
      <div ref={stageRef} className="doc-preview-stage" tabIndex={-1}>
        {state.step === "loading" && (
          <p className="doc-preview-message" role="status">
            Opening document…
          </p>
        )}
        {state.step === "error" && (
          <div className="doc-preview-message">
            <p className="error" role="alert">
              {state.message}
            </p>
            <button type="button" className="ghost-ink" onClick={tryAgain}>
              Try again
            </button>
          </div>
        )}
        {state.step === "ready" && (
          <state.Viewer
            content={state.preview.content}
            alt={`${vaultDocument.document_type}: ${vaultDocument.original_filename}`}
            onFail={(message = DAMAGED) => {
              // The viewer is about to go, and the keyboard must stay in the pop-up.
              stageRef.current?.focus();
              setState({ step: "error", message });
            }}
          />
        )}
      </div>
    </FeatureDialog>
  );
}
