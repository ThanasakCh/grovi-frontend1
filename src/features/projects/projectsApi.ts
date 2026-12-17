import axios, { refreshAccessToken } from "../../config/axios";
import { onAuthUserChange } from "../../contexts/AuthContext";
import { API_CONFIG, isApiUrl } from "../../config/api";
import { isTruncatedAnswer } from "./answerHeaders";
import type {
  PointEvent, StreetPhotos, WaterStatus,
  Agency, AgencyPayload, CenterlineResult, CreatePointPayload, CreateProjectPayload, Dashboard,
  ExportFormat, FileCategory, FileUploadInit, ImportResult, Layer, LayerAccess, LayerStyle, LayerVisibility, MemberRole, Photo,
  PhotoCompletePayload, PhotoUploadSlot, Point, PointsFilter, PointType, Project, ProjectFile,
  ProjectSummary, PromoteTemplatePayload, RegisterTerrainPayload, ElevationRole, TemplateLayerAdmin, Terrain, TemplateLayerPatchPayload,
  UpdateLayerPayload, UpdatePointPayload, UpdateProjectPayload,
  MapDetailEntry, MapDetailRole, RegisterMapDetailPayload, TemplateMapDetail,
} from "./types";
import type { PhotoSlotState } from "./offlineStore";
import { classifyCreateConflict, type CreateConflict } from "./queueSync";
import type { ReviewFilter } from "./format";

// ------------------------------------------------------------------ errors

/** Normalised error for every call in this module. */
export class ApiError extends Error {
  status: number | null;
  /** True when no HTTP response arrived (offline, DNS, CORS, timeout). */
  network: boolean;
  /** 503 from a storage endpoint: R2/local storage is not configured. */
  storageUnavailable: boolean;
  aborted: boolean;
  /**
   * A 200 whose body is not the JSON this call expects: a captive-portal or proxy page, a body cut off
   * (axios then hands over the text), or another shape. Shown with `errorText` (Thai / English).
   */
  badBody: boolean;
  /** Nothing (more) arrived for too long: a timeout or the stall guard below. Shown with `errorText`. */
  stalled: boolean;
  /** The server's machine-readable `code` beside `detail` (for example "point_locked", "client_id_deleted"), or null. */
  code: string | null;
  constructor(message: string, opts: { status?: number | null; network?: boolean; aborted?: boolean; badBody?: boolean; stalled?: boolean; code?: string | null } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = opts.code ?? null;
    this.status = opts.status ?? null;
    this.network = Boolean(opts.network);
    this.aborted = Boolean(opts.aborted);
    this.badBody = Boolean(opts.badBody);
    this.stalled = Boolean(opts.stalled);
    // Only the backend's "storage not configured" 503 — not a proxy / cold-start 503 or "busy, retry".
    this.storageUnavailable = this.status === 503 && /ที่เก็บไฟล์|R2|storage/i.test(message);
  }
}

function detailToText(detail: unknown): string | null {
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const parts = detail.map((d) => {
      if (d && typeof d === "object" && "msg" in d) {
        const loc = Array.isArray((d as { loc?: unknown[] }).loc)
          ? (d as { loc: unknown[] }).loc.filter((x) => x !== "body").join(".")
          : "";
        return loc ? `${loc}: ${(d as { msg: string }).msg}` : String((d as { msg: string }).msg);
      }
      return typeof d === "string" ? d : JSON.stringify(d);
    });
    return parts.join("; ") || null;
  }
  if (detail && typeof detail === "object") {
    const maybe = (detail as { message?: unknown }).message;
    if (typeof maybe === "string") return maybe;
    return JSON.stringify(detail);
  }
  return null;
}

export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (axios.isCancel(err)) return new ApiError("cancelled", { aborted: true });
  const anyErr = err as {
    response?: { status: number; data?: unknown };
    message?: string;
    code?: string;
  };
  if (anyErr?.response) {
    const status = anyErr.response.status;
    let data = anyErr.response.data;
    let detail: string | null = null;
    let code: string | null = null;
    if (data && typeof data === "object" && !(data instanceof Blob) && "detail" in (data as object)) {
      detail = detailToText((data as { detail: unknown }).detail);
    } else if (typeof data === "string") {
      try {
        data = JSON.parse(data);
        detail = detailToText((data as { detail?: unknown }).detail);
      } catch {
        detail = data && (data as string).length < 300 ? (data as string) : null;
      }
    }
    if (data && typeof data === "object" && !(data instanceof Blob)) {
      const c = (data as { code?: unknown }).code;
      if (typeof c === "string") code = c;
    }
    return new ApiError(detail || `HTTP ${status}`, { status, code });
  }
  if (anyErr?.code === "ERR_CANCELED") return new ApiError("cancelled", { aborted: true });
  if (anyErr?.code === "ECONNABORTED" || anyErr?.code === "ETIMEDOUT") return new ApiError("หมดเวลารอข้อมูล", { network: true, stalled: true });
  return new ApiError(anyErr?.message || "Network error", { network: true });
}

