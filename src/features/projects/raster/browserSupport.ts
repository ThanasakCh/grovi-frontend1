/** Tiny, dependency-free checks used by the UI before starting an in-browser raster conversion. */

/** Browser has what the converter needs (module workers + OffscreenCanvas). */
export function canConvertInBrowser(): boolean {
  return typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" && typeof Blob !== "undefined";
}

/** iPhone / iPad (iPadOS reports itself as a Mac with touch). iOS Safari keeps Blobs in RAM. */
export function isIOSDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1);
}

/** Above this input size an iPhone/iPad is likely to run out of memory → warn first. */
export const IOS_LARGE_BYTES = 1.5 * 1024 ** 3;

export interface DeviceProfile {
  ios: boolean;
  lowMemory: boolean;
  /** parallel block workers (each ≈ 200–250 MB at peak) */
  helpers: number;
  /** tile encoder workers when no block workers run */
  encoders: number;
  maxTiles: number;
  stripCacheMax: number;
  /** archive size cap (bytes), null = no cap (desktop browsers page large Blobs to disk) */
  outputBudgetBytes: number | null;
}

/**
 * Device limits for the converter, decided here on the main thread: a worker cannot detect iPadOS
 * (WorkerNavigator has no maxTouchPoints). `navigator.deviceMemory` (GB, Chromium only, capped at 8)
 * catches low-memory Android devices.
 */
export function deviceProfile(): DeviceProfile {
  const ios = isIOSDevice();
  const mem = typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
  const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 2;
  const GB = 1024 ** 3;
  const MB = 1024 ** 2;
  if (ios || (mem !== undefined && mem <= 2)) {
    return { ios, lowMemory: true, helpers: 0, encoders: 1, maxTiles: 150_000, stripCacheMax: 256 * MB, outputBudgetBytes: 1.2 * GB };
  }
  if (mem !== undefined && mem <= 4) {
    return { ios, lowMemory: true, helpers: 1, encoders: 2, maxTiles: 250_000, stripCacheMax: 384 * MB, outputBudgetBytes: 2.5 * GB };
  }
  const helpers = Math.max(0, Math.min(4, cores - 2, mem !== undefined && mem < 8 ? 2 : 4));
  return { ios, lowMemory: false, helpers, encoders: Math.max(1, Math.min(4, cores - 2)), maxTiles: 400_000, stripCacheMax: 640 * MB, outputBudgetBytes: null };
}

/**
 * Rough archive size for the pre-flight warning: WebP tiles are ~10–20 % of a typical ortho's
 * GeoTIFF size, PNG (Safari without WebP, transparent sources) can be as large as the input.
 */
export function estimatedOutputBytes(inputBytes: number, webp: boolean): number {
  return inputBytes * (webp ? 0.2 : 1.0);
}
