// Smoke test for the Android app (D-047) on an emulator or a USB-debugging phone.
//
//   cd engine; uv run python -m tests.make_e2e_inputs <dir>
//   start the emulator (or plug in a phone), then:
//   node e2e/android-smoke.mjs <dir> [--apk <path to debug apk>]
//
// Installs the APK, starts PDFForge, attaches to its WebView with Playwright's Android driver
// (debug builds only), runs the phone tools with files handed to the page's file chooser, and saves
// one result through Android's own "save" screen to check it really reaches Downloads.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { _android } from "playwright-core";

const args = process.argv.slice(2);
const dir = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--apk");
if (!dir) throw new Error("usage: node e2e/android-smoke.mjs <input-dir> [--apk <apk>]");
const apkIdx = args.indexOf("--apk");
const apk =
  apkIdx >= 0
    ? args[apkIdx + 1]
    : join(
        import.meta.dirname,
        "..",
        "src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk",
      );
const SDK = process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk");
const ADB = join(SDK, "platform-tools", "adb.exe");
const PACKAGE = "com.joedaniel.pdfforge";

const adb = (...a) => execFileSync(ADB, a, { encoding: "utf8", timeout: 180_000 }).trim();
const ok = (msg) => console.log(`  ✓ ${msg}`);
const expect = (cond, msg) => {
  if (!cond) throw new Error(`FAILED: ${msg}`);
  ok(msg);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── device, install, launch ──────────────────────────────────────────────────────────────────
console.log("Device");
adb("wait-for-device");
for (let i = 0; i < 120 && adb("shell", "getprop", "sys.boot_completed") !== "1"; i += 1) {
  await sleep(2000);
}
expect(adb("shell", "getprop", "sys.boot_completed") === "1", "device booted");
adb("install", "-r", "-g", apk);
ok("APK installed");
adb("shell", "rm", "-f", "/sdcard/Download/statement_watermark.pdf");
adb("shell", "am", "force-stop", PACKAGE);
adb("shell", "monkey", "-p", PACKAGE, "-c", "android.intent.category.LAUNCHER", "1");

// Playwright's Android driver attaches to the WebView (debug builds) through adb.
const [device] = await _android.devices();
expect(device, `device ${device?.serial()} found by Playwright`);
const webview = await device.webView({ pkg: PACKAGE }, { timeout: 60_000 });
const page = await webview.page();
expect(page, "connected to the app's WebView");
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.getByText("Everything runs on this phone").waitFor({ timeout: 30_000 });
ok("home screen in the phone layout");

const go = async (hash) => {
  await page.evaluate((h) => (location.hash = h), hash);
  await sleep(300);
};
const pick = async (...names) => {
  await page.getByTestId("mobile-file-input").setInputFiles(
    names.map((name) => ({
      name,
      mimeType: name.endsWith(".pdf") ? "application/pdf" : "image/png",
      buffer: readFileSync(join(dir, name)),
    })),
  );
};
const runTool = async (label) => {
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.getByText("Done!").waitFor({ timeout: 120_000 });
  const text = await page.getByTestId("mobile-summary").innerText();
  console.log(`    ${label}: ${text}`);
  return text;
};

// ── tools ────────────────────────────────────────────────────────────────────────────────────
console.log("Tools");
await go("#/tool/merge");
await pick("Chapter 1.pdf", "Chapter 2.pdf", "cover.png");
expect(/3 files merged into 6 pages/.test(await runTool("Merge PDF")), "merge: 3 files → 6 pages");
await page.getByRole("button", { name: "View" }).click();
await page.getByTestId("mobile-viewer").locator("canvas").first().waitFor();
await sleep(1500);
const painted = await page.evaluate(() => {
  const c = document.querySelector("[data-testid=mobile-viewer] canvas");
  return c ? c.width > 0 : false;
});
expect(painted, "viewer renders the merged PDF");

await go("#/");
await go("#/tool/split");
await pick("mixed.pdf");
await page.getByLabel("Ranges", { exact: true }).fill("1-2, 3-5");
expect(
  /2 files made from 5 pages/.test(await runTool("Split PDF")),
  "split by ranges → zip of 2 PDFs",
);

await go("#/");
await go("#/tool/compress");
await pick("bigscan.pdf");
expect(
  /\d+% smaller · 2 pictures recompressed/.test(await runTool("Compress PDF")),
  "compress re-encodes the scans",
);

await go("#/");
await go("#/tool/pdf-to-image");
await pick("mixed.pdf");
await page.getByLabel("Pages", { exact: true }).fill("1-2");
expect(/2 pages exported as JPG/.test(await runTool("Convert to images")), "PDF → 2 JPG pictures");

await go("#/");
await go("#/tool/protect");
await pick("statement.pdf");
await page.getByLabel("Password to open", { exact: true }).fill("Phone-Pass-1");
await page.getByLabel("Repeat the password", { exact: true }).fill("Phone-Pass-1");
expect(/AES-256/.test(await runTool("Protect PDF")), "protect with AES-256");

await go("#/");
await go("#/tool/unlock");
await pick("secret.pdf");
await page.getByRole("button", { name: "Unlock PDF", exact: true }).click();
await page.getByText("is password protected").waitFor();
const prompt = page.getByRole("alert");
await prompt.getByLabel("Password", { exact: true }).fill("pw123");
await prompt.getByRole("button", { name: "Unlock", exact: true }).click();
await page.getByText("Done!").waitFor({ timeout: 60_000 });
ok("unlock asks for the password, then opens the PDF");

await go("#/");
await go("#/tool/sign");
await pick("contract v1.pdf");
const pad = await page.getByTestId("signature-pad").boundingBox();
await page.mouse.move(pad.x + 20, pad.y + 100);
await page.mouse.down();
await page.mouse.move(pad.x + 120, pad.y + 40, { steps: 8 });
await page.mouse.move(pad.x + 220, pad.y + 110, { steps: 8 });
await page.mouse.up();
await sleep(500);
expect(/Signed on 1 page/.test(await runTool("Sign and save")), "sign with a drawn signature");

await go("#/");
await go("#/tool/watermark");
await pick("statement.pdf");
expect(/Watermark added/.test(await runTool("Add watermark")), "watermark");

// ── save through Android's own save screen ───────────────────────────────────────────────────
console.log("Save");
await page.getByRole("button", { name: "Save" }).click();
let saved = false;
for (let i = 0; i < 20 && !saved; i += 1) {
  await sleep(1500);
  const xml = (() => {
    try {
      adb("shell", "uiautomator", "dump", "/sdcard/ui.xml");
      return adb("shell", "cat", "/sdcard/ui.xml");
    } catch {
      return "";
    }
  })();
  const button = /text="SAVE"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/i.exec(xml);
  if (button) {
    const [, x1, y1, x2, y2] = button.map(Number);
    adb("shell", "input", "tap", String((x1 + x2) / 2), String((y1 + y2) / 2));
    await sleep(2500);
    saved = adb("shell", "ls", "/sdcard/Download/").includes("statement_watermark.pdf");
  }
}
expect(saved, "Android's save screen wrote statement_watermark.pdf to Downloads");
await page.getByText("Saved").waitFor({ timeout: 15_000 });
ok("the app shows the file as saved");

console.log("Settings");
await go("#/settings");
await page.getByText("Language").waitFor();
ok("settings screen");

if (errors.length) throw new Error(`page errors: ${errors.join(" | ")}`);
console.log("\nANDROID SMOKE PASSED");
process.exit(0);