/** Blob responses (exports) carry JSON errors as a Blob; decode before normalising. */
async function blobErrorToApiError(err: unknown): Promise<ApiError> {
  const anyErr = err as { response?: { status: number; data?: unknown } };
  if (anyErr?.response?.data instanceof Blob) {
    try {
      const text = await anyErr.response.data.text();
      const parsed = JSON.parse(text);
      return new ApiError(detailToText(parsed.detail) || `HTTP ${anyErr.response.status}`, {
        status: anyErr.response.status,
      });
    } catch {
      return new ApiError(`HTTP ${anyErr.response.status}`, { status: anyErr.response.status });
    }
  }
  return toApiError(err);
}

async function call<T>(fn: () => Promise<{ data: T }>): Promise<T> {
  try {
    const res = await fn();
    return res.data;
  } catch (err) {
    throw toApiError(err);
  }
}

// ------------------------------------------------------------------ answers that are not our JSON
// A field phone behind a captive portal or a broken proxy gets 200 with an HTML page or a cut-off body;
// axios (silent JSON parsing) then returns the text. Such an answer is a failed load, never "no data".
// A 304 revalidation reaches axios as the cached 200 with its body, so it passes these checks unchanged.

const isObject = (d: unknown): d is Record<string, unknown> => typeof d === "object" && d !== null && !Array.isArray(d);
const isFeatureCollection = (g: unknown) => isObject(g) && g.type === "FeatureCollection" && Array.isArray(g.features);
/** One layer as the list and the body carry it (id and kind are what every consumer relies on). */
const isLayerMeta = (d: unknown): d is Record<string, unknown> => isObject(d) && typeof d.id === "string" && typeof d.kind === "string";

export function badBodyError(what: string): ApiError {
  return new ApiError(`ข้อมูลที่ได้รับไม่ถูกต้อง (${what})`, { badBody: true });
}

/** `call`, then reject an answer that fails `ok` as a failed load (ApiError with badBody). */
async function callChecked<T>(fn: () => Promise<{ data: T }>, ok: (d: unknown) => boolean, what: string): Promise<T> {
  const data = await call(fn);
  if (!ok(data)) throw badBodyError(what);
  return data;
}

/** User-facing text for a failed load: the bad-answer or timed-out note in the user's language, else the server's message. */
export function errorText(err: unknown, t: (key: "badAnswer" | "loadStalled") => string): string {
  const e = toApiError(err);
  return e.badBody ? t("badAnswer") : e.stalled ? t("loadStalled") : e.message;
}

// ------------------------------------------------------------------ requests that never answer
// Small JSON answers (project, layer list, terrain, access, dashboard): one total limit, 90 s. The backend
// sleeps when idle and the first visit of the day wakes it: measured 32.5 s to the first byte of /health on
// 9 Dec, and the first real request adds a database connection (after a deploy also the layer bundle sync);
// the host itself says "up to a minute". 90 s covers a slow wake on a weak phone link; anything longer is a
// request that will not answer. (Before, axios's own 120 s applied.)
export const SMALL_JSON_TIMEOUT_MS = 90_000;
// Layer bodies and the points list can be megabytes: no total limit (a phone on 3G may need minutes for a
// 1 MB body). They fail only when nothing arrives: 90 s for the first byte (the server answers two bodies
// at a time and a body may wait for its turn, plus a cold start), then 30 s without a single new byte.
export const FIRST_BYTE_MS = 90_000;
export const STALL_MS = 30_000;

/**
 * Run a GET that may be large with the no-progress rule: aborted when the first byte takes longer than
 * `firstByteMs` or the download then stops for `stallMs`, never because it is merely slow. The failure is
 * an ApiError with `stalled` (a network error, not a cancellation), so the caller shows it and the page
 * loading indicator ends its unit like for any failed load.
 */
function withStallGuard<T>(
  run: (cfg: { signal: AbortSignal; timeout: number; onDownloadProgress: () => void }) => Promise<{ data: T }>,
  firstByteMs = FIRST_BYTE_MS,
  stallMs = STALL_MS,
): Promise<{ data: T }> {
  const ac = new AbortController();
  let stalled = false;
  let timer = 0;
  const arm = (ms: number) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      stalled = true;
      ac.abort();
    }, ms);
  };
  arm(firstByteMs);
  return run({ signal: ac.signal, timeout: 0, onDownloadProgress: () => arm(stallMs) })
    .catch((err) => {
      if (stalled) throw new ApiError("หมดเวลารอข้อมูล", { network: true, stalled: true });
      throw err;
    })
    .finally(() => window.clearTimeout(timer));
}

