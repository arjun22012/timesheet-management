import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

import type { PageSize, PreviewContent } from "./prepare";
import type { SheetTable } from "./table";

const PAGE_GAP = 12;
const ZOOM_STEP = 1.25;
const ROWS_PER_STEP = 500;

/** The scrolling part of each viewer. The pop-up moves the keyboard here once a file is ready. */
const SCROLLER = { "data-preview-scroller": "", tabIndex: 0 } as const;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function useBoxSize(ref: RefObject<HTMLElement | null>): PageSize {
  const [size, setSize] = useState<PageSize>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // offsetWidth keeps scrollbars out of it, so a scrollbar appearing can't change the fit.
    const measure = () => setSize({ width: element.offsetWidth, height: element.offsetHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

function ZoomControls({
  scale,
  limits,
  fit,
  fitLabel,
  onChange,
  children,
}: {
  scale: number;
  limits: readonly [number, number];
  fit: boolean;
  fitLabel: string;
  onChange: (zoom: number | "fit") => void;
  children?: ReactNode;
}) {
  const [low, high] = limits;
  return (
    <div className="doc-preview-tools" role="toolbar" aria-label="Preview controls">
      {children}
      <div className="doc-preview-tool-group">
        <button
          type="button"
          className="ghost-ink"
          aria-label="Zoom out"
          disabled={scale <= low}
          onClick={() => onChange(clamp(scale / ZOOM_STEP, low, high))}
        >
          −
        </button>
        <output aria-label="Zoom level">{Math.round(scale * 100)}%</output>
        <button
          type="button"
          className="ghost-ink"
          aria-label="Zoom in"
          disabled={scale >= high}
          onClick={() => onChange(clamp(scale * ZOOM_STEP, low, high))}
        >
          +
        </button>
        <button type="button" className="ghost-ink" aria-pressed={fit} onClick={() => onChange("fit")}>
          {fitLabel}
        </button>
      </div>
    </div>
  );
}

function PdfPage({
  pdf,
  pageNumber,
  pageCount,
  scale,
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  pageCount: number;
  scale: number;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancel = () => {};
    let closed = false;
    void import("./pdf").then(({ drawPage }) => {
      if (closed) return;
      const drawing = drawPage(pdf, pageNumber, scale);
      cancel = drawing.cancel;
      drawing.promise.then(
        (canvas) => {
          if (canvas && !closed) hostRef.current?.replaceChildren(canvas);
        },
        () => {
          if (!closed) setFailed(true);
        },
      );
    });
    return () => {
      closed = true;
      cancel();
    };
  }, [pdf, pageNumber, scale]);

  if (failed) return <p className="doc-preview-page-error">This page couldn't be shown.</p>;
  return (
    <div
      ref={hostRef}
      className="doc-preview-canvas"
      role="img"
      aria-label={`Page ${pageNumber} of ${pageCount}`}
    />
  );
}

const PDF_LIMITS = [0.25, 4] as const;

function PdfView({ pdf, pages }: { pdf: PDFDocumentProxy; pages: PageSize[] }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const box = useBoxSize(scrollerRef);
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [scrollTop, setScrollTop] = useState(0);

  const widest = useMemo(() => Math.max(...pages.map((page) => page.width)), [pages]);
  const fitScale = box.width ? (box.width - PAGE_GAP * 2 - 16) / widest : 1;
  const scale = zoom === "fit" ? clamp(fitScale, 0.1, PDF_LIMITS[1]) : zoom;

  const tops = useMemo(() => {
    const starts: number[] = [];
    let next = PAGE_GAP;
    for (const page of pages) {
      starts.push(next);
      next += page.height * scale + PAGE_GAP;
    }
    return starts;
  }, [pages, scale]);

  const pageAt = (y: number) => {
    let index = tops.findIndex((top) => top > y);
    if (index < 0) index = tops.length;
    return Math.max(0, index - 1);
  };
  const current = pageAt(scrollTop + box.height / 2);
  const first = Math.max(0, pageAt(scrollTop) - 1);
  const last = Math.min(pages.length - 1, pageAt(scrollTop + box.height) + 1);

  // Keeps the same spot of the same page in view when the zoom or the window changes.
  const anchor = useRef({ page: 0, along: 0 });
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const { page, along } = anchor.current;
    scroller.scrollTop = page === 0 && along <= 0 ? 0 : tops[page] + along * pages[page].height * scale;
    scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
  }, [tops, pages, scale]);

  const onScroll = () => {
    const top = scrollerRef.current?.scrollTop ?? 0;
    const page = pageAt(top);
    anchor.current = { page, along: (top - tops[page]) / (pages[page].height * scale) };
    setScrollTop(top);
  };
  const goTo = (index: number) => {
    scrollerRef.current?.scrollTo({ top: tops[index] - PAGE_GAP });
  };

  return (
    <>
      <ZoomControls
        scale={scale}
        limits={PDF_LIMITS}
        fit={zoom === "fit"}
        fitLabel="Fit width"
        onChange={setZoom}
      >
        <div className="doc-preview-tool-group">
          <button
            type="button"
            className="ghost-ink"
            aria-label="Previous page"
            disabled={current === 0}
            onClick={() => goTo(current - 1)}
          >
            ‹
          </button>
          <output aria-label="Page number">
            Page {current + 1} of {pages.length}
          </output>
          <button
            type="button"
            className="ghost-ink"
            aria-label="Next page"
            disabled={current === pages.length - 1}
            onClick={() => goTo(current + 1)}
          >
            ›
          </button>
        </div>
      </ZoomControls>
      <div
        ref={scrollerRef}
        className="doc-preview-scroller is-dark"
        role="region"
        aria-label="PDF pages"
        onScroll={onScroll}
        {...SCROLLER}
      >
        <div className="doc-preview-pages" style={{ gap: PAGE_GAP, padding: `${PAGE_GAP}px 0` }}>
          {pages.map((page, index) => (
            <div
              key={index}
              className="doc-preview-page"
              style={{ width: page.width * scale, height: page.height * scale }}
            >
              {index >= first && index <= last && (
                <PdfPage pdf={pdf} pageNumber={index + 1} pageCount={pages.length} scale={scale} />
              )}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function ImageView({ url, alt, onFail }: { url: string; alt: string; onFail: () => void }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const box = useBoxSize(scrollerRef);
  const [natural, setNatural] = useState<PageSize | null>(null);
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const center = useRef({ x: 0.5, y: 0.5 });

  const fitScale =
    natural && box.width && box.height
      ? Math.min((box.width - 24) / natural.width, (box.height - 24) / natural.height, 1)
      : 1;
  const scale = zoom === "fit" ? fitScale : zoom;
  const limits = [Math.min(fitScale, 0.1), Math.max(4, fitScale)] as const;

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const { x, y } = center.current;
    scroller.scrollLeft = x * scroller.scrollWidth - scroller.clientWidth / 2;
    scroller.scrollTop = y * scroller.scrollHeight - scroller.clientHeight / 2;
  }, [scale, box]);

  const onScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    center.current = {
      x: (scroller.scrollLeft + scroller.clientWidth / 2) / scroller.scrollWidth,
      y: (scroller.scrollTop + scroller.clientHeight / 2) / scroller.scrollHeight,
    };
  };

  // Touch screens already pan by scrolling, so this is only for a mouse.
  const onPointerDown = (event: PointerEvent<HTMLImageElement>) => {
    const scroller = scrollerRef.current;
    if (event.pointerType !== "mouse" || event.button !== 0 || !scroller) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      left: scroller.scrollLeft,
      top: scroller.scrollTop,
    };
  };
  const onPointerMove = (event: PointerEvent<HTMLImageElement>) => {
    const start = drag.current;
    const scroller = scrollerRef.current;
    if (!start || !scroller) return;
    scroller.scrollLeft = start.left - (event.clientX - start.x);
    scroller.scrollTop = start.top - (event.clientY - start.y);
  };
  const stopDrag = () => {
    drag.current = null;
  };

  return (
    <>
      <ZoomControls
        scale={scale}
        limits={limits}
        fit={zoom === "fit"}
        fitLabel="Fit"
        onChange={setZoom}
      />
      <div
        ref={scrollerRef}
        className="doc-preview-scroller is-dark"
        role="region"
        aria-label="Image"
        onScroll={onScroll}
        {...SCROLLER}
      >
        <div className="doc-preview-image-frame">
          <img
            src={url}
            alt={alt}
            draggable={false}
            className={scale > fitScale ? "is-zoomed" : undefined}
            style={
              natural
                ? { width: natural.width * scale, height: natural.height * scale }
                : { visibility: "hidden" }
            }
            onLoad={(event) =>
              setNatural({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }
            onError={onFail}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={stopDrag}
            onPointerCancel={stopDrag}
          />
        </div>
      </div>
    </>
  );
}

function WordView({ content }: { content: DocumentFragment }) {
  const pageRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    pageRef.current?.replaceChildren(content.cloneNode(true));
  }, [content]);
  return (
    <div className="doc-preview-scroller" role="region" aria-label="Document text" {...SCROLLER}>
      <div ref={pageRef} className="doc-preview-word" />
    </div>
  );
}

/** Excel's own column names: A to Z, then AA, AB and so on. */
function columnName(index: number): string {
  const rest = Math.floor(index / 26);
  return (rest ? columnName(rest - 1) : "") + String.fromCharCode(65 + (index % 26));
}

function SheetGrid({ sheet }: { sheet: SheetTable }) {
  const [shown, setShown] = useState(ROWS_PER_STEP);
  const width = sheet.rows.reduce((widest, row) => Math.max(widest, row.length), 0);
  if (width === 0) return <p className="doc-preview-message">This sheet is empty.</p>;
  const columns = Array.from({ length: width }, (_, index) => index);
  return (
    <>
      <table className="doc-preview-grid">
        <thead>
          <tr>
            <th aria-label="Row" />
            {columns.map((column) => (
              <th key={column} scope="col">
                {columnName(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.slice(0, shown).map((row, index) => (
            <tr key={index}>
              <th scope="row">{index + 1}</th>
              {columns.map((column) => (
                <td key={column}>{row[column] ?? ""}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {sheet.rows.length > shown ? (
        <p className="doc-preview-more">
          Showing {shown.toLocaleString("en-US")} rows.{" "}
          <button
            type="button"
            className="ghost-ink"
            onClick={() => setShown((count) => count + ROWS_PER_STEP)}
          >
            Show more rows
          </button>
        </p>
      ) : (
        sheet.cut && (
          <p className="doc-preview-more">
            This sheet is longer or wider than the preview. Download it to see everything.
          </p>
        )
      )}
    </>
  );
}

function TableView({ sheets }: { sheets: SheetTable[] }) {
  const [active, setActive] = useState(0);
  const tabsRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (active + step + sheets.length) % sheets.length;
    setActive(next);
    tabsRef.current?.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
  };

  return (
    <>
      {sheets.length > 1 && (
        <div
          ref={tabsRef}
          className="doc-preview-tabs"
          role="tablist"
          aria-label="Sheets"
          onKeyDown={onKeyDown}
        >
          {sheets.map((sheet, index) => (
            <button
              key={index}
              type="button"
              role="tab"
              className="ghost-ink"
              aria-selected={index === active}
              tabIndex={index === active ? 0 : -1}
              onClick={() => setActive(index)}
            >
              {sheet.name}
            </button>
          ))}
        </div>
      )}
      <div
        className="doc-preview-scroller"
        role={sheets.length > 1 ? "tabpanel" : "region"}
        aria-label={sheets[active].name}
        {...SCROLLER}
      >
        <SheetGrid key={active} sheet={sheets[active]} />
      </div>
    </>
  );
}

export function PreviewViewer({
  content,
  alt,
  onFail,
}: {
  content: PreviewContent;
  alt: string;
  /** The browser accepted the file type but couldn't show this file. */
  onFail: (message?: string) => void;
}) {
  switch (content.kind) {
    case "pdf":
      return <PdfView pdf={content.pdf} pages={content.pages} />;
    case "image":
      return <ImageView url={content.url} alt={alt} onFail={() => onFail()} />;
    case "word":
      return <WordView content={content.content} />;
    case "table":
      return <TableView sheets={content.sheets} />;
    case "text":
      return (
        <div className="doc-preview-scroller" role="region" aria-label="Text" {...SCROLLER}>
          <pre className="doc-preview-text">{content.text}</pre>
          {content.cut && (
            <p className="doc-preview-more">
              This file is longer than the preview. Download it to see everything.
            </p>
          )}
        </div>
      );
    case "audio":
    case "video": {
      const Player = content.kind;
      return (
        <div className={`doc-preview-player${content.kind === "video" ? " is-dark" : ""}`}>
          <Player
            controls
            preload="metadata"
            src={content.url}
            aria-label={alt}
            {...SCROLLER}
            onError={() =>
              onFail("This browser can't play the file. It may be damaged. Try downloading it.")
            }
          />
        </div>
      );
    }
    case "none":
      return <p className="doc-preview-message">{content.message}</p>;
  }
}
