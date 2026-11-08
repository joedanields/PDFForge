/**
 * The tools of the Android app (D-047): the core PDF tools that run offline in the WebView.
 * Names, descriptions, icons and categories come from the desktop registry, and option fields
 * are reused from it where the behaviour is the same, so translations are shared.
 */
import { z } from "zod";
import { opt } from "@/tools/options";
import {
  extractOptions,
  getTool,
  imageToPdfOptions,
  pageNumberOptions,
  POSITIONS,
  protectOptions,
  rotateOptions,
  splitOptions,
  type ToolDef,
  watermarkOptions,
} from "@/tools/registry";
import type { InFile, Progress, ToolResult } from "./engine/core";
import { type GridPosition, pageNumbers, protect, sign, unlock, watermark } from "./engine/edit";
import {
  extractPages,
  IMAGE_EXTENSIONS,
  imageToPdf,
  merge,
  removePages,
  rotate,
  split,
} from "./engine/pages";
import { compress, pdfToImages } from "./engine/render";

export interface MobileTool {
  id: string;
  def: ToolDef;
  accepts: readonly string[];
  min: number;
  max: number;
  schema: z.AnyZodObject;
  /** Sign: the screen shows a signature pad and passes the drawing in `extra.signature`. */
  signaturePad?: boolean;
  run: (
    files: InFile[],
    values: Record<string, unknown>,
    progress: Progress,
    extra: { signature: Uint8Array | null },
  ) => Promise<ToolResult>;
}

const PDF = ["pdf"] as const;
const PAGES_HELP = "Type pages like 1-3, 5. Leave empty for every page.";
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" ? v : Number(v));

const mobileSplit = z.object({
  mode: opt.choice(
    "Split",
    [
      { value: "ranges", label: "By page ranges" },
      { value: "fixed", label: "Every N pages" },
      { value: "single", label: "Into single pages" },
    ],
    "ranges",
  ),
  ranges: splitOptions.shape.ranges,
  every: splitOptions.shape.every,
});