export const isNetworkError = (err: unknown) => toApiError(err).network;

/**
 * 403 `point_locked` (backend round 2): the caller's own point was already reviewed, so it can no longer be
 * changed, deleted or get photos. Never retried; the screen refreshes the point and hides its edit controls.
 */
export const isPointLocked = (err: unknown) => {
  const e = toApiError(err);
  return e.status === 403 && e.code === "point_locked";
};

/**
 * What a failed POST /points means (review N5): classified by the server's `code` (`client_id_deleted`,
 * `client_id_unusable`, `point_code_retry`); see queueSync.classifyCreateConflict.
 * Null when the error is not a 409.
 */
export const createConflictOf = (err: unknown): CreateConflict | null => classifyCreateConflict(toApiError(err));

/**
 * Worth retrying automatically: no response, timeout, rate limit, or a server error. For a POST
 * the server may already have applied it (idempotency comes from `client_id`).
 */
export function isRetryable(e: ApiError): boolean {
  if (e.aborted) return false;
  if (e.network) return true;
  const s = e.status ?? 0;
  return s === 408 || s === 425 || s === 429 || s >= 500;
}

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;

// ------------------------------------------------------------------ projects

export const listProjects = () => call(() => axios.get<ProjectSummary[]>("/projects"));
export const getProject = (id: string) => call(() => axios.get<Project>(base(id), { timeout: SMALL_JSON_TIMEOUT_MS }));
export const createProject = (payload: CreateProjectPayload) =>
  call(() => axios.post<Project>("/projects", payload));
export const updateProject = (id: string, payload: UpdateProjectPayload) =>
  call(() => axios.patch<Project>(base(id), payload));
export const deleteProject = (id: string) => call(() => axios.delete(base(id)));
export const addMember = (id: string, email: string, role: MemberRole) =>
  call(() => axios.post<Project>(`${base(id)}/members`, { email, role }));
export const removeMember = (id: string, userId: string) =>
  call(() => axios.delete(`${base(id)}/members/${encodeURIComponent(userId)}`));

// ------------------------------------------------------------------ layers

// 3D archives (terrain "dem", surface model "dsm", detailed-map "mvt_bldg"/"mvt_detail") are never map layers:
// an older/newer backend listing one (e.g. after a backend rollback) must not draw it.
// A list that is not an array of layers is a failed load (it must never read as "no layers", which would
// also let the map forget layers removed from its panel).
const NOT_LAYER_KINDS: ReadonlySet<string> = new Set(["dem", "dsm", "mvt_bldg", "mvt_detail"]);
export const listLayers = (id: string) =>
  callChecked(() => axios.get<Layer[]>(`${base(id)}/layers`, { timeout: SMALL_JSON_TIMEOUT_MS }), (d) => Array.isArray(d) && d.every(isLayerMeta), "layers")
    .then((ls) => ls.filter((l) => !NOT_LAYER_KINDS.has(l.kind)));
/** One layer with its body: `geojson` is a FeatureCollection, or null (raster, no data); anything else fails. */
export const getLayer = (id: string, layerId: string) =>
  callChecked(
    () => withStallGuard((cfg) => axios.get<Layer>(`${base(id)}/layers/${layerId}`, cfg)),
    (d) => isLayerMeta(d) && "geojson" in d && (d.geojson === null || isFeatureCollection(d.geojson)),
    "layer",
  );
export const updateLayer = (id: string, layerId: string, payload: UpdateLayerPayload) =>
  call(() => axios.patch<Layer>(`${base(id)}/layers/${layerId}`, payload));
/**
 * Restyle any vector layer for this project (editor and up): project layers merge the keys into their style;
 * template layers (`tpl-<uuid>`, built-in ones too) keep a per-project override. `null` resets a template layer
 * to the template's style. Answers the layer with its effective style (and `style_overridden` on template rows).
 */
export const setLayerStyle = (id: string, layerId: string, style: LayerStyle | null) =>
  call(() => axios.patch<Layer>(`${base(id)}/layers/${encodeURIComponent(layerId)}/style`, { style }));
export const deleteLayer = (id: string, layerId: string) =>
  call(() => axios.delete(`${base(id)}/layers/${layerId}`));
/**
 * PATCH /projects/{pid}/layers/{layer_id}/visibility (SPEC-B section 6), admin/owner only. Accepts project layer
 * ids and template ids (`tpl-<uuid>`: the server writes the project's override). Returns the layer object.
 */
