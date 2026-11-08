/**
 * Tools that need the WebView's canvas: PDF → images (pdf.js) and Compress (re-encoding the
 * PDF's JPEG pictures). Mobile engine, D-047.
 */
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PDFArray, PDFName, PDFNumber, PDFRawStream } from "@cantoo/pdf-lib";
import { unwrapJpeg, WRAPPERS } from "./filters";
import {
  blobOf,
  bundle,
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

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

async function canvasBytes(canvas: HTMLCanvasElement, type: string, quality?: number) {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw new ToolError("invalid", "The picture could not be created (out of memory?)");
  return new Uint8Array(await blob.arrayBuffer());
}

// ── PDF → images ───────────────────────────────────────────────────────────────────────────

export interface ImagesOutOptions {
  format: "jpg" | "png";
  dpi: number;
  pages: string;
}

export async function pdfToImages(
  files: InFile[],
  o: ImagesOutOptions,
  progress: Progress,
): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  let doc: pdfjs.PDFDocumentProxy;
  try {
    doc = await pdfjs.getDocument({
      data: file.bytes.slice(),
      password: file.password,
      isEvalSupported: false,
    }).promise;
  } catch (err) {
    const name = (err as { name?: string }).name;
    if (name === "PasswordException") {
      throw new ToolError(
        file.password ? "wrong-password" : "password",
        `${file.name} is password protected`,
        file.name,
      );
    }
    throw new ToolError("damaged", `${file.name} is damaged and could not be read`, file.name);
  }
  try {
    const pick = pageIndices(o.pages, doc.numPages);
    const scale = o.dpi / 72;
    const type = o.format === "png" ? "image/png" : "image/jpeg";
    const outputs: OutFile[] = [];
    for (const [n, index] of pick.entries()) {
      progress((n / pick.length) * 95);
      const page = await doc.getPage(index + 1);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new ToolError("invalid", "The phone could not draw the page");
      ctx.fillStyle = "#ffffff"; // JPEG has no transparency
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      outputs.push({
        name: `${stem(file.name)}_page${index + 1}.${o.format}`,
        bytes: await canvasBytes(canvas, type, 0.9),
        mime: type,
      });
      canvas.width = 0; // free the memory right away (phones are tight)
      page.cleanup();
    }
    return {
      files: bundle(outputs, `${stem(file.name)}_images.zip`),
      summary: `${plural(outputs.length, "page")} exported as ${o.format.toUpperCase()}`,
    };
  } finally {
    void doc.destroy();
  }
}

// ── compress ───────────────────────────────────────────────────────────────────────────────

export const COMPRESS_LEVELS = {
  extreme: { dpi: 72, quality: 0.5 },
  recommended: { dpi: 150, quality: 0.7 },
  low: { dpi: 300, quality: 0.85 },
} as const;

/** Longest side of an A4/Letter page in inches: pictures larger than this × dpi are shrunk. */
const PAGE_INCHES = 11.7;

export async function compress(
  files: InFile[],
  o: { level: keyof typeof COMPRESS_LEVELS },
  progress: Progress,
): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  const doc = await loadPdf(file);
  const { dpi, quality } = COMPRESS_LEVELS[o.level];
  const limit = Math.round(PAGE_INCHES * dpi);
  const images = doc.context
    .enumerateIndirectObjects()
    .filter(([, obj]) => obj instanceof PDFRawStream && isPlainJpeg(obj));
  // ReportLab and others wrap JPEGs in ASCII85/Flate layers: unwrap before decoding.
  const jpegOf = (stream: PDFRawStream) => unwrapJpeg(stream.contents, jpegFilters(stream) ?? []);
  let replaced = 0;
  for (const [n, [ref, obj]] of images.entries()) {
    progress((n / Math.max(1, images.length)) * 85);
    const stream = obj as PDFRawStream;
    const jpeg = jpegOf(stream);
    if (!jpeg) continue;
    const smaller = await reencode(jpeg, limit, quality);
    if (!smaller || smaller.bytes.length >= stream.contents.length) continue;
    const dict = stream.dict.clone(doc.context);
    dict.set(PDFName.of("Width"), PDFNumber.of(smaller.width));
    dict.set(PDFName.of("Height"), PDFNumber.of(smaller.height));
    dict.set(PDFName.of("ColorSpace"), PDFName.of("DeviceRGB"));
    dict.set(PDFName.of("Length"), PDFNumber.of(smaller.bytes.length));
    dict.delete(PDFName.of("Decode"));
    dict.set(PDFName.of("Filter"), PDFName.of("DCTDecode"));
    dict.delete(PDFName.of("DecodeParms"));
    doc.context.assign(ref, PDFRawStream.of(dict, smaller.bytes));
    replaced += 1;
  }
  progress(90);
  const bytes = await savePdf(doc);
  const before = file.bytes.length;
  if (bytes.length >= before) {
    return {
      files: [],
      keptOriginal: true,
      summary: "Already well optimised: compressing would not make it smaller",
    };
  }
  const saved = Math.round((1 - bytes.length / before) * 100);
  return {
    files: [{ name: `${stem(file.name)}_compressed.pdf`, bytes, mime: PDF_MIME }],
    summary: `${saved}% smaller · ${plural(replaced, "picture")} recompressed`,
  };
}

/** An 8-bit RGB/grey JPEG picture (CMYK and exotic colour spaces are left alone). */
function isPlainJpeg(stream: PDFRawStream): boolean {
  const d = stream.dict;
  if (d.get(PDFName.of("Subtype")) !== PDFName.of("Image")) return false;
  if (!jpegFilters(stream)) return false;
  const cs = d.get(PDFName.of("ColorSpace"));
  return cs === PDFName.of("DeviceRGB") || cs === PDFName.of("DeviceGray");
}

/** The filter chain if it ends in DCTDecode with only unwrappable layers before it. */
function jpegFilters(stream: PDFRawStream): string[] | null {
  const raw = stream.dict.get(PDFName.of("Filter"));
  const names = raw instanceof PDFName ? [raw] : raw instanceof PDFArray ? raw.asArray() : [];
  const list = names.map((n) => (n instanceof PDFName ? n.decodeText() : ""));
  if (list.at(-1) !== "DCTDecode") return null;
  if (stream.dict.has(PDFName.of("DecodeParms")) && list.length > 1) return null; // predictors
  return list.slice(0, -1).every((f) => WRAPPERS.has(f)) ? list : null;
}

async function reencode(jpeg: Uint8Array, limit: number, quality: number) {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blobOf(jpeg, "image/jpeg"), {
      imageOrientation: "none",
    });
  } catch {
    return null; // a JPEG the WebView can't decode: keep it
  }
  const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const bytes = await canvasBytes(canvas, "image/jpeg", quality);
  const result = { bytes, width: canvas.width, height: canvas.height };
  canvas.width = 0;
  return result;
}
