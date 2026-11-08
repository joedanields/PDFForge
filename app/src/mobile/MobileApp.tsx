import { ArrowLeft, Search, Settings as SettingsIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { HashRouter, Link, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Logo } from "@/components/Logo";
import { Input } from "@/components/ui/input";
import { setLocale, t, tx } from "@/i18n";
import { cn } from "@/lib/utils";
import { CATEGORY_META } from "@/tools/categories";
import { loadPrefs, type Prefs, savePrefs } from "./prefs";
import { MobileSettings } from "./MobileSettings";
import { MobileToolScreen } from "./MobileToolScreen";
import { MobileViewer } from "./MobileViewer";
import { mobileTools } from "./tools";

/** The Android app (D-047): the core PDF tools, offline, in a phone layout. */
export function MobileApp() {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  setLocale(prefs.language);
  const update = (next: Prefs) => {
    setPrefs(next);
    savePrefs(next);
  };
  return (
    <HashRouter key={prefs.language}>
      <div className="bg-bg flex min-h-dvh flex-col text-text">
        <TopBar />
        <main className="flex-1 px-4 pb-10 pt-4">
          <Routes>
            <Route index element={<Home />} />
            <Route path="tool/:toolId" element={<MobileToolScreen />} />
            <Route path="view" element={<MobileViewer />} />
            <Route path="settings" element={<MobileSettings prefs={prefs} onChange={update} />} />
            <Route path="*" element={<Home />} />
          </Routes>
        </main>
      </div>
    </HashRouter>
  );
}

function TopBar() {
  const location = useLocation();
  const navigate = useNavigate();
  const home = location.pathname === "/" || location.pathname === "";
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-surface/95 px-2 backdrop-blur">
      {home ? (
        <span className="px-2">
          <Logo />
        </span>
      ) : (
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="flex size-11 items-center justify-center rounded-full active:bg-surface-2"
          aria-label={t("nav.back")}
        >
          <ArrowLeft className="size-5" aria-hidden />
        </button>
      )}
      <span className="flex-1" />
      <Link
        to="/settings"
        className="flex size-11 items-center justify-center rounded-full active:bg-surface-2"
        aria-label={t("nav.settings")}
      >
        <SettingsIcon className="size-5" aria-hidden />
      </Link>
    </header>
  );
}

function Home() {
  const [query, setQuery] = useState("");
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const q = query.trim().toLowerCase();
  const tools = mobileTools.filter(
    (tool) =>
      !q ||
      tx(tool.def.name).toLowerCase().includes(q) ||
      tool.def.name.toLowerCase().includes(q) ||
      (tool.def.keywords ?? []).some((k) => k.includes(q)),
  );
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">{t("mobile.headline")}</h1>
        <p className="mt-1 text-sm text-text-muted">{t("mobile.offline")}</p>
      </div>
      <label className="relative block">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
          aria-hidden
        />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("home.searchPlaceholder")}
          className="h-11 pl-9"
          aria-label={t("nav.search")}
        />
      </label>
      <ul className="grid grid-cols-2 gap-3">
        {tools.map(({ id, def }) => {
          const Icon = def.icon;
          return (
            <li key={id}>
              <Link
                to={`/tool/${id}`}
                className="flex h-full flex-col gap-2 rounded-card border bg-surface p-3 active:scale-[0.98]"
              >
                <span
                  className={cn(
                    "flex size-10 items-center justify-center rounded-md",
                    CATEGORY_META[def.category].iconClass,
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="text-sm font-semibold leading-tight">{tx(def.name)}</span>
                <span className="line-clamp-2 text-xs text-text-muted">{tx(def.description)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {tools.length === 0 && (
        <p className="text-center text-sm text-text-muted">{t("home.noResults", { query })}</p>
      )}
      <p className="rounded-md bg-surface-2 px-4 py-3 text-xs text-text-muted">
        {t("mobile.desktopOnly")}
      </p>
    </div>
  );
}