export const setLayerVisibility = (id: string, layerId: string, visibility: LayerVisibility) =>
  call(() => axios.patch<Layer>(`${base(id)}/layers/${encodeURIComponent(layerId)}/visibility`, { visibility }));
export const getLayerAccess = (id: string, layerId: string) =>
  callChecked(() => axios.get<LayerAccess>(`${base(id)}/layers/${layerId}/access`, { timeout: SMALL_JSON_TIMEOUT_MS }), (d) => isObject(d) && typeof d.url === "string", "access");
export const promoteLayerToTemplate = (id: string, layerId: string, payload: PromoteTemplatePayload = {}) =>
  call(() => axios.post<TemplateLayerAdmin>(`${base(id)}/layers/${layerId}/promote-to-template`, payload));
export const updateTemplateLayer = (tplId: string, payload: TemplateLayerPatchPayload) =>
  call(() => axios.patch<TemplateLayerAdmin>(`/projects/template-layers/${encodeURIComponent(tplId)}`, payload));
export const deleteTemplateLayer = (tplId: string) =>
  call(() => axios.delete(`/projects/template-layers/${encodeURIComponent(tplId)}`));
export const setCenterline = (id: string, layerId: string, featureIndex: number, reverse = false) =>
  call(() => axios.post<CenterlineResult>(`${base(id)}/centerline`, { layer_id: layerId, feature_index: featureIndex, reverse }));
export const reprocessLayer = (id: string, layerId: string) =>
  call(() => axios.post<Layer>(`${base(id)}/layers/${layerId}/reprocess`, {}));
export const layerFromFile = (id: string, fileId: string, opts: { name?: string; crs?: string } = {}) =>
  call(() => axios.post<ImportResult | Layer>(`${base(id)}/layers/from-file/${fileId}`, opts));

/** The template's 3D terrain archive, or null (then the map uses the global terrain service). */
// The /terrain answer always carries the key "terrain" (null when the template has none): without it the
// answer is not ours, and reading it as "no terrain" would switch the 3D view to the global service silently.
export const isTerrainAnswer = (d: unknown): d is Record<string, unknown> => isObject(d) && "terrain" in d && (d.terrain === null || isObject(d.terrain));
export const getTerrain = (id: string) =>
  callChecked(() => axios.get<{ terrain: Terrain | null }>(`${base(id)}/terrain`, { timeout: SMALL_JSON_TIMEOUT_MS }), isTerrainAnswer, "terrain").then((r) => r.terrain ?? null);
export const registerTerrain = (id: string, fileId: string, payload: RegisterTerrainPayload) =>
  call(() => axios.post<{ terrain: Terrain; replaced: boolean }>(`${base(id)}/files/${fileId}/register-terrain`, payload));
/** Terrain, surface model (DSM) and the detailed 3D map's archives of the project's template (one request). */
export const getTemplateArchives = (id: string) =>
  callChecked(() => axios.get<{ terrain: Terrain | null; surface?: Terrain | null; map_detail?: Partial<TemplateMapDetail> | null }>(`${base(id)}/terrain`, { timeout: SMALL_JSON_TIMEOUT_MS }), isTerrainAnswer, "terrain").then((r) => ({
    terrain: r.terrain ?? null,
    surface: isObject(r.surface) ? (r.surface as Terrain) : null,
    mapDetail: { buildings: r.map_detail?.buildings ?? null, detail: r.map_detail?.detail ?? null } as TemplateMapDetail,
  }));
/** Admin only: a library .pmtiles file becomes the template's surface model (DSM), replacing the previous one. */
export const registerSurface = (id: string, fileId: string, payload: RegisterTerrainPayload) =>
  call(() => axios.post<{ surface: Terrain; replaced: boolean }>(`${base(id)}/files/${fileId}/register-surface`, payload));
/** Admin only: the name users see for the terrain or the surface model (the server strips < > and control characters). */
export const renameElevation = (id: string, role: ElevationRole, name: string) =>
  call(() => axios.patch<{ role: ElevationRole; archive: Terrain }>(`${base(id)}/terrain/${role}`, { name }));
export const registerMapDetail = (id: string, fileId: string, payload: RegisterMapDetailPayload) =>
  call(() => axios.post<{ role: MapDetailRole; map_detail: MapDetailEntry; replaced: boolean }>(`${base(id)}/files/${fileId}/register-map-detail`, payload));

/** Backend tile endpoint used when the browser cannot read PMTiles directly (R2 CORS without Range). */
export const rasterTileTemplate = (id: string, layerId: string) =>
  `${API_CONFIG.BASE_URL}${base(id)}/layers/${layerId}/tiles/{z}/{x}/{y}`;

