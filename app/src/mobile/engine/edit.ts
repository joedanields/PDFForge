/** Page numbers, watermark, signature stamp, protect, unlock (mobile engine, D-047). */
import { degrees, type PDFFont, type PDFPage, rgb, StandardFonts } from "@cantoo/pdf-lib";
import {
  type InFile,
  loadPdf,
  PDF_MIME,
  pageIndices,
  plural,
  savePdf,
  stem,
  ToolError,
  type ToolResult,
} from "./core";

export type GridPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "middle-left"
  | "middle-center"
  | "middle-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

function hexColor(hex: string) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return rgb(0, 0, 0);
  return rgb(
    parseInt(m[1] ?? "0", 16) / 255,
    parseInt(m[2] ?? "0", 16) / 255,
    parseInt(m[3] ?? "0", 16) / 255,
  );
}

/** Lower-left corner for a box of `w`×`h` at a 9-grid position, in the page's *visible* frame. */
function place(page: PDFPage, pos: GridPosition, w: number, h: number, margin: number) {
  const { width, height } = visibleSize(page);
  const [row, col] = pos.split("-");
  const x = col === "left" ? margin : col === "right" ? width - margin - w : (width - w) / 2;
  const y = row === "top" ? height - margin - h : row === "bottom" ? margin : (height - h) / 2;
  return { x, y };
}

function visibleSize(page: PDFPage) {
  const { width, height } = page.getSize();
  const turned = page.getRotation().angle % 180 !== 0;
  return turned ? { width: height, height: width } : { width, height };
}

/** Draw in the visible frame: maps (x, y, rotation) through the page's /Rotate. */
function toPageSpace(page: PDFPage, x: number, y: number) {
  const { width, height } = page.getSize();
  switch (((page.getRotation().angle % 360) + 360) % 360) {
    case 90:
      return { x: width - y, y: x, turn: 90 };
    case 180:
      return { x: width - x, y: height - y, turn: 180 };
    case 270:
      return { x: y, y: height - x, turn: 270 };
    default:
      return { x, y, turn: 0 };
  }
}

function drawLabel(
  page: PDFPage,
  text: string,
  font: PDFFont,
  size: number,
  at: { x: number; y: number },
  color: ReturnType<typeof rgb>,
  opacity = 1,
  extraTurn = 0,
) {
  const p = toPageSpace(page, at.x, at.y);
  page.drawText(text, {
    x: p.x,
    y: p.y,
    size,
    font,
    color,
    opacity,
    rotate: degrees(p.turn + extraTurn),
  });
}

/** The standard fonts cover Western European text only (as on the desktop, D-007). */
function latin(text: string): string {
  return text.replace(/[^ -ÿ]+/gu, "?");
}

// ── page numbers ──────────────────────────────────────────────────────────────────────────

export interface NumberOptions {
  position: GridPosition;
  format: "n" | "page_n" | "n_of_total" | "page_n_of_total";
  first_number: number;
  size: number;
  pages: string;
  skip_first: boolean;
}

export async function pageNumbers(files: InFile[], o: NumberOptions): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  const doc = await loadPdf(file);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const total = doc.getPageCount();
  const chosen = pageIndices(o.pages, total).filter((i) => !(o.skip_first && i === 0));
  const last = o.first_number + chosen.length - 1;
  chosen.forEach((index, n) => {
    const num = o.first_number + n;
    const text = {
      n: `${num}`,
      page_n: `Page ${num}`,
      n_of_total: `${num} of ${last}`,
      page_n_of_total: `Page ${num} of ${last}`,
    }[o.format];
    const page = doc.getPage(index);
    const w = font.widthOfTextAtSize(text, o.size);
    const at = place(page, o.position, w, o.size, 28);
    drawLabel(page, text, font, o.size, at, rgb(0, 0, 0));
  });
  return {
    files: [{ name: `${stem(file.name)}_numbered.pdf`, bytes: await savePdf(doc), mime: PDF_MIME }],
    summary: `${plural(chosen.length, "page")} numbered`,
  };
}

// ── watermark ─────────────────────────────────────────────────────────────────────────────

export interface WatermarkOptions {
  text: string;
  size: number;
  opacity: number;
  rotation: number;
  color: string;
  tile: boolean;
  pages: string;
}

