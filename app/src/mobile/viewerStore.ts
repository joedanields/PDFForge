/** The file the mobile viewer shows (kept in memory only; nothing is written for it). */
import type { OutFile } from "./engine/core";

let current: OutFile | null = null;

export function showInViewer(file: OutFile): void {
  current = file;
}

export function viewerFile(): OutFile | null {
  return current;
}
