import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileUp, ImagePlus, Loader2, MapPin, Pentagon, Square, Undo2, XCircle } from "lucide-react";
import * as api from "./api";
import type { NewItem, Polygon } from "./types";
import GeoMap from "./GeoMap";
import { batches, IMPORT_LIMITS, parseImport, type ImportResult } from "./logic/importParse";
import { boxPolygon, polygonFromCorners, polygonIssue } from "./logic/geo";
import { useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, cx, Dialog, Notice, Segmented } from "./ui";

type Mode = "photos" | "map" | "import";
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_PHOTO = 12 * 1024 * 1024;
const YEARS = (() => {
  const now = new Date().getFullYear();
  return Array.from({ length: 9 }, (_, i) => now - 1 - i);
})();

function YearSelect({ value, onChange }: { value: number | ""; onChange: (v: number | "") => void }) {
  const { t, lang } = useIT();
  return (
    <label className="inline-flex items-center gap-2 text-[14px] font-semibold">
      {t("year")}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : "")}
        className="min-h-11 rounded-xl border border-[var(--ip-line-strong)] bg-white px-2 text-base font-normal"
        data-testid="add-year"
      >
        <option value="">–</option>
        {YEARS.map((y) => (
          <option key={y} value={y}>{lang === "TH" ? `พ.ศ. ${y + 543}` : y}</option>
        ))}
      </select>
    </label>
  );
}

// ------------------------------------------------------------------ photos
interface Up {
  id: number;
  file: File;
  state: "waiting" | "sending" | "checking" | "done" | "failed";
  progress: number;
  error?: string;
}

