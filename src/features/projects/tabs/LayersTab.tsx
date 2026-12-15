import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AlertTriangle, BookmarkPlus, Building2, CheckCircle2, ChevronDown, Download, Eye, EyeOff, FileUp, FolderOpen, Image as ImageIcon, Loader2, Pencil, Route, Tag, Trash2, Upload, Wand2, X,
} from "lucide-react";
import { Globe, Lock, Mountain, Palette, Users } from "lucide-react";
import * as api from "../projectsApi";
import type { FileCategory, Layer, LayerStyle, LayerVisibility, MapDetailRole, ProjectFile, TemplateLayerPatchPayload, UpdateLayerPayload } from "../types";
import { mayWrite } from "../accessApi";
import { useT, type StringKey } from "../strings";
import { extOf, fmtBytes, fmtDate, isHexColor } from "../format";
import { useWorkspace } from "../workspace";
import { trackPending } from "../pending";
import { Keep } from "../components/ThaiKeep";
import { btn, cardCls, cx, EmptyState, ErrorBox, inputCls, LoadingBlock, Sheet, Spinner, useFeedback } from "../components/ui";
import { AppSelect } from "@/components/ui/AppSelect";
import { JobRow } from "../components/Activity";
import { PlaceholderBlocks } from "../components/PageProgress";
import { useProjectsApp, useProjectsEvent } from "../appState";
import { featureName, fetchLayerGeojson, isLineGeometry, lineFeatures, lineLengthKm } from "../map/geometry";
import { IOS_LARGE_BYTES, canConvertInBrowser, deviceProfile, estimatedOutputBytes } from "../raster/browserSupport";
import { LayerGroupSection, splitGroups, useCollapsedGroups, type LayerGroup } from "../map/LayerGroups";
import { RegisterMapDetailSheet, RegisterTerrainSheet, TerrainAdminSection, activeArchiveRole, useTemplateTerrain } from "./TerrainAdmin";
import { ColorByMarker, LayerMarker, layerIcon } from "../map/layerIcons";
import { parseColorBy } from "../map/colorBy";
import { LayerStyleEditor, isStylable, saveLayerStyle } from "../map/LayerStyleEditor";

const VECTOR_EXT = ["geojson", "json", "kml", "kmz", "zip", "gpx", "csv", "gpkg", "dxf"];
const TIF_EXT = ["tif", "tiff"];
const isTif = (name: string) => TIF_EXT.includes(extOf(name));
const CONVERTIBLE_EXT = [...VECTOR_EXT, "tif", "tiff", "pmtiles"];
const MAX_IMPORT = 50 * 1024 * 1024;

export const CRS_OPTIONS = [
  { value: "", th: "อัตโนมัติ", en: "Auto-detect" },
  { value: "EPSG:4326", th: "EPSG:4326 (WGS84 ละติจูด/ลองจิจูด)", en: "EPSG:4326 (WGS84 lat/lon)" },
  { value: "EPSG:32647", th: "EPSG:32647 (UTM 47N)", en: "EPSG:32647 (UTM 47N)" },
  { value: "EPSG:32648", th: "EPSG:32648 (UTM 48N)", en: "EPSG:32648 (UTM 48N)" },
  { value: "EPSG:24047", th: "EPSG:24047 (Indian 1975 / UTM 47N)", en: "EPSG:24047 (Indian 1975 / UTM 47N)" },
];

function categoryFor(name: string): FileCategory {
  const e = extOf(name);
  if (["tif", "tiff", "pmtiles", "las", "laz", "ecw", "jp2", "obj", "ply", "mbtiles"].includes(e)) return "drone";
  if (["dwg", "dxf", "dgn"].includes(e)) return "cad";
  if (["geojson", "json", "kml", "kmz", "zip", "gpx", "shp", "gpkg", "csv"].includes(e)) return "gis";
  if (["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt"].includes(e)) return "document";
  if (["jpg", "jpeg", "png", "webp", "heic"].includes(e)) return "photo";
  return "other";
}

interface ConvertNote {
  name: string;
  message: string;
  warnings: string[];
  error?: { status: number | null; detail: string; tif: boolean };
}

export const LAYER_VISIBILITIES: readonly LayerVisibility[] = ["public", "internal", "restricted"];

const VIS_TONE: Record<LayerVisibility, string> = {
  public: "bg-emerald-50 text-emerald-900 ring-emerald-300",
  internal: "bg-sky-50 text-sky-900 ring-sky-200",
  restricted: "bg-rose-50 text-rose-900 ring-rose-300",
};
const VIS_ICON: Record<LayerVisibility, typeof Globe> = { public: Globe, internal: Users, restricted: Lock };

/** The layer's Visibility label (ระดับการมองเห็น) with its Thai gloss; a layer without one (older server) reads "not set". */
export function VisibilityChip({ value }: { value: LayerVisibility | null | undefined }) {
  const { t } = useT();
  if (!value) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset bg-slate-50 text-slate-600 ring-slate-200" title={`${t("visLabel")}: ${t("visNotSetHint")}`} data-testid="layer-visibility" data-visibility="unset">
        <span className="sr-only">{t("visLabel")}: </span>{t("visNotSet")}
      </span>
    );
  }
  const Icon = VIS_ICON[value];
  const hint = t(`vis_${value}Hint` as StringKey);
  return (
    <span
      className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset", VIS_TONE[value])}
      title={`${t("visLabel")}: ${hint}`}
      data-testid="layer-visibility"
      data-visibility={value}
    >
      <Icon size={12} aria-hidden />
      <span className="sr-only">{t("visLabel")}: </span>
      {t(`vis_${value}` as StringKey)}
      <span className="sr-only"> — {hint}</span>
    </span>
  );
}