const MOBILE_TOOLS: Omit<MobileTool, "def">[] = [
  {
    id: "merge",
    accepts: [...PDF, ...IMAGE_EXTENSIONS],
    min: 2,
    max: 100,
    schema: z.object({}),
    run: (files, _v, progress) => merge(files, {}, progress),
  },
  {
    id: "split",
    accepts: PDF,
    min: 1,
    max: 1,
    schema: mobileSplit,
    run: (files, v) =>
      split(files, {
        mode: str(v.mode) as "ranges" | "fixed" | "single",
        ranges: str(v.ranges),
        every: num(v.every),
      }),
  },
  {
    id: "remove-pages",
    accepts: PDF,
    min: 1,
    max: 1,
    schema: z.object({
      pages: opt.pages("Pages to remove", "Type pages like 2, 5-7.", false),
    }),
    run: (files, v) => removePages(files, { pages: str(v.pages) }),
  },
  {
    id: "extract-pages",
    accepts: PDF,
    min: 1,
    max: 1,
    schema: z.object({
      pages: opt.pages("Pages to extract", "Type pages like 1-3, 8.", false),
      mode: extractOptions.shape.mode,
    }),
    run: (files, v) =>
      extractPages(files, { pages: str(v.pages), mode: str(v.mode) as "single" | "separate" }),
  },
  {
    id: "rotate",
    accepts: PDF,
    min: 1,
    max: 1,
    schema: z.object({
      angle: rotateOptions.shape.angle,
      pages: opt.pages("Pages", PAGES_HELP, true),
    }),
    run: (files, v) => rotate(files, { angle: num(v.angle), pages: str(v.pages) }),
  },
  {
    id: "compress",
    accepts: PDF,
    min: 1,
    max: 1,
    schema: z.object({
      level: opt.choice(
        "Compression",
        [
          { value: "extreme", label: "Extreme — smallest file (72 dpi images)" },
          { value: "recommended", label: "Recommended — good quality (150 dpi)" },
          { value: "low", label: "Low — best quality (300 dpi)" },
        ],
        "recommended",
        "Only pictures are compressed; text and drawings stay sharp.",
      ),
    }),
    run: (files, v, progress) =>
      compress(files, { level: str(v.level) as "extreme" | "recommended" | "low" }, progress),
  },
  {
    id: "image-to-pdf",
    accepts: IMAGE_EXTENSIONS,
    min: 1,
    max: 200,
    schema: z.object({
      page_size: imageToPdfOptions.shape.page_size,
      orientation: imageToPdfOptions.shape.orientation,
      margin: imageToPdfOptions.shape.margin,
    }),
    run: (files, v, progress) =>
      imageToPdf(
        files,
        {
          page_size: str(v.page_size) as "fit" | "a4" | "letter",
          orientation: str(v.orientation) as "auto" | "portrait" | "landscape",
          margin: str(v.margin) as "none" | "small" | "large",
        },
        progress,
      ),
  },
  {
    id: "pdf-to-image",
    accepts: PDF,
    min: 1,
    max: 1,
    schema: z.object({
      format: opt.choice(
        "Format",
        [
          { value: "jpg", label: "JPG" },
          { value: "png", label: "PNG" },
        ],
        "jpg",
        "JPG is smaller; PNG keeps text perfectly sharp.",
        { segmented: true },
      ),
      dpi: opt.choice(
        "Resolution",
        [
          { value: "72", label: "72 dpi" },
          { value: "150", label: "150 dpi" },
        ],
        "150",
        undefined,
        { segmented: true },
      ),
      pages: opt.pages("Pages", PAGES_HELP, true),
    }),
    run: (files, v, progress) =>
      pdfToImages(
        files,
        { format: str(v.format) as "jpg" | "png", dpi: num(v.dpi), pages: str(v.pages) },
        progress,
      ),
  },
  {
    id: "page-numbers",
    accepts: PDF,
    min: 1,
    max: 1,
    schema: z.object({
      position: pageNumberOptions.shape.position,
      format: opt.choice(
        "Format",
        [
          { value: "n", label: "1" },
          { value: "page_n", label: "Page 1" },
          { value: "n_of_total", label: "1 of 10" },
          { value: "page_n_of_total", label: "Page 1 of 10" },
        ],
        "n",
      ),
      first_number: pageNumberOptions.shape.first_number,
      size: opt.int("Size", 6, 72, 11),
      pages: pageNumberOptions.shape.pages,
      skip_first: pageNumberOptions.shape.skip_first,
    }),
    run: (files, v) =>
      pageNumbers(files, {
        position: str(v.position) as GridPosition,
        format: str(v.format) as "n" | "page_n" | "n_of_total" | "page_n_of_total",
        first_number: num(v.first_number),
        size: num(v.size),
        pages: str(v.pages),
        skip_first: v.skip_first === true,
      }),
  },
  {
    id: "watermark",
    accepts: PDF,
    min: 1,
    max: 1,
    schema: z.object({
      text: opt.text("Text", "CONFIDENTIAL"),
      size: opt.int("Size", 6, 200, 48),
      color: watermarkOptions.shape.color,
      opacity: watermarkOptions.shape.opacity,
      rotation: watermarkOptions.shape.rotation,
      tile: watermarkOptions.shape.tile,
      pages: watermarkOptions.shape.pages,
    }),
    run: (files, v) =>
      watermark(files, {
        text: str(v.text),
        size: num(v.size),
        color: str(v.color),
        opacity: num(v.opacity),
        rotation: num(v.rotation),
        tile: v.tile === true,
        pages: str(v.pages),
      }),
  },
  {
    id: "sign",
    accepts: PDF,
    min: 1,
    max: 1,
    signaturePad: true,
    schema: z.object({
      page: opt.choice(
        "Sign on",
        [
          { value: "last", label: "Last page" },
          { value: "first", label: "First page" },
          { value: "all", label: "All pages" },
        ],
        "last",
        undefined,
        { segmented: true },
      ),
      position: opt.choice("Position", POSITIONS, "bottom-right", undefined, { grid: true }),
      width: opt.int("Width (% of the page)", 10, 80, 30),
    }),
    run: (files, v, _p, extra) =>
      sign(files, {
        signature: extra.signature,
        page: str(v.page) as "first" | "last" | "all",
        position: str(v.position) as GridPosition,
        width: num(v.width),
      }),
  },
  {
    id: "protect",
    accepts: PDF,
    min: 1,
    max: 1,
    schema: z.object({
      user_password: protectOptions.shape.user_password,
      user_password_confirm: protectOptions.shape.user_password_confirm,
      allow_print: protectOptions.shape.allow_print,
      allow_copy: protectOptions.shape.allow_copy,
      allow_edit: protectOptions.shape.allow_edit,
      allow_forms: protectOptions.shape.allow_forms,
      allow_annotate: protectOptions.shape.allow_annotate,
      owner_password: protectOptions.shape.owner_password,
      owner_password_confirm: protectOptions.shape.owner_password_confirm,
    }),
    run: (files, v) =>
      protect(files, {
        user_password: str(v.user_password),
        owner_password: str(v.owner_password),
        allow_print: str(v.allow_print) as "high" | "low" | "none",
        allow_copy: v.allow_copy === true,
        allow_edit: v.allow_edit === true,
        allow_forms: v.allow_forms === true,
        allow_annotate: v.allow_annotate === true,
      }),
  },
  {
    id: "unlock",
    accepts: PDF,
    min: 1,
    max: 1,
    schema: z.object({
      password: opt.password("Password", "The password that opens the PDF.", { strength: false }),
    }),
    run: (files, v) => unlock(files, { password: str(v.password) }),
  },
];

export const mobileTools: MobileTool[] = MOBILE_TOOLS.flatMap((t) => {
  const def = getTool(t.id);
  return def ? [{ ...t, def }] : [];
});

export function getMobileTool(id: string): MobileTool | undefined {
  return mobileTools.find((t) => t.id === id);
}
