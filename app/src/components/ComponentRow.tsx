import { open } from "@tauri-apps/plugin-dialog";
import { Download, FileArchive, Globe, PackageCheck, PackageX, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { api, isTauri, onComponentProgress } from "@/engine/client";
import type { ComponentStatus } from "@/engine/types";
import { t } from "@/i18n";
import { COMPONENT_HELP, COMPONENT_LABEL } from "@/lib/components";
import { useAppStore } from "@/lib/store";
import { formatBytes } from "@/lib/utils";

type Busy = { kind: "download"; percent: number } | { kind: "install" } | null;

/** One add-on component (Lite installer, D-046): state plus download / file / remove. */
export function ComponentRow({
  status,
  compact = false,
}: {
  status: ComponentStatus;
  compact?: boolean;
}) {
  const setComponents = useAppStore((s) => s.setComponents);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const size = status.downloadBytes != null ? formatBytes(status.downloadBytes) : "";

  useEffect(() => {
    if (!isTauri()) return;
    const unlisten = onComponentProgress((p) => {
      if (p.name !== status.name) return;
      const total = p.total ?? status.downloadBytes ?? 0;
      setBusy({ kind: "download", percent: total ? Math.round((p.received / total) * 100) : 0 });
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, [status.name, status.downloadBytes]);

  const finish = (action: Promise<ComponentStatus[]>) => {
    setError(null);
    action
      .then(setComponents)
      .catch((err: unknown) => setError(String(err)))
      .finally(() => setBusy(null));
  };

  const download = () => {
    setConfirm(false);
    setBusy({ kind: "download", percent: 0 });
    finish(api.downloadComponent(status.name));
  };

  const installFile = async () => {
    if (!isTauri()) return;
    const picked = await open({
      multiple: false,
      filters: [{ name: t("components.fileType"), extensions: ["zip"] }],
    });
    if (typeof picked !== "string") return;
    setBusy({ kind: "install" });
    finish(api.installComponentFile(picked));
  };

  const remove = () => finish(api.removeComponent(status.name));

  const missing = status.state === "missing";
  const StateIcon = missing ? PackageX : PackageCheck;

  return (
    <div className="space-y-3" data-testid={`component-${status.name}`}>
      <div className="flex items-start gap-3">
        <StateIcon
          className={missing ? "mt-0.5 size-5 text-warning" : "mt-0.5 size-5 text-success"}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t(COMPONENT_LABEL[status.name])}</p>
          {!compact && <p className="text-xs text-text-muted">{t(COMPONENT_HELP[status.name])}</p>}
          <p className="text-sm" data-testid={`component-${status.name}-state`}>
            {status.state === "bundled" && t("components.bundled")}
            {status.state === "installed" &&
              t("components.installed", { version: status.version ?? "" })}
            {missing && t("components.missing")}
          </p>
        </div>
      </div>

      {busy && (
        <div className="space-y-1">
          <Progress value={busy.kind === "download" ? busy.percent : 100} />
          <p className="text-xs text-text-muted" role="status">
            {busy.kind === "download"
              ? t("components.downloading", { percent: busy.percent })
              : t("components.installing")}
          </p>
        </div>
      )}

      {!busy && (
        <div className="flex flex-wrap gap-2">
          {missing && status.downloadable && (
            <Button size="sm" onClick={() => setConfirm(true)}>
              <Download aria-hidden />
              {t("components.download", { size })}
            </Button>
          )}
          {missing && (
            <Button size="sm" variant="secondary" onClick={() => void installFile()}>
              <FileArchive aria-hidden />
              {t("components.installFile")}
            </Button>
          )}
          {status.state === "installed" && !compact && (
            <Button size="sm" variant="ghost" onClick={remove}>
              <Trash2 aria-hidden />
              {t("components.remove")}
            </Button>
          )}
        </div>
      )}
      {missing && !status.downloadable && status.packFile && !busy && (
        <p className="text-xs text-text-muted">
          {t("components.fileOnly", { file: status.packFile })}
        </p>
      )}
      {error && (
        <p className="text-xs text-danger" role="alert">
          {error}
        </p>
      )}

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="p-6">
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Globe className="size-5" aria-hidden />
            </span>
            <div className="space-y-2">
              <DialogTitle className="text-lg font-semibold">
                {t("components.confirmTitle", { component: t(COMPONENT_LABEL[status.name]) })}
              </DialogTitle>
              <DialogDescription className="text-sm text-text-muted">
                {t("components.confirmBody", { file: status.packFile ?? "", size })}
              </DialogDescription>
            </div>
          </div>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              {t("online.cancel")}
            </Button>
            <Button onClick={download}>{t("components.confirm")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
