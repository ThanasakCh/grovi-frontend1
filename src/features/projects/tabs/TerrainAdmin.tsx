import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import * as api from "../projectsApi";
import type { ProjectFile, RegisterTerrainPayload, Terrain } from "../types";
import { useT } from "../strings";
import { fmtBytes, fmtDate } from "../format";
import { useWorkspace } from "../workspace";
import { trackPending } from "../pending";
import { btn, cardCls, cx, ErrorBox, inputCls, Sheet, Spinner, useFeedback } from "../components/ui";
import { notifyTerrainChanged } from "../map/terrain";
import { PlaceholderBlocks } from "../components/PageProgress";

/** The template's registered terrain archive, loaded only for admins (they are the only ones who see it). */
export function useTemplateTerrain(projectId: string, enabled: boolean) {
  const { noteError } = useWorkspace();
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const [terrain, setTerrain] = useState<Terrain | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!enabled) return;
    try {
      setTerrain(await api.getTerrain(projectId));
      setError(null);
    } catch (err) {
      const e = noteError(err);
      // A backend without the endpoint yet behaves as "no archive".
      if (e.status === 404) setTerrain(null);
      else setError(e.message);
    }
  }, [enabled, projectId, noteError]);
  useEffect(() => {
    trackPending("layers", reload(), { label: tRef.current("ldTerrainAdmin") });
  }, [reload]);
  return { terrain, error, reload };
}

const zoomRange = (t: Terrain) => (t.minzoom != null && t.maxzoom != null ? `${t.minzoom}–${t.maxzoom}` : null);

/** Admin-only card in the Layers tab: the archive the 3D view uses, or how to add one. */
export function TerrainAdminSection({
  terrain, error, reload,
}: { terrain: Terrain | null | undefined; error: string | null; reload: () => Promise<void> }) {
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
          <p className="mt-1 text-sm leading-relaxed text-slate-600">{t("terrainAdminEmptyHint")}</p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 p-3 sm:flex sm:items-start sm:gap-3" data-testid="terrain-current">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold text-slate-900 break-words leading-snug">{terrain.name}</p>
            <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
              {terrain.size_bytes != null && <span>{fmtBytes(terrain.size_bytes)}</span>}
              {zoomRange(terrain) && <span>{t("terrainAdminZoom", { min: terrain.minzoom ?? "", max: terrain.maxzoom ?? "" })}</span>}
              <span>{terrain.dem_encoding} · {terrain.tile_size} px{terrain.tile_format ? ` · ${terrain.tile_format.toUpperCase()}` : ""}</span>
              <span>{fmtDate(terrain.created_at, lang)}</span>
            </p>
            {terrain.attribution && <p className="text-xs text-slate-500 break-words">{t("layerSource")}: {terrain.attribution}</p>}
          </div>
          <button type="button" className={cx(btn.danger, "mt-2 sm:mt-0 shrink-0")} onClick={remove} disabled={busy}>
            {busy ? <Spinner size={16} /> : <Trash2 size={16} aria-hidden />} {t("terrainAdminRemove")}
          </button>
        </div>
      )}
    </section>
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
        <p className="text-sm leading-relaxed text-slate-700">{t("terrainRegisterIntro")}</p>
        {current && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{t("terrainRegisterReplace", { name: current.name })}</p>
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
                <select className={inputCls} value={encoding} onChange={(e) => setEncoding(e.target.value as Enc)} data-testid="terrain-encoding">
                  <option value="">{t("terrainRegisterAuto")}</option>
                  <option value="mapbox">Mapbox Terrain-RGB</option>
                  <option value="terrarium">Terrarium</option>
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="block text-sm font-semibold text-slate-800">{t("terrainRegisterTileSize")}</span>
                <select className={inputCls} value={tileSize} onChange={(e) => setTileSize(e.target.value as Size)} data-testid="terrain-tilesize">
                  <option value="">{t("terrainRegisterAuto")}</option>
                  <option value="256">256 px</option>
                  <option value="512">512 px</option>
                </select>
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