export default function LayersTab() {
  const { t, lang } = useT();
  const {
    project, layers, layersError, reloadLayers, setLayers, access, templateAdmin,
    noteError, storageUnavailable, reloadProject, reloadPoints, layerOpacity, setLayerOpacity,
  } = useWorkspace();
  // Template-wide tools (template layers, promote, terrain, 3D detail): system admin only.
  const isAdmin = templateAdmin;
  // SPEC-B section 8: editing controls with can.edit_layers, the file library with can.files, the centreline
  // with can.manage_settings, the Visibility setter with can.set_visibility.
  const canEditLayers = mayWrite(access, "edit_layers");
  const showFiles = access.can.files;
  const canWriteFiles = access.can.files;
  const canSetCenterlineHere = mayWrite(access, "manage_settings");
  const canSetVisibility = mayWrite(access, "set_visibility");
  const { toast, confirm } = useFeedback();
  const [files, setFiles] = useState<ProjectFile[] | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const { uploads } = useProjectsApp();
  const jobs = uploads.jobs.filter((j) => j.projectId === project.id);
  const [convertNote, setConvertNote] = useState<ConvertNote | null>(null);
  const [downloadLink, setDownloadLink] = useState<{ url: string; name: string } | null>(null);
  const [crs, setCrs] = useState("");
  const [split, setSplit] = useState(true);
  const [keepOriginalTif, setKeepOriginalTif] = useState(false);
  const [drag, setDrag] = useState(false);
  const [centerlineFor, setCenterlineFor] = useState<Layer | null>(null);
  // Unset the project's centerline (settings.centerline = null): the server clears every point's km.
  const clearCenterline = async (l: Layer) => {
    if (!(await confirm(t("clearCenterlineConfirm", { name: l.name }), { danger: true, confirmLabel: t("clearCenterline") }))) return;
    try {
      await api.updateProject(project.id, { settings: { centerline: null } });
      await Promise.all([reloadProject(), reloadPoints()]);
      toast(t("centerlineCleared"));
    } catch (err) {
      toast(api.errorText(noteError(err), t), "error");
    }
  };
  const [converting, setConverting] = useState<string | null>(null);
  const inputId = useId();
  const libInputRef = useRef<HTMLInputElement>(null);
  const groupState = useCollapsedGroups("manage");
  // Loaded for everyone who can convert files, so the terrain file never offers "convert to layer".
  const terrainAdmin = useTemplateTerrain(project.id, canWriteFiles && Boolean(project.template));
  const activeRole = (f: ProjectFile) => activeArchiveRole(f, terrainAdmin.terrain, terrainAdmin.mapDetail, terrainAdmin.surface);
  const isActiveTerrain = (f: ProjectFile) => activeRole(f) === "terrain";
  const [terrainFile, setTerrainFile] = useState<ProjectFile | null>(null);
  const [surfaceFile, setSurfaceFile] = useState<ProjectFile | null>(null);
  const [mapDetailFile, setMapDetailFile] = useState<{ file: ProjectFile; role: MapDetailRole } | null>(null);
  const canUseAsTerrain = (f: ProjectFile) => isAdmin && Boolean(project.template) && extOf(f.filename) === "pmtiles";
  /** Admins only: the detailed map's two actions on a .pmtiles file not in 3D use; the backend checks the kind. */
  const mapDetailActions = (f: ProjectFile) => (canUseAsTerrain(f) ? {
    onMapDetail: (role: MapDetailRole) => setMapDetailFile({ file: f, role }),
    activeMapDetail: activeRole(f) === "buildings" || activeRole(f) === "detail" ? (activeRole(f) as MapDetailRole) : null,
    onSurface: () => setSurfaceFile(f),
    activeSurface: activeRole(f) === "surface",
  } : {});

  const loadFiles = useCallback(async () => {
    if (!showFiles) return; // below editor the library is not offered (the server answers 403)
    try {
      setFiles(await api.listFiles(project.id));
      setFilesError(null);
    } catch (err) {
      setFilesError(noteError(err).message);
    }
  }, [project.id, noteError, showFiles]);
  const tRef = useRef(t);
  tRef.current = t;
  useEffect(() => {
    // first load only: refreshes after uploads are background work
    trackPending("layers", loadFiles(), { label: tRef.current("ldFiles") });
  }, [loadFiles]);
  // Uploads run in the app-level provider (they survive tab switches): refresh when one lands.
  useProjectsEvent((ev) => {
    if (ev.projectId !== project.id) return;
    if (ev.type === "fileUploaded") setFiles((prev) => (prev ? [ev.file, ...prev.filter((f) => f.id !== ev.file.id)] : [ev.file]));
    else if (ev.type === "layersChanged") loadFiles();
  });

  /**
   * 404 on a file: deleted meanwhile, or (backend round 2) the source of a layer the role may no longer see.
   * The plain "not found" message, and the list is reloaded so the file disappears. Returns true when handled.
   */
  const fileGone = (e: api.ApiError) => {
    if (e.status !== 404) return false;
    toast(t("fileNotFound"), "error");
    void loadFiles();
    return true;
  };

  const uploaderOf = (f: ProjectFile) => {
    const m = project.members.find((x) => x.user_id === f.created_by);
    return f.created_by_name || m?.name || m?.email || f.created_by_email || "—";
  };

  const reprocess = async (l: Layer) => {
    try {
      await api.reprocessLayer(project.id, l.id);
      toast(t("convertQueued"));
      await reloadLayers();
    } catch (err) {
      toast(noteError(err).message, "error");
    }
  };

  const runImport = (file: File) => uploads.addImport(project.id, file, { crs, split });
  const runLibrary = (file: File) => uploads.addLibrary(project.id, file, { category: categoryFor(file.name) });

  // GeoTIFF → PMTiles in the browser → upload → raster layer (the server cannot convert rasters).
  const runRaster = async (file: File) => {
    if (!canConvertInBrowser()) {
      toast(`${file.name}: ${t("rasterNoBrowser")}`, "error");
      runLibrary(file);
      return;
    }
    // iPhone/iPad and low-memory devices keep the whole archive in RAM: warn on big inputs or outputs
    const prof = deviceProfile();
    if (prof.ios || prof.lowMemory) {
      const out = estimatedOutputBytes(file.size, !prof.ios); // iOS Safari cannot encode WebP
      const budget = prof.outputBudgetBytes;
      if (file.size > IOS_LARGE_BYTES || (budget !== null && out > budget * 0.8)) {
        const gb = (file.size / 1024 ** 3).toFixed(1);
        const outGb = (out / 1024 ** 3).toFixed(1);
        if (!(await confirm(t("rasterIosLarge", { name: file.name, gb, out: outGb }), { confirmLabel: t("confirm") }))) return;
      }
    }
    uploads.addRaster(project.id, file, { keepOriginal: keepOriginalTif });
  };

  const handleFiles = async (list: FileList | File[] | null, forceLibrary = false) => {
    if (!list) return;
    for (const file of Array.from(list)) {
      const e = extOf(file.name);
      if (!forceLibrary && VECTOR_EXT.includes(e)) {
        if (file.size > MAX_IMPORT) {
          toast(`${file.name}: ${t("tooBigVector")}`, "info");
          runLibrary(file);
        } else runImport(file);
      } else if (!forceLibrary && isTif(file.name)) {
        await runRaster(file);
      } else {
        if (isTif(file.name)) toast(`${file.name}: ${t("tifUploadedHint")}`, "info");
        runLibrary(file);
      }
    }
  };

  const convert = async (f: ProjectFile) => {
    setConverting(f.id);
    setConvertNote(null);
    try {
      const res = await api.layerFromFile(project.id, f.id, { crs: crs || undefined });
      const created = "layers" in res ? res.layers : [res];
      const warnings = "warnings" in res ? res.warnings : [];
      const queued = created.some((l) => l.kind === "raster" && l.status !== "ready");
      toast(queued ? t("convertQueued") : t("importDone", { n: created.length }));
      if (warnings.length) setConvertNote({ name: f.filename, message: t("importDone", { n: created.length }), warnings });
      await reloadLayers();
    } catch (err) {
      const e = noteError(err);
      if (fileGone(e)) return;
      if (e.status === 422 || e.status === 413 || e.status === 409) {
        // Server guidance (e.g. GeoTIFF conversion disabled in production): show it in full, not in a toast.
        setConvertNote({ name: f.filename, message: "", warnings: [], error: { status: e.status, detail: e.message, tif: isTif(f.filename) } });
      } else toast(e.message, "error");
    } finally {
      setConverting(null);
    }
  };

  // iOS Safari blocks window.open after an await: fall back to a link the user taps.
  const download = async (f: ProjectFile) => {
    try {
      const { url } = await api.getFileDownload(project.id, f.id);
      if (!api.openDownloadUrl(url)) setDownloadLink({ url, name: f.filename });
    } catch (err) {
      const e = noteError(err);
      if (!fileGone(e)) toast(e.message, "error");
    }
  };

  const removeFile = async (f: ProjectFile) => {
    if (!(await confirm(t("confirmDelete", { name: f.filename }), { danger: true, confirmLabel: t("delete") }))) return;
    try {
      await api.deleteFile(project.id, f.id);
      setFiles((prev) => prev?.filter((x) => x.id !== f.id) ?? prev);
    } catch (err) {
      const e = noteError(err);
      if (!fileGone(e)) toast(e.message, "error");
    }
  };

  const patchLayer = async (l: Layer, change: UpdateLayerPayload) => {
    const before = layers;
    if (l.is_template) {
      if (!isAdmin) return;
      const tplId = l.id.replace(/^tpl-/, "");
      const tplPatch: TemplateLayerPatchPayload = {};
      if (change.name !== undefined) tplPatch.name = change.name;
      if (change.visible !== undefined) tplPatch.default_visible = change.visible;
      if (change.style !== undefined && l.kind === "vector") tplPatch.style = change.style;
      setLayers((prev) => prev?.map((x) => x.id === l.id ? { ...x, ...change } : x) ?? prev);
      try {
        await api.updateTemplateLayer(tplId, tplPatch);
        await reloadLayers();
      } catch (err) {
        setLayers(before);
        toast(noteError(err).message, "error");
      }
      return;
    }
    setLayers((prev) => prev?.map((x) => (x.id === l.id ? { ...x, ...change } : x)) ?? prev);
    try {
      const updated = await api.updateLayer(project.id, l.id, change);
      setLayers((prev) => prev?.map((x) => (x.id === l.id ? { ...x, ...updated, geojson: undefined } : x)) ?? prev);
    } catch (err) {
      setLayers(before);
      toast(noteError(err).message, "error");
    }
  };

  // Style of any vector layer, saved for this project (PATCH …/layers/{id}/style), as in the map's layer panel.
  const styleLayer = (l: Layer, patch: LayerStyle | null) => {
    if (patch && typeof patch.opacity === "number") setLayerOpacity(l.id, patch.opacity);
    void saveLayerStyle({
      projectId: project.id,
      layer: l,
      patch,
      apply: (update) => setLayers((prev) => prev?.map((x) => (x.id === l.id ? update(x) : x)) ?? prev),
      onError: (err) => toast(t("styleSaveFailed", { name: l.name, msg: noteError(err).message }), "error"),
    }).then((out) => {
      if (out && patch === null) {
        setLayerOpacity(l.id, typeof out.style?.opacity === "number" ? out.style.opacity : 0.9);
        toast(t("styleResetDone", { name: l.name }), "success");
      }
    });
  };

  const removeLayer = async (l: Layer) => {
    if (l.is_template && !isAdmin) return;
    if (!(await confirm(t("confirmDelete", { name: l.name }), { danger: true, confirmLabel: t("delete") }))) return;
    try {
      if (l.is_template) {
        await api.deleteTemplateLayer(l.id.replace(/^tpl-/, ""));
      } else {
        await api.deleteLayer(project.id, l.id);
      }
      setLayers((prev) => prev?.filter((x) => x.id !== l.id) ?? prev);
      if (project.settings.centerline?.layer_id === l.id) reloadProject();
    } catch (err) {
      toast(noteError(err).message, "error");
    }
  };

  /** Admin: show or hide a whole group by default (template defaults apply to every project of the template). */
  const setGroupDefault = async (g: LayerGroup, visible: boolean) => {
    if (!isAdmin) return;
    if (!(await confirm(t(visible ? "layerGroupDefaultOn" : "layerGroupDefaultOff", { name: g.name }), { confirmLabel: t("confirm") }))) return;
    try {
      for (const l of g.layers) {
        if (l.visible !== visible) await api.updateTemplateLayer(l.id.replace(/^tpl-/, ""), { default_visible: visible });
      }
    } catch (err) {
      toast(noteError(err).message, "error");
    }
    await reloadLayers();
  };

  /** Admin/owner: label a layer public / internal / restricted (confirm before making it public). */
  const changeVisibility = async (l: Layer, next: LayerVisibility) => {
    if (!canSetVisibility || next === l.visibility) return;
    if (next === "public" && !(await confirm(t("visMakePublicConfirm", { name: l.name }), { confirmLabel: t("visMakePublic") }))) return;
    try {
      const updated = await api.setLayerVisibility(project.id, l.id, next);
      setLayers((prev) => prev?.map((x) => (x.id === l.id ? { ...x, ...updated, geojson: undefined } : x)) ?? prev);
      toast(t("visSaved", { level: t(`vis_${updated.visibility ?? next}` as StringKey) }));
    } catch (err) {
      toast(api.errorText(noteError(err), t), "error");
    }
  };

  const promoteLayer = async (l: Layer) => {
    if (!isAdmin || !project.template) return;
    if (!(await confirm(t("confirmPromoteTemplate", { name: l.name }), { confirmLabel: t("promoteToTemplate") }))) return;
    try {
      await api.promoteLayerToTemplate(project.id, l.id, {
        name: l.name,
        default_visible: l.visible,
        opacity: l.style?.opacity ?? l.opacity ?? 1,
      });
      toast(t("promotedToTemplate"));
      await reloadLayers();
    } catch (err) {
      toast(noteError(err).message, "error");
    }
  };

  return (
    <div className="max-w-6xl mx-auto p-3 sm:p-5 space-y-5 pb-10">
      {storageUnavailable && <ErrorBox tone="warn" message={t("storageUnavailable")} />}

      {canEditLayers && (
        <section className={cx(cardCls, "p-4 space-y-4")} aria-labelledby={`${inputId}-h`}>
          <h2 id={`${inputId}-h`} className="text-base font-bold text-slate-900">
            {t("importTitle")}
          </h2>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              handleFiles(e.dataTransfer.files);
            }}
            className={cx(
              "rounded-2xl border-2 border-dashed p-5 sm:p-8 text-center transition-colors",
              drag ? "border-emerald-500 bg-emerald-50" : "border-slate-300 bg-slate-50",
            )}
          >
            <FileUp size={32} className="mx-auto text-slate-400" aria-hidden />
            <p className="mt-2 text-sm text-slate-700">
              <span className="hidden sm:inline">{t("dropHere")} </span>
              <label htmlFor={inputId} className="font-semibold text-emerald-700 underline underline-offset-2 cursor-pointer">
                {t("chooseFiles")}
              </label>
            </p>
            <input
              id={inputId}
              type="file"
              multiple
              className="sr-only"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <p className="mt-2 text-xs text-slate-500 max-w-2xl mx-auto leading-relaxed"><Keep text={t("dropHint")} /></p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1.5 min-w-56 flex-1 sm:flex-none">
              <span className="block text-sm font-semibold text-slate-800">{t("crs")}</span>
              <AppSelect value={crs} onChange={setCrs} options={CRS_OPTIONS.map((o) => ({ value: o.value, label: lang === "EN" ? o.en : o.th }))} />
            </label>
            <label className="flex items-center gap-2 min-h-11 text-sm text-slate-800">
              <input type="checkbox" className="w-5 h-5 accent-emerald-600" checked={split} onChange={(e) => setSplit(e.target.checked)} />
              {t("splitLayers")}
            </label>
            <label className="flex items-center gap-2 min-h-11 text-sm text-slate-800">
              <input type="checkbox" className="w-5 h-5 accent-emerald-600" checked={keepOriginalTif} onChange={(e) => setKeepOriginalTif(e.target.checked)} />
              {t("keepOriginalTif")}
            </label>
            {canWriteFiles && (
              <button type="button" className={cx(btn.secondary, "sm:ml-auto")} onClick={() => libInputRef.current?.click()}>
                <Upload size={18} /> {t("uploadToLibrary")}
              </button>
            )}
            <input
              ref={libInputRef}
              type="file"
              multiple
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                handleFiles(e.target.files, true);
                e.target.value = "";
              }}
            />
          </div>

          {jobs.length > 0 && (
            <ul className="space-y-2" aria-live="polite">
              {jobs.map((j) => (
                <JobRow
                  key={j.id}
                  job={j}
                  onCancel={() => uploads.cancel(j.id)}
                  onDismiss={() => uploads.dismiss(j.id)}
                  onRetry={() => uploads.retry(j.id)}
                  extra={
                    j.stage === "done" && j.kind === "library" && isTif(j.name) ? (
                      <p className="text-xs text-sky-900">{t("tifUploadedHint")}</p>
                    ) : j.stage === "error" && j.kind === "raster" && j.convertFailed ? (
                      <p className="text-xs font-semibold text-rose-900">{t("tifGuide")}</p>
                    ) : undefined
                  }
                />
              ))}
            </ul>
          )}

          {convertNote && (
            <div
              role={convertNote.error ? "alert" : "status"}
              className={cx("rounded-xl border p-3 text-sm space-y-2", convertNote.error ? "border-rose-300 bg-rose-50 text-rose-950" : "border-amber-200 bg-amber-50 text-amber-950")}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden />
                <div className="flex-1 min-w-0 space-y-1">
                  <p className="font-semibold break-all">{convertNote.name}</p>
                  {convertNote.error ? (
                    <>
                      <p className="break-words">
                        {convertNote.error.status ? `HTTP ${convertNote.error.status}: ` : ""}
                        {convertNote.error.detail}
                      </p>
                      {convertNote.error.tif && <p className="font-semibold">{t("tifGuide")}</p>}
                    </>
                  ) : (
                    <>
                      <p>{convertNote.message}</p>
                      <ul className="list-disc pl-4 space-y-0.5 text-xs">
                        {convertNote.warnings.map((w, i) => (
                          <li key={i} className="break-words">{w}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
                <button type="button" className={btn.icon} onClick={() => setConvertNote(null)} aria-label={t("close")}>
                  <X size={16} />
                </button>
              </div>
            </div>
          )}

          <div className="rounded-xl bg-sky-50 border-2 border-sky-300 p-3 text-sm text-sky-950 flex items-start gap-2" role="note">
            <ImageIcon size={18} className="shrink-0 mt-0.5" aria-hidden />
            <div className="space-y-1">
              <p className="font-semibold">{t("tifBrowserTitle")}</p>
              <p className="text-xs text-sky-900">{t("tifBrowserGuide")}</p>
            </div>
          </div>

          <details className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-sm text-sky-950 group">
            <summary className="font-semibold cursor-pointer min-h-11 flex items-center gap-2 list-none">
              <ImageIcon size={18} aria-hidden /> <span><Keep text={t("droneGuideTitle")} /></span>
              <ChevronDown size={16} className="ml-auto group-open:rotate-180 transition-transform" aria-hidden />
            </summary>
            <ul className="mt-2 space-y-1.5 list-disc pl-5 leading-relaxed">
              <li><Keep text={t("droneGuide1")} /></li>
              <li>
                <Keep text={t("droneGuide2")} />
                <pre className="mt-1 rounded-lg bg-white/80 border border-sky-200 px-2 py-1.5 text-xs overflow-x-auto">python scripts/raster_to_pmtiles.py ortho.tif ortho.pmtiles</pre>
                <span className="text-xs text-sky-800">grovi-backend/scripts/raster_to_pmtiles.py · docs/projects-module.md</span>
              </li>
              <li><Keep text={t("droneGuide3")} /></li>
            </ul>
          </details>
        </section>
      )}

      <section className="space-y-2" aria-label={t("layerList")}>
        <h2 className="text-base font-bold text-slate-900 px-1">
          {t("layerList")} {layers && <span className="text-slate-500 font-normal">({layers.length})</span>}
        </h2>
        {layersError && <ErrorBox message={layersError} onRetry={() => trackPending("shell", reloadLayers(), { label: t("ldLayers") })} />}
        {!layers && !layersError && <PlaceholderBlocks rows={3} />}
        {layers && layers.length === 0 && (
          <div className={cardCls}>
            <EmptyState icon={<FolderOpen size={22} />} title={t("noLayers")} />
          </div>
        )}
        {layers && layers.length > 0 && (() => {
          const rasterLayers = [...layers.filter((l) => l.kind === "raster")].sort(
            (a, b) => Number(Boolean(b.is_template)) - Number(Boolean(a.is_template)) || a.sort_order - b.sort_order,
          );
          const vectorLayers = layers.filter((l) => l.kind !== "raster");
          const vectorGroups = splitGroups(vectorLayers);
          const renderCard = (l: Layer) => (
            <LayerCard
              key={l.id}
              layer={l}
              canPromote={Boolean(
                isAdmin && project.template && !l.is_template && l.status === "ready"
                && (l.kind === "vector" || l.source_format === "pmtiles" || l.source_format === "geotiff"),
              )}
              canEditLayer={l.is_template ? isAdmin && !l.is_bundled : canEditLayers}
              opacity={layerOpacity[l.id] ?? l.opacity ?? l.style?.opacity ?? 1}
              onOpacity={(value) => setLayerOpacity(l.id, value)}
              canSetCenterline={canSetCenterlineHere && !l.is_template}
              onVisibility={canSetVisibility ? (v) => changeVisibility(l, v) : undefined}
              isCenterline={project.settings.centerline?.layer_id === l.id}
              onPatch={(c) => patchLayer(l, c)}
              onStyle={canEditLayers && isStylable(l) ? (p) => styleLayer(l, p) : undefined}
              // Review R6: the layer that is the project's centreline is deleted only with can.manage_settings.
              onDelete={project.settings.centerline?.layer_id === l.id && !canSetCenterlineHere ? undefined : () => removeLayer(l)}
              onPromote={() => promoteLayer(l)}
              onCenterline={() => setCenterlineFor(l)}
              onClearCenterline={() => clearCenterline(l)}
              onReprocess={() => reprocess(l)}
            />
          );
          return (
            <div className="space-y-4">
              {rasterLayers.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 px-1">{t("raster")}</h3>
                  <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                    {rasterLayers.map(renderCard)}
                  </ul>
                </div>
              )}
              {vectorLayers.length > 0 && (
                <div className="space-y-2">
                  {rasterLayers.length > 0 && (
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 px-1">{t("vectorLayers")}</h3>
                  )}
                  {vectorGroups.rest.length > 0 && (
                    <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                      {vectorGroups.rest.map(renderCard)}
                    </ul>
                  )}
                  {vectorGroups.groups.map((g) => {
                    const on = g.layers.filter((l) => l.visible).length;
                    return (
                      <LayerGroupSection
                        key={g.name}
                        name={g.name}
                        on={on}
                        total={g.layers.length}
                        collapsed={groupState.isCollapsed(g.name, true)}
                        onCollapsedChange={(c) => groupState.setCollapsed(g.name, c)}
                        countLabel={t("layerGroupDefaultCount", { on, total: g.layers.length })}
                        toggleLabel={t("layerGroupDefaultToggle", { name: g.name })}
                        onToggleAll={isAdmin && !g.layers.some((l) => l.is_bundled) ? (v) => setGroupDefault(g, v) : undefined}
                      >
                        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                          {g.layers.map(renderCard)}
                        </ul>
                      </LayerGroupSection>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}
      </section>

      {isAdmin && <TerrainAdminSection {...terrainAdmin} />}

      {showFiles && <section className="space-y-2" aria-label={t("fileLibrary")}>
        <h2 className="text-base font-bold text-slate-900 px-1">
          {t("fileLibrary")} {files && <span className="text-slate-500 font-normal">({files.length})</span>}
        </h2>
        {filesError && <ErrorBox message={filesError} onRetry={() => trackPending("layers", loadFiles(), { label: t("ldFiles") })} />}
        {!files && !filesError && <PlaceholderBlocks rows={2} />}
        {files && files.length === 0 && (
          <div className={cardCls}>
            <EmptyState icon={<FolderOpen size={22} />} title={t("noFiles")} />
          </div>
        )}
        {files && files.length > 0 && (
          <div className={cx(cardCls, "overflow-hidden")}>
            <table className="w-full text-sm hidden md:table">
              <thead className="bg-slate-50 text-left text-xs text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-semibold">{t("fileName")}</th>
                  <th className="px-3 py-2 font-semibold">{t("size")}</th>
                  <th className="px-3 py-2 font-semibold">{t("category")}</th>
                  <th className="px-3 py-2 font-semibold">{t("uploader")}</th>
                  <th className="px-3 py-2 font-semibold">{t("date")}</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {files.map((f) => (
                  <tr key={f.id} className="align-middle">
                    <td className="px-3 py-2 font-medium text-slate-900 break-all">{f.filename}</td>
                    <td className="px-3 py-2 tabular-nums whitespace-nowrap">{fmtBytes(f.size_bytes)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{t(`cat_${f.category}` as StringKey)}</td>
                    <td className="px-3 py-2 text-slate-600 break-all">{uploaderOf(f)}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-600">{fmtDate(f.created_at, lang)}</td>
                    <td className="px-2 py-1">
                      <FileActions file={f} canConvert={canEditLayers && !activeRole(f)} canDelete={canWriteFiles} converting={converting === f.id} onConvert={() => convert(f)} onDownload={() => download(f)} onDelete={() => removeFile(f)} onTerrain={canUseAsTerrain(f) ? () => setTerrainFile(f) : undefined} activeTerrain={isActiveTerrain(f)} {...mapDetailActions(f)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="md:hidden divide-y divide-slate-100">
              {files.map((f) => (
                <li key={f.id} className="p-3 space-y-2">
                  <div className="font-semibold text-slate-900 break-all">{f.filename}</div>
                  <div className="text-xs text-slate-600 flex flex-wrap gap-x-3">
                    <span>{fmtBytes(f.size_bytes)}</span>
                    <span>{t(`cat_${f.category}` as StringKey)}</span>
                    {uploaderOf(f) !== "—" && <span>{uploaderOf(f)}</span>}
                    <span>{fmtDate(f.created_at, lang)}</span>
                  </div>
                  <FileActions file={f} canConvert={canEditLayers && !activeRole(f)} canDelete={canWriteFiles} converting={converting === f.id} onConvert={() => convert(f)} onDownload={() => download(f)} onDelete={() => removeFile(f)} onTerrain={canUseAsTerrain(f) ? () => setTerrainFile(f) : undefined} activeTerrain={isActiveTerrain(f)} {...mapDetailActions(f)} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>}

      {centerlineFor &&<CenterlinePicker layer={centerlineFor} onClose={() => setCenterlineFor(null)} />}
      {terrainFile && (
        <RegisterTerrainSheet
          file={terrainFile}
          current={terrainAdmin.terrain}
          onClose={() => setTerrainFile(null)}
          onDone={() => {
            setTerrainFile(null);
            terrainAdmin.reload();
          }}
        />
      )}
      {surfaceFile && (
        <RegisterTerrainSheet
          role="surface"
          file={surfaceFile}
          current={terrainAdmin.surface}
          onClose={() => setSurfaceFile(null)}
          onDone={() => {
            setSurfaceFile(null);
            terrainAdmin.reload();
          }}
        />
      )}
      {mapDetailFile && (
        <RegisterMapDetailSheet
          file={mapDetailFile.file}
          role={mapDetailFile.role}
          current={terrainAdmin.mapDetail?.[mapDetailFile.role] ?? null}
          onClose={() => setMapDetailFile(null)}
          onDone={() => {
            setMapDetailFile(null);
            terrainAdmin.reload();
          }}
        />
      )}
      <Sheet open={Boolean(downloadLink)} onClose={() => setDownloadLink(null)} title={t("downloadReady")} subtitle={downloadLink?.name}>
        {downloadLink && (
          <a
            href={downloadLink.url}
            target="_blank"
            rel="noreferrer"
            download={downloadLink.name}
            className={cx(btn.primary, "w-full text-base min-h-12")}
            onClick={() => window.setTimeout(() => setDownloadLink(null), 300)}
          >
            <Download size={18} /> {t("tapToDownload")}
          </a>
        )}
      </Sheet>
    </div>
  );
}

function FileActions({
  file, canConvert, canDelete, converting, onConvert, onDownload, onDelete, onTerrain, activeTerrain, onMapDetail, activeMapDetail,
  onSurface, activeSurface,
}: {
  file: ProjectFile; canConvert: boolean; canDelete: boolean; converting: boolean; onConvert: () => void; onDownload: () => void;
  onDelete: () => void; onTerrain?: () => void; activeTerrain?: boolean;
  /** Admins only (absent for everyone else): use this file as the detailed 3D map's buildings or detail archive. */
  onMapDetail?: (role: MapDetailRole) => void; activeMapDetail?: MapDetailRole | null;
  /** Admins only: use this file as the surface model (DSM: roofs, tree tops), an option in the 3D menu. */
  onSurface?: () => void; activeSurface?: boolean;
}) {
  const { t } = useT();
  const convertible = CONVERTIBLE_EXT.includes(extOf(file.filename));
  const inUse = Boolean(activeTerrain || activeMapDetail || activeSurface);
  return (
    <div className="flex flex-wrap gap-1 justify-end items-center">
      {isTif(file.filename) && (
        <span className="text-[11px] leading-snug text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-2 py-1 mr-auto max-w-[16rem]">{t("tifLibraryHint")}</span>
      )}
      {activeTerrain && (
        <span className="text-[11px] font-semibold leading-snug text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1" data-testid="terrain-active-file">
          {t("terrainActiveFile")}
        </span>
      )}
      {activeSurface && (
        <span className="text-[11px] font-semibold leading-snug text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1" data-testid="surface-active-file">
          {t("sfaActiveFile")}
        </span>
      )}
      {canConvert && convertible && !activeTerrain && (
        <button type="button" className={btn.small + " min-h-11"} onClick={onConvert} disabled={converting} aria-label={`${t("convertToLayer")}: ${file.filename}`}>
          {converting ? <Spinner size={14} /> : <Wand2 size={14} />} {converting ? t("converting") : t("convertToLayer")}
        </button>
      )}
      {activeMapDetail && (
        <span className="text-[11px] font-semibold leading-snug text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1" data-testid="map-detail-active-file">
          {t(activeMapDetail === "buildings" ? "mdaActiveBuildings" : "mdaActiveDetail")}
        </span>
      )}
      {onTerrain && !inUse && (
        <button type="button" className={btn.small + " min-h-11"} onClick={onTerrain} aria-label={`${t("terrainUseFile")}: ${file.filename}`} data-testid="terrain-use-file">
          <span aria-hidden className="text-[11px] font-extrabold tracking-tight">3D</span> {t("terrainUseFile")}
        </button>
      )}
      {onSurface && !inUse && (
        <button type="button" className={btn.small + " min-h-11"} onClick={onSurface} aria-label={`${t("sfaUseFile")}: ${file.filename}`} data-testid="surface-use-file">
          <Mountain size={14} aria-hidden /> {t("sfaUseFile")}
        </button>
      )}
      {onMapDetail && !inUse && (["buildings", "detail"] as const).map((role) => {
        const label = t(role === "buildings" ? "mdaUseBuildings" : "mdaUseDetail");
        return (
          <button key={role} type="button" className={btn.small + " min-h-11"} onClick={() => onMapDetail(role)} aria-label={`${label}: ${file.filename}`} data-testid={`map-detail-use-${role}`}>
            {role === "buildings" ? <Building2 size={14} aria-hidden /> : <Route size={14} aria-hidden />} {label}
          </button>
        );
      })}
      <button type="button" className={btn.icon} onClick={onDownload} aria-label={`${t("download")} ${file.filename}`} title={t("download")}>
        <Download size={18} />
      </button>
      {canDelete && (
        <button type="button" className={cx(btn.icon, "text-rose-700 hover:bg-rose-50")} onClick={onDelete} aria-label={`${t("delete")} ${file.filename}`} title={t("delete")}>
          <Trash2 size={18} />
        </button>
      )}
    </div>
  );
}

function geomLabel(types: string[] | null, t: (k: StringKey) => string) {
  if (!types?.length) return "";
  const set = new Set<string>();
  types.forEach((g) => {
    if (g.includes("Point")) set.add(t("geomPoint"));
    else if (g.includes("Line")) set.add(t("geomLine"));
    else if (g.includes("Polygon")) set.add(t("geomPolygon"));
  });
  return [...set].join(", ");
}

function LayerCard({
  layer, canPromote, canEditLayer, canSetCenterline, isCenterline, opacity, onOpacity,
  onPatch, onDelete, onPromote, onCenterline, onClearCenterline, onReprocess, onVisibility, onStyle,
}: {
  layer: Layer;
  /** Editors and up, vector layers (template and built-in ones too): save the style for this project; null = reset. */
  onStyle?: (patch: LayerStyle | null) => void;
  /** Admin/owner: change the layer's Visibility (absent = chip only). */
  onVisibility?: (v: LayerVisibility) => void;
  canPromote: boolean;
  canEditLayer: boolean;
  canSetCenterline: boolean;
  isCenterline: boolean;
  opacity: number;
  onOpacity: (value: number) => void;
  onPatch: (c: UpdateLayerPayload) => void;
  onDelete?: () => void;
  onPromote: () => void;
  onCenterline: () => void;
  onClearCenterline: () => void;
  onReprocess: () => void;
}) {
  const { t } = useT();
  const [renaming, setRenaming] = useState(false);
  const [styling, setStyling] = useState(false);
  const [name, setName] = useState(layer.name);
  const [color, setColor] = useState(layer.style?.color ?? "#f59e0b");
  useEffect(() => setName(layer.name), [layer.name]);
  useEffect(() => setColor(layer.style?.color ?? "#f59e0b"), [layer.style?.color]);
  const isLine = (layer.geometry_types ?? []).some((g) => isLineGeometry(g));
  const raster = layer.kind === "raster";
  // A layer coloured by an attribute (style.color_by) has no single colour to pick: say why instead, as the map panel does.
  const colorBy = raster ? null : parseColorBy(layer.style, isHexColor(color) ? color : "#f59e0b");
  return (
    <li className={cx(cardCls, "p-3 space-y-2", isCenterline && "ring-2 ring-sky-400")}>
      <div className="flex items-start gap-2">
        {!raster ? (
          colorBy ? (
            <span className="mt-0.5 shrink-0 flex">
              <ColorByMarker colorBy={colorBy} icon={layer.style?.icon} size={20} />
            </span>
          ) : layerIcon(layer.style?.icon) ? (
            <span className="mt-0.5 shrink-0 flex">
              <LayerMarker color={isHexColor(color) ? color : "#f59e0b"} icon={layer.style?.icon} size={20} />
            </span>
          ) : (
            <span className="w-4 h-4 rounded mt-1 shrink-0 border border-black/10" style={{ backgroundColor: isHexColor(color) ? color : "#f59e0b" }} aria-hidden />
          )
        ) : (
          <ImageIcon size={18} className="text-slate-500 mt-0.5 shrink-0" aria-hidden />
        )}
        <div className="flex-1 min-w-0">
          {renaming && canEditLayer ? (
            <form
              className="flex gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim() && name.trim() !== layer.name) onPatch({ name: name.trim() });
                setRenaming(false);
              }}
            >
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} aria-label={t("rename")} autoFocus maxLength={200} />
              <button type="submit" className={btn.primary}>
                {t("save")}
              </button>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-slate-900 break-words leading-snug"><Keep text={layer.name} /></span>
              {layer.is_template && !layer.is_bundled && (
                <span className="inline-flex items-center rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-semibold text-indigo-900">
                  {t("templateLayerBadge")}
                </span>
              )}
              {layer.is_bundled && (
                <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700 ring-1 ring-inset ring-slate-200" title={t("bundledHint")}>
                  {t("bundledBadge")}
                  <span className="sr-only"> — {t("bundledHint")}</span>
                </span>
              )}
            </div>
          )}
          <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap gap-x-2">
            <span>{layer.source_format.toUpperCase()}</span>
            {!raster && <span>{layer.feature_count ?? 0} {t("features")}</span>}
            {!raster && <span>{geomLabel(layer.geometry_types, t)}</span>}
            {layer.source_crs && <span>{layer.source_crs}</span>}
            {raster && layer.maxzoom != null && <span>z{layer.minzoom ?? 0}–{layer.maxzoom}</span>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <VisibilityChip value={layer.visibility} />
            {layer.is_template && layer.visibility_default && layer.visibility && layer.visibility_default !== layer.visibility && (
              <span className="text-xs text-slate-500">{t("visTemplateDefault", { level: t(`vis_${layer.visibility_default}` as StringKey) })}</span>
            )}
          </div>
          {layer.description && <p className="mt-1 text-xs leading-relaxed text-slate-700 line-clamp-3 break-words">{layer.description}</p>}
          {layer.source && <p className="mt-0.5 text-xs text-slate-500 break-words">{t("layerSource")}: {layer.source}</p>}
          {raster && layer.status && layer.status !== "ready" && (
            <div className={cx("mt-1 inline-flex items-center gap-1 text-xs font-semibold rounded-full px-2 py-0.5", layer.status === "failed" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-900")}>
              {layer.status === "failed" ? <AlertTriangle size={12} /> : <Loader2 size={12} className="animate-spin" />}
              {layer.status === "failed" ? t("rasterFailed") : layer.status === "queued" ? t("rasterQueued") : t("rasterProcessing")}
            </div>
          )}
          {layer.status === "failed" && layer.status_message && <p className="text-xs text-rose-800 mt-1 break-words">{layer.status_message}</p>}
          {isCenterline && (
            <div className="mt-1 inline-flex items-center gap-1 text-xs font-semibold rounded-full px-2 py-0.5 bg-sky-100 text-sky-900">
              <Route size={12} /> {t("isCenterline")}
            </div>
          )}
        </div>
      </div>
      {colorBy && canEditLayer && !onStyle && (
        <p className="text-xs leading-relaxed text-slate-600 break-words" data-testid="color-by-note">
          {t("colorByNote", { field: colorBy.field })}
        </p>
      )}
      {layer.is_template && !onStyle && (
        <div className="flex items-center gap-3 pt-1 border-t border-slate-100 text-xs text-slate-600">
          <span className="shrink-0">{t("opacity")}</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={opacity}
            aria-label={`${t("opacity")}: ${layer.name}`}
            onChange={(e) => onOpacity(Number(e.target.value))}
            className="flex-1 accent-emerald-600"
          />
          <span className="w-9 text-right tabular-nums">{Math.round(opacity * 100)}%</span>
        </div>
      )}
      {onVisibility && (
        // Short option labels (the level with its Thai gloss) so the closed select never cuts them off; the long
        // explanation of the chosen level is the helper line under it.
        <div className="pt-1 border-t border-slate-100 text-xs text-slate-700 space-y-1">
          <label className="flex flex-wrap items-center gap-2 min-h-11">
            <span className="font-semibold">{t("visLabel")}</span>
            <AppSelect
              className="w-auto max-w-full text-xs"
              value={layer.visibility ?? ""}
              onChange={(v) => v && onVisibility(v as LayerVisibility)}
              aria-label={t("visChange", { name: layer.name })}
              aria-describedby={`vis-help-${layer.id}`}
              data-testid="layer-visibility-select"
              options={[
                ...(!layer.visibility ? [{ value: "", label: t("visNotSet") }] : []),
                ...LAYER_VISIBILITIES.map((v) => ({ value: v, label: t(`vis_${v}` as StringKey) })),
              ]}
            />
          </label>
          <p id={`vis-help-${layer.id}`} className="text-slate-500 leading-snug" data-testid="layer-visibility-help">
            {layer.visibility ? t(`vis_${layer.visibility}Hint` as StringKey) : t("visNotSetHint")}
          </p>
        </div>
      )}
      {onStyle && (
        <div className="pt-1 border-t border-slate-100 space-y-2">
          <button
            type="button"
            className={cx(btn.small, "min-h-11")}
            onClick={() => setStyling((v) => !v)}
            aria-expanded={styling}
            data-testid="layer-style-toggle"
          >
            <Palette size={14} aria-hidden /> {t("styleEdit")}
          </button>
          {styling && <LayerStyleEditor layer={layer} onSave={(p) => onStyle(p)} onReset={() => onStyle(null)} />}
        </div>
      )}
      {(canEditLayer || canPromote || (canSetCenterline && isLine)) && (
        <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-100">
          {canEditLayer && (
            <>
              <button
                type="button"
                className={btn.icon}
                onClick={() => onPatch({ visible: !layer.visible })}
                aria-pressed={layer.visible}
                aria-label={`${layer.visible ? t("visible") : t("hidden")}: ${layer.name}`}
                title={layer.visible ? t("visible") : t("hidden")}
              >
                {layer.visible ? <Eye size={18} /> : <EyeOff size={18} className="text-slate-400" />}
              </button>
              {!raster && !colorBy && !onStyle && (
                <label className="inline-flex items-center w-11 h-11 justify-center rounded-xl hover:bg-slate-100 cursor-pointer" title={t("color")}>
                  <span className="sr-only">{t("color")}</span>
                  <input
                    type="color"
                    value={isHexColor(color) ? color : "#f59e0b"}
                    onChange={(e) => setColor(e.target.value)}
                    onBlur={() => color !== layer.style?.color && onPatch({ style: { ...(layer.style ?? {}), color } })}
                    className="w-7 h-7 rounded border border-slate-300 p-0 bg-transparent cursor-pointer"
                  />
                </label>
              )}
              <button type="button" className={btn.icon} onClick={() => setRenaming((v) => !v)} aria-label={`${t("rename")}: ${layer.name}`} title={t("rename")}>
                <Pencil size={18} />
              </button>
              {raster && layer.status === "failed" && layer.source_format === "geotiff" && (
                <button type="button" className={btn.small + " min-h-11"} onClick={onReprocess}>
                  <Wand2 size={14} /> {t("retry")}
                </button>
              )}
            </>
          )}
          {canPromote && (
            <button type="button" className={btn.small + " min-h-11"} onClick={onPromote}>
              <BookmarkPlus size={14} /> {t("promoteToTemplate")}
            </button>
          )}
          {canSetCenterline && isLine && !isCenterline && (
            <button type="button" className={btn.small + " min-h-11"} onClick={onCenterline}>
              <Route size={14} /> {t("setCenterline")}
            </button>
          )}
          {canSetCenterline && isLine && isCenterline && (
            <button type="button" className={btn.small + " min-h-11"} onClick={onCenterline}>
              <Route size={14} /> {t("pickFeature")}
            </button>
          )}
          {canSetCenterline && isCenterline && (
            <button type="button" className={btn.small + " min-h-11 text-rose-700 border-rose-200 hover:bg-rose-50"} onClick={onClearCenterline} data-testid="clear-centerline">
              <X size={14} /> {t("clearCenterline")}
            </button>
          )}
          {canEditLayer && onDelete && (
            <button type="button" className={cx(btn.icon, "ml-auto text-rose-700 hover:bg-rose-50")} onClick={onDelete} aria-label={`${t("delete")}: ${layer.name}`} title={t("delete")}>
              <Trash2 size={18} />
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function CenterlinePicker({ layer, onClose }: { layer: Layer; onClose: () => void }) {
  const { t } = useT();
  const { project, noteError, reloadProject, reloadPoints } = useWorkspace();
  const { toast } = useFeedback();
  const [options, setOptions] = useState<{ index: number; name: string; km: number }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    trackPending("layers", fetchLayerGeojson(project.id, layer), { label: t("ldCenterlineOptions") })
      .then((fc) => {
        const opts = lineFeatures(fc).map(({ f, index }) => ({
          index,
          name: featureName(f, t("feature", { n: index + 1 }), layer.style),
          km: lineLengthKm(f),
        }));
        setOptions(opts);
        const current = project.settings.centerline?.layer_id === layer.id ? project.settings.centerline.feature_index : null;
        setChoice(current ?? (opts.length ? opts.reduce((a, b) => (b.km > a.km ? b : a)).index : null));
      })
      .catch((err) => setError(api.errorText(noteError(err), t)));
  }, [layer, project.id, project.settings.centerline, noteError, t]);

  const apply = async () => {
    if (choice === null) return;
    setBusy(true);
    try {
      // Re-picking within the same layer keeps the chosen direction (กลับทิศแนวคลอง).
      const cl = project.settings.centerline;
      const res = await api.setCenterline(project.id, layer.id, choice, Boolean(cl?.reverse && cl.layer_id === layer.id));
      toast(t("centerlineSet", { km: (res.centerline_length_m / 1000).toFixed(2), n: res.points_updated }));
      await Promise.all([reloadProject(), reloadPoints()]);
      onClose();
    } catch (err) {
      setError(noteError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={t("pickFeature")}
      subtitle={layer.name}
      footer={
        <div className="flex gap-2">
          <button type="button" className={cx(btn.secondary, "flex-1")} onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="button" className={cx(btn.primary, "flex-[2]")} onClick={apply} disabled={busy || choice === null}>
            {busy ? <Spinner size={18} /> : <Route size={18} />} {t("setCenterline")}
          </button>
        </div>
      }
    >
      {error && <ErrorBox message={error} />}
      {!options && !error && <LoadingBlock />}
      {options && (
        <fieldset className="space-y-2">
          <legend className="sr-only">{t("pickFeature")}</legend>
          {options.map((o) => (
            <label
              key={o.index}
              className={cx(
                "flex items-center gap-3 rounded-xl border p-3 min-h-11 cursor-pointer",
                choice === o.index ? "border-emerald-500 bg-emerald-50" : "border-slate-200 hover:bg-slate-50",
              )}
            >
              <input type="radio" name="cl-feature" className="w-5 h-5 accent-emerald-600" checked={choice === o.index} onChange={() => setChoice(o.index)} />
              <span className="flex-1 min-w-0">
                <span className="block font-semibold break-words">{o.name}</span>
                <span className="block text-xs text-slate-600">
                  #{o.index + 1} · {t("lineLength", { km: o.km.toFixed(2) })}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </Sheet>
  );
}
