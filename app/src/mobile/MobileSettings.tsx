import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isTauri } from "@/engine/client";
import type { Theme } from "@/engine/types";
import { LOCALE_NAMES, LOCALES, type Locale, t } from "@/i18n";
import type { Prefs } from "./prefs";

const THEMES: {
  value: Theme;
  label: "settings.themeSystem" | "settings.themeLight" | "settings.themeDark";
}[] = [
  { value: "system", label: "settings.themeSystem" },
  { value: "light", label: "settings.themeLight" },
  { value: "dark", label: "settings.themeDark" },
];

export function MobileSettings({
  prefs,
  onChange,
}: {
  prefs: Prefs;
  onChange: (p: Prefs) => void;
}) {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    void import("@tauri-apps/api/app").then(({ getVersion }) => getVersion().then(setVersion));
  }, []);

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">{t("settings.title")}</h1>
      <section className="space-y-5 rounded-card border bg-surface p-4">
        <div className="space-y-2">
          <Label htmlFor="theme">{t("settings.theme")}</Label>
          <Select
            value={prefs.theme}
            onValueChange={(v) => onChange({ ...prefs, theme: v as Theme })}
          >
            <SelectTrigger id="theme">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {THEMES.map((th) => (
                <SelectItem key={th.value} value={th.value}>
                  {t(th.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="language">{t("settings.language")}</Label>
          <Select
            value={prefs.language}
            onValueChange={(v) => onChange({ ...prefs, language: v as Locale })}
          >
            <SelectTrigger id="language">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LOCALES.map((code) => (
                <SelectItem key={code} value={code} lang={code}>
                  {LOCALE_NAMES[code]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>
      <section className="space-y-2 rounded-card border bg-surface p-4 text-sm">
        <h2 className="font-semibold">{t("settings.about")}</h2>
        <p>PDFForge {version ? t("settings.version", { version }) : ""}</p>
        <p className="text-text-muted">{t("mobile.offline")}</p>
        <p className="text-text-muted">{t("mobile.licences")}</p>
      </section>
    </div>
  );
}
