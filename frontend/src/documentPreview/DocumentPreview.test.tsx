import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProfileVault } from "../ProfileVault";

const api = vi.hoisted(() => ({
  listVaultDocuments: vi.fn(),
  fetchVaultDocumentBlob: vi.fn(),
  downloadVaultDocument: vi.fn(),
}));
vi.mock("../api", async () => ({
  ...(await vi.importActual<typeof import("../api")>("../api")),
  ...api,
}));

const pdfFile = vi.hoisted(() => ({ release: vi.fn() }));
vi.mock("./pdf", () => ({
  CSS_UNITS: 1,
  openPdf: async () => ({
    pdf: {
      numPages: 3,
      getPage: async () => ({ getViewport: () => ({ width: 600, height: 800 }) }),
    },
    release: pdfFile.release,
  }),
  drawPage: () => ({ promise: Promise.resolve(document.createElement("canvas")), cancel: vi.fn() }),
}));
vi.mock("./drawThumbnail", () => ({ drawThumbnail: vi.fn().mockResolvedValue(undefined) }));

/** Stands in for the Word and Excel readers, which jsdom can't start. */
class FakeWorker {
  static reply: unknown;
  static running = 0;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor() {
    FakeWorker.running += 1;
  }
  postMessage() {
    if (FakeWorker.reply) queueMicrotask(() => this.onmessage?.({ data: FakeWorker.reply }));
  }
  terminate() {
    FakeWorker.running -= 1;
  }
}

const WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function showVault(filename: string, mime: string, content: string | Uint8Array<ArrayBuffer>, platform = false) {
  api.listVaultDocuments.mockResolvedValue([
    {
      id: "doc-1",
      membership_id: "member-1",
      document_type: "Visa copy",
      original_filename: filename,
      detected_mime: mime,
      byte_size: 10,
      expiry_date: "2030-01-31",
      uploaded_at: "2026-12-30T02:30:00Z",
      uploaded_by: "admin",
      uploaded_by_name: "Test Admin",
      restricted: false,
    },
  ]);
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  // jsdom's Blob can't hand back its bytes.
  const blob = Object.assign(new Blob([bytes]), { arrayBuffer: async () => bytes.slice().buffer });
  api.fetchVaultDocumentBlob.mockResolvedValue({ blob, mime, filename: "document" });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProfileVault
        membershipId="member-1"
        platform={platform}
        canUpload={false}
        uploadedByName=""
        ready
        addOpen={false}
        onAddOpenChange={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

const pressEsc = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

async function openPreview() {
  const button = await screen.findByRole("button", { name: /^Preview Visa copy: / });
  button.focus();
  fireEvent.click(button);
  return { button, dialog: await screen.findByRole("dialog") };
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  pdfFile.release.mockReset();
  FakeWorker.reply = undefined;
  FakeWorker.running = 0;
  vi.stubGlobal("Worker", FakeWorker);
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
});

describe("document preview pop-up", () => {
  it("shows the document's details and returns the keyboard on Esc", async () => {
    showVault("notes.txt", "text/plain", "Sample notes");
    const { button, dialog } = await openPreview();
    expect(await within(dialog).findByText("Sample notes")).toBeVisible();
    for (const detail of ["Visa copy", "notes.txt", "12/29/2026", "01/31/2030"]) {
      expect(within(dialog).getByText(detail)).toBeVisible();
    }
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
    pressEsc();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("closes with the Close button", async () => {
    showVault("notes.txt", "text/plain", "Sample notes");
    const { button, dialog } = await openPreview();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("shows every PDF page with page, zoom and fit controls, and frees the file", async () => {
    showVault("visa.pdf", "application/pdf", "%PDF-1.7");
    const { dialog } = await openPreview();
    expect(await within(dialog).findByText("Page 1 of 3")).toBeVisible();
    expect(dialog.querySelectorAll(".doc-preview-page")).toHaveLength(3);
    const fit = within(dialog).getByRole("button", { name: "Fit width" });
    expect(fit).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Zoom in" }));
    expect(within(dialog).getByText("125%")).toBeVisible();
    expect(fit).toHaveAttribute("aria-pressed", "false");
    pressEsc();
    expect(pdfFile.release).toHaveBeenCalledOnce();
  });

  it("labels an image by its content and releases its link on close", async () => {
    showVault("visa.pdf", "image/png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    const { dialog } = await openPreview();
    const image = await within(dialog).findByAltText("Visa copy: visa.pdf");
    expect(image).toHaveAttribute("src", "blob:test");
    expect(vi.mocked(URL.createObjectURL).mock.calls[0][0]).toHaveProperty("type", "image/png");
    expect(
      within(dialog).getByText("The file name ends in .pdf, but this is a PNG image."),
    ).toBeVisible();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    pressEsc();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test");
  });

  it("keeps the keyboard inside when the browser can't show an image", async () => {
    showVault("id.jpg", "image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0]));
    const { dialog } = await openPreview();
    fireEvent.error(await within(dialog).findByAltText("Visa copy: id.jpg"));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/may be damaged/);
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it("shows Word text without its scripts and stops the reader", async () => {
    FakeWorker.reply = { ok: true, value: "<h1>Agreement</h1><script>window.x = 1</script>" };
    // The smallest zip listing that names a Word document.
    showVault("letter.docx", WORD_MIME, wordBytes());
    const { dialog } = await openPreview();
    expect(await within(dialog).findByRole("heading", { name: "Agreement" })).toBeVisible();
    expect(dialog.querySelector("script")).toBeNull();
    expect(FakeWorker.running).toBe(0);
  });

  it("stops the reader when closed while a file is still opening", async () => {
    showVault("letter.docx", WORD_MIME, wordBytes());
    const { dialog } = await openPreview();
    expect(within(dialog).getByRole("status")).toHaveTextContent("Opening document");
    await waitFor(() => expect(FakeWorker.running).toBe(1));
    pressEsc();
    await waitFor(() => expect(FakeWorker.running).toBe(0));
  });

  it("shows a CSV as a table", async () => {
    showVault("people.csv", "text/csv", "Name,City\nSample,Dallas");
    const { dialog } = await openPreview();
    expect(await within(dialog).findByRole("cell", { name: "Dallas" })).toBeVisible();
    expect(within(dialog).queryByRole("tab")).not.toBeInTheDocument();
  });

  it("offers a download for a type it can't show, using the real file name", async () => {
    showVault("old.doc", "application/msword", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), true);
    const { dialog } = await openPreview();
    expect(await within(dialog).findByText(/older Word file \(\.doc\)/)).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Download" }));
    await waitFor(() =>
      expect(api.downloadVaultDocument).toHaveBeenCalledWith("member-1", "doc-1", true, "old.doc"),
    );
  });

  it("explains a failure and opens the file on Try again", async () => {
    showVault("notes.txt", "text/plain", "Sample notes");
    api.fetchVaultDocumentBlob.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { dialog } = await openPreview();
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This file couldn't be loaded. Check your connection and try again.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findByText("Sample notes")).toBeVisible();
  });
});

describe("Preview column", () => {
  it("shows a file icon without fetching files that have no picture", async () => {
    showVault("letter.docx", WORD_MIME, wordBytes());
    const button = await screen.findByRole("button", { name: "Preview Visa copy: letter.docx" });
    expect(button).toHaveTextContent("DOCX");
    await act(async () => {});
    expect(api.fetchVaultDocumentBlob).not.toHaveBeenCalled();
    expect(document.querySelector("iframe, embed, object")).toBeNull();
  });

  it("draws a picture for a PDF through the same signed-in route", async () => {
    showVault("visa.pdf", "application/pdf", "%PDF-1.7", true);
    const button = await screen.findByRole("button", { name: "Preview Visa copy: visa.pdf" });
    await waitFor(() => expect(button.querySelector("canvas")).toBeVisible());
    expect(api.fetchVaultDocumentBlob).toHaveBeenCalledWith("member-1", "doc-1", true, true);
  });
});

function wordBytes(): Uint8Array<ArrayBuffer> {
  const names = ["[Content_Types].xml", "word/document.xml"].map((name) => new TextEncoder().encode(name));
  const entries = names.map((name) => {
    const entry = new Uint8Array(46 + name.length);
    const view = new DataView(entry.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(28, name.length, true);
    entry.set(name, 46);
    return entry;
  });
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(10, names.length, true);
  view.setUint32(16, 4, true);
  return new Uint8Array([0x50, 0x4b, 3, 4, ...entries.flatMap((entry) => [...entry]), ...end]);
}