export async function importLayer(
  id: string,
  file: File,
  opts: { name?: string; crs?: string; split?: boolean; onProgress?: (pct: number) => void; signal?: AbortSignal } = {},
): Promise<ImportResult> {
  const form = new FormData();
  form.append("file", file, file.name);
  if (opts.name) form.append("name", opts.name);
  if (opts.crs) form.append("crs", opts.crs);
  if (opts.split !== undefined) form.append("split", String(opts.split));
  return call(() =>
    axios.post<ImportResult>(`${base(id)}/layers/import`, form, {
      signal: opts.signal,
      timeout: 10 * 60_000,
      onUploadProgress: (e) => {
        if (e.total) opts.onProgress?.(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      },
    }),
  );
}

// ------------------------------------------------------------------ files

export const listFiles = (id: string) => call(() => axios.get<ProjectFile[]>(`${base(id)}/files`));
export const deleteFile = (id: string, fileId: string) =>
  call(() => axios.delete(`${base(id)}/files/${fileId}`));
export const getFileDownload = (id: string, fileId: string) =>
  call(() => axios.get<{ url: string; expires_at: string }>(`${base(id)}/files/${fileId}/download`));

/** Low-level XHR PUT with upload progress (pattern from survey/surveyService.ts). */
export function xhrPut(
  url: string,
  headers: Record<string, string> | undefined,
  body: Blob,
  opts: { onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new ApiError("cancelled", { aborted: true }));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    Object.entries(headers ?? {}).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    // Signed local-storage URLs live on the API origin and may need cookies; presigned R2 URLs must not.
    if (isApiUrl(url)) xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.(e.loaded, e.total);
    };
    const onAbort = () => xhr.abort();
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => opts.signal?.removeEventListener("abort", onAbort);
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        opts.onProgress?.(body.size, body.size);
        resolve();
      } else {
        let detail: string | null = null;
        try {
          detail = detailToText(JSON.parse(xhr.responseText).detail);
        } catch {
          /* not JSON (S3 XML) */
        }
        reject(new ApiError(detail || `Upload failed (HTTP ${xhr.status})`, { status: xhr.status }));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new ApiError("Upload failed: network error", { network: true }));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new ApiError("Upload failed: timed out", { network: true }));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new ApiError("cancelled", { aborted: true }));
    };
    xhr.timeout = opts.timeoutMs ?? 10 * 60_000;
    xhr.send(body);
  });
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError("cancelled", { aborted: true }));
      return;
    }
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new ApiError("cancelled", { aborted: true }));
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/** Exponential backoff with ±25 % jitter. */
export const backoffMs = (attempt: number, baseMs: number, maxMs: number) => {
  const raw = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(raw * (0.75 + Math.random() * 0.5));
};

/** Slow-link budget for one PUT: assume ≥ 50 KB/s, plus a fixed 30 s for TLS / latency. */
export const putTimeoutFor = (bytes: number) => Math.max(60_000, Math.ceil(bytes / (50 * 1024)) * 1000 + 30_000);

export interface FileUploadHandle {
  promise: Promise<ProjectFile>;
  cancel: () => void;
}

/**
 * Upload any file to the project library: init → part PUTs (`partConcurrency` at a time, up to 5
 * attempts each with exponential backoff and a timeout sized to the part, ≥ 50 KB/s) → complete
 * (retried; it is idempotent). `onProgress` receives overall percent 0–100. `cancel()` aborts in-flight
 * parts and tells the backend to abort the multipart upload.
 */
