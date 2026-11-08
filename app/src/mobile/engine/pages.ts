/** Page tools: merge, split, remove, extract, rotate, image → PDF (mobile engine, D-047). */
import { degrees, PDFDocument, type PDFImage } from "@cantoo/pdf-lib";
import { parseRanges } from "@/lib/pageRanges";
import {
  blobOf,
  bundle,
  extensionOf,
  type InFile,
  loadPdf,
  type OutFile,
  PDF_MIME,
  pageIndices,
  plural,
  type Progress,
  savePdf,
  stem,
  ToolError,
  type ToolResult,
} from "./core";

export const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif", "bmp"] as const;
const POINTS_PER_MM = 72 / 25.4;
const PAGE_SIZES = { a4: [210 * POINTS_PER_MM, 297 * POINTS_PER_MM], letter: [612, 792] } as const;
const MARGINS = { none: 0, small: 18, large: 36 } as const;

function isImage(name: string): boolean {
  return (IMAGE_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}

/** JPEG and PNG are embedded as they are; other formats are converted to PNG first. */
async function embedImage(doc: PDFDocument, file: InFile): Promise<PDFImage> {
  const ext = extensionOf(file.name);
  try {
    if (ext === "jpg" || ext === "jpeg") return await doc.embedJpg(file.bytes);
    if (ext === "png") return await doc.embedPng(file.bytes);
    return await doc.embedPng(await toPng(file));
  } catch (err) {
    if (err instanceof ToolError) throw err;
    throw new ToolError("damaged", `${file.name} is not a picture PDFForge can read`, file.name);
  }
}

async function toPng(file: InFile): Promise<Uint8Array> {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas === "undefined") {
    throw new ToolError("invalid", `${file.name}: only JPG and PNG are supported here`, file.name);
  }
  const bitmap = await createImageBitmap(blobOf(file.bytes));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}

function pdfOut(name: string, bytes: Uint8Array): OutFile {
  return { name, bytes, mime: PDF_MIME };
}

// ── merge ──────────────────────────────────────────────────────────────────────────────────

export async function merge(files: InFile[], _o: unknown, progress: Progress): Promise<ToolResult> {
  if (files.length < 2) throw new ToolError("invalid", "Add at least 2 files");
  const out = await PDFDocument.create();
  for (const [n, file] of files.entries()) {
    progress((n / files.length) * 90);
    if (isImage(file.name)) {
      const image = await embedImage(out, file);
      out.addPage([image.width, image.height]).drawImage(image, {
        x: 0,
        y: 0,
        width: image.width,
        height: image.height,
      });
    } else {
      const src = await loadPdf(file);
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach((p) => out.addPage(p));
    }
  }
  const first = files[0]?.name ?? "merged";
  return {
    files: [pdfOut(`${stem(first)}_merge.pdf`, await savePdf(out))],
    summary: `${plural(files.length, "file")} merged into ${plural(out.getPageCount(), "page")}`,
  };
}

// ── split ──────────────────────────────────────────────────────────────────────────────────

export interface SplitOptions {
  mode: "ranges" | "fixed" | "single";
  ranges: string;
  every: number;
}

export async function split(files: InFile[], o: SplitOptions): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  const src = await loadPdf(file);
  const count = src.getPageCount();
  let groups: number[][];
  if (o.mode === "ranges") {
    const parsed = parseRanges(o.ranges, count);
    if (!parsed.ok) throw new ToolError("invalid", parsed.error);
    groups = parsed.ranges.map((r) =>
      Array.from({ length: r.last - r.first + 1 }, (_, i) => r.first - 1 + i),
    );
  } else {
    const size = o.mode === "single" ? 1 : Math.max(1, Math.floor(o.every));
    groups = [];
    for (let i = 0; i < count; i += size) {
      groups.push(Array.from({ length: Math.min(size, count - i) }, (_, k) => i + k));
    }
  }
  const outputs: OutFile[] = [];
  for (const [n, group] of groups.entries()) {
    const part = await PDFDocument.create();
    (await part.copyPages(src, group)).forEach((p) => part.addPage(p));
    outputs.push(pdfOut(`${stem(file.name)}_part${n + 1}.pdf`, await savePdf(part)));
  }
  return {
    files: bundle(outputs, `${stem(file.name)}_split.zip`),
    summary: `${plural(outputs.length, "file")} made from ${plural(count, "page")}`,
  };
}

