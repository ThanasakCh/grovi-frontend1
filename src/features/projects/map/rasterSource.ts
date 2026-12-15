import maplibregl from "maplibre-gl";
import { FetchSource, PMTiles, Protocol, type RangeResponse, type Source } from "pmtiles";
import { API_CONFIG } from "../../../config/api";
import { refreshAccessToken } from "../../../config/axios";
import { readStorage } from "../../../lib/safeStorage";
import * as api from "../projectsApi";
import type { Layer } from "../types";
import { onAuthUserChange } from "../../../contexts/AuthContext";
import { SURFACE_PROTOCOL, surfaceWithFallback } from "./demFallback";

let protocol: Protocol | null = null;

type TileHandler = Protocol["tilev4"];

/**
 * pmtiles answers a raster tile that is not in the archive with `{data: null}`. MapLibre 5.14 then neither
 * resolves nor rejects the image request: the tile stays "loading" for ever and the map never goes idle
 * (drone archives leave out empty tiles; the terrain archive has its deep zooms only over the city).
 * Reported as a 404 instead, MapLibre marks the tile "errored" without an error event and draws the parent
 * tile's data in its place. JSON (TileJSON) answers and vector tiles (pmtiles returns an empty array for a
 * missing MVT tile, never null) pass through unchanged.
 */
export function missingTileAs404(inner: TileHandler): TileHandler {
  return async (params, abortController) => {
    const res = await inner(params, abortController);
    if (params.type !== "json" && res.data == null) {
      throw Object.assign(new Error(`Tile not in archive: ${params.url}`), { status: 404 });
    }
    return res;
  };
}

/** Register the pmtiles:// protocol once per page. */
export function ensurePmtilesProtocol(): Protocol {
  if (!protocol) {
    protocol = new Protocol();
    maplibregl.addProtocol("pmtiles", missingTileAs404(protocol.tilev4));
  }
  return protocol;
}

let surfaceRegistered = false;
const surfaceErrorListeners = new Set<(surfaceKey: string) => void>();

/** A surface (DSM) tile could not be read and the terrain's tile was used instead. */
export function onSurfaceTileError(fn: (surfaceKey: string) => void): () => void {
  surfaceErrorListeners.add(fn);
  return () => {
    surfaceErrorListeners.delete(fn);
  };
}

/** Register the grovi-dsm:// protocol (surface archive first, terrain archive underneath) once per page. */
export function ensureSurfaceProtocol() {
  const proto = ensurePmtilesProtocol();
  if (surfaceRegistered) return;
  surfaceRegistered = true;
  maplibregl.addProtocol(
    SURFACE_PROTOCOL,
    surfaceWithFallback(
      (url, ac) => proto.tilev4({ url, type: "image" } as Parameters<TileHandler>[0], ac),
      (key) => surfaceErrorListeners.forEach((fn) => fn(key)),
    ) as unknown as TileHandler,
  );
}

const isApiUrl = (url: string) => url.startsWith(API_CONFIG.BASE_URL);

/**
 * Map transformRequest: send cookies + bearer token for tile requests on the API origin.
 * The token is read from storage at request time, so a refreshed token is used immediately.
 */
export function transformRequest(url: string): maplibregl.RequestParameters | undefined {
  if (!isApiUrl(url)) return undefined;
  let token: string | null = null;
  try {
    token = readStorage("token");
  } catch {
    token = null;
  }
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return {
    url,
    credentials: "include",
    headers: Object.keys(headers).length ? headers : undefined,
  };
}

// ------------------------------------------------------------------ access-token keep-alive

/** Seconds since epoch when the stored JWT expires, or null when it cannot be read. */
function tokenExp(): number | null {
  try {
    const token = readStorage("token");
    const part = token?.split(".")[1];
    if (!part) return null;
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")));
    return typeof json.exp === "number" ? json.exp : null;
  } catch {
    return null;
  }
}

let refreshing: Promise<boolean> | null = null;
let lastRefresh = 0;

/**
 * Refresh through the app's own single-flight refresh path (src/config/axios.ts). Coalesces
 * concurrent callers and rate-limits to one attempt per 20 s.
 */