function PhotoUpload({ setId, onAdded }: { setId: string; onAdded: (n: number) => void }) {
  const { t } = useIT();
  const { errText } = useInterp();
  const [ups, setUps] = useState<Up[]>([]);
  const [year, setYear] = useState<number | "">("");
  const [running, setRunning] = useState(false);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  const addFiles = useCallback((files: FileList | File[]) => {
    const list = Array.from(files).map<Up>((file) => {
      seq.current += 1;
      const bad = !PHOTO_TYPES.includes(file.type) ? t("upBadType") : file.size > MAX_PHOTO ? t("upTooBig") : undefined;
      return { id: seq.current, file, state: bad ? "failed" : "waiting", progress: 0, error: bad };
    });
    setUps((u) => [...u, ...list]);
  }, [t]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
      if (files.length) {
        e.preventDefault();
        addFiles(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFiles]);

  const patch = (id: number, p: Partial<Up>) => setUps((u) => u.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const uploadOne = async (u: Up) => {
    try {
      patch(u.id, { state: "sending", progress: 0, error: undefined });
      const slot = await api.photoUploadUrl(setId, { content_type: u.file.type, file_size_bytes: u.file.size, ...(year ? { year } : {}) });
      await api.putBytes(slot, u.file, (f) => patch(u.id, { progress: f }));
      patch(u.id, { state: "checking", progress: 1 });
      await api.photoComplete(setId, slot.item_id);
      patch(u.id, { state: "done" });
      return true;
    } catch (e) {
      patch(u.id, { state: "failed", error: errText(e) });
      return false;
    }
  };

  const start = async (only?: Up[]) => {
    const queue = (only ?? ups).filter((u) => u.state === "waiting" || (only && u.state === "failed" && !u.error?.includes("12 MB") && PHOTO_TYPES.includes(u.file.type)));
    if (!queue.length) return;
    setRunning(true);
    let ok = 0;
    let i = 0;
    const worker = async () => {
      while (i < queue.length) {
        const u = queue[i++];
        if (await uploadOne(u)) ok++;
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setRunning(false);
    if (ok) onAdded(ok);
  };

  const waiting = ups.filter((u) => u.state === "waiting").length;
  const failed = ups.filter((u) => u.state === "failed" && PHOTO_TYPES.includes(u.file.type) && u.file.size <= MAX_PHOTO);
  const done = ups.filter((u) => u.state === "done").length;
  return (
    <div className="space-y-3">
      <Notice tone="warn" testId="google-note">
        <span className="inline-flex items-start gap-2"><AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden />{t("googleNote")}</span>
      </Notice>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          addFiles(e.dataTransfer.files);
        }}
        className={cx("rounded-2xl border-2 border-dashed px-4 py-6 text-center space-y-2 transition-colors duration-150", drag ? "border-[var(--ip-primary)] bg-[var(--ip-primary-tint)]" : "border-[var(--ip-line-strong)] bg-[#f8fafb]")}
      >
        <button type="button" className={btn.primary} onClick={() => input.current?.click()} disabled={running}>
          <ImagePlus size={18} aria-hidden /> {t("pickPhotos")}
        </button>
        <p className="text-[14px] text-[var(--ip-muted)]">{t("dropPhotos")}</p>
        <p className="text-[13px] text-[var(--ip-faint)]">{t("photoTypes")}</p>
        <input ref={input} type="file" accept={PHOTO_TYPES.join(",")} multiple className="sr-only" onChange={(e) => e.target.files && addFiles(e.target.files)} data-testid="photo-input" aria-label={t("pickPhotos")} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <YearSelect value={year} onChange={setYear} />
        {ups.length > 0 && <span className="text-[14px] text-[var(--ip-muted)]" aria-live="polite">{t("upSummary", { ok: done, n: ups.length })}</span>}
      </div>
      {ups.length > 0 && (
        <ul className="divide-y divide-[var(--ip-line)] rounded-xl border border-[var(--ip-line)] max-h-60 overflow-y-auto ip-scroll" data-testid="upload-list">
          {ups.map((u) => (
            <li key={u.id} className="flex items-center gap-3 px-3 py-2 text-[14px]" data-state={u.state}>
              {u.state === "done" ? <CheckCircle2 size={18} className="text-[var(--ip-ok-ink)] shrink-0" aria-hidden /> : u.state === "failed" ? <XCircle size={18} className="text-[var(--ip-danger)] shrink-0" aria-hidden /> : u.state === "waiting" ? <span className="w-[18px]" /> : <Loader2 size={18} className="animate-spin shrink-0" aria-hidden />}
              <span className="flex-1 min-w-0 truncate">{u.file.name}</span>
              <span className={cx("shrink-0 text-[13px]", u.state === "failed" ? "text-[var(--ip-danger)] max-w-[55%] text-right" : "text-[var(--ip-muted)]")}>
                {u.state === "waiting" ? t("upWaiting") : u.state === "sending" ? t("upSending", { p: Math.round(u.progress * 100) }) : u.state === "checking" ? t("upChecking") : u.state === "done" ? t("upDone") : t("upFailed", { e: u.error ?? "" })}
              </span>
              {u.state === "sending" && (
                <span className="w-16 h-1.5 rounded-full bg-[var(--ip-press)] overflow-hidden shrink-0" aria-hidden>
                  <span className="block h-full bg-[var(--ip-primary)]" style={{ width: `${Math.round(u.progress * 100)}%` }} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {failed.length > 0 && !running && (
          <button type="button" className={btn.secondary} onClick={() => start(failed)}>{t("upRetryFailed")}</button>
        )}
        <button type="button" className={btn.primary} disabled={!waiting || running} onClick={() => start()} data-testid="upload-start">
          {running && <Loader2 size={16} className="animate-spin" aria-hidden />} {t("uploadStart", { n: waiting })}
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ create in batches
async function createAll(setId: string, items: NewItem[], onProgress: (done: number) => void): Promise<number> {
  let done = 0;
  for (const b of batches(items)) {
    const r = await api.createItems(setId, b);
    done += r.created;
    onProgress(done);
  }
  return done;
}

// ------------------------------------------------------------------ map
type DrawMode = "point" | "plot" | "box";
function MapAdd({ setId, onAdded, near }: { setId: string; onAdded: (n: number) => void; near?: [number, number] | null }) {
  const { t } = useIT();
  const { errText } = useInterp();
  const [mode, setMode] = useState<DrawMode>("point");
  const [points, setPoints] = useState<[number, number][]>([]);
  const [plots, setPlots] = useState<Polygon[]>([]);
  const [corners, setCorners] = useState<number[][]>([]);
  const [year, setYear] = useState<number | "">("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const finishPlot = (cs: number[][]) => {
    const p = polygonFromCorners(cs);
    const issue = polygonIssue(p, IMPORT_LIMITS.plotMaxKm2, IMPORT_LIMITS.plotMaxVertices);
    if (issue) {
      setErr(t(`issue_${issue}` as IKey));
      return;
    }
    setErr(null);
    setPlots((x) => [...x, p]);
    setCorners([]);
  };
  const onClick = (c: [number, number]) => {
    if (mode === "point") setPoints((p) => [...p, c]);
    else if (mode === "box") {
      if (!corners.length) setCorners([c]);
      else {
        const p = boxPolygon(corners[0], c);
        const issue = polygonIssue(p, IMPORT_LIMITS.plotMaxKm2, IMPORT_LIMITS.plotMaxVertices);
        if (issue) setErr(t(`issue_${issue}` as IKey));
        else {
          setErr(null);
          setPlots((x) => [...x, p]);
        }
        setCorners([]);
      }
    } else setCorners((cs) => [...cs, c]);
  };
  const undo = () => {
    if (corners.length) setCorners((c) => c.slice(0, -1));
    else if (mode === "point" && points.length) setPoints((p) => p.slice(0, -1));
    else if (plots.length) setPlots((p) => p.slice(0, -1));
    else if (points.length) setPoints((p) => p.slice(0, -1));
  };
  const add = async () => {
    setBusy(true);
    setErr(null);
    const y = year ? { year } : {};
    const items: NewItem[] = [
      ...points.map((c): NewItem => ({ kind: "point", lon: c[0], lat: c[1], ...y })),
      ...plots.map((g): NewItem => ({ kind: "plot", geometry: g, ...y })),
    ];
    try {
      const n = await createAll(setId, items, () => undefined);
      setPoints([]);
      setPlots([]);
      onAdded(n);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const total = points.length + plots.length;
  return (
    <div className="space-y-3">
      <p className="text-[14px] text-[var(--ip-muted)]">{t("mapAddHint")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label={t("addOnMap")}
          value={mode}
          onChange={(m) => {
            setMode(m);
            setCorners([]);
          }}
          options={[
            { value: "point", label: t("modePoint") },
            { value: "plot", label: t("modePlot") },
            { value: "box", label: t("modeBox") },
          ]}
        />
        <button type="button" className={btn.icon} onClick={undo} aria-label={t("undo")} title={t("undo")} disabled={!corners.length && !total}>
          <Undo2 size={20} aria-hidden />
        </button>
        {mode === "plot" && corners.length >= 3 && (
          <button type="button" className={btn.secondary} onClick={() => finishPlot(corners)} data-testid="finish-shape">
            <Pentagon size={16} aria-hidden /> {t("finishShape")}
          </button>
        )}
      </div>
      <GeoMap
        className="h-[46vh] min-h-64 rounded-xl"
        ariaLabel={t("addOnMap")}
        onMapClick={onClick}
        center={near}
        drawing={corners}
        drawClosed={mode === "plot" && corners.length >= 3}
        pendingPoints={points}
        pendingPlots={plots}
        testId="add-map"
      />
      {err && <Notice tone="error">{err}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <YearSelect value={year} onChange={setYear} />
        <span className="flex-1 text-[14px] text-[var(--ip-muted)] inline-flex items-center gap-2">
          <MapPin size={16} aria-hidden /> <Square size={14} aria-hidden /> {t("pendingItems", { p: points.length, g: plots.length })}
        </span>
        <button type="button" className={btn.primary} onClick={add} disabled={!total || busy} data-testid="map-add">
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} {t("addThese")}
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ import
function ImportFile({ setId, onAdded }: { setId: string; onAdded: (n: number) => void }) {
  const { t } = useIT();
  const { errText } = useInterp();
  const [res, setRes] = useState<ImportResult | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [year, setYear] = useState<number | "">("");
  const [name, setName] = useState("");
  const [text, setText] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (text === null) return;
    try {
      setRes(parseImport(name, text, year || undefined));
      setFileErr(null);
    } catch (e) {
      setRes(null);
      setFileErr(t(`err_${(e as Error).message}` as IKey));
    }
  }, [text, name, year, t]);

  const onFile = async (f: File) => {
    setErr(null);
    if (f.size > IMPORT_LIMITS.maxFileBytes) {
      setFileErr(t("err_too_big"));
      setRes(null);
      return;
    }
    setName(f.name);
    setText(await f.text());
  };
  const pts = res?.items.filter((i) => i.kind === "point") ?? [];
  const plots = res?.items.filter((i): i is Extract<NewItem, { kind: "plot" }> => i.kind === "plot") ?? [];
  const previewPts = useMemo(() => pts.slice(0, 2000).map((p) => [(p as { lon: number }).lon, (p as { lat: number }).lat] as [number, number]), [pts]);
  const previewPlots = useMemo(() => plots.slice(0, 500).map((p) => p.geometry), [plots]);
  const importIt = async () => {
    if (!res) return;
    setErr(null);
    setProgress(0);
    try {
      const n = await createAll(setId, res.items, setProgress);
      onAdded(n);
      setRes(null);
      setText(null);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setProgress(null);
    }
  };
  const probText = (p: ImportResult["problems"][number]) =>
    p.kind === "bad_shape"
      ? t("prob_bad_shape", { r: p.row, i: t(`issue_${p.issue}` as IKey) })
      : p.kind === "unsupported_geometry"
        ? t("prob_unsupported_geometry", { r: p.row, t: p.type })
        : t(`prob_${p.kind}` as IKey, { r: p.row });
  const noteText = (n: string) => {
    if (n.startsWith("swapped:")) return t("note_swapped", { n: n.split(":")[1] });
    if (n === "truncated") return t("note_truncated", { n: IMPORT_LIMITS.maxItems });
    return t(`note_${n}` as IKey);
  };
  return (
    <div className="space-y-3">
      <p className="text-[14px] text-[var(--ip-muted)]">{t("importHint", { n: IMPORT_LIMITS.maxItems.toLocaleString("en-US") })}</p>
      <div className="flex flex-wrap items-center gap-3">
        <label className={cx(btn.primary, "cursor-pointer")}>
          <FileUp size={18} aria-hidden /> {t("pickFile")}
          <input type="file" accept=".csv,.tsv,.txt,.geojson,.json,application/geo+json,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} data-testid="import-input" />
        </label>
        {name && <span className="text-[14px] truncate max-w-[50%]">{name}</span>}
        <YearSelect value={year} onChange={setYear} />
      </div>
      {fileErr && <Notice tone="error">{fileErr}</Notice>}
      {res && (
        <div className="space-y-2" data-testid="import-preview">
          <Notice tone={res.items.length ? "ok" : "warn"}>{t("importReady", { p: pts.length, g: plots.length })}</Notice>
          {res.notes.map((n) => <Notice key={n} tone="info">{noteText(n)}</Notice>)}
          {res.problems.length > 0 && (
            <details className="rounded-xl border border-[var(--ip-warn-line)] bg-[var(--ip-warn-bg)] px-3 py-2 text-[14px] text-[var(--ip-warn-ink)]" open={res.problems.length <= 5}>
              <summary className="cursor-pointer font-semibold min-h-8">{t("importProblems", { n: res.problems.length })}</summary>
              <ul className="mt-1 space-y-0.5">
                {res.problems.slice(0, 30).map((p, i) => <li key={i}>{probText(p)}</li>)}
                {res.problems.length > 30 && <li>…</li>}
              </ul>
            </details>
          )}
          {res.items.length > 0 && (
            <GeoMap className="h-64 rounded-xl" ariaLabel={t("preview")} pendingPoints={previewPts} pendingPlots={previewPlots} fitKey={name + res.items.length} testId="import-map" />
          )}
          {err && <Notice tone="error">{err}</Notice>}
          <div className="flex justify-end">
            <button type="button" className={btn.primary} disabled={!res.items.length || progress !== null} onClick={importIt} data-testid="import-do">
              {progress !== null && <Loader2 size={16} className="animate-spin" aria-hidden />}
              {progress !== null ? t("importing", { d: progress, n: res.items.length }) : t("importDo", { n: res.items.length })}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AddItemsDialog({ setId, onClose, onAdded, near, initialMode = "photos" }: { setId: string; onClose: () => void; onAdded: () => void; near?: [number, number] | null; initialMode?: Mode }) {
  const { t } = useIT();
  const { toast } = useInterp();
  const [mode, setMode] = useState<Mode>(initialMode);
  const added = (n: number) => {
    toast(t("added", { n }));
    onAdded();
  };
  return (
    <Dialog title={t("addItems")} onClose={onClose} wide testId="add-dialog">
      <div className="space-y-4">
        <Segmented
          label={t("addItems")}
          value={mode}
          onChange={setMode}
          options={[
            { value: "photos", label: t("addPhotos") },
            { value: "map", label: t("addOnMap") },
            { value: "import", label: t("addImport") },
          ]}
        />
        {mode === "photos" && <PhotoUpload setId={setId} onAdded={added} />}
        {mode === "map" && <MapAdd setId={setId} onAdded={added} near={near} />}
        {mode === "import" && <ImportFile setId={setId} onAdded={added} />}
      </div>
    </Dialog>
  );
}

