import axios, { refreshAccessToken } from "../../config/axios";
import { API_CONFIG } from "../../config/api";
import type {
  PointEvent, StreetPhotos, WaterStatus,
  Agency, AgencyPayload, CenterlineResult, CreatePointPayload, CreateProjectPayload, Dashboard,
  ExportFormat, FileCategory, FileUploadInit, ImportResult, Layer, LayerAccess, MemberRole, Photo,
  PhotoCompletePayload, PhotoUploadSlot, Point, PointsFilter, PointType, Project, ProjectFile,
  ProjectSummary, PromoteTemplatePayload, TemplateLayerAdmin, TemplateLayerPatchPayload,
  UpdateLayerPayload, UpdatePointPayload, UpdateProjectPayload,
} from "./types";
import type { PhotoSlotState } from "./offlineStore";

// ------------------------------------------------------------------ errors

/** Normalised error for every call in this module. */
export class ApiError extends Error {
  status: number | null;
  /** True when no HTTP response arrived (offline, DNS, CORS, timeout). */
  network: boolean;
  /** 503 from a storage endpoint: R2/local storage is not configured. */
  storageUnavailable: boolean;
  aborted: boolean;
  constructor(message: string, opts: { status?: number | null; network?: boolean; aborted?: boolean } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = opts.status ?? null;
    this.network = Boolean(opts.network);
    this.aborted = Boolean(opts.aborted);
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
    return new ApiError(detail || `HTTP ${status}`, { status });
  }
  if (anyErr?.code === "ERR_CANCELED") return new ApiError("cancelled", { aborted: true });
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

export const isNetworkError = (err: unknown) => toApiError(err).network;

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
export const getProject = (id: string) => call(() => axios.get<Project>(base(id)));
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

export const listLayers = (id: string) => call(() => axios.get<Layer[]>(`${base(id)}/layers`));
export const getLayer = (id: string, layerId: string) =>
  call(() => axios.get<Layer>(`${base(id)}/layers/${layerId}`));
export const updateLayer = (id: string, layerId: string, payload: UpdateLayerPayload) =>
  call(() => axios.patch<Layer>(`${base(id)}/layers/${layerId}`, payload));
export const deleteLayer = (id: string, layerId: string) =>
  call(() => axios.delete(`${base(id)}/layers/${layerId}`));
export const getLayerAccess = (id: string, layerId: string) =>
  call(() => axios.get<LayerAccess>(`${base(id)}/layers/${layerId}/access`));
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
    if (url.startsWith(API_CONFIG.BASE_URL)) xhr.withCredentials = true;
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

export function listPoints(id: string, filter: PointsFilter = {}) {
  const params: Record<string, string> = {};
  (Object.keys(filter) as (keyof PointsFilter)[]).forEach((k) => {
    const v = filter[k];
    if (v) params[k] = String(v);
  });
  return call(() => axios.get<Point[]>(`${base(id)}/points`, { params }));
}
export const getPoint = (id: string, pointId: string) =>
  call(() => axios.get<Point>(`${base(id)}/points/${pointId}`));
export const createPoint = (id: string, payload: CreatePointPayload) =>
  call(() => axios.post<Point>(`${base(id)}/points`, payload, { timeout: 30_000 }));
export const updatePoint = (id: string, pointId: string, payload: UpdatePointPayload) =>
  call(() => axios.patch<Point>(`${base(id)}/points/${pointId}`, payload));
export const deletePoint = (id: string, pointId: string) =>
  call(() => axios.delete(`${base(id)}/points/${pointId}`));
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

export interface PhotoUploadOpts {
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
  /** Stable local id of the photo; enables slot reuse across retries. */
  key?: string;
  /** A slot persisted earlier (offline queue); used when still valid for this point. */
  slot?: PhotoSlotState | null;
  /** Called whenever the slot state changes (persist it), or with null when it is used up / invalid. */
  onSlot?: (slot: PhotoSlotState | null) => void;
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
  const { onProgress, signal, key } = opts;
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
  call(() => axios.get<Dashboard>(`${base(id)}/dashboard`, { params: date ? { date } : {} }));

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

/** Above this, building one Blob in memory risks a tab crash on iPhone / iPad Safari. */
export const LARGE_ZIP_BYTES = 150 * 1024 * 1024;

interface SaveHandle {
  createWritable: () => Promise<WritableStream<Uint8Array>>;
}
type SaveFilePicker = (o: {
  suggestedName?: string;
  types?: { description: string; accept: Record<string, string[]> }[];
}) => Promise<SaveHandle>;

/**
 * File System Access API (Chromium desktop only; never iOS). Must be called synchronously inside the
 * click handler (user activation). Returns null when unsupported.
 */
export function pickSaveFile(suggestedName: string): Promise<SaveHandle> | null {
  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (typeof picker !== "function") return null;
  try {
    const p = picker({ suggestedName, types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }] });
    p.catch(() => undefined); // handled by the awaiting caller
    return p;
  } catch {
    return null;
  }
}