export function refreshTokenNow(): Promise<boolean> {
  if (refreshing) return refreshing;
  if (Date.now() - lastRefresh < 20_000) return Promise.resolve(false);
  lastRefresh = Date.now();
  refreshing = refreshAccessToken()
    .then(() => true)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

let keepAliveUsers = 0;
let keepAliveTimer: number | undefined;
let lastKeepAlive = Date.now();

function keepAliveTick() {
  const exp = tokenExp();
  const now = Date.now();
  // Access tokens last 15 min: refresh when < 3 min remain, or every ~10 min if the expiry is unknown.
  const due = exp ? exp * 1000 - now < 3 * 60_000 : now - lastKeepAlive > 10 * 60_000;
  if (!due || document.visibilityState === "hidden") return;
  lastKeepAlive = now;
  refreshTokenNow();
}

/** While a raster comes through the backend tile proxy (Bearer per tile), keep the token fresh. */
function retainTokenKeepAlive(): () => void {
  keepAliveUsers += 1;
  if (keepAliveUsers === 1) {
    lastKeepAlive = Date.now();
    keepAliveTimer = window.setInterval(keepAliveTick, 60_000);
    document.addEventListener("visibilitychange", keepAliveTick);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    keepAliveUsers -= 1;
    if (keepAliveUsers <= 0) {
      keepAliveUsers = 0;
      window.clearInterval(keepAliveTimer);
      document.removeEventListener("visibilitychange", keepAliveTick);
    }
  };
}

// ------------------------------------------------------------------ PMTiles source

/**
 * Stable-key PMTiles source whose presigned URL can be swapped before it expires without
 * re-creating the MapLibre source.
 */
class RefreshingSource implements Source {
  private inner: FetchSource | null = null;
  constructor(private key: string, private currentUrl: () => string) {}
  getKey() {
    return this.key;
  }
  getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    const url = this.currentUrl();
    if (!this.inner || this.inner.url !== url) {
      this.inner = new FetchSource(url, new Headers(), isApiUrl(url) ? "include" : undefined);
    }
    return this.inner.getBytes(offset, length, signal, etag);
  }
}

export interface RasterHandle {
  source: maplibregl.RasterSourceSpecification;
  /** True when tiles come through the backend tile endpoint (R2 CORS lacks Range). */
  fallback: boolean;
  dispose: () => void;
}

const urls = new Map<string, string>();

/**
 * Sign-out / another user (review N6): forget the previous user's presigned archive URLs and the archives
 * registered with the pmtiles:// protocol (their headers and directories came through those URLs).
 */
export function resetRasterAccess() {
  urls.clear();
  protocol?.tiles.clear();
}
onAuthUserChange(() => resetRasterAccess());

let demOpenSeq = 0;

/** Longest wait for an archive's header. A stalled connection otherwise holds the map's pending load until the browser gives up. */
const HEADER_TIMEOUT_MS = 15_000;

function headerWithTimeout(archive: PMTiles) {
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("archive header timed out")), HEADER_TIMEOUT_MS);
  });
  return Promise.race([archive.getHeader(), timeout]).finally(() => window.clearTimeout(timer));
}

/**
 * Terrain archive (kind "dem") for the 3D view: read straight from storage through the same refreshing
 * presigned URL as drone rasters. Throws when the archive cannot be read directly (no Range support,
 * expired/missing object, lossy tiles): the caller then uses the global terrain service instead of the
 * backend tile proxy, whose 6 slots a pitched 3D camera would saturate.
 */
