// Surface model (DSM: roofs, tree tops) with the terrain underneath.
//
// The surface archive holds only the tiles over the DSM strip (each of them complete: ground heights where the
// DSM has no data). Every other tile must come from the terrain archive at the same z/x/y, or MapLibre would show
// holes and cliffs. One raster-dem source reads tiles through the "grovi-dsm://<surface>/<terrain>/{z}/{x}/{y}"
// protocol: the surface archive first, the terrain archive when the surface has no tile there or cannot be read.
// Pure logic (no MapLibre, no network): rasterSource.ts registers it with the pmtiles protocol's tile reader.

import type { Terrain } from "../types";

export const SURFACE_PROTOCOL = "grovi-dsm";

/** Tile URL template of the surface-over-terrain source. Keys are the pmtiles:// archive keys of the two archives. */
export function surfaceTilesUrl(surfaceKey: string, baseKey: string): string {
  return `${SURFACE_PROTOCOL}://${encodeURIComponent(surfaceKey)}/${encodeURIComponent(baseKey)}/{z}/{x}/{y}`;
}

const URL_RE = new RegExp(`^${SURFACE_PROTOCOL}://([^/]+)/([^/]+)/(\\d+)/(\\d+)/(\\d+)$`);

export function parseSurfaceUrl(url: string): { surface: string; base: string; z: number; x: number; y: number } | null {
  const m = URL_RE.exec(url);
  if (!m) return null;
  try {
    return { surface: decodeURIComponent(m[1]), base: decodeURIComponent(m[2]), z: +m[3], x: +m[4], y: +m[5] };
  } catch {
    return null;
  }
}

/**
 * Can the surface stand in for the terrain? Both must decode the same way (encoding, tile size): mixing would
 * turn the fallback tiles' heights into nonsense, so a mismatch refuses the surface instead.
 */
export function surfaceCompatible(base: Terrain | null | undefined, surface: Terrain | null | undefined): boolean {
  return Boolean(base && surface && base.dem_encoding === surface.dem_encoding && base.tile_size === surface.tile_size);
}

export interface TileAnswer {
  data: unknown;
  cacheControl?: string;
  expires?: string;
}
export type TileReader = (url: string, abortController: AbortController) => Promise<TileAnswer>;

const isAbort = (err: unknown, ac: AbortController) =>
  ac.signal.aborted || (typeof err === "object" && err !== null && (err as { name?: string }).name === "AbortError");

/**
 * The grovi-dsm:// tile handler. `read` answers a pmtiles:// tile URL ({data: null} when the archive has no such
 * tile). The surface is asked first; no tile → the terrain's tile; a surface error (unreachable, expired URL) →
 * the terrain's tile too, and `onSurfaceError` is told (the map stays usable). An aborted request is passed on
 * as it is. A tile missing from both archives is a 404, which MapLibre answers with the parent tile's heights.
 */
export function surfaceWithFallback(read: TileReader, onSurfaceError: (surfaceKey: string, err: unknown) => void) {
  return async (params: { url: string }, abortController: AbortController): Promise<TileAnswer> => {
    const p = parseSurfaceUrl(params.url);
    if (!p) throw new Error(`Invalid surface tile URL: ${params.url}`);
    const zxy = `/${p.z}/${p.x}/${p.y}`;
    try {
      const top = await read(`pmtiles://${p.surface}${zxy}`, abortController);
      if (top.data != null) return top;
    } catch (err) {
      if (isAbort(err, abortController)) throw err;
      onSurfaceError(p.surface, err);
    }
    const ground = await read(`pmtiles://${p.base}${zxy}`, abortController);
    if (ground.data == null) throw Object.assign(new Error(`Tile not in either archive: ${params.url}`), { status: 404 });
    return ground;
  };
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * raster-dem source of the surface over the terrain. Decoding comes from the terrain (the surface matches it:
 * surfaceCompatible), the area is the terrain's (outside it neither archive has tiles), the zooms cover both.
 */
export function surfaceDemSpec(base: Terrain, surface: Terrain, tiles: string) {
  const minzoom = base.minzoom != null && surface.minzoom != null ? Math.min(base.minzoom, surface.minzoom) : base.minzoom;
  const maxzoom = base.maxzoom != null && surface.maxzoom != null ? Math.max(base.maxzoom, surface.maxzoom) : base.maxzoom;
  const credits = [...new Set([surface.attribution, base.attribution].filter(Boolean))];
  return {
    type: "raster-dem" as const,
    tiles: [tiles],
    encoding: base.dem_encoding,
    tileSize: base.tile_size,
    ...(minzoom != null ? { minzoom } : {}),
    ...(maxzoom != null ? { maxzoom } : {}),
    ...(base.bounds ? { bounds: base.bounds } : {}),
    // MapLibre puts attribution strings into the page as HTML: these come from uploaded files.
    ...(credits.length ? { attribution: credits.map(escapeHtml).join(" · ") } : {}),
  };
}
