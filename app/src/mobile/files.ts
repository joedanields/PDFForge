/**
 * Getting files in and out on a phone (D-047).
 * - In: the WebView's own file chooser (`<input type="file">`), which hands over names and bytes
 *   from any app or cloud drive the system picker shows.
 * - Out: Android's "save as" screen (dialog plugin), then the bytes are written through the fs
 *   plugin to the content URI it returns. In a desktop browser (development) a download.
 */
import { isTauri } from "@/engine/client";
import { blobOf, type InFile, type OutFile } from "./engine/core";

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
};

export function acceptAttribute(extensions: readonly string[]): string {
  const types = new Set<string>();
  for (const ext of extensions) {
    types.add(`.${ext}`);
    const mime = MIME[ext];
    if (mime) types.add(mime);
  }
  return [...types].join(",");
}

export async function readPicked(list: FileList | null): Promise<InFile[]> {
  if (!list) return [];
  return Promise.all(
    Array.from(list, async (file) => ({
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    })),
  );
}

/** Save one result; returns false when the user cancelled the save screen. */
export async function saveFile(file: OutFile): Promise<boolean> {
  if (!isTauri()) {
    const url = URL.createObjectURL(blobOf(file.bytes, file.mime));
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  }
  const [{ save }, { writeFile }] = await Promise.all([
    import("@tauri-apps/plugin-dialog"),
    import("@tauri-apps/plugin-fs"),
  ]);
  const ext = file.name.slice(file.name.lastIndexOf(".") + 1);
  const target = await save({
    defaultPath: file.name,
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });
  if (!target) return false;
  await writeFile(target, file.bytes);
  return true;
}
