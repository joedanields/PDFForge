// Smoke test for a *built* PDFForge (release exe, frozen engine).
//
//   cd engine; uv run python -m tests.make_e2e_inputs <dir>
//   $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"
//   & "app\src-tauri\target\release\pdfforge.exe"     # or the installed app
//   node e2e/release-smoke.mjs <dir> [--tools merge,rotate,...]
//
// Release builds have no file-injection seam, so after the Echo self-test (driven through the
// UI) each tool is submitted through the app's own run_job command — the same path the UI uses —
// and its output is confirmed via recent outputs. This exercises the frozen engine's native
// libraries (qpdf, PDFium, Pillow, libheif, ReportLab) end to end.
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const dir = args.find(
  (a, i) => !a.startsWith("--") && args[i - 1] !== "--tools" && args[i - 1] !== "--components",
);
// Lite build (D-046): --components <dist/components> installs the packs through the app first.
const componentsIdx = args.indexOf("--components");
const componentsDir = componentsIdx >= 0 ? args[componentsIdx + 1] : null;
if (!dir) throw new Error("usage: node e2e/release-smoke.mjs <input-dir> [--tools a,b]");
const toolsIdx = args.indexOf("--tools");
const only = toolsIdx >= 0 ? new Set(args[toolsIdx + 1].split(",")) : null;
const f = (name) => join(dir, name);

/** method → params (paths are filled in from the generated e2e inputs). */
const JOBS = {
  merge: { inputs: [f("Chapter 1.pdf"), f("cover.png"), f("phone.heic")] },
  rotate: { inputs: [f("mixed.pdf")], options: { angle: 90, pages: "1-2" } },
  "remove-pages": { inputs: [f("mixed.pdf")], options: { pages: "2" } },
  "extract-pages": { inputs: [f("mixed.pdf")], options: { pages: "1,3", mode: "separate" } },
  split: { inputs: [f("mixed.pdf")], options: { mode: "fixed", every: 2 } },
  organize: {
    inputs: [f("Chapter 1.pdf")],
    options: {
      pages: [
        { src: 0, page: 2, rotate: 90 },
        { blank: true, width: 595, height: 842, rotate: 0 },
      ],
    },
  },
  "image-to-pdf": { inputs: [f("photo.jpg"), f("phone.heic")], options: { page_size: "a4" } },
  "pdf-to-image": { inputs: [f("mixed.pdf")], options: { dpi: 72, format: "png", pages: "1-2" } },
  "page-numbers": { inputs: [f("mixed.pdf")], options: { format: "page_n_of_total" } },
  watermark: { inputs: [f("mixed.pdf")], options: { text: "RELEASE", tile: true } },
  compress: { inputs: [f("bigscan.pdf")], options: { level: "recommended" } },
  protect: { inputs: [f("mixed.pdf")], secrets: { user_password: "release-pw" } },
  unlock: { inputs: [f("secret.pdf")], passwords: { [f("secret.pdf")]: "pw123" } },
  // Phase 2: bundled LibreOffice and Tesseract, Office libraries in the frozen engine.
  "word-to-pdf": { inputs: [f("report.docx")] },
  "powerpoint-to-pdf": { inputs: [f("deck.pptx")], options: { include_notes: true } },
  "excel-to-pdf": { inputs: [f("book.xlsx")], options: { fit_width: true, sheets: "active" } },
  "html-to-pdf": { inputs: [f("site/index.html")] },
  "text-to-pdf": { inputs: [f("notes.md")] },
  "pdf-to-word": { inputs: [f("invoice-scan.pdf")], options: { ocr: true, languages: ["eng"] } },
  "pdf-to-excel": { inputs: [f("annual.pdf")] },
  "pdf-to-powerpoint": { inputs: [f("annual.pdf")] },
  "pdf-to-text": { inputs: [f("annual.pdf")] },
  "pdf-to-pdfa": { inputs: [f("annual.pdf")] },
  repair: { inputs: [f("damaged.pdf")] },
  ocr: { inputs: [f("invoice-scan.pdf")], options: { languages: "eng+tam" } },
  // Phase 3: page editor, crop, true redaction, compare.
  "edit-pdf": {
    inputs: [f("mixed.pdf")],
    options: {
      objects: [
        { page: 0, kind: "rect", x: 0.1, y: 0.1, w: 0.2, h: 0.1, fill: "#E03131", stroke: null },
        { page: 0, kind: "text", x: 0.1, y: 0.3, w: 0.5, h: 0.05, text: "Release check" },
      ],
    },
  },
  crop: { inputs: [f("mixed.pdf")], options: { mode: "auto", pages: "all", margin: 6 } },
  redact: {
    inputs: [f("statement.pdf")],
    options: { areas: [{ page: 0, x: 0.1, y: 0.1, w: 0.6, h: 0.1 }], ocr: true },
  },
  compare: { inputs: [f("contract v1.pdf"), f("contract v2.pdf")] },
  sign: {
    inputs: [f("mixed.pdf")],
    options: {
      objects: [{ page: 0, kind: "image", x: 0.6, y: 0.8, w: 0.25, h: 0.08, image: "secret:s1" }],
    },
    // A signature picture is created in the page (canvas) right before the job runs.
    signature: true,
  },
  // Phase 4: forms, workflows, certificate signing (pyHanko), web page (local server).
  "fill-forms": {
    inputs: [f("application.pdf")],
    options: { values: { name: "Release check", agree: true, size: "large" }, flatten: true },
  },
  workflow: {
    inputs: [f("mixed.pdf")],
    options: {
      name: "Release flow",
      steps: [
        { tool: "rotate", options: { angle: 90, pages: "all" } },
        { tool: "page-numbers", options: {} },
        { tool: "protect", options: {} },
      ],
    },
    secrets: { steps: [{}, {}, { user_password: "release-pw" }] },
  },
  "sign-certificate": {
    method: "sign",
    inputs: [f("contract v1.pdf")],
    options: { objects: [], certificate: f("my-certificate.pfx"), reason: "Release check" },
    secrets: { certificate_password: "Cert-Pass-1" },
  },
  "url-to-pdf": { web: true, output_dir: dir },
};