export async function openDemArchive(projectId: string, layerId: string): Promise<{ key: string; tiles: string; dispose: () => void }> {
  const access = await api.getLayerAccess(projectId, layerId);
  // A key of its own per open: two opens of the same archive can overlap (3D tapped twice quickly, terrain ↔
  // surface picked while 3D is still loading), and a stale open's dispose() must not remove the live one's
  // pmtiles registration and URL (that left the 3D view reading nothing → cliffs, then the global fallback).
  const key = `dem-${layerId}-${++demOpenSeq}`;
  urls.set(key, access.url);
  let timer: number | undefined;
  let disposed = false;
  let failures = 0;
  // Dev builds only: tests shorten the refresh delay to check that a disposed archive stops refreshing.
  const testDelay = import.meta.env.DEV ? (window as unknown as { __pwDemRefreshMs?: number }).__pwDemRefreshMs : undefined;
  const refreshIn = (expiresAt: string) => {
    if (testDelay) return testDelay;
    const expires = Date.parse(expiresAt.endsWith("Z") || /[+-]\d\d:?\d\d$/.test(expiresAt) ? expiresAt : `${expiresAt}Z`);
    return Number.isFinite(expires) ? Math.max(30_000, expires - Date.now() - 10 * 60_000) : null;
  };
  const scheduleRefresh = (delay: number | null) => {
    if (disposed || delay === null) return;
    timer = window.setTimeout(async () => {
      if (disposed) return;
      try {
        const next = await api.getLayerAccess(projectId, layerId);
        if (disposed) return;
        failures = 0;
        urls.set(key, next.url);
        scheduleRefresh(refreshIn(next.expires_at));
      } catch (err) {
        if (disposed) return;
        // Gone or no longer allowed (terrain removed, membership changed): stop. Otherwise retry a few times.
        const status = (err as { status?: number | null }).status;
        failures += 1;
        if (status === 403 || status === 404 || failures >= 5) return;
        scheduleRefresh(testDelay ?? 60_000 * failures);
      }
    }, delay);
  };
  try {
    const proto = ensurePmtilesProtocol();
    const archive = new PMTiles(new RefreshingSource(key, () => urls.get(key) ?? access.url));
    const header = await headerWithTimeout(archive);
    // 2 = PNG, 4 = WebP (pmtiles TileType). Lossy JPEG/AVIF would decode to wrong heights.
    if (header.tileType !== 2 && header.tileType !== 4) throw new Error(`terrain tile type ${header.tileType}`);
    proto.add(archive);
    scheduleRefresh(refreshIn(access.expires_at));
  } catch (err) {
    urls.delete(key);
    throw err;
  }
  return {
    key,
    tiles: `pmtiles://${key}/{z}/{x}/{y}`,
    dispose: () => {
      disposed = true;
      window.clearTimeout(timer);
      protocol?.tiles.delete(key);
      urls.delete(key);
    },
  };
}

export async function openRasterLayer(projectId: string, layer: Layer): Promise<RasterHandle> {
  const access = await api.getLayerAccess(projectId, layer.id);
  const key = `layer-${layer.id}`;
  urls.set(key, access.url);
  let timer: number | undefined;
  let disposed = false;
  const scheduleRefresh = (expiresAt: string) => {
    if (disposed) return;
    const expires = Date.parse(expiresAt.endsWith("Z") || /[+-]\d\d:?\d\d$/.test(expiresAt) ? expiresAt : `${expiresAt}Z`);
    if (!Number.isFinite(expires)) return;
    const delay = Math.max(30_000, expires - Date.now() - 10 * 60_000);
    timer = window.setTimeout(async () => {
      if (disposed) return;
      try {
        const next = await api.getLayerAccess(projectId, layer.id);
        if (disposed) return;
        urls.set(key, next.url);
        scheduleRefresh(next.expires_at);
      } catch {
        if (disposed) return;
        timer = window.setTimeout(() => scheduleRefresh(expiresAt), 60_000);
      }
    }, delay);
  };
  const minzoom = access.minzoom ?? layer.minzoom ?? 0;
  const maxzoom = access.maxzoom ?? layer.maxzoom ?? 22;
  const bounds = access.bounds ?? layer.bbox ?? undefined;

  try {
    const proto = ensurePmtilesProtocol();
    const archive = new PMTiles(new RefreshingSource(key, () => urls.get(key) ?? access.url));
    await headerWithTimeout(archive);
    proto.add(archive);
    scheduleRefresh(access.expires_at);
    return {
      source: { type: "raster", url: `pmtiles://${key}`, tileSize: 256 },
      fallback: false,
      dispose: () => {
        disposed = true;
        window.clearTimeout(timer);
        protocol?.tiles.delete(key);
        urls.delete(key);
      },
    };
  } catch {
    let template = access.tile_url_template || api.rasterTileTemplate(projectId, layer.id);
    if (template.startsWith("/")) template = `${API_CONFIG.BASE_URL}${template}`;
    urls.delete(key);
    const release = retainTokenKeepAlive();
    return {
      source: {
        type: "raster",
        tiles: [template],
        tileSize: 256,
        minzoom,
        maxzoom,
        ...(bounds ? { bounds: bounds as [number, number, number, number] } : {}),
      },
      fallback: true,
      dispose: () => {
        disposed = true;
        window.clearTimeout(timer);
        release();
      },
    };
  }
}