export function uploadLibraryFile(
  projectId: string,
  file: File,
  opts: { category?: FileCategory; partConcurrency?: number; onProgress?: (pct: number, loaded: number, total: number) => void } = {},
): FileUploadHandle {
  const controller = new AbortController();
  let fileId: string | null = null;
  const promise = (async () => {
    const init = await call(() =>
      axios.post<FileUploadInit>(
        `${base(projectId)}/files/uploads`,
        {
          filename: file.name,
          content_type: file.type || "application/octet-stream",
          size_bytes: file.size,
          category: opts.category,
        },
        { signal: controller.signal },
      ),
    );
    fileId = init.file_id;
    const loadedByPart = new Map<number, number>();
    const report = () => {
      let loaded = 0;
      loadedByPart.forEach((v) => (loaded += v));
      const total = file.size || 1;
      opts.onProgress?.(Math.min(99, Math.floor((loaded / total) * 100)), loaded, file.size);
    };
    const parts = [...init.parts].sort((a, b) => a.part_number - b.part_number);
    const partSize = init.mode === "single" ? file.size : init.part_size;
    const blobFor = (partNumber: number) =>
      init.mode === "single" ? file : file.slice((partNumber - 1) * partSize, Math.min(file.size, partNumber * partSize));

    const MAX_ATTEMPTS = 5;
    const uploadPart = async (part: (typeof parts)[number]) => {
      const blob = blobFor(part.part_number);
      for (let attempt = 1; ; attempt += 1) {
        try {
          await xhrPut(part.url, part.headers, blob, {
            signal: controller.signal,
            timeoutMs: putTimeoutFor(blob.size),
            onProgress: (loaded) => {
              loadedByPart.set(part.part_number, loaded);
              report();
            },
          });
          return;
        } catch (err) {
          const e = toApiError(err);
          if (e.aborted || attempt >= MAX_ATTEMPTS || !isRetryable(e)) throw e;
          loadedByPart.set(part.part_number, 0);
          report();
          await sleep(backoffMs(attempt, 2000, 30_000), controller.signal);
        }
      }
    };

    let next = 0;
    const worker = async () => {
      while (next < parts.length) {
        const part = parts[next++];
        await uploadPart(part);
      }
    };
    try {
      const n = Math.max(1, Math.min(opts.partConcurrency ?? 3, parts.length));
      await Promise.all(Array.from({ length: n }, worker));
    } catch (err) {
      controller.abort();
      if (fileId) {
        axios.delete(`${base(projectId)}/files/${fileId}/upload`).catch(() => undefined);
      }
      throw toApiError(err);
    }
    for (let attempt = 1; ; attempt += 1) {
      try {
        const done = await call(() =>
          axios.post<ProjectFile>(`${base(projectId)}/files/${init.file_id}/complete`, {}, { signal: controller.signal }),
        );
        opts.onProgress?.(100, file.size, file.size);
        return done;
      } catch (err) {
        const e = toApiError(err);
        if (e.aborted || attempt >= 4 || !isRetryable(e)) throw e;
        await sleep(backoffMs(attempt, 2000, 20_000), controller.signal);
      }
    }
  })();
  return {
    promise,
    cancel: () => {
      controller.abort();
    },
  };
}

// ------------------------------------------------------------------ points

/** `review_status` and `mine` (SPEC-B) are sent as `review_status=…` and `mine=1`; the old backend ignores them. */
export function listPoints(id: string, filter: PointsFilter & ReviewFilter = {}): Promise<Point[]> {
  return listPointsWithMeta(id, filter).then((r) => r.points);
}

/** The points list and whether the server cut it to its newest points (header absent: not cut). */
export async function listPointsWithMeta(id: string, filter: PointsFilter & ReviewFilter = {}): Promise<{ points: Point[]; truncated: boolean }> {
  const params: Record<string, string> = {};
  (Object.keys(filter) as (keyof (PointsFilter & ReviewFilter))[]).forEach((k) => {
    const v = filter[k];
    if (k === "mine") {
      if (v) params.mine = "1";
    } else if (v) params[k] = String(v);
  });
  let truncated = false;
  const points = await callChecked(
    () =>
      withStallGuard((cfg) =>
        axios.get<Point[]>(`${base(id)}/points`, { ...cfg, params }).then((r) => {
          truncated = isTruncatedAnswer(r.headers);
          return r;
        }),
      ),
    (d) => Array.isArray(d) && d.every((p) => isObject(p) && typeof p.id === "string"),
    "points",
  );
  return { points, truncated };
}
/** `signal`: the offline queue cancels its requests when its run ends (sign-out, another user). */
export const getPoint = (id: string, pointId: string, opts: { signal?: AbortSignal } = {}) =>
  call(() => axios.get<Point>(`${base(id)}/points/${pointId}`, { signal: opts.signal }));
export const createPoint = (id: string, payload: CreatePointPayload, opts: { signal?: AbortSignal } = {}) =>
  call(() => axios.post<Point>(`${base(id)}/points`, payload, { timeout: 30_000, signal: opts.signal }));
export const updatePoint = (id: string, pointId: string, payload: UpdatePointPayload) =>
  call(() => axios.patch<Point>(`${base(id)}/points/${pointId}`, payload));
export const deletePoint = (id: string, pointId: string) =>
  call(() => axios.delete(`${base(id)}/points/${pointId}`));
/**
 * Approve or reject a report (SPEC-B section 6; admin/owner). Answers the point; an answer that is not a point
 * (some other shape) resolves to null and the caller reloads the point. The old backend answers 404 or 405.
 */
export const reviewPoint = (id: string, pointId: string, status: "approved" | "rejected", note: string | null) =>
  call(() => axios.post<Point>(`${base(id)}/points/${pointId}/review`, { status, note }, { timeout: 30_000 }))
    .then((d) => (isObject(d) && typeof d.id === "string" ? (d as Point) : null));
// ------------------------------------------------------------------ outside data