// "Web Page to PDF" against a local web server (the engine always allows loopback).
const site = join(dir, "site");
const server = createServer((req, res) => {
  const path = join(site, decodeURIComponent((req.url ?? "/").split("?")[0]));
  if (!existsSync(path) || path === site) return void res.writeHead(404).end();
  const type = path.endsWith(".html") ? { "Content-Type": "text/html" } : {};
  res.writeHead(200, type).end(readFileSync(path));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const webUrl = `http://127.0.0.1:${server.address().port}/index.html`;

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = browser
  .contexts()
  .flatMap((c) => c.pages())
  .find((p) => /tauri\.localhost|localhost:1420/.test(p.url()));
if (!page) throw new Error("PDFForge window not found on port 9222");
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const invoke = (cmd, args = {}) =>
  page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);

await page.waitForFunction(
  async () => (await window.__TAURI_INTERNALS__.invoke("engine_status")).state === "ready",
  null,
  { timeout: 90_000 },
);
const status = await invoke("engine_status");
console.log(`engine ${status.engineVersion} (protocol ${status.protocolVersion}) ready`);

if (componentsDir) {
  const before = await invoke("components_status");
  if (!before.every((c) => c.state === "missing")) {
    throw new Error(`Lite check needs missing components, got ${JSON.stringify(before)}`);
  }
  for (const pack of before) {
    const path = join(componentsDir, pack.packFile);
    const started = Date.now();
    await invoke("install_component_file", { path });
    console.log(
      `  ✓ installed ${pack.packFile} in ${((Date.now() - started) / 1000).toFixed(1)} s`,
    );
  }
  const after = await invoke("components_status");
  if (!after.every((c) => c.state === "installed")) {
    throw new Error(`components not installed: ${JSON.stringify(after)}`);
  }
}

// Echo through the real UI.
await page.evaluate(() => (window.location.hash = "#/tool/echo"));
await page.getByLabel("Steps").fill("4");
await page.getByLabel("Delay per step (ms)").fill("50");
await page.getByRole("button", { name: "Run self-test" }).click();
await page.getByText("Done!").waitFor({ timeout: 30_000 });
console.log("  ✓ echo (UI)");

let failed = 0;
for (const [name, params] of Object.entries(JOBS)) {
  if (only && !only.has(name)) continue;
  const method = params.method ?? name;
  delete params.method;
  if (params.web) {
    delete params.web;
    params.options = { url: webUrl };
  }
  const id = `job-release-${method}-${Date.now()}`;
  const started = Date.now();
  const before = (await invoke("list_recents", { limit: 1 }))[0]?.createdAt ?? 0;
  if (params.signature) {
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 300;
      canvas.height = 100;
      const ctx = canvas.getContext("2d");
      ctx.strokeStyle = "#1D3D8F";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(10, 70);
      ctx.lineTo(120, 20);
      ctx.lineTo(290, 80);
      ctx.stroke();
      return canvas.toDataURL("image/png").split(",")[1];
    });
    delete params.signature;
    params.secrets = { images: { s1: png } };
  }
  await invoke("run_job", { id, method, params });
  let recent = null;
  while (Date.now() - started < 120_000) {
    const [latest] = await invoke("list_recents", { limit: 1 });
    if (latest && latest.createdAt > before && latest.tool === method) {
      recent = latest;
      break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (recent && recent.exists) {
    console.log(
      `  ✓ ${name.padEnd(17)} ${((Date.now() - started) / 1000).toFixed(1)} s → ${recent.path.split(/[\\/]/).pop()}`,
    );
  } else {
    failed += 1;
    console.log(`  ✗ ${name}: no output within 120 s`);
  }
}
server.close();
if (errors.length) console.log(`page errors: ${errors.join(" | ")}`);
await browser.close();
if (failed || errors.length) process.exit(1);
console.log("\nRELEASE SMOKE PASSED");
