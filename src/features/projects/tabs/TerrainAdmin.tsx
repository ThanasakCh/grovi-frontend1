import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import * as api from "../projectsApi";
import type { MapDetailEntry, MapDetailRole, ProjectFile, RegisterTerrainPayload, TemplateMapDetail, Terrain } from "../types";
import { useT, type StringKey } from "../strings";
import { fmtBytes, fmtDate } from "../format";
import { useWorkspace } from "../workspace";
import { trackPending } from "../pending";
import { btn, cardCls, cx, ErrorBox, inputCls, Sheet, Spinner, useFeedback } from "../components/ui";
import { AppSelect } from "@/components/ui/AppSelect";
import { notifyTerrainChanged } from "../map/terrain";
import { PlaceholderBlocks } from "../components/PageProgress";
import { Keep } from "../components/ThaiKeep";

/**
 * The template's registered 3D archives: the terrain and the detailed map's two vector archives (one request).
 * Loaded for those who can convert files (so an archive in use never offers "convert to layer"); only admins
 * see the card and the actions.
 */
export function useTemplateTerrain(projectId: string, enabled: boolean) {
  const { noteError } = useWorkspace();
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const [terrain, setTerrain] = useState<Terrain | null | undefined>(undefined);
  const [mapDetail, setMapDetail] = useState<TemplateMapDetail | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!enabled) return;
    try {
      const r = await api.getTemplateArchives(projectId);
      setTerrain(r.terrain);
      setMapDetail(r.mapDetail);
      setError(null);
    } catch (err) {
      const e = noteError(err);
      // A backend without the endpoint yet behaves as "no archive".
      if (e.status === 404) {
        setTerrain(null);
        setMapDetail(null);
      } else setError(e.message);
    }
  }, [enabled, projectId, noteError]);
  useEffect(() => {
    trackPending("layers", reload(), { label: tRef.current("ldTerrainAdmin") });
  }, [reload]);
  return { terrain, mapDetail, error, reload };
}

/** Which 3D role a library file plays now (same test as the terrain badge: the registered archive's size). */
export function activeArchiveRole(
  f: ProjectFile, terrain: Terrain | null | undefined, mapDetail: TemplateMapDetail | null | undefined,
): "terrain" | MapDetailRole | null {
  if (!f.filename.toLowerCase().endsWith(".pmtiles")) return null;
  if (terrain && terrain.size_bytes === f.size_bytes) return "terrain";
  for (const role of ["buildings", "detail"] as const) if (mapDetail?.[role] && mapDetail[role]!.size_bytes === f.size_bytes) return role;
  return null;
}

const zoomRange = (t: Terrain) => (t.minzoom != null && t.maxzoom != null ? `${t.minzoom}–${t.maxzoom}` : null);

