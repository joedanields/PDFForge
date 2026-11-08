import * as pdfjs from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { t } from "@/i18n";
import { viewerFile } from "./viewerStore";

/** A simple scrolling PDF viewer for results (pdf.js; pages render as they come into view). */
export function MobileViewer() {
  const file = viewerFile();
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    const task = pdfjs.getDocument({ data: file.bytes.slice(), isEvalSupported: false });
    task.promise.then(
      (d) => (cancelled ? void d.destroy() : setDoc(d)),
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [file]);

  if (!file) return <p className="text-text-muted">{t("mobile.nothingToView")}</p>;
  if (failed) return <p className="text-danger">{t("file.unreadable")}</p>;
  return (
    <div className="space-y-3">
      <h1 className="truncate text-base font-semibold">{file.name}</h1>
      <div className="space-y-3" data-testid="mobile-viewer">
        {doc &&
          Array.from({ length: doc.numPages }, (_, i) => <Page key={i} doc={doc} index={i} />)}
      </div>
    </div>
  );
}

function Page({ doc, index }: { doc: pdfjs.PDFDocumentProxy; index: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState(1.414);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let done = false;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting || done) return;
        done = true;
        void doc.getPage(index + 1).then(async (page) => {
          const base = page.getViewport({ scale: 1 });
          setRatio(base.height / base.width);
          const scale = (el.clientWidth * (window.devicePixelRatio || 1)) / base.width;
          const viewport = page.getViewport({ scale });
          el.width = Math.floor(viewport.width);
          el.height = Math.floor(viewport.height);
          const ctx = el.getContext("2d");
          if (ctx) await page.render({ canvasContext: ctx, viewport }).promise;
        });
      },
      { rootMargin: "400px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [doc, index]);

  return (
    <canvas
      ref={canvas}
      className="w-full rounded border bg-white shadow-sm"
      style={{ aspectRatio: `1 / ${ratio}` }}
      aria-label={t("grid.page", { label: index + 1 })}
    />
  );
}
