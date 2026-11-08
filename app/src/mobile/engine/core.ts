/**
 * The mobile PDF engine (D-047): the core tools in TypeScript, running inside the app's
 * WebView with pdf-lib (cantoo fork, for encryption) and pdf.js. Nothing leaves the phone.
 *
 * Every tool takes files as bytes and returns new files as bytes; reading and saving is done by
 * the UI (src/mobile/files.ts).
 */
import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFRef,
  PDFStream,
} from "@cantoo/pdf-lib";
import { zipSync } from "fflate";
import { parsePageSet } from "@/lib/pageRanges";

export interface InFile {
  name: string;
  bytes: Uint8Array;
  /** Password to open an encrypted PDF. */
  password?: string;
}

export interface OutFile {
  name: string;
  bytes: Uint8Array;
  mime: string;
}

export interface ToolResult {
  files: OutFile[];
  /** One-line, plain-language summary (English; shown under the result). */
  summary: string;
  /** Compress: nothing to gain, the original is kept. */
  keptOriginal?: boolean;
}

export type Progress = (percent: number) => void;

export type ErrorKind = "password" | "wrong-password" | "damaged" | "invalid";

/** A problem the user can act on; `file` names the input it concerns. */
export class ToolError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    readonly file?: string,
  ) {
    super(message);
    this.name = "ToolError";
  }
}

export const PDF_MIME = "application/pdf";

export function stem(name: string): string {
  const base = name.replace(/^.*[\\/]/, "");
  const dot = base.lastIndexOf(".");
  return (dot > 0 ? base.slice(0, dot) : base) || "document";
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** Open a PDF, turning password and damage problems into ToolErrors. */
export async function loadPdf(file: InFile): Promise<PDFDocument> {
  try {
    const doc = await PDFDocument.load(file.bytes, {
      password: file.password,
      updateMetadata: false,
    });
    if (file.password) dropEncryptionLeftovers(doc);
    return doc;
  } catch (err) {
    const text = String(err);
    if (err instanceof EncryptedPDFError || /encrypt|password/i.test(text)) {
      throw new ToolError(
        file.password ? "wrong-password" : "password",
        file.password
          ? `The password for ${file.name} is incorrect`
          : `${file.name} is password protected`,
        file.name,
      );
    }
    throw new ToolError("damaged", `${file.name} is damaged and could not be read`, file.name);
  }
}

/**
 * After decrypting, pdf-lib keeps parts of the source file that nothing refers to any more: its
 * old cross-reference and object streams (which name its /Encrypt) and the old encryption
 * dictionary. Keep only what the document can reach, so a saved copy carries no trace of them.
 */
function dropEncryptionLeftovers(doc: PDFDocument): void {
  const { context } = doc;
  const reachable = new Set<string>();
  const queue: unknown[] = [context.trailerInfo.Root, context.trailerInfo.Info];
  while (queue.length > 0) {
    const item = queue.pop();
    if (item instanceof PDFRef) {
      const key = item.toString();
      if (reachable.has(key)) continue;
      reachable.add(key);
      queue.push(context.lookup(item));
    } else if (item instanceof PDFDict) {
      for (const [, value] of item.entries()) queue.push(value);
    } else if (item instanceof PDFArray) {
      for (let i = 0; i < item.size(); i += 1) queue.push(item.get(i));
    } else if (item instanceof PDFStream) {
      queue.push(item.dict);
    }
  }
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reachable.has(ref.toString())) context.delete(ref);
  }
}

/** A Blob of `bytes` (copied into a plain ArrayBuffer, as the DOM typings require). */
export function blobOf(bytes: Uint8Array, type?: string): Blob {
  return new Blob([new Uint8Array(bytes)], type ? { type } : undefined);
}

export async function savePdf(doc: PDFDocument): Promise<Uint8Array> {
  return doc.save({ useObjectStreams: true });
}

/** Zero-based page indices from text like "1-3, 5" ("" = all pages when `emptyMeansAll`). */
export function pageIndices(text: string, pageCount: number, emptyMeansAll = true): number[] {
  if (!text.trim()) {
    if (emptyMeansAll) return Array.from({ length: pageCount }, (_, i) => i);
    throw new ToolError("invalid", "Select at least one page");
  }
  const set = parsePageSet(text, pageCount);
  if (!set || set.size === 0) throw new ToolError("invalid", `"${text}" is not a valid page list`);
  return [...set].sort((a, b) => a - b);
}

/** Several results become one .zip (a phone saves one file at a time). */
export function bundle(files: OutFile[], zipName: string): OutFile[] {
  if (files.length <= 1) return files;
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) {
    let name = f.name;
    for (let n = 2; name in entries; n += 1) name = `${stem(f.name)} (${n}).${extensionOf(f.name)}`;
    entries[name] = f.bytes;
  }
  return [{ name: zipName, bytes: zipSync(entries, { level: 0 }), mime: "application/zip" }];
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
