import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { type InFile, ToolError } from "./core";
import { pageNumbers, protect, sign, unlock, watermark } from "./edit";
import { extractPages, imageToPdf, merge, removePages, rotate, split } from "./pages";

const noProgress = () => undefined;

async function makePdf(pages: number, label = "doc", landscape = false): Promise<InFile> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= pages; n += 1) {
    const page = doc.addPage(landscape ? [842, 595] : [595, 842]);
    page.drawText(`${label} page ${n}`, { x: 72, y: 500, size: 24, font });
  }
  return { name: `${label}.pdf`, bytes: await doc.save() };
}

/** A 2×1 PNG (red, blue), built by hand: no canvas in the test environment. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DAwMDwHwAF/QH/1o1EmQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

async function pageCount(bytes: Uint8Array, password?: string) {
  return (await PDFDocument.load(bytes, { password })).getPageCount();
}

describe("mobile engine: pages", () => {
  it("merges PDFs and pictures in order", async () => {
    const a = await makePdf(2, "a");
    const b = await makePdf(1, "b");
    const result = await merge([a, { name: "dot.png", bytes: PNG }, b], {}, noProgress);
    const [out] = result.files;
    expect(out?.name).toBe("a_merge.pdf");
    expect(await pageCount(out?.bytes ?? new Uint8Array())).toBe(4);
    expect(result.summary).toBe("3 files merged into 4 pages");
  });

  it("splits by ranges into a zip, and by fixed size", async () => {
    const src = await makePdf(5);
    const ranges = await split([src], { mode: "ranges", ranges: "1-2, 4-5", every: 1 });
    const [zip] = ranges.files;
    expect(zip?.name).toBe("doc_split.zip");
    const entries = unzipSync(zip?.bytes ?? new Uint8Array());
    expect(Object.keys(entries)).toEqual(["doc_part1.pdf", "doc_part2.pdf"]);
    expect(await pageCount(entries["doc_part2.pdf"] ?? new Uint8Array())).toBe(2);
    const fixed = await split([src], { mode: "fixed", ranges: "", every: 2 });
    expect(fixed.summary).toBe("3 files made from 5 pages");
  });

  it("removes and extracts pages", async () => {
    const src = await makePdf(4);
    const removed = await removePages([src], { pages: "2-3" });
    expect(await pageCount(removed.files[0]?.bytes ?? new Uint8Array())).toBe(2);
    await expect(removePages([src], { pages: "1-4" })).rejects.toThrow(/keep at least one/);
    const one = await extractPages([src], { pages: "1,3", mode: "single" });
    expect(await pageCount(one.files[0]?.bytes ?? new Uint8Array())).toBe(2);
    const many = await extractPages([src], { pages: "1,3", mode: "separate" });
    expect(Object.keys(unzipSync(many.files[0]?.bytes ?? new Uint8Array()))).toEqual([
      "doc_page1.pdf",
      "doc_page3.pdf",
    ]);
  });

  it("rotates only the chosen pages", async () => {
    const src = await makePdf(3);
    const out = await rotate([src], { angle: 90, pages: "2" });
    const doc = await PDFDocument.load(out.files[0]?.bytes ?? new Uint8Array());
    expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([0, 90, 0]);
  });

  it("puts pictures on A4 pages, turned to fit", async () => {
    const out = await imageToPdf(
      [{ name: "wide.png", bytes: PNG }],
      { page_size: "a4", orientation: "auto", margin: "small" },
      noProgress,
    );
    const doc = await PDFDocument.load(out.files[0]?.bytes ?? new Uint8Array());
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeGreaterThan(height); // 2×1 picture → landscape A4
    expect(Math.round(width)).toBe(842);
  });
});

describe("mobile engine: edit and security", () => {
  it("numbers pages and watermarks them", async () => {
    const src = await makePdf(3);
    const numbered = await pageNumbers([src], {
      position: "bottom-center",
      format: "page_n_of_total",
      first_number: 1,
      size: 11,
      pages: "",
      skip_first: true,
    });
    expect(numbered.summary).toBe("2 pages numbered");
    const marked = await watermark([src], {
      text: "DRAFT",
      size: 48,
      opacity: 30,
      rotation: 45,
      color: "#cc0000",
      tile: true,
      pages: "1",
    });
    expect(marked.summary).toBe("Watermark added to 1 page");
    await expect(
      watermark([src], {
        ...{
          text: " ",
          size: 1,
          opacity: 1,
          rotation: 0,
          color: "#000000",
          tile: false,
          pages: "",
        },
      }),
    ).rejects.toThrow(/watermark text/);
  });

  it("stamps a drawn signature", async () => {
    const src = await makePdf(2);
    const out = await sign([src], {
      signature: PNG,
      page: "last",
      position: "bottom-right",
      width: 30,
    });
    expect(out.files[0]?.name).toBe("doc_signed.pdf");
    expect(out.summary).toBe("Signed on 1 page");
  });

  it("protects with AES-256 and unlocks again", async () => {
    const src = await makePdf(2);
    const locked = await protect([src], {
      user_password: "open-sesame",
      owner_password: "owner-pw",
      allow_print: "low",
      allow_copy: false,
      allow_edit: false,
      allow_forms: true,
      allow_annotate: true,
    });
    const bytes = locked.files[0]?.bytes ?? new Uint8Array();
    expect(new TextDecoder("latin1").decode(bytes)).toMatch(/\/Encrypt/);
    expect(new TextDecoder("latin1").decode(bytes)).toMatch(/\/V 5/);

    const file: InFile = { name: "doc_protect.pdf", bytes };
    await expect(unlock([file], { password: "" })).rejects.toMatchObject({ kind: "password" });
    await expect(unlock([file], { password: "nope" })).rejects.toBeInstanceOf(ToolError);
    const open = await unlock([file], { password: "open-sesame" });
    const plain = open.files[0]?.bytes ?? new Uint8Array();
    expect(new TextDecoder("latin1").decode(plain)).not.toMatch(/\/Encrypt/);
    expect(await pageCount(plain)).toBe(2);
  });

  it("refuses protection without any password", async () => {
    const src = await makePdf(1);
    await expect(
      protect([src], {
        user_password: "",
        owner_password: "",
        allow_print: "high",
        allow_copy: true,
        allow_edit: true,
        allow_forms: true,
        allow_annotate: true,
      }),
    ).rejects.toThrow(/Set a password/);
  });
});