/**
 * photos.zip streamed with fetch. With a File System Access handle the bytes go straight to disk.
 * Otherwise they are collected in memory, and when the size passes LARGE_ZIP_BYTES (Content-Length, or
 * counted while streaming) `onLarge` decides whether to continue (suggest exporting per day instead).
 */
export async function downloadPhotosZip(
  id: string,
  opts: {
    date?: string;
    fallbackName: string;
    fileHandle?: Promise<SaveHandle> | null;
    onProgress?: (loaded: number, total: number | null) => void;
    onLarge?: (bytes: number, known: boolean) => Promise<boolean>;
    signal?: AbortSignal;
  },
): Promise<"saved" | "cancelled"> {
  const url = new URL(`${API_CONFIG.BASE_URL}${base(id)}/export/photos.zip`);
  if (opts.date) url.searchParams.set("date", opts.date);
  const doFetch = () => {
    const token = localStorage.getItem("token");
    return fetch(url.toString(), {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: opts.signal,
    });
  };
  const isAbort = (err: unknown) => (err as { name?: string })?.name === "AbortError";
  let res: Response;
  try {
    res = await doFetch();
    if (res.status === 401) {
      await refreshAccessToken();
      res = await doFetch();
    }
  } catch (err) {
    if (isAbort(err)) return "cancelled";
    throw toApiError(err);
  }
  if (!res.ok) {
    let detail: string | null = null;
    try {
      detail = detailToText((await res.json()).detail);
    } catch {
      /* not JSON */
    }
    throw new ApiError(detail || `HTTP ${res.status}`, { status: res.status });
  }
  const filename = filenameFromDisposition(res.headers.get("content-disposition") ?? undefined, opts.fallbackName);
  const lenHeader = Number(res.headers.get("content-length"));
  const total = Number.isFinite(lenHeader) && lenHeader > 0 ? lenHeader : null;

  let handle: SaveHandle | null = null;
  if (opts.fileHandle) {
    try {
      handle = await opts.fileHandle;
    } catch {
      res.body?.cancel().catch(() => undefined);
      return "cancelled"; // save dialog dismissed
    }
  }
  if (!handle && total && total > LARGE_ZIP_BYTES && opts.onLarge && !(await opts.onLarge(total, true))) {
    res.body?.cancel().catch(() => undefined);
    return "cancelled";
  }
  if (!res.body) {
    saveBlob(await res.blob(), filename);
    return "saved";
  }
  const reader = res.body.getReader();
  let loaded = 0;
  if (handle) {
    const writer = (await handle.createWritable()).getWriter();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await writer.write(value);
        loaded += value.byteLength;
        opts.onProgress?.(loaded, total);
      }
      await writer.close();
      return "saved";
    } catch (err) {
      await writer.abort().catch(() => undefined);
      if (isAbort(err)) return "cancelled";
      throw toApiError(err);
    }
  }
  const chunks: BlobPart[] = [];
  let warned = Boolean(total && total > LARGE_ZIP_BYTES);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      opts.onProgress?.(loaded, total);
      if (!warned && loaded > LARGE_ZIP_BYTES && opts.onLarge) {
        warned = true;
        if (!(await opts.onLarge(loaded, false))) {
          await reader.cancel().catch(() => undefined);
          return "cancelled";
        }
      }
    }
  } catch (err) {
    if (isAbort(err)) return "cancelled";
    throw toApiError(err);
  }
  saveBlob(new Blob(chunks, { type: "application/zip" }), filename);
  return "saved";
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