/** Admin-only card in the Layers tab: the archive the 3D view uses, or how to add one. */
export function TerrainAdminSection({
  terrain, mapDetail, error, reload,
}: { terrain: Terrain | null | undefined; mapDetail: TemplateMapDetail | null | undefined; error: string | null; reload: () => Promise<void> }) {
  const { t, lang } = useT();
  const { project, noteError } = useWorkspace();
  const { toast, confirm } = useFeedback();
  const [busy, setBusy] = useState(false);
  const headingId = useId();

  const remove = async () => {
    if (!terrain) return;
    if (!(await confirm(t("terrainAdminRemoveConfirm", { name: terrain.name }), { danger: true, confirmLabel: t("terrainAdminRemove") }))) return;
    setBusy(true);
    try {
      await api.deleteTemplateLayer(terrain.id.replace(/^tpl-/, ""));
      toast(t("terrainAdminRemoved"));
      notifyTerrainChanged(project.template);
      await reload();
    } catch (err) {
      toast(noteError(err).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={cx(cardCls, "p-4 space-y-3")} aria-labelledby={headingId} data-testid="terrain-admin">
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[15px] font-extrabold tracking-tight text-emerald-800 ring-1 ring-emerald-200">
          3D
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="text-base font-bold text-slate-900 leading-snug">{t("terrainAdminTitle")}</h2>
          <p className="text-xs text-slate-500">{t("adminOnly")}</p>
        </div>
      </div>
      {!project.template ? (
        <p className="text-sm text-slate-600">{t("terrainAdminNoTemplate")}</p>
      ) : error ? (
        <ErrorBox message={error} onRetry={() => trackPending("layers", reload(), { label: t("ldTerrainAdmin") })} />
      ) : terrain === undefined ? (
        <PlaceholderBlocks rows={1} />
      ) : terrain === null ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
          <p className="text-sm font-semibold text-slate-800">{t("terrainAdminEmpty")}</p>
          <p className="mt-1 text-sm leading-relaxed text-slate-600"><Keep text={t("terrainAdminEmptyHint")} /></p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 p-3 sm:flex sm:items-start sm:gap-3" data-testid="terrain-current">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold text-slate-900 break-words leading-snug"><Keep text={terrain.name} /></p>
            <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
              {terrain.size_bytes != null && <span>{fmtBytes(terrain.size_bytes)}</span>}
              {zoomRange(terrain) && <span>{t("terrainAdminZoom", { min: terrain.minzoom ?? "", max: terrain.maxzoom ?? "" })}</span>}
              <span>{terrain.dem_encoding} · {terrain.tile_size} px{terrain.tile_format ? ` · ${terrain.tile_format.toUpperCase()}` : ""}</span>
              <span>{fmtDate(terrain.created_at, lang)}</span>
            </p>
            {terrain.attribution && <p className="text-xs text-slate-500 break-words"><Keep text={`${t("layerSource")}: ${terrain.attribution}`} /></p>}
          </div>
          <button type="button" className={cx(btn.danger, "mt-2 sm:mt-0 shrink-0")} onClick={remove} disabled={busy}>
            {busy ? <Spinner size={16} /> : <Trash2 size={16} aria-hidden />} {t("terrainAdminRemove")}
          </button>
        </div>
      )}
      {project.template && !error && <MapDetailAdmin mapDetail={mapDetail} reload={reload} />}
    </section>
  );
}

const ROLE_LABEL: Record<MapDetailRole, StringKey> = { buildings: "mdaRoleBuildings", detail: "mdaRoleDetail" };
const ROLE_USE: Record<MapDetailRole, StringKey> = { buildings: "mdaUseBuildings", detail: "mdaUseDetail" };

/** The detailed 3D map's two archives in the admin card: what is registered for each role, and removing it. */
function MapDetailAdmin({ mapDetail, reload }: { mapDetail: TemplateMapDetail | null | undefined; reload: () => Promise<void> }) {
  const { t, lang } = useT();
  const { project, noteError } = useWorkspace();
  const { toast, confirm } = useFeedback();
  const [busy, setBusy] = useState<MapDetailRole | null>(null);
  const headingId = useId();

  const remove = async (role: MapDetailRole, entry: MapDetailEntry) => {
    const message = t(role === "buildings" ? "mdaRemoveConfirmBuildings" : "mdaRemoveConfirmDetail", { name: entry.name });
    if (!(await confirm(message, { danger: true, confirmLabel: t("mdaRemove") }))) return;
    setBusy(role);
    try {
      await trackPending("layers", api.deleteTemplateLayer(entry.id.replace(/^tpl-/, "")), { label: t("ldMdRegister") });
      toast(t("mdaRemoved"));
      notifyTerrainChanged(project.template); // an open map drops the switch without a reload
      await reload();
    } catch (err) {
      toast(noteError(err).message, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2 border-t border-slate-100 pt-3" role="group" aria-labelledby={headingId} data-testid="map-detail-admin">
      <div>
        <h3 id={headingId} className="text-sm font-bold text-slate-900">{t("mdaTitle")}</h3>
        <p className="text-xs leading-relaxed text-slate-600"><Keep text={t("mdaScope")} /></p>
      </div>
      {mapDetail === undefined ? (
        <PlaceholderBlocks rows={2} />
      ) : (
        (["buildings", "detail"] as const).map((role) => {
          const entry = mapDetail?.[role] ?? null;
          return (
            <div key={role} className="rounded-xl border border-slate-200 p-3 sm:flex sm:items-start sm:gap-3" data-testid={`map-detail-admin-${role}`}>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t(ROLE_LABEL[role])}</p>
                {entry ? (
                  <>
                    <p className="font-semibold text-slate-900 break-words leading-snug" data-testid="map-detail-admin-name"><Keep text={entry.name} /></p>
                    <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
                      {entry.size_bytes != null && <span>{fmtBytes(entry.size_bytes)}</span>}
                      {entry.minzoom != null && entry.maxzoom != null && <span>{t("terrainAdminZoom", { min: entry.minzoom, max: entry.maxzoom })}</span>}
                      <span>{fmtDate(entry.created_at, lang)}</span>
                    </p>
                    {entry.attribution && <p className="text-xs text-slate-500 break-words"><Keep text={`${t("layerSource")}: ${entry.attribution}`} /></p>}
                  </>
                ) : (
                  <>
                    <p className="font-semibold text-slate-800" data-testid="map-detail-admin-none">{t("mdaNone")}</p>
                    <p className="text-xs leading-relaxed text-slate-600"><Keep text={t("mdaNoneHint", { action: t(ROLE_USE[role]) })} /></p>
                  </>
                )}
              </div>
              {entry && (
                <button
                  type="button"
                  className={cx(btn.danger, "mt-2 sm:mt-0 shrink-0")}
                  onClick={() => remove(role, entry)}
                  disabled={busy !== null}
                  aria-label={`${t("mdaRemove")}: ${t(ROLE_LABEL[role])}`}
                  data-testid={`map-detail-remove-${role}`}
                >
                  {busy === role ? <Spinner size={16} /> : <Trash2 size={16} aria-hidden />} {t("mdaRemove")}
                </button>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

/**
 * "Use as 3D buildings / map detail" on a library .pmtiles file: name, then the backend checks the file (vector
 * tiles) and answers in Thai when it refuses; replacing the archive in use asks first and names it.
 */
export function RegisterMapDetailSheet({
  file, role, current, onClose, onDone,
}: { file: ProjectFile; role: MapDetailRole; current: MapDetailEntry | null; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const { project, noteError } = useWorkspace();
  const { toast, confirm } = useFeedback();
  const [name, setName] = useState(file.filename.replace(/\.pmtiles$/i, ""));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (current && !(await confirm(t("mdaReplaceConfirm", { name: current.name, file: file.filename }), { confirmLabel: t("mdaReplace") }))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await trackPending(
        "layers",
        api.registerMapDetail(project.id, file.id, { role, ...(name.trim() ? { name: name.trim() } : {}) }),
        { label: t("ldMdRegister") },
      );
      toast(res.replaced ? t("mdaRegisteredReplaced") : t("mdaRegistered"));
      notifyTerrainChanged(project.template); // an open map offers the switch without a reload
      onDone();
    } catch (err) {
      setError(noteError(err).message); // the backend's own words (Thai), e.g. "not vector tiles"
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={t(ROLE_USE[role])}
      subtitle={file.filename}
      footer={
        <div className="flex gap-2">
          <button type="button" className={cx(btn.secondary, "flex-1")} onClick={onClose}>{t("cancel")}</button>
          <button type="button" className={cx(btn.primary, "flex-[2]")} onClick={submit} disabled={busy} data-testid="map-detail-register-submit">
            {busy && <Spinner size={18} />} {current ? t("mdaReplace") : t("mdaSubmit")}
          </button>
        </div>
      }
    >
      <div className="space-y-4" data-testid="map-detail-register-sheet">
        <p className="text-sm leading-relaxed text-slate-700"><Keep text={t(role === "buildings" ? "mdaRegisterIntroBuildings" : "mdaRegisterIntroDetail")} /></p>
        {current && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" data-testid="map-detail-replace-note">
            <Keep text={t("mdaReplaceNote", { name: current.name })} />
          </p>
        )}
        <label className="block space-y-1.5">
          <span className="block text-sm font-semibold text-slate-800">{t("terrainRegisterName")}</span>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
        </label>
        {error && <ErrorBox message={error} />}
      </div>
    </Sheet>
  );
}

type Enc = "" | "mapbox" | "terrarium";
type Size = "" | "256" | "512";

/** "Use for 3D view" on a library .pmtiles file: name + (when the file does not say) encoding and tile size. */
export function RegisterTerrainSheet({
  file, current, onClose, onDone,
}: { file: ProjectFile; current: Terrain | null | undefined; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const { project, noteError } = useWorkspace();
  const { toast } = useFeedback();
  const [name, setName] = useState(file.filename.replace(/\.pmtiles$/i, ""));
  const [encoding, setEncoding] = useState<Enc>("");
  const [tileSize, setTileSize] = useState<Size>("");
  const [attribution, setAttribution] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needSettings, setNeedSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const ids = useId();

  const submit = async () => {
    setBusy(true);
    setError(null);
    const payload: RegisterTerrainPayload = {};
    if (name.trim()) payload.name = name.trim();
    if (encoding) payload.dem_encoding = encoding;
    if (tileSize) payload.tile_size = Number(tileSize) as 256 | 512;
    if (attribution.trim()) payload.attribution = attribution.trim();
    try {
      const res = await api.registerTerrain(project.id, file.id, payload);
      toast(res.replaced ? t("terrainRegisteredReplaced") : t("terrainRegistered"));
      notifyTerrainChanged(project.template);
      onDone();
    } catch (err) {
      const e = noteError(err);
      setError(e.message);
      // Only the 422 about unknown encoding / tile size can be fixed by choosing settings. The backend has no
      // error code; its message names the fields (dem_encoding, tile_size), which is what is matched here.
      const needs = e.status === 422 && /dem_encoding|tile_size/.test(e.message);
      setNeedSettings(needs);
      if (needs) setAdvanced(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={t("terrainRegisterTitle")}
      subtitle={file.filename}
      footer={
        <div className="flex gap-2">
          <button type="button" className={cx(btn.secondary, "flex-1")} onClick={onClose}>{t("cancel")}</button>
          <button type="button" className={cx(btn.primary, "flex-[2]")} onClick={submit} disabled={busy} data-testid="terrain-register-submit">
            {busy && <Spinner size={18} />} {t("terrainRegisterSubmit")}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-slate-700"><Keep text={t("terrainRegisterIntro")} /></p>
        {current && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><Keep text={t("terrainRegisterReplace", { name: current.name })} /></p>
        )}
        <label className="block space-y-1.5">
          <span className="block text-sm font-semibold text-slate-800">{t("terrainRegisterName")}</span>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
        </label>
        {error && <ErrorBox message={error} />}
        {error && needSettings && <p className="text-sm font-semibold text-slate-800">{t("terrainRegisterNeedSettings")}</p>}
        <div className="rounded-xl border border-slate-200">
          <button
            type="button"
            className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            aria-expanded={advanced}
            aria-controls={`${ids}-adv`}
            onClick={() => setAdvanced((v) => !v)}
          >
            {t("terrainRegisterAdvanced")}
            <ChevronDown size={16} aria-hidden className={cx("ml-auto transition-transform", advanced && "rotate-180")} />
          </button>
          {advanced && (
            <div id={`${ids}-adv`} className="grid gap-3 border-t border-slate-100 p-3 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="block text-sm font-semibold text-slate-800">{t("terrainAdminEncoding")}</span>
                <AppSelect
                  value={encoding}
                  onChange={(v) => setEncoding(v as Enc)}
                  data-testid="terrain-encoding"
                  options={[{ value: "", label: t("terrainRegisterAuto") }, { value: "mapbox", label: "Mapbox Terrain-RGB" }, { value: "terrarium", label: "Terrarium" }]}
                />
              </label>
              <label className="block space-y-1.5">
                <span className="block text-sm font-semibold text-slate-800">{t("terrainRegisterTileSize")}</span>
                <AppSelect
                  value={tileSize}
                  onChange={(v) => setTileSize(v as Size)}
                  data-testid="terrain-tilesize"
                  options={[{ value: "", label: t("terrainRegisterAuto") }, { value: "256", label: "256 px" }, { value: "512", label: "512 px" }]}
                />
              </label>
              <label className="block space-y-1.5 sm:col-span-2">
                <span className="block text-sm font-semibold text-slate-800">{t("terrainRegisterAttribution")}</span>
                <input className={inputCls} value={attribution} onChange={(e) => setAttribution(e.target.value)} placeholder={t("terrainRegisterAuto")} maxLength={300} />
              </label>
            </div>
          )}
        </div>
      </div>
    </Sheet>
  );
}
