/** Phone settings (theme, language), kept in the WebView's storage (D-047). */
import type { Theme } from "@/engine/types";
import { LOCALES, type Locale } from "@/i18n";
import { applyTheme } from "@/lib/theme";

export interface Prefs {
  theme: Theme;
  language: Locale;
}

const KEY = "pdfforge.mobile.prefs";
const DEFAULTS: Prefs = { theme: "system", language: "en" };

export function loadPrefs(): Prefs {
  let prefs = DEFAULTS;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Prefs>;
      prefs = {
        theme: parsed.theme === "light" || parsed.theme === "dark" ? parsed.theme : "system",
        language: LOCALES.includes(parsed.language as Locale) ? (parsed.language as Locale) : "en",
      };
    }
  } catch {
    // storage unavailable: defaults
  }
  applyTheme(prefs.theme);
  return prefs;
}

export function savePrefs(prefs: Prefs): void {
  applyTheme(prefs.theme);
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // not saved; the choice still applies until the app closes
  }
}