// ── remove / extract ──────────────────────────────────────────────────────────────────────

export async function removePages(files: InFile[], o: { pages: string }): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  const doc = await loadPdf(file);
  const remove = new Set(pageIndices(o.pages, doc.getPageCount(), false));
  if (remove.size >= doc.getPageCount()) {
    throw new ToolError("invalid", "You can't remove every page — keep at least one.");
  }
  [...remove].sort((a, b) => b - a).forEach((i) => doc.removePage(i));
  return {
    files: [pdfOut(`${stem(file.name)}_remove.pdf`, await savePdf(doc))],
    summary: `${plural(remove.size, "page")} removed, ${plural(doc.getPageCount(), "page")} left`,
  };
}

export async function extractPages(
  files: InFile[],
  o: { pages: string; mode: "single" | "separate" },
): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  const src = await loadPdf(file);
  const pick = pageIndices(o.pages, src.getPageCount(), false);
  const groups = o.mode === "separate" ? pick.map((i) => [i]) : [pick];
  const outputs: OutFile[] = [];
  for (const group of groups) {
    const doc = await PDFDocument.create();
    (await doc.copyPages(src, group)).forEach((p) => doc.addPage(p));
    const suffix = o.mode === "separate" ? `_page${(group[0] ?? 0) + 1}` : "_extract";
    outputs.push(pdfOut(`${stem(file.name)}${suffix}.pdf`, await savePdf(doc)));
  }
  return {
    files: bundle(outputs, `${stem(file.name)}_extract.zip`),
    summary: `${plural(pick.length, "page")} extracted`,
  };
}

// ── rotate ─────────────────────────────────────────────────────────────────────────────────

export async function rotate(
  files: InFile[],
  o: { angle: number; pages: string },
): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  const doc = await loadPdf(file);
  const pick = pageIndices(o.pages, doc.getPageCount());
  for (const i of pick) {
    const page = doc.getPage(i);
    page.setRotation(degrees((page.getRotation().angle + o.angle + 360) % 360));
  }
  return {
    files: [pdfOut(`${stem(file.name)}_rotate.pdf`, await savePdf(doc))],
    summary: `${plural(pick.length, "page")} rotated by ${o.angle}°`,
  };
}

// ── image → PDF ────────────────────────────────────────────────────────────────────────────

export interface ImagesOptions {
  page_size: "fit" | "a4" | "letter";
  orientation: "auto" | "portrait" | "landscape";
  margin: "none" | "small" | "large";
}

export async function imageToPdf(
  files: InFile[],
  o: ImagesOptions,
  progress: Progress,
): Promise<ToolResult> {
  if (files.length === 0) throw new ToolError("invalid", "Add at least one picture");
  const doc = await PDFDocument.create();
  const margin = MARGINS[o.margin];
  for (const [n, file] of files.entries()) {
    progress((n / files.length) * 90);
    const image = await embedImage(doc, file);
    if (o.page_size === "fit") {
      const page = doc.addPage([image.width + 2 * margin, image.height + 2 * margin]);
      page.drawImage(image, { x: margin, y: margin, width: image.width, height: image.height });
      continue;
    }
    let [w, h] = PAGE_SIZES[o.page_size];
    const landscape =
      o.orientation === "landscape" || (o.orientation === "auto" && image.width > image.height);
    if (landscape) [w, h] = [h, w];
    const page = doc.addPage([w, h]);
    const scale = Math.min((w - 2 * margin) / image.width, (h - 2 * margin) / image.height, 1);
    const dw = image.width * scale;
    const dh = image.height * scale;
    page.drawImage(image, { x: (w - dw) / 2, y: (h - dh) / 2, width: dw, height: dh });
  }
  const first = files[0]?.name ?? "images";
  return {
    files: [pdfOut(`${stem(first)}_images.pdf`, await savePdf(doc))],
    summary: `${plural(files.length, "picture")} → ${plural(doc.getPageCount(), "page")}`,
  };
}
