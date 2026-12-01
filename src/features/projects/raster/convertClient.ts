/**
 * Main-thread side of the in-browser GeoTIFF → PMTiles conversion. The heavy code (geotiff.js, proj4,
 * the tiler) lives in a module worker that Vite bundles as its own chunk, so the main bundle only gets
 * this small file.
 */
import type { ConvertInfo, ConvertOptions, ConvertPhase, WorkerIn, WorkerOut } from "./convertTypes";
import { canConvertInBrowser, deviceProfile } from "./browserSupport";

export type { ConvertInfo, ConvertPhase } from "./convertTypes";

export class ConvertError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "ConvertError";
  }
}

export interface ConvertHandle {
  promise: Promise<{ file: File; info: ConvertInfo }>;
  /** Stops the worker immediately (the promise rejects with code "cancelled"). */
  cancel: () => void;
}

export const pmtilesName = (name: string) => `${name.replace(/\.(tiff?|TIFF?)$/i, "") || "raster"}.pmtiles`;

export function convertGeoTiff(
  file: File,
  opts: {
    options?: ConvertOptions;
    onProgress?: (phase: ConvertPhase, fraction: number, text: string) => void;
    /** Aborting (also before the call) terminates the workers; the promise rejects with code "cancelled". */
    signal?: AbortSignal;
  } = {},
): ConvertHandle {
  let worker: Worker | null = null;
  let rejectFn: ((err: unknown) => void) | null = null;
  const cancel = () => {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    rejectFn?.(new ConvertError("cancelled", "cancelled"));
  };
  const promise = new Promise<{ file: File; info: ConvertInfo }>((resolve, reject) => {
    rejectFn = reject;
    if (opts.signal?.aborted) {
      reject(new ConvertError("cancelled", "cancelled"));
      return;
    }
    opts.signal?.addEventListener("abort", cancel, { once: true });
    if (!canConvertInBrowser()) {
      reject(new ConvertError("เบราว์เซอร์นี้แปลง GeoTIFF ไม่ได้ (ต้องมี Web Worker + OffscreenCanvas) / This browser cannot convert GeoTIFF (needs Web Workers + OffscreenCanvas)", "browser"));
      return;
    }
    try {
      worker = new Worker(new URL("./rasterConvert.worker.ts", import.meta.url), { type: "module", name: "grovi-raster-convert" });
    } catch (err) {
      reject(new ConvertError(`เริ่มตัวแปลงไม่ได้ / Could not start the converter: ${String((err as Error)?.message ?? err)}`, "browser"));
      return;
    }
    const done = () => {
      worker?.terminate();
      worker = null;
      opts.signal?.removeEventListener("abort", cancel);
    };
    worker.onmessage = (ev: MessageEvent<WorkerOut>) => {
      const msg = ev.data;
      if (msg.type === "progress") opts.onProgress?.(msg.phase, msg.fraction, msg.text);
      else if (msg.type === "done") {
        done();
        resolve({ file: new File([msg.blob], pmtilesName(file.name), { type: "application/vnd.pmtiles" }), info: msg.info });
      } else if (msg.type === "error") {
        done();
        reject(new ConvertError(msg.message, msg.code));
      }
    };
    worker.onerror = (ev) => {
      done();
      reject(new ConvertError(`ตัวแปลงหยุดทำงาน (หน่วยความจำไม่พอ?) / The converter crashed (out of memory?): ${ev.message || "worker error"}`, "crash"));
    };
    // device limits are decided here: a worker cannot recognise an iPad (no maxTouchPoints there)
    const prof = deviceProfile();
    const options: ConvertOptions = {
      helpers: prof.helpers,
      encoders: prof.encoders,
      lowMemory: prof.lowMemory,
      stripCacheMax: prof.stripCacheMax,
      maxTiles: prof.maxTiles,
      ...(prof.outputBudgetBytes !== null ? { outputBudgetBytes: prof.outputBudgetBytes } : {}),
      ...(opts.options ?? {}),
    };
    const msg: WorkerIn = { type: "start", file, options };
    worker.postMessage(msg);
  });
  return { promise, cancel };
}
