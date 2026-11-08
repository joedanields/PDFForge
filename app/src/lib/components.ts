/** Lite installer add-on components (D-046): labels and "is it usable" for tool pages. */
import type { ComponentName } from "@/engine/types";
import type { MessageKey } from "@/i18n";
import { useAppStore } from "@/lib/store";

export const COMPONENT_LABEL: Record<ComponentName, MessageKey> = {
  libreoffice: "components.libreoffice",
  tesseract: "components.tesseract",
};

export const COMPONENT_HELP: Record<ComponentName, MessageKey> = {
  libreoffice: "components.libreofficeHelp",
  tesseract: "components.tesseractHelp",
};

/** Whether `name` can be used right now (bundled or added). Unknown status counts as present. */
export function useComponentReady(name: ComponentName | undefined): boolean {
  const components = useAppStore((s) => s.components);
  if (!name || !components) return true;
  return components.find((c) => c.name === name)?.state !== "missing";
}
