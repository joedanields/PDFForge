import {
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Eye,
  FilePlus2,
  FileText,
  Info,
  RotateCcw,
  Save,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { OptionsForm } from "@/components/OptionsForm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { t, tx } from "@/i18n";
import { formatBytes } from "@/lib/utils";
import { CATEGORY_META } from "@/tools/categories";
import { confirmError, defaultOptions, describeOptions, isVisible } from "@/tools/options";
import { extensionOf, type InFile, type OutFile, ToolError, type ToolResult } from "./engine/core";
import { acceptAttribute, readPicked, saveFile } from "./files";
import { SignaturePad } from "./SignaturePad";
import { getMobileTool, type MobileTool } from "./tools";
import { showInViewer } from "./viewerStore";

export function MobileToolScreen() {
  const { toolId } = useParams();
  const tool = getMobileTool(toolId ?? "");
  if (!tool) return <p className="text-text-muted">{t("mobile.unknownTool")}</p>;
  return <Runner key={tool.id} tool={tool} />;
}

type Phase =
  { kind: "edit" } | { kind: "running"; percent: number } | { kind: "done"; result: ToolResult };

function Runner({ tool }: { tool: MobileTool }) {
  const navigate = useNavigate();
  const [files, setFiles] = useState<InFile[]>([]);
  const [values, setValues] = useState(() => defaultOptions(tool.schema));
  const [signature, setSignature] = useState<Uint8Array | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "edit" });
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState<{ file: string; wrong: boolean } | null>(null);
  const [password, setPassword] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const Icon = tool.def.icon;
  const multiple = tool.max > 1;

  const add = async (list: FileList | null) => {
    setError(null);
    const picked = await readPicked(list);
    const ok = picked.filter((f) => tool.accepts.includes(extensionOf(f.name)));
    const rejected = picked.filter((f) => !ok.includes(f));
    if (rejected.length > 0) {
      setError(t("tool.rejected", { names: rejected.map((f) => f.name).join(", ") }));
    }
    setFiles((prev) => (multiple ? [...prev, ...ok].slice(0, tool.max) : ok.slice(0, 1)));
    if (input.current) input.current.value = "";
  };

  const move = (i: number, d: number) =>
    setFiles((prev) => {
      const next = [...prev];
      const [item] = next.splice(i, 1);
      if (item) next.splice(i + d, 0, item);
      return next;
    });

  // ── validation ─────────────────────────────────────────────────────────────────────────
  const parsed = tool.schema.safeParse(values);
  let blocker: string | null = null;
  if (files.length < tool.min) blocker = t("tool.needMore", { count: tool.min });
  else if (tool.signaturePad && !signature) blocker = t("mobile.signFirst");
  else {
    for (const field of describeOptions(tool.schema)) {
      if (!isVisible(field, values) || !field.meta.confirmOf) continue;
      const problem = confirmError(field, values);
      if (problem) blocker = `${tx(field.meta.label)}: ${problem}`;
    }
  }
  const canRun = phase.kind === "edit" && parsed.success && !blocker;

  const run = async () => {
    if (!canRun) return;
    setError(null);
    setPhase({ kind: "running", percent: 0 });
    // Let the progress screen paint before the (synchronous-heavy) work starts.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const result = await tool.run(
        files,
        parsed.data,
        (percent) => setPhase({ kind: "running", percent: Math.round(percent) }),
        { signature },
      );
      setPhase({ kind: "done", result });
    } catch (err) {
      setPhase({ kind: "edit" });
      if (err instanceof ToolError && (err.kind === "password" || err.kind === "wrong-password")) {
        setLocked({ file: err.file ?? "", wrong: err.kind === "wrong-password" });
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const unlockAndRun = () => {
    if (!locked) return;
    setFiles((prev) => prev.map((f) => (f.name === locked.file ? { ...f, password } : f)));
    setLocked(null);
    setPassword("");
    // Run with the updated list on the next render.
    setTimeout(() => document.getElementById("mobile-run")?.click(), 0);
  };

  const startOver = () => {
    setFiles([]);
    setPhase({ kind: "edit" });
    setError(null);
  };

  if (phase.kind === "done") {
    return (
      <ResultView
        result={phase.result}
        onView={(file) => {
          showInViewer(file);
          navigate("/view");
        }}
        onStartOver={startOver}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <span
          className={`flex size-10 items-center justify-center rounded-md ${CATEGORY_META[tool.def.category].iconClass}`}
        >
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h1 className="text-lg font-semibold leading-tight">{tx(tool.def.name)}</h1>
          <p className="text-xs text-text-muted">{tx(tool.def.description)}</p>
        </div>
      </div>

      <input
        ref={input}
        type="file"
        className="hidden"
        multiple={multiple}
        accept={acceptAttribute(tool.accepts)}
        onChange={(e) => void add(e.target.files)}
        data-testid="mobile-file-input"
      />

      {files.length === 0 ? (
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="flex w-full flex-col items-center gap-2 rounded-card border-2 border-dashed bg-surface p-8 active:bg-surface-2"
        >
          <FilePlus2 className="size-8 text-primary" aria-hidden />
          <span className="font-semibold">
            {multiple ? t("mobile.chooseFiles") : t("mobile.chooseFile")}
          </span>
          <span className="text-xs text-text-muted">{tx(tool.def.accepts.label)}</span>
        </button>
      ) : (
        <div className="space-y-2">
          <ul className="space-y-2" aria-label={t("batch.files")}>
            {files.map((file, i) => (
              <li
                key={`${file.name}-${i}`}
                className="flex items-center gap-2 rounded-md border bg-surface p-2"
              >
                <FileText className="size-5 shrink-0 text-text-muted" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{file.name}</p>
                  <p className="text-xs text-text-muted">{formatBytes(file.bytes.length)}</p>
                </div>
                {multiple && (
                  <>
                    <IconButton
                      label={t("file.moveUp", { name: file.name })}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ChevronUp className="size-4" />
                    </IconButton>
                    <IconButton
                      label={t("file.moveDown", { name: file.name })}
                      disabled={i === files.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ChevronDown className="size-4" />
                    </IconButton>
                  </>
                )}
                <IconButton
                  label={t("file.remove", { name: file.name })}
                  onClick={() => setFiles((prev) => prev.filter((_, k) => k !== i))}
                >
                  <X className="size-4" />
                </IconButton>
              </li>
            ))}
          </ul>
          {multiple && files.length < tool.max && (
            <Button variant="secondary" size="sm" onClick={() => input.current?.click()}>
              <FilePlus2 aria-hidden />
              {t("mobile.addMore")}
            </Button>
          )}
        </div>
      )}

      {locked && (
        <div
          className="space-y-3 rounded-card border border-warning/40 bg-warning/10 p-4"
          role="alert"
        >
          <p className="text-sm">
            {locked.wrong
              ? t("file.wrongPassword")
              : t("mobile.passwordFor", { name: locked.file })}
          </p>
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-label={t("file.password")}
            autoFocus
          />
          <Button size="sm" onClick={unlockAndRun} disabled={!password}>
            {t("file.unlock")}
          </Button>
        </div>
      )}

      {tool.signaturePad && <SignaturePad onChange={setSignature} />}

      {describeOptions(tool.schema).length > 0 && (
        <section className="space-y-4 rounded-card border bg-surface p-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-muted">
            {t("tool.options")}
          </h2>
          <OptionsForm schema={tool.schema} value={values} onChange={setValues} pageCount={null} />
        </section>
      )}

      {error && (
        <p
          className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger"
          role="alert"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}

      <div className="bg-bg/95 sticky bottom-0 -mx-4 space-y-1 border-t px-4 py-3 backdrop-blur">
        {phase.kind === "running" ? (
          <div className="space-y-2" role="status">
            <Progress value={phase.percent} />
            <p className="text-center text-sm text-text-muted">{t("progress.title")}</p>
          </div>
        ) : (
          <>
            {blocker && <p className="text-center text-xs text-text-muted">{blocker}</p>}
            <Button
              id="mobile-run"
              size="lg"
              className="w-full"
              disabled={!canRun}
              onClick={() => void run()}
            >
              {tx(tool.def.actionLabel)}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex size-9 items-center justify-center rounded-full text-text-muted active:bg-surface-2 disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function ResultView({
  result,
  onView,
  onStartOver,
}: {
  result: ToolResult;
  onView: (file: OutFile) => void;
  onStartOver: () => void;
}) {
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const save = (file: OutFile) => {
    setError(null);
    saveFile(file).then(
      (ok) => ok && setSaved((s) => ({ ...s, [file.name]: true })),
      (err: unknown) => setError(String(err)),
    );
  };
  return (
    <section className="space-y-5 text-center" aria-live="polite">
      <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-success/15 text-success">
        <CircleCheck className="size-9" aria-hidden />
      </span>
      <div>
        <h1 className="text-xl font-semibold">{t("result.title")}</h1>
        <p className="mt-1 text-sm" data-testid="mobile-summary">
          {result.summary}
        </p>
      </div>
      {result.keptOriginal && (
        <p className="flex items-start gap-2 rounded-md bg-surface-2 px-4 py-3 text-left text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          {t("mobile.keptOriginal")}
        </p>
      )}
      <ul className="space-y-2 text-left">
        {result.files.map((file) => (
          <li key={file.name} className="space-y-2 rounded-md border bg-surface p-3">
            <p className="truncate font-medium" title={file.name}>
              {file.name}
            </p>
            <p className="text-xs text-text-muted">{formatBytes(file.bytes.length)}</p>
            <div className="flex gap-2">
              <Button className="flex-1" onClick={() => save(file)}>
                <Save aria-hidden />
                {saved[file.name] ? t("mobile.saved") : t("mobile.save")}
              </Button>
              {file.mime === "application/pdf" && (
                <Button variant="secondary" className="flex-1" onClick={() => onView(file)}>
                  <Eye aria-hidden />
                  {t("mobile.view")}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <Button variant="ghost" onClick={onStartOver}>
        <RotateCcw aria-hidden />
        {t("result.startOver")}
      </Button>
    </section>
  );
}
