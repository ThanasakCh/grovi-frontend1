/** Messages between the main thread and rasterConvert.worker.ts (no runtime code). */

export type ConvertPhase = "reading" | "tiling" | "writing";

export interface ConvertOptions {
  /** Upper bound on stored tiles (max zoom is lowered until the estimate fits). */
  maxTiles?: number;
  /** Force a max zoom (tests). */
  maxZoom?: number;
  /** Force the tile encoding (tests). Default: webp when the browser can encode it, else jpg (no transparency) / png. */
  format?: "webp" | "png" | "jpg";
  /** Behave as if the browser could not encode WebP (tests of the Safari path). */
  noWebp?: boolean;
  /**
   * Device limits, decided on the main thread (WorkerNavigator has no maxTouchPoints, so a worker
   * cannot recognise an iPad): parallel block workers, tile encoder workers, decode-cache size class,
   * cap on the strip decode cache, and a cap on the archive size (iOS keeps Blobs in RAM).
   */
  helpers?: number;
  encoders?: number;
  lowMemory?: boolean;
  stripCacheMax?: number;
  outputBudgetBytes?: number;
}

export interface ConvertInfo {
  bounds: [number, number, number, number];
  minzoom: number;
  maxzoom: number;
  tile_format: "webp" | "png" | "jpg";
  tile_count: number;
  tile_contents: number;
  size_bytes: number;
  render_mode: "rgb" | "gray" | "palette" | "elevation";
  crs: string;
  source_width: number;
  source_height: number;
  pixel_size_m: number;
  elevation_min?: number;
  elevation_max?: number;
  seconds: number;
  blocks: number;
  blocks_skipped: number;
  used_overviews: boolean;
  tiled_source: boolean;
  /** Blob parts of the archive (≈ blocks × zooms when tiles are batched) */
  blob_parts?: number;
  /** where the time went (seconds) */
  timings?: { analyse_s: number; read_s: number; render_s: number; encode_pyramid_s: number; workers?: number };
}

export type WorkerIn = { type: "start"; file: File; options: ConvertOptions };

export type WorkerOut =
  | { type: "progress"; phase: ConvertPhase; fraction: number; text: string }
  | { type: "done"; blob: Blob; info: ConvertInfo }
  | { type: "error"; message: string; code: string };