let externalConfig: Promise<{ maps_embed_key: string | null }> | null = null;
/** Browser keys for outside services (cached for the session; a failure is retried next time). */
export function getExternalConfig() {
  externalConfig ??= call(() => axios.get<{ maps_embed_key: string | null }>("/external/config")).catch((e) => {
    externalConfig = null;
    throw e;
  });
  return externalConfig;
}
export const getStreetPhotos = (lat: number, lng: number, radius = 80) =>
  call(() => axios.get<StreetPhotos>("/external/street-photos", { params: { lat: lat.toFixed(6), lng: lng.toFixed(6), radius } }));
export const getWaterStatus = (bbox: [number, number, number, number]) =>
  call(() => axios.get<WaterStatus>("/external/water-status", { params: { bbox: bbox.map((v) => v.toFixed(5)).join(",") }, timeout: 60_000 }));

export const getPointHistory = (id: string, pointId: string) =>
  call(() => axios.get<PointEvent[]>(`${base(id)}/points/${pointId}/history`));
export const getProjectActivity = (id: string, opts: { limit?: number; before?: string } = {}) =>
  call(() => axios.get<PointEvent[]>(`${base(id)}/activity`, { params: opts }));
export const deletePhoto = (id: string, pointId: string, photoId: string) =>
  call(() => axios.delete(`${base(id)}/points/${pointId}/photos/${photoId}`));

export interface PhotoToUpload {
  blob: Blob;
  width: number;
  height: number;
  contentType?: "image/jpeg" | "image/webp";
  exif_lat?: number | null;
  exif_lng?: number | null;
  exif_captured_at?: string | null;
  caption?: string | null;
}

/** Upload slots granted but not yet completed, keyed by the local photo id (survives retries in this tab). */
const slotCache = new Map<string, PhotoSlotState>();

/** Sign-out / another user (reviews R1, N6): forget this module's in-memory answers of the previous user. */
export function resetSessionCaches() {
  slotCache.clear();
  externalConfig = null;
}
onAuthUserChange(() => resetSessionCaches());

export interface PhotoUploadOpts {
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
  /** Stable local id of the photo; enables slot reuse across retries. */
  key?: string;
  /** A slot persisted earlier (offline queue); used when still valid for this point. */
  slot?: PhotoSlotState | null;
  /** Called whenever the slot state changes (persist it), or with null when it is used up / invalid. */
  onSlot?: (slot: PhotoSlotState | null) => void;
  /**
   * "Is this still my run?" (offline queue, review V3): checked before the PUT and before `complete`; when it
   * answers false the upload stops as cancelled, so a photo is never completed under another user's token.
   */
  stillMine?: () => boolean;
}

/**
 * upload-url → XHR PUT (progress) → complete.
 * A failed PUT keeps the granted slot (photo_id + URL) and reuses it on the next attempt until it is
 * about to expire, so retries do not burn the 12-photo quota. If only `complete` failed (response lost),
 * the next attempt retries `complete` (idempotent) without re-uploading.
 */
export async function uploadPointPhoto(
  projectId: string,
  pointId: string,
  photo: PhotoToUpload,
  optsOrProgress?: PhotoUploadOpts | ((pct: number) => void),
): Promise<Photo> {
  const opts: PhotoUploadOpts = typeof optsOrProgress === "function" ? { onProgress: optsOrProgress } : optsOrProgress ?? {};
  const { onProgress, signal, key, stillMine } = opts;
  const ensureMine = () => {
    if (stillMine && !stillMine()) throw new ApiError("cancelled", { aborted: true });
  };
  const valid = (s: PhotoSlotState | null | undefined): s is PhotoSlotState =>
    Boolean(s && s.point_id === pointId && s.expires_at - Date.now() > 2 * 60_000);
  const cached = key ? slotCache.get(key) : undefined;
  let slot: PhotoSlotState | null = valid(cached) ? cached : valid(opts.slot) ? opts.slot : null;
  const remember = (s: PhotoSlotState | null) => {
    if (key) {
      if (s) slotCache.set(key, s);
      else slotCache.delete(key);
    }
    opts.onSlot?.(s);
  };

  if (!slot) {
    ensureMine(); // never ask for a slot, or keep one, under another session (review D8)
    const granted = await call(() =>
      axios.post<PhotoUploadSlot>(
        `${base(projectId)}/points/${pointId}/photos/upload-url`,
        {
          content_type: photo.contentType ?? "image/jpeg",
          file_size_bytes: photo.blob.size,
          caption: photo.caption ?? undefined,
        },
        { signal },
      ),
    );
    ensureMine();
    slot = {
      point_id: pointId,
      photo_id: granted.photo_id,
      upload_url: granted.upload_url,
      headers: granted.headers ?? {},
      expires_at: Date.now() + Math.max(60, granted.expires_in || 900) * 1000,
      put_done: false,
    };
    remember(slot);
  }

  if (!slot.put_done) {
    ensureMine();
    try {
      await xhrPut(slot.upload_url, slot.headers, photo.blob, {
        signal,
        timeoutMs: putTimeoutFor(photo.blob.size),
        onProgress: (loaded, total) => onProgress?.(Math.min(99, Math.round((loaded / (total || 1)) * 100))),
      });
    } catch (err) {
      const e = toApiError(err);
      // A 4xx from storage (expired / rejected signature) makes the slot useless: get a new one next time.
      if (!e.aborted && !isRetryable(e)) remember(null);
      throw e;
    }
    slot = { ...slot, put_done: true };
    remember(slot);
  }

  const payload: PhotoCompletePayload = {
    width: photo.width,
    height: photo.height,
    exif_lat: photo.exif_lat ?? null,
    exif_lng: photo.exif_lng ?? null,
    exif_captured_at: photo.exif_captured_at ?? null,
    caption: photo.caption ?? null,
  };
  const photoId = slot.photo_id;
  for (let attempt = 1; ; attempt += 1) {
    ensureMine();
    try {
      const done = await call(() =>
        axios.post<Photo>(`${base(projectId)}/points/${pointId}/photos/${photoId}/complete`, payload, { signal }),
      );
      remember(null);
      onProgress?.(100);
      return done;
    } catch (err) {
      const e = toApiError(err);
      if (e.aborted) throw e;
      if (!isRetryable(e)) {
        // 404: slot purged / point deleted; 400/422: stored object invalid. Either way start over.
        remember(null);
        throw e;
      }
      if (attempt >= 3) throw e; // keep the slot (put_done) so the next run only retries `complete`
      await sleep(backoffMs(attempt, 1500, 10_000), signal);
    }
  }
}