export async function watermark(files: InFile[], o: WatermarkOptions): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  const text = latin(o.text.trim());
  if (!text) throw new ToolError("invalid", "Enter the watermark text.");
  const doc = await loadPdf(file);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pick = pageIndices(o.pages, doc.getPageCount());
  const color = hexColor(o.color);
  const w = font.widthOfTextAtSize(text, o.size);
  const rad = (o.rotation * Math.PI) / 180;
  for (const i of pick) {
    const page = doc.getPage(i);
    const { width, height } = visibleSize(page);
    const centres: [number, number][] = [];
    if (o.tile) {
      const stepX = w + o.size * 3;
      const stepY = o.size * 5;
      for (let y = stepY / 2; y < height + stepY; y += stepY) {
        for (let x = 0; x < width + stepX; x += stepX) centres.push([x, y]);
      }
    } else {
      centres.push([width / 2, height / 2]);
    }
    for (const [cx, cy] of centres) {
      // Rotate around the text's centre: start point = centre - rotated half-extent.
      const x = cx - (w / 2) * Math.cos(rad) + (o.size / 3) * Math.sin(rad);
      const y = cy - (w / 2) * Math.sin(rad) - (o.size / 3) * Math.cos(rad);
      drawLabel(page, text, font, o.size, { x, y }, color, o.opacity / 100, o.rotation);
    }
  }
  return {
    files: [
      { name: `${stem(file.name)}_watermark.pdf`, bytes: await savePdf(doc), mime: PDF_MIME },
    ],
    summary: `Watermark added to ${plural(pick.length, "page")}`,
  };
}

// ── signature stamp ───────────────────────────────────────────────────────────────────────

export interface SignOptions {
  /** PNG of the drawn signature (transparent background). */
  signature: Uint8Array | null;
  page: "first" | "last" | "all";
  position: GridPosition;
  width: number;
}

export async function sign(files: InFile[], o: SignOptions): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  if (!o.signature) throw new ToolError("invalid", "Draw your signature first.");
  const doc = await loadPdf(file);
  const image = await doc.embedPng(o.signature);
  const count = doc.getPageCount();
  const pick = o.page === "all" ? [...Array(count).keys()] : [o.page === "first" ? 0 : count - 1];
  for (const i of pick) {
    const page = doc.getPage(i);
    const { width } = visibleSize(page);
    const w = (width * o.width) / 100;
    const h = (w * image.height) / image.width;
    const at = place(page, o.position, w, h, 36);
    const p = toPageSpace(page, at.x, at.y);
    page.drawImage(image, { x: p.x, y: p.y, width: w, height: h, rotate: degrees(p.turn) });
  }
  return {
    files: [{ name: `${stem(file.name)}_signed.pdf`, bytes: await savePdf(doc), mime: PDF_MIME }],
    summary: `Signed on ${plural(pick.length, "page")}`,
  };
}

// ── protect / unlock ──────────────────────────────────────────────────────────────────────

export interface ProtectOptions {
  user_password: string;
  owner_password: string;
  allow_print: "high" | "low" | "none";
  allow_copy: boolean;
  allow_edit: boolean;
  allow_forms: boolean;
  allow_annotate: boolean;
}

export async function protect(files: InFile[], o: ProtectOptions): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  if (!o.user_password && !o.owner_password) {
    throw new ToolError(
      "invalid",
      "Set a password to open the file, a permissions password, or both.",
    );
  }
  if (o.user_password && o.user_password === o.owner_password) {
    throw new ToolError("invalid", "Use a different permissions password than the open password.");
  }
  const doc = await loadPdf(file);
  const owner = o.owner_password || randomPassword();
  doc.encrypt({
    userPassword: o.user_password,
    ownerPassword: owner,
    permissions: {
      printing:
        o.allow_print === "none"
          ? false
          : o.allow_print === "low"
            ? "lowResolution"
            : "highResolution",
      copying: o.allow_copy,
      contentAccessibility: true,
      modifying: o.allow_edit,
      documentAssembly: o.allow_edit,
      fillingForms: o.allow_forms,
      annotating: o.allow_annotate,
    },
  });
  return {
    files: [{ name: `${stem(file.name)}_protect.pdf`, bytes: await doc.save(), mime: PDF_MIME }],
    summary: o.user_password
      ? "Protected with AES-256 and a password to open"
      : "Restricted with AES-256",
  };
}

function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function unlock(files: InFile[], o: { password: string }): Promise<ToolResult> {
  const [file] = files;
  if (!file) throw new ToolError("invalid", "Add a PDF");
  const doc = await loadPdf({ ...file, password: o.password || file.password });
  return {
    files: [{ name: `${stem(file.name)}_unlock.pdf`, bytes: await savePdf(doc), mime: PDF_MIME }],
    summary: "Password and restrictions removed",
  };
}