// ------------------------------------------------------------------ agencies

export const listAgencies = (id: string) => call(() => axios.get<Agency[]>(`${base(id)}/agencies`));
export const createAgency = (id: string, payload: AgencyPayload) =>
  call(() => axios.post<Agency>(`${base(id)}/agencies`, payload));
export const updateAgency = (id: string, agencyId: string, payload: AgencyPayload) =>
  call(() => axios.patch<Agency>(`${base(id)}/agencies/${agencyId}`, payload));
export const deleteAgency = (id: string, agencyId: string) =>
  call(() => axios.delete(`${base(id)}/agencies/${agencyId}`));

// ------------------------------------------------------------------ dashboard & exports

export const getDashboard = (id: string, date?: string) =>
  callChecked(() => axios.get<Dashboard>(`${base(id)}/dashboard`, { params: date ? { date } : {}, timeout: SMALL_JSON_TIMEOUT_MS }), isObject, "dashboard");

function filenameFromDisposition(header: string | undefined, fallback: string) {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].replace(/"/g, ""));
    } catch {
      /* fall through */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1] : fallback;
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** KML / CSV / GeoJSON (small). The server filename comes from Content-Disposition (exposed via CORS). */
export async function downloadExport(
  id: string,
  format: ExportFormat,
  opts: { date?: string; type?: PointType; fallbackName: string },
): Promise<void> {
  const params: Record<string, string> = { format };
  if (opts.date) params.date = opts.date;
  if (opts.type) params.type = opts.type;
  try {
    const res = await axios.get(`${base(id)}/export`, { params, responseType: "blob", timeout: 10 * 60_000 });
    saveBlob(res.data, filenameFromDisposition(res.headers["content-disposition"], opts.fallbackName));
  } catch (err) {
    throw await blobErrorToApiError(err);
  }
}

/**
 * Photos .zip as a normal browser download (download bar / history, no memory limit, iPad Safari):
 * ask the API for a 5-minute link that needs no Authorization header, then follow it. Returns the
 * number of photos in the zip; 0 means there is nothing to download and nothing was started.
 */
export async function startPhotosZipDownload(id: string, date?: string): Promise<number> {
  let link: { url: string; count: number };
  try {
    const res = await axios.get(`${base(id)}/export/photos-link`, { params: date ? { date } : {} });
    link = res.data;
  } catch (err) {
    throw toApiError(err);
  }
  if (!link.count) return 0;
  const a = document.createElement("a");
  a.href = `${API_CONFIG.BASE_URL}${link.url}`;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  return link.count;
}

/**
 * Open a (presigned) download URL from an async handler. Returns false when the browser blocked the
 * popup (iOS Safari after an await) — then show a "tap to download" link instead.
 */
export function openDownloadUrl(url: string): boolean {
  let w: Window | null = null;
  try {
    w = window.open(url, "_blank");
  } catch {
    w = null;
  }
  if (!w) return false;
  try {
    w.opener = null;
  } catch {
    /* ignore */
  }
  return true;
}
