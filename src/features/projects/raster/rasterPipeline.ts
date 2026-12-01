/**
 * GeoTIFF → PMTiles v3 raster archive, entirely in the browser. Shared by the module workers
 * rasterConvert.worker.ts (coordinator) and rasterBlock.worker.ts (parallel block renderers).
 * Port of grovi-backend/services/raster_tiler.py (the server cannot convert rasters on the free plan).
 *
 * Pipeline
 *  1. Analyse: IFDs (full res, internal overviews, internal masks), bands → render mode
 *     (rgb | gray | palette | elevation), nodata/alpha, geotransform, CRS (GeoKeys → proj4),
 *     footprint bounds, native resolution → zoom range (auto max zoom from GSD, ≤ 22, lowered until
 *     the estimated tile count ≤ maxTiles).
 *  2. Cheap sample for statistics (p2–p98 stretch, DSM range) + a coarse data-footprint mask, from the
 *     smallest suitable internal overview; without overviews from tile byte counts (only tiny tiles are
 *     decoded to check emptiness) + a strided subset of tiles — never the whole file.
 *  3. Max zoom is rendered in blocks of 8×8 tiles (2048 px), row-major, skipping blocks outside the
 *     footprint. Per block a 129×129 grid of output pixel centres is projected
 *     (Mercator → lon/lat → source CRS via proj4 → source pixel) and bilinearly interpolated per pixel;
 *     source pixels are sampled bilinearly (alpha-weighted), nearest for palettes. Zooms inside the block
 *     come from 2×2 alpha-weighted box downsampling; zooms above the block level are assembled from
 *     children in a sparse, row-major pyramid (a parent is finished as soon as both child rows are done),
 *     so memory is bounded by one row of partial tiles per zoom, not by the raster size.
 *  4. Tiles are encoded with OffscreenCanvas (WebP q85, PNG when the browser cannot encode WebP),
 *     de-duplicated by content hash and appended to ~32 MB Blob chunks (the browser can page Blobs to
 *     disk); the archive is a Blob composed of [header, root dir, metadata, leaf dirs, ...tile slices in
 *     tile-id order] (clustered) — composing Blobs does not copy the bytes.
 *
 * Stripped (untiled) TIFFs: a window read decodes whole strips, so blocks are processed row-major and
 * decoded strips stay in a byte-bounded LRU big enough for one block row of strips; each strip is then
 * decoded about once (twice at block-row seams). If one block row of strips would need more than
 * STRIP_CACHE_MAX bytes the conversion stops with a message to re-export as tiled GeoTIFF/COG or to use
 * scripts/raster_to_pmtiles.py.
 */
import GeoTIFF, { type GeoTIFFImage } from "geotiff";
import proj4 from "proj4";
import {
  BLOCK_LEVELS, MAX_LAT, MAX_TILES_DEFAULT, ORIGIN, RasterError, TILE, WORLD,
  alphaState, applyAffine, flattenOnWhite, autoZoomRange, capZoomForTiles, contentKey, cropTile, crsFromGeoKeys, down2,
  estimateTiles, geotransformFromTags, invertAffine, lonLatToMerc, mercToLonLat, renderElevation, stretchRange, tileLat, tileRange,
  type Affine, type Bounds, type CrsDef,
} from "./rasterMath";
import { TILE_TYPE, gzipCompressor, layoutArchive, zxyToTileId } from "./pmtilesWriter";
import { BlockCache, ChunkedBlobSource, TiffLevel, readWindow, registerNativeDecoders, windowOffset, type Window } from "./tiffSource";
import type { ConvertInfo, ConvertOptions, ConvertPhase, WorkerIn, WorkerOut } from "./convertTypes";
import type { EncodeRequest, EncodeResponse } from "./tileEncode.worker";

const SAMPLE_PIXELS = 2_000_000;
const CACHE_BYTES = 192 * 2 ** 20;
const STRIP_CACHE_MAX = 640 * 2 ** 20;
const GRID = 16; // output pixels between projected grid nodes
const WEBP_QUALITY = 0.85;
const JPEG_QUALITY = 0.85;
const CHUNK_BYTES = 32 * 2 ** 20;

interface WorkerScope {
  postMessage(msg: WorkerOut): void;
  onmessage: ((ev: MessageEvent<WorkerIn>) => void) | null;
}
const scope = self as unknown as WorkerScope;

// ------------------------------------------------------------------ progress

let lastPost = 0;
let lastPhase: ConvertPhase | null = null;
function progress(phase: ConvertPhase, fraction: number, text: string, force = false) {
  const now = performance.now();
  if (!force && phase === lastPhase && now - lastPost < 250) return;
  lastPost = now;
  lastPhase = phase;
  scope.postMessage({ type: "progress", phase, fraction: Math.max(0, Math.min(1, fraction)), text });
}

// ------------------------------------------------------------------ source description

type Mode = "rgb" | "gray" | "palette" | "elevation";

interface Plan {
  main: TiffLevel;
  mask: TiffLevel | null;
  /** internal overviews (+ their masks), finest first; fx/fy = full-res px per overview px */
  overviews: { lvl: TiffLevel; mask: TiffLevel | null; fx: number; fy: number }[];
  mode: Mode;
  data: number[];
  alpha: number;
  alphaMax: number;
  nodata: number | null;
  lut: Uint8Array | null; // palette RGBA
  stretch: [number, number][] | null;
  elevation: { lo: number; hi: number; min: number; max: number } | null;
  transform: Affine;
  inverse: Affine;
  crs: CrsDef;
  /** lon/lat → source CRS */
  toSrc: (lon: number, lat: number) => [number, number];
  /** source CRS → lon/lat */
  toLL: (x: number, y: number) => [number, number];
  boundsLL: Bounds;
  boundsM: Bounds;
  mercRes: number;
  groundRes: number;
}

function makeProjection(crs: CrsDef): Pick<Plan, "toSrc" | "toLL"> {
  if (crs.webMercator) return { toSrc: (lon, lat) => lonLatToMerc(lon, lat), toLL: (x, y) => mercToLonLat(x, y) };
  if (crs.epsg === 4326) return { toSrc: (lon, lat) => [lon, lat], toLL: (x, y) => [x, y] };
  const conv = proj4("+proj=longlat +datum=WGS84 +no_defs", crs.proj4);
  return {
    toSrc: (lon, lat) => {
      const r = conv.forward([lon, lat]) as number[];
      return [r[0], r[1]];
    },
    toLL: (x, y) => {
      const r = conv.inverse([x, y]) as number[];
      return [r[0], r[1]];
    },
  };
}

async function openSource(file: File): Promise<{ main: TiffLevel; mask: TiffLevel | null; overviews: Plan["overviews"]; images: GeoTIFFImage[] }> {
  let tiff;
  try {
    await registerNativeDecoders();
    tiff = await GeoTIFF.fromSource(new ChunkedBlobSource(file) as never);
  } catch (err) {
    throw new RasterError(
      "เปิดไฟล์ไม่ได้ หรือไม่ใช่ไฟล์ GeoTIFF",
      `Cannot open the file or it is not a GeoTIFF: ${String((err as Error)?.message ?? err)}`,
      "open",
    );
  }
  const count = await tiff.getImageCount();
  const images: GeoTIFFImage[] = [];
  for (let i = 0; i < Math.min(count, 64); i++) images.push(await tiff.getImage(i));
  const nst = (im: GeoTIFFImage) => Number(im.fileDirectory.getValue("NewSubfileType") ?? 0);
  const main = new TiffLevel(images[0], 0);
  if (main.width < 1 || main.height < 1) throw new RasterError("ไฟล์ raster ว่างเปล่า", "Empty raster", "empty");
  let mask: TiffLevel | null = null;
  const ovs: { im: GeoTIFFImage; idx: number }[] = [];
  const masks: { im: GeoTIFFImage; idx: number }[] = [];
  images.forEach((im, idx) => {
    if (idx === 0) return;
    const t = nst(im);
    if (t & 4) masks.push({ im, idx });
    else if (t & 1) ovs.push({ im, idx });
  });
  const maskFor = (w: number, h: number) => {
    const m = masks.find((x) => x.im.getWidth() === w && x.im.getHeight() === h);
    return m ? new TiffLevel(m.im, m.idx) : null;
  };
  mask = maskFor(main.width, main.height);
  const overviews: Plan["overviews"] = [];
  for (const o of ovs) {
    try {
      const lvl = new TiffLevel(o.im, o.idx);
      if (lvl.spp !== main.spp || lvl.bits !== main.bits || lvl.format !== main.format) continue;
      const m = maskFor(lvl.width, lvl.height);
      if (mask && !m) continue; // keep the mask semantics consistent
      overviews.push({ lvl, mask: m, fx: main.width / lvl.width, fy: main.height / lvl.height });
    } catch {
      /* unusable overview (e.g. other codec): ignore */
    }
  }
  overviews.sort((a, b) => a.fx - b.fx);
  return { main, mask, overviews, images };
}

async function bandSetup(main: TiffLevel, image: GeoTIFFImage): Promise<Pick<Plan, "mode" | "data" | "alpha" | "alphaMax" | "nodata"> & { colormap: Uint16Array | null }> {
  const fd = image.fileDirectory;
  const spp = main.spp;
  if (main.photometric === 5 || main.photometric === 8 || main.photometric === 9 || main.photometric === 10) {
    throw new RasterError("ไม่รองรับภาพแบบ CMYK / CIELab — export เป็น RGB", "CMYK / CIELab images are not supported — export as RGB", "format");
  }
  const extra = Array.from((fd.getValue("ExtraSamples") as ArrayLike<number> | undefined) ?? []);
  let alpha = -1;
  extra.forEach((v, i) => {
    if (alpha < 0 && (v === 1 || v === 2)) alpha = spp - extra.length + i;
  });
  const data: number[] = [];
  for (let i = 0; i < spp; i++) if (i !== alpha) data.push(i);
  if (!data.length) throw new RasterError("ไฟล์มีแต่แบนด์ alpha", "Raster only contains an alpha band", "format");
  let mode: Mode;
  let colormap: Uint16Array | null = null;
  if (data.length >= 3) {
    mode = "rgb";
    data.length = 3;
  } else if (main.photometric === 3) {
    colormap = fd.hasTag("ColorMap") ? (((await fd.loadValue("ColorMap")) as Uint16Array | undefined) ?? null) : null;
    mode = colormap ? "palette" : "gray";
    data.length = 1;
  } else if (main.format === 3 || main.format === 2) {
    mode = "elevation";
    data.length = 1;
  } else {
    mode = "gray";
    data.length = 1;
  }
  // 16-bit alpha: 255 unless the sampled alpha exceeds 255 (decided in convert(), as raster_tiler.py does)
  const alphaMax = 255;
  let nodata = image.getGDALNoData();
  if (nodata !== null && Number.isNaN(nodata) && main.format !== 3) nodata = null;
  // float32 pixels hold the nodata value rounded to float32 (e.g. -3.4028234663852886e38)
  if (nodata !== null && main.format === 3 && main.bits === 32) nodata = Math.fround(nodata);
  return { mode, data, alpha, alphaMax, nodata, colormap };
}

// ------------------------------------------------------------------ validity / sampling helpers

/** Per-pixel weight 0..255 (alpha band × mask × nodata × finite). */
function validity(plan: Plan, win: Window, maskWin: Window | null): Uint8Array {
  const n = win.w * win.h;
  const spp = plan.main.spp;
  const A = new Uint8Array(n);
  const d = win.data;
  const { data: bands, alpha, alphaMax, nodata } = plan;
  const isFloat = plan.main.format === 3;
  const ndNaN = nodata !== null && Number.isNaN(nodata);
  for (let p = 0, k = 0; p < n; p++, k += spp) {
    let a = 255;
    if (alpha >= 0) {
      const v = d[k + alpha];
      a = alphaMax === 255 ? v : Math.round((v * 255) / alphaMax);
      if (a > 255) a = 255;
    }
    if (a && maskWin && !maskWin.data[p]) a = 0;
    if (a && (nodata !== null || isFloat)) {
      let allNd = true;
      let anyBad = false;
      for (let b = 0; b < bands.length; b++) {
        const v = d[k + bands[b]];
        if (isFloat && !Number.isFinite(v)) {
          anyBad = true;
          continue;
        }
        if (nodata === null || (ndNaN ? !Number.isNaN(v) : v !== nodata)) allNd = false;
      }
      if (anyBad || (nodata !== null && allNd)) a = 0;
    }
    A[p] = a;
  }
  return A;
}

interface Sample {
  /** valid cells (sw × sh), cell = fx × fy full-res pixels */
  valid: Uint8Array;
  sw: number;
  sh: number;
  fx: number;
  fy: number;
  values: Float64Array[] | null;
  usedOverview: boolean;
  /** largest alpha value seen (16-bit alpha scaling) */
  alphaSeen: number;
}

/** Collect up to `max` values per data band where valid (strided). */
function collectValues(plan: Plan, win: Window, A: Uint8Array, out: number[][], max: number) {
  const n = win.w * win.h;
  const stride = Math.max(1, Math.floor(n / max));
  const spp = plan.main.spp;
  for (let p = 0; p < n; p += stride) {
    if (A[p] < 128) continue;
    for (let b = 0; b < plan.data.length; b++) out[b].push(win.data[p * spp + plan.data[b]]);
  }
}

const needStats = (plan: Plan) => plan.mode === "elevation" || ((plan.mode === "rgb" || plan.mode === "gray") && !(plan.main.bits === 8 && plan.main.format === 1));

async function takeSample(plan: Plan, cache: BlockCache): Promise<Sample> {
  const { main } = plan;
  const W = main.width;
  const H = main.height;
  const f = Math.max(1, Math.ceil(Math.sqrt((W * H) / SAMPLE_PIXELS)));
  const vals: number[][] = plan.data.map(() => []);
  const stats = needStats(plan);
  let alphaSeen = 0;
  const note = (win: Window) => {
    if (plan.alpha < 0 || plan.main.bits <= 8) return;
    const spp = plan.main.spp;
    for (let k = plan.alpha; k < win.data.length; k += spp) if (win.data[k] > alphaSeen) alphaSeen = win.data[k];
  };
  const fromWindow = async (lvl: TiffLevel, mask: TiffLevel | null, step: number, fx: number, fy: number, usedOverview: boolean): Promise<Sample> => {
    const win = await readWindow(lvl, cache, 0, 0, lvl.width, lvl.height, step);
    const mwin = mask ? await readWindow(mask, cache, 0, 0, mask.width, mask.height, step) : null;
    note(win);
    const A = validity(plan, win, mwin);
    if (stats) collectValues(plan, win, A, vals, 400_000);
    const valid = new Uint8Array(win.w * win.h);
    for (let i = 0; i < valid.length; i++) valid[i] = A[i] ? 1 : 0;
    // the decimated grid may not cover the last partial step: cell size from the real extent
    return { valid, sw: win.w, sh: win.h, fx: (lvl.width * fx) / win.w, fy: (lvl.height * fy) / win.h, values: stats ? vals.map((v) => Float64Array.from(v)) : null, usedOverview, alphaSeen };
  };
  if (f === 1) return fromWindow(main, plan.mask, 1, 1, 1, false);
  // coarsest overview that is still at least as fine as the sample grid
  const ov = [...plan.overviews].reverse().find((o) => o.fx <= f * 1.01) ?? (plan.overviews.length ? plan.overviews[plan.overviews.length - 1] : null);
  if (ov && ov.lvl.width * ov.lvl.height <= 16 * SAMPLE_PIXELS) {
    const step = Math.max(1, Math.floor(f / ov.fx));
    return fromWindow(ov.lvl, ov.mask, step, ov.fx, ov.fy, true);
  }
  await main.prepare();
  if (main.tiled) {
    // footprint from tile byte counts: tiny/zero tiles are decoded to check whether they hold data
    const nx = main.tilesAcross;
    const ny = main.tilesDown;
    const counts = main.byteCounts ?? [];
    const planes = main.planar === 2 ? main.spp : 1;
    const per = (i: number) => {
      let s = 0;
      for (let p = 0; p < planes; p++) s += Number(counts[p * nx * ny + i] ?? 0);
      return s;
    };
    const sizes: number[] = [];
    for (let i = 0; i < nx * ny; i++) sizes.push(per(i));
    const nonzero = sizes.filter((s) => s > 0).sort((a, b) => a - b);
    const median = nonzero.length ? nonzero[nonzero.length >> 1] : 0;
    const small = Math.max(2048, median * 0.2);
    const valid = new Uint8Array(nx * ny);
    let done = 0;
    const checkTile = async (i: number) => {
      const tx = i % nx;
      const ty = Math.floor(i / nx);
      const c0 = tx * main.tileW;
      const r0 = ty * main.tileH;
      const c1 = Math.min(W, c0 + main.tileW);
      const r1 = Math.min(H, r0 + main.tileH);
      if (plan.mask) {
        // internal mask (e.g. JPEG-YCbCr orthos): the 1-bit mask alone decides, no need to decode imagery
        const mwin = await readWindow(plan.mask, cache, c0, r0, c1, r1, 1);
        return mwin.data.some((v) => v > 0);
      }
      const win = await readWindow(main, cache, c0, r0, c1, r1, 1);
      note(win);
      const A = validity(plan, win, null);
      return A.some((a) => a > 0);
    };
    const toCheck: number[] = [];
    for (let i = 0; i < nx * ny; i++) {
      if (sizes[i] === 0 && main.compression !== 1) valid[i] = 0;
      else if (plan.mask || sizes[i] <= small) toCheck.push(i);
      else valid[i] = 1;
    }
    for (let k = 0; k < toCheck.length; k += 8) {
      const batch = toCheck.slice(k, k + 8);
      const res = await Promise.all(batch.map(checkTile));
      batch.forEach((i, j) => (valid[i] = res[j] ? 1 : 0));
      done += batch.length;
      progress("reading", 0.02 + 0.03 * (done / toCheck.length), `ตรวจพื้นที่มีข้อมูล ${done}/${toCheck.length} / Scanning footprint ${done}/${toCheck.length}`);
    }
    cache.clear();
    if (stats) {
      const dataTiles: number[] = [];
      for (let i = 0; i < nx * ny; i++) if (valid[i]) dataTiles.push(i);
      const take = Math.min(256, dataTiles.length);
      const per = Math.ceil(400_000 / Math.max(1, take));
      for (let k = 0; k < take; k++) {
        const i = dataTiles[Math.floor((k * dataTiles.length) / take)];
        const tx = i % nx;
        const ty = Math.floor(i / nx);
        const c0 = tx * main.tileW;
        const r0 = ty * main.tileH;
        const c1 = Math.min(W, c0 + main.tileW);
        const r1 = Math.min(H, r0 + main.tileH);
        const win = await readWindow(main, cache, c0, r0, c1, r1, 1);
        const mwin = plan.mask ? await readWindow(plan.mask, cache, c0, r0, c1, r1, 1) : null;
        note(win);
        collectValues(plan, win, validity(plan, win, mwin), vals, per);
        progress("reading", 0.05, `อ่านค่าสถิติ ${k + 1}/${take} / Reading statistics ${k + 1}/${take}`);
      }
      cache.clear();
    }
    return { valid, sw: nx, sh: ny, fx: main.tileW, fy: main.tileH, values: stats ? vals.map((v) => Float64Array.from(v)) : null, usedOverview: false, alphaSeen };
  }
  // stripped: one row from each of n evenly spaced strips (each strip is decoded once, budgeted), binned
  // into column bins → footprint grid of n row bands; a band is the union of its neighbouring samples,
  // dilated by how far the data edge moves between them (diagonal corridors), so nothing is missed.
  const rowsPer = main.tileH;
  const nStrips = main.tilesDown;
  const stripBytes = rowsPer * W * main.spp * main.bytesPerSample;
  const n = Math.max(1, Math.min(nStrips, 256, Math.max(16, Math.floor((512 * 2 ** 20) / Math.max(1, stripBytes)))));
  const nb = Math.min(W, 1024);
  const colStep = Math.max(1, Math.floor(W / 4096));
  const rowsValid: Uint8Array[] = [];
  const per = Math.ceil(400_000 / n);
  for (let k = 0; k < n; k++) {
    const r = Math.min(H - 1, Math.floor(((k + 0.5) * H) / n));
    const sr0 = Math.floor(r / rowsPer) * rowsPer;
    const sr1 = Math.min(H, sr0 + rowsPer);
    // the whole strip is decoded anyway: sample a few of its rows
    const rowStep = Math.max(1, Math.ceil((sr1 - sr0) / 4));
    const win = await readWindow(main, cache, 0, sr0, W, sr1, 1);
    const mwin = plan.mask ? await readWindow(plan.mask, cache, 0, sr0, W, sr1, 1) : null;
    note(win);
    const A = validity(plan, win, mwin);
    const bins = new Uint8Array(nb);
    for (let y = 0; y < win.h; y += rowStep) {
      for (let x = 0; x < win.w; x += colStep) if (A[y * win.w + x]) bins[Math.min(nb - 1, Math.floor((x * nb) / W))] = 1;
    }
    rowsValid.push(bins);
    if (stats) collectValues(plan, win, A, vals, per);
    cache.clear();
    progress("reading", 0.02 + 0.03 * ((k + 1) / n), `ตรวจพื้นที่มีข้อมูล ${k + 1}/${n} / Scanning footprint ${k + 1}/${n}`);
  }
  const extent = (b: Uint8Array) => {
    let lo = -1, hi = -1;
    for (let i = 0; i < b.length; i++) if (b[i]) {
      if (lo < 0) lo = i;
      hi = i;
    }
    return [lo, hi];
  };
  const valid = new Uint8Array(n * nb);
  for (let k = 0; k < n; k++) {
    const group = [rowsValid[k - 1], rowsValid[k], rowsValid[k + 1]].filter(Boolean) as Uint8Array[];
    const ex = group.map(extent).filter(([lo]) => lo >= 0);
    let shift = 0;
    for (const a of ex) for (const b of ex) shift = Math.max(shift, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
    const margin = shift + 2;
    for (const g of group) {
      for (let i = 0; i < nb; i++) {
        if (!g[i]) continue;
        for (let j = Math.max(0, i - margin); j <= Math.min(nb - 1, i + margin); j++) valid[k * nb + j] = 1;
      }
    }
  }
  return { valid, sw: nb, sh: n, fx: W / nb, fy: H / n, values: stats ? vals.map((v) => Float64Array.from(v)) : null, usedOverview: false, alphaSeen };
}

// ------------------------------------------------------------------ output store

/** Encoded tiles in ~32 MB Blob chunks, de-duplicated by content, with an optional byte budget. */
class TileStore {
  private chunks: Blob[] = [];
  private buf = new Uint8Array(CHUNK_BYTES);
  private len = 0;
  readonly tileIds: number[] = [];
  readonly contentOf: number[] = [];
  readonly contentChunk: number[] = [];
  readonly contentOffset: number[] = [];
  readonly contentLength: number[] = [];
  private byKey = new Map<string, number>();
  bytes = 0;
  constructor(private budget: number | null) {}

  add(tileId: number, data: Uint8Array) {
    const key = contentKey(data);
    let ci = this.byKey.get(key);
    if (ci === undefined) {
      if (this.budget !== null && this.bytes + data.length > this.budget) throw budgetError(this.budget);
      if (this.len + data.length > this.buf.length) this.flush();
      if (data.length > this.buf.length) this.buf = new Uint8Array(data.length);
      ci = this.contentLength.length;
      this.contentChunk.push(this.chunks.length);
      this.contentOffset.push(this.len);
      this.contentLength.push(data.length);
      this.buf.set(data, this.len);
      this.len += data.length;
      this.bytes += data.length;
      this.byKey.set(key, ci);
    }
    this.tileIds.push(tileId);
    this.contentOf.push(ci);
  }

  /**
   * Add a block's tiles in tile-id order: one block's tiles of one zoom form a contiguous tile-id range,
   * so in the clustered archive they become one contiguous slice (about 1 Blob part per block and zoom).
   */
  addBatch(tiles: { tid: number; bytes: Uint8Array }[]) {
    tiles.sort((a, b) => a.tid - b.tid);
    for (const t of tiles) this.add(t.tid, t.bytes);
  }

  flush() {
    if (!this.len) return;
    this.chunks.push(new Blob([this.buf.subarray(0, this.len)])); // Blob copies the bytes
    this.len = 0;
  }

  /** Slices of the chunks for the given contents, adjacent ranges merged. */
  parts(order: number[]): Blob[] {
    this.flush();
    this.byKey.clear();
    const out: Blob[] = [];
    let chunk = -1;
    let start = 0;
    let end = 0;
    const push = () => {
      if (chunk >= 0 && end > start) out.push(this.chunks[chunk].slice(start, end));
    };
    for (const ci of order) {
      const c = this.contentChunk[ci];
      const o = this.contentOffset[ci];
      const l = this.contentLength[ci];
      if (c === chunk && o === end) {
        end += l;
        continue;
      }
      push();
      chunk = c;
      start = o;
      end = o + l;
    }
    push();
    return out;
  }
}

function budgetError(budget: number) {
  const mb = Math.round(budget / 2 ** 20);
  return new RasterError(
    `ไฟล์ผลลัพธ์ใหญ่เกินกว่าที่อุปกรณ์นี้รองรับ (~${mb} MB) — แนะนำให้แปลงบนคอมพิวเตอร์ (โน้ตบุ๊ก/เดสก์ท็อป) ด้วย Chrome/Edge หรือใช้สคริปต์ scripts/raster_to_pmtiles.py`,
    `The output is larger than this device can hold (~${mb} MB) — convert on a laptop/desktop with Chrome/Edge, or use scripts/raster_to_pmtiles.py`,
    "budget",
  );
}

export type TileFormatName = "webp" | "png" | "jpg";

const encodeOptions = (format: TileFormatName): ImageEncodeOptions =>
  format === "webp" ? { type: "image/webp", quality: WEBP_QUALITY } : format === "jpg" ? { type: "image/jpeg", quality: JPEG_QUALITY } : { type: "image/png" };

class Encoder {
  private canvas = new OffscreenCanvas(TILE, TILE);
  private ctx = this.canvas.getContext("2d", { willReadFrequently: false }) as OffscreenCanvasRenderingContext2D;
  constructor(readonly format: TileFormatName) {}

  static check() {
    if (typeof OffscreenCanvas === "undefined") {
      throw new RasterError("เบราว์เซอร์นี้ไม่รองรับ OffscreenCanvas — ใช้ Chrome/Edge/Firefox/Safari 17 ขึ้นไป", "This browser lacks OffscreenCanvas — use a recent Chrome/Edge/Firefox/Safari 17+", "browser");
    }
  }

  /** Safari (incl. iOS) cannot encode WebP from a canvas: it silently returns PNG. */
  static async webpSupported(): Promise<boolean> {
    Encoder.check();
    const probe = new Encoder("webp");
    const img = new Uint8ClampedArray(TILE * TILE * 4).fill(200);
    probe.ctx.putImageData(new ImageData(img, TILE, TILE), 0, 0);
    const blob = await probe.canvas.convertToBlob({ type: "image/webp", quality: WEBP_QUALITY });
    return blob.type === "image/webp";
  }

  async encode(rgba: Uint8ClampedArray): Promise<Uint8Array> {
    if (this.format === "jpg") flattenOnWhite(rgba);
    this.ctx.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, TILE, TILE), 0, 0);
    // convertToBlob snapshots the bitmap synchronously, so the canvas can be reused right away
    const blob = await this.canvas.convertToBlob(encodeOptions(this.format));
    return new Uint8Array(await blob.arrayBuffer());
  }
}

/**
 * Parallel encoding in nested workers (tileEncode.worker.ts); falls back to the in-worker canvas
 * when nested workers are unavailable. RGBA buffers are transferred (the caller must not reuse them).
 */
class EncoderPool {
  private workers: Worker[] = [];
  private next = 0;
  private seq = 0;
  private waiting = new Map<number, { resolve: (b: Uint8Array) => void; reject: (e: Error) => void }>();
  constructor(private local: Encoder, size: number) {
    if (typeof Worker === "undefined") return;
    try {
      for (let i = 0; i < size; i++) {
        const w = new Worker(new URL("./tileEncode.worker.ts", import.meta.url), { type: "module", name: `grovi-tile-encode-${i}` });
        w.onmessage = (ev: MessageEvent<EncodeResponse>) => {
          const job = this.waiting.get(ev.data.id);
          if (!job) return;
          this.waiting.delete(ev.data.id);
          if (ev.data.bytes) job.resolve(new Uint8Array(ev.data.bytes));
          else job.reject(new Error(ev.data.error || "encode failed"));
        };
        w.onerror = (ev) => {
          ev.preventDefault?.();
          const err = new Error(`tile encoder crashed: ${ev.message || "worker error"}`);
          this.waiting.forEach((j) => j.reject(err));
          this.waiting.clear();
        };
        this.workers.push(w);
      }
    } catch {
      this.terminate();
    }
  }

  get format() {
    return this.local.format;
  }

  encode(rgba: Uint8ClampedArray): Promise<Uint8Array> {
    if (!this.workers.length) return this.local.encode(rgba);
    const id = ++this.seq;
    const w = this.workers[this.next++ % this.workers.length];
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      const buf = rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength ? rgba.buffer : rgba.slice().buffer;
      const msg: EncodeRequest = { id, rgba: buf as ArrayBuffer, format: this.local.format, quality: this.local.format === "jpg" ? JPEG_QUALITY : WEBP_QUALITY };
      w.postMessage(msg, [buf as ArrayBuffer]);
    });
  }

  terminate() {
    this.workers.forEach((w) => w.terminate());
    this.workers = [];
  }
}

// ------------------------------------------------------------------ the conversion

/** Open the file and derive everything that does not need pixel statistics (cheap: IFDs + tags). */
export async function basePlan(file: File) {
  const src = await openSource(file);
  const { main } = src;
  const image = src.images[0];
  const bands = await bandSetup(main, image);

  // ---- georeference
  const fd = image.fileDirectory;
  const geoKeys = image.getGeoKeys() as Record<string, unknown> | null;
  const crs = crsFromGeoKeys(geoKeys);
  const load = async (tag: string) => (fd.hasTag(tag as never) ? ((await fd.loadValue(tag as never)) as ArrayLike<number>) : null);
  const transform = geotransformFromTags({
    modelTransformation: await load("ModelTransformation"),
    modelTiepoint: await load("ModelTiepoint"),
    modelPixelScale: await load("ModelPixelScale"),
    pixelIsPoint: geoKeys?.GTRasterTypeGeoKey === 2,
  });
  const inverse = invertAffine(transform);
  const proj = makeProjection(crs);
  const W = main.width;
  const H = main.height;
  const pxToLL = (c: number, r: number) => {
    const [x, y] = applyAffine(transform, c, r);
    return proj.toLL(x, y);
  };

  // footprint bounds: 33 points per edge (as `_footprint_bounds`)
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  let mx0 = Infinity, my0 = Infinity, mx1 = -Infinity, my1 = -Infinity;
  for (let k = 0; k <= 32; k++) {
    const t = k / 32;
    for (const [c, r] of [[t * W, 0], [W, t * H], [(1 - t) * W, H], [0, (1 - t) * H]] as [number, number][]) {
      const [lon, lat] = pxToLL(c, r);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat);
      const [mx, my] = lonLatToMerc(lon, lat);
      mx0 = Math.min(mx0, mx); mx1 = Math.max(mx1, mx); my0 = Math.min(my0, my); my1 = Math.max(my1, my);
    }
  }
  if (!Number.isFinite(w)) throw new RasterError("แปลงพิกัดขอบเขตภาพไม่สำเร็จ (ตรวจสอบ CRS ของไฟล์)", "Could not transform the raster extent (check the file's CRS)", "georef");
  s = Math.max(s, -MAX_LAT);
  n = Math.min(n, MAX_LAT);
  if (!(e > w && n > s)) throw new RasterError("ขอบเขตภาพไม่ถูกต้อง", "Invalid raster extent", "georef");
  if (w < -180.5 || e > 180.5) throw new RasterError("ขอบเขตภาพเกินช่วงลองจิจูด (ตรวจสอบ CRS)", "Raster extent outside valid longitudes (check the CRS)", "georef");
  const boundsLL: Bounds = [w, s, e, n];
  const boundsM: Bounds = [Math.max(mx0, -ORIGIN), Math.max(my0, -ORIGIN), Math.min(mx1, ORIGIN), Math.min(my1, ORIGIN)];

  // native resolution in Mercator metres at the centre (as `_native_merc_res`)
  const pxToMerc = (c: number, r: number) => {
    const [lon, lat] = pxToLL(c, r);
    return lonLatToMerc(lon, lat);
  };
  const cx = W / 2, cy = H / 2;
  const stepPx = Math.max(1, Math.min(W, H) / 20);
  const m0 = pxToMerc(cx, cy), m1 = pxToMerc(cx + stepPx, cy), m2 = pxToMerc(cx, cy + stepPx);
  const area = Math.abs((m1[0] - m0[0]) * (m2[1] - m0[1]) - (m1[1] - m0[1]) * (m2[0] - m0[0])) / (stepPx * stepPx);
  if (!Number.isFinite(area) || area <= 0) throw new RasterError("คำนวณขนาดพิกเซลไม่ได้ (georeference ไม่ถูกต้อง)", "Could not determine the pixel size (invalid georeference)", "georef");
  const mercRes = Math.sqrt(area);
  const groundRes = mercRes * Math.cos((((s + n) / 2) * Math.PI) / 180);

  // palette LUT (TIFF ColorMap is 16-bit, R…, G…, B…)
  let lut: Uint8Array | null = null;
  if (bands.mode === "palette" && bands.colormap) {
    const size = 2 ** Math.min(16, main.bits);
    lut = new Uint8Array(size * 4);
    const cm = bands.colormap;
    const nC = Math.floor(cm.length / 3);
    for (let i = 0; i < Math.min(size, nC); i++) {
      lut[i * 4] = Math.round(cm[i] / 257);
      lut[i * 4 + 1] = Math.round(cm[nC + i] / 257);
      lut[i * 4 + 2] = Math.round(cm[2 * nC + i] / 257);
      lut[i * 4 + 3] = 255;
    }
    const nd = bands.nodata;
    if (nd !== null && Number.isInteger(nd) && nd >= 0 && nd < size) lut[nd * 4 + 3] = 0;
  }

  const plan: Plan = {
    main, mask: src.mask, overviews: src.overviews, mode: bands.mode, data: bands.data, alpha: bands.alpha,
    alphaMax: bands.alphaMax, nodata: bands.nodata, lut, stretch: null, elevation: null,
    transform, inverse, crs, ...proj, boundsLL, boundsM, mercRes, groundRes,
  };
  return { src, main, image, plan, crs, W, H, pxToMerc, groundRes, boundsLL, boundsM, mercRes, w, s, e, n };
}

export interface Geometry {
  zmin: number;
  zmax: number;
  level: number;
  k: number;
  S: number;
  res: number;
}

export type EmitTile = (z: number, x: number, y: number, rgba: Uint8ClampedArray) => Promise<void>;

/**
 * Renders blocks of 2^k × 2^k max-zoom tiles: projection grid, window read, bilinear sampling, render mode,
 * then the zooms inside the block by 2×2 downsampling. Not re-entrant (shared buffers): one block at a time.
 * Returns the block-level tile (RGBA 256², may be a shared buffer — consume it before the next call) or null.
 */
export function makeBlockProcessor(plan: Plan, geom: Geometry, cache: BlockCache, timings: { read: number; block: number }) {
  const { main } = plan;
  const { zmax, level, k, S, res } = geom;
  const inverse = plan.inverse;
  const nearest = plan.mode === "palette";
  // ---- grid projection for one block
  const N = Math.ceil((S + 1) / GRID); // nodes 0..N cover pixel centres -1 … S
  const NN = N + 1;
  const gridC = new Float64Array(NN * NN);
  const gridR = new Float64Array(NN * NN);
  const rowC = new Float64Array(NN);
  const rowR = new Float64Array(NN);
  const projectGrid = (bx: number, by: number) => {
    let cmin = Infinity, cmax = -Infinity, rmin = Infinity, rmax = -Infinity;
    for (let j = 0; j < NN; j++) {
      const py = by * S + j * GRID - 1 + 0.5;
      const my = ORIGIN - py * res;
      for (let i = 0; i < NN; i++) {
        const px = bx * S + i * GRID - 1 + 0.5;
        const mx = -ORIGIN + px * res;
        const [lon, lat] = mercToLonLat(mx, my);
        const [sx, sy] = plan.toSrc(lon, lat);
        const [c, r] = applyAffine(inverse, sx, sy);
        const idx = j * NN + i;
        gridC[idx] = c;
        gridR[idx] = r;
        if (Number.isFinite(c) && Number.isFinite(r)) {
          if (c < cmin) cmin = c;
          if (c > cmax) cmax = c;
          if (r < rmin) rmin = r;
          if (r > rmax) rmax = r;
        }
      }
    }
    return { cmin, cmax, rmin, rmax };
  };

  const rgbaBlock = new Uint8ClampedArray(S * S * 4);
  const elevZ = plan.mode === "elevation" ? new Float32Array((S + 2) * (S + 2)) : null;
  const elevValid = plan.mode === "elevation" ? new Uint8Array((S + 2) * (S + 2)) : null;
  const nb = plan.data.length;

  /** Render block (bx, by) into rgbaBlock. Returns false when it holds no data. */
  const renderBlock = async (bx: number, by: number): Promise<boolean> => {
    const g = projectGrid(bx, by);
    if (!Number.isFinite(g.cmin)) return false;
    // source pixels per output pixel (→ decimation / overview choice)
    const ratio = Math.sqrt(((g.cmax - g.cmin) * (g.rmax - g.rmin)) / ((S + 2) * (S + 2)));
    let lvl = main;
    let mlvl = plan.mask;
    let fx = 1, fy = 1;
    if (ratio >= 2 && plan.overviews.length) {
      const ov = [...plan.overviews].reverse().find((o) => o.fx <= ratio * 1.01);
      if (ov) {
        lvl = ov.lvl;
        mlvl = ov.mask;
        fx = ov.fx;
        fy = ov.fy;
      }
    }
    const step = Math.max(1, Math.floor(ratio / Math.max(fx, fy)));
    const c0 = Math.max(0, Math.floor(g.cmin / fx) - 2);
    const r0 = Math.max(0, Math.floor(g.rmin / fy) - 2);
    const c1 = Math.min(lvl.width, Math.ceil(g.cmax / fx) + 2);
    const r1 = Math.min(lvl.height, Math.ceil(g.rmax / fy) + 2);
    if (c1 <= c0 || r1 <= r0) return false;
    const tr = performance.now();
    const win = await readWindow(lvl, cache, c0, r0, c1, r1, step);
    const mwin = mlvl ? await readWindow(mlvl, cache, c0, r0, c1, r1, step) : null;
    timings.read += performance.now() - tr;
    const A = validity(plan, win, mwin);
    let anyValid = false;
    for (let i = 0; i < A.length; i++) if (A[i]) {
      anyValid = true;
      break;
    }
    if (!anyValid) return false;
    const ww = win.w, wh = win.h, spp = lvl.spp, d = win.data;
    const pad = elevZ ? 1 : 0;
    const Wout = S + 2 * pad;
    let any = false;
    const out = rgbaBlock;
    const stretch = plan.stretch;
    const d0 = plan.data[0], d1 = plan.data[nb >= 3 ? 1 : 0], d2 = plan.data[nb >= 3 ? 2 : 0];
    const lut = plan.lut;
    const lutMax = lut ? lut.length / 4 - 1 : 0;
    // grid → window coordinates (integer = sample): sample i is level pixel c0 + i·step + off (centre +0.5)
    const ku = 1 / (fx * step), kv = 1 / (fy * step);
    const woff = windowOffset(step);
    const ou = (c0 + woff + 0.5) / step, ov = (r0 + woff + 0.5) / step;
    const sLo = stretch ? stretch.map((x) => x[0]) : [0, 0, 0];
    const sK = stretch ? stretch.map((x) => 255 / (x[1] - x[0])) : [1, 1, 1];
    const last = ww - 1, lastR = wh - 1;
    for (let oy = -pad; oy < S + pad; oy++) {
      const gyf = (oy + 1) / GRID;
      const gj = Math.min(N - 1, Math.floor(gyf));
      const ty = gyf - gj;
      for (let i = 0; i < NN; i++) {
        const a = gj * NN + i, b = a + NN;
        rowC[i] = (gridC[a] + (gridC[b] - gridC[a]) * ty) * ku - ou;
        rowR[i] = (gridR[a] + (gridR[b] - gridR[a]) * ty) * kv - ov;
      }
      for (let ox = -pad; ox < S + pad; ox++) {
        const gxf = (ox + 1) / GRID;
        const gi = Math.min(N - 1, Math.floor(gxf));
        const tx = gxf - gi;
        const uu = rowC[gi] + (rowC[gi + 1] - rowC[gi]) * tx;
        const vv = rowR[gi] + (rowR[gi + 1] - rowR[gi]) * tx;
        let sumA = 0;
        let s0 = 0, s1 = 0, s2 = 0;
        let pIdx = -1;
        if (nearest) {
          const ii = Math.floor(uu + 0.5), jj = Math.floor(vv + 0.5);
          if (ii >= 0 && jj >= 0 && ii < ww && jj < wh) {
            pIdx = jj * ww + ii;
            sumA = A[pIdx];
          }
        } else {
          const i0 = Math.floor(uu), j0 = Math.floor(vv);
          const fu = uu - i0, fv = vv - j0;
          if (i0 >= 0 && j0 >= 0 && i0 < last && j0 < lastR) {
            // interior: all four neighbours inside the window
            const p00 = j0 * ww + i0, p10 = p00 + ww;
            const w00 = (1 - fu) * (1 - fv) * A[p00];
            const w01 = fu * (1 - fv) * A[p00 + 1];
            const w10 = (1 - fu) * fv * A[p10];
            const w11 = fu * fv * A[p10 + 1];
            sumA = w00 + w01 + w10 + w11;
            if (sumA > 0) {
              const b00 = p00 * spp, b01 = b00 + spp, b10 = p10 * spp, b11 = b10 + spp;
              s0 = w00 * d[b00 + d0] + w01 * d[b01 + d0] + w10 * d[b10 + d0] + w11 * d[b11 + d0];
              if (nb >= 3) {
                s1 = w00 * d[b00 + d1] + w01 * d[b01 + d1] + w10 * d[b10 + d1] + w11 * d[b11 + d1];
                s2 = w00 * d[b00 + d2] + w01 * d[b01 + d2] + w10 * d[b10 + d2] + w11 * d[b11 + d2];
              }
            }
          } else if (i0 >= -1 && j0 >= -1 && i0 <= last && j0 <= lastR) {
            for (let q = 0; q < 4; q++) {
              const ii = i0 + (q & 1), jj = j0 + (q >> 1);
              if (ii < 0 || jj < 0 || ii >= ww || jj >= wh) continue;
              const p = jj * ww + ii;
              const wa = ((q & 1) ? fu : 1 - fu) * ((q >> 1) ? fv : 1 - fv) * A[p];
              if (!wa) continue;
              sumA += wa;
              const base = p * spp;
              s0 += wa * d[base + d0];
              if (nb >= 3) {
                s1 += wa * d[base + d1];
                s2 += wa * d[base + d2];
              }
            }
          }
        }
        if (elevZ) {
          const zi = (oy + 1) * Wout + (ox + 1);
          if (sumA >= 127.5) {
            elevZ[zi] = s0 / sumA;
            elevValid![zi] = 1;
            any = true;
          } else {
            elevZ[zi] = 0;
            elevValid![zi] = 0;
          }
          continue;
        }
        const o = (oy * S + ox) * 4;
        const alpha = nearest ? sumA : Math.round(sumA);
        if (!alpha) {
          out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
          continue;
        }
        if (nearest) {
          const idx = d[pIdx * spp + d0];
          const li = Math.max(0, Math.min(lutMax, Math.floor(Number.isFinite(idx) ? idx : 0))) * 4;
          const fa = Math.min(alpha, lut![li + 3]);
          if (!fa) {
            out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
            continue;
          }
          out[o] = lut![li];
          out[o + 1] = lut![li + 1];
          out[o + 2] = lut![li + 2];
          out[o + 3] = fa;
          any = true;
          continue;
        }
        any = true;
        const inv = 1 / sumA;
        // Uint8ClampedArray rounds + clamps
        if (nb >= 3) {
          if (stretch) {
            out[o] = (s0 * inv - sLo[0]) * sK[0];
            out[o + 1] = (s1 * inv - sLo[1]) * sK[1];
            out[o + 2] = (s2 * inv - sLo[2]) * sK[2];
          } else {
            out[o] = s0 * inv;
            out[o + 1] = s1 * inv;
            out[o + 2] = s2 * inv;
          }
        } else {
          const val = stretch ? (s0 * inv - sLo[0]) * sK[0] : s0 * inv;
          out[o] = out[o + 1] = out[o + 2] = val;
        }
        out[o + 3] = alpha;
      }
    }
    if (elevZ) {
      if (!any) return false;
      const lat = tileLat(level, by + 0.5);
      const el = plan.elevation!;
      renderElevation(elevZ, elevValid!, S, el.lo, el.hi, res * Math.cos((lat * Math.PI) / 180), out);
      return true;
    }
    return any;
  };

  return async (bx: number, by: number, emit: EmitTile): Promise<Uint8ClampedArray | null> => {
    const tb = performance.now();
    const has = await renderBlock(bx, by);
    timings.block += performance.now() - tb;
    if (!has) return null;
    // in-block pyramid: zmax … level
    let cur: Uint8ClampedArray = rgbaBlock;
    let size = S;
    for (let j = 0; j <= k; j++) {
      const z = zmax - j;
      const nt = 1 << (k - j);
      for (let ty = 0; ty < nt; ty++) {
        for (let tx = 0; tx < nt; tx++) {
          if (alphaState(cur, size, tx, ty) === 0) continue;
          const tile = nt === 1 ? cur.slice() : cropTile(cur, size, tx, ty);
          await emit(z, bx * nt + tx, by * nt + ty, tile);
        }
      }
      if (j < k) {
        cur = down2(cur, size, size, nearest);
        size >>= 1;
      }
    }
    return alphaState(cur, TILE, 0, 0) !== 0 ? cur : null;
  };
}

async function convert(file: File, opts: ConvertOptions): Promise<{ blob: Blob; info: ConvertInfo }> {
  const t0 = performance.now();
  const timings = { analyse: 0, read: 0, block: 0, tiles: 0 };
  let helpersUsed = 0;
  progress("reading", 0, "เปิดไฟล์และวิเคราะห์ภาพ / Analysing raster", true);
  const { src, main, plan, crs, W, H, pxToMerc, groundRes, boundsLL, boundsM, mercRes, w, s, e, n } = await basePlan(file);

  // ---- sample: stats + footprint
  const baseCache = opts.lowMemory ? 96 * 2 ** 20 : CACHE_BYTES;
  const cache = new BlockCache(baseCache);
  progress("reading", 0.02, "อ่านภาพย่อเพื่อหาพื้นที่มีข้อมูล / Reading overview for statistics", true);
  const sample = await takeSample(plan, cache);
  if (plan.alpha >= 0 && main.bits > 8 && sample.alphaSeen > 255) plan.alphaMax = 2 ** main.bits - 1; // raster_tiler.py:508
  let validCells = 0;
  for (let i = 0; i < sample.valid.length; i++) validCells += sample.valid[i];
  if (!validCells) throw new RasterError("ไฟล์ไม่มีข้อมูลพิกเซลที่ใช้ได้ (ทั้งหมดเป็น nodata/โปร่งใส)", "Raster contains no valid pixels (all nodata / transparent)", "empty");
  if (sample.values) {
    if (plan.mode === "elevation") {
      const v = sample.values[0];
      if (!v.length) throw new RasterError("ไฟล์ไม่มีข้อมูลพิกเซลที่ใช้ได้", "Raster contains no valid pixels", "empty");
      const [lo, hi0] = stretchRange(v);
      let mn = Infinity, mx = -Infinity;
      for (let i = 0; i < v.length; i++) {
        if (v[i] < mn) mn = v[i];
        if (v[i] > mx) mx = v[i];
      }
      plan.elevation = { lo, hi: hi0 > lo ? hi0 : lo + 1, min: mn, max: mx };
    } else {
      plan.stretch = sample.values.map((v) => stretchRange(v));
    }
  }

  // ---- zoom range
  const [zminAuto, zmaxAuto] = autoZoomRange(mercRes, boundsM);
  const cellAreaM = sample.fx * sample.fy * mercRes * mercRes;
  const dataArea = Math.min((boundsM[2] - boundsM[0]) * (boundsM[3] - boundsM[1]), validCells * cellAreaM);
  let zmax = opts.maxZoom ?? zmaxAuto;
  if (opts.maxZoom === undefined) zmax = capZoomForTiles(Math.min(zminAuto, zmax), zmax, dataArea, opts.maxTiles ?? MAX_TILES_DEFAULT);
  const zmin = Math.min(zminAuto, zmax);
  const level = Math.max(zmin, zmax - BLOCK_LEVELS);
  const k = zmax - level;
  const S = TILE << k;
  const res = WORLD / (TILE * 2 ** zmax);
  const [bx0, by0, bx1, by1] = tileRange(boundsM, level);
  const nbx = bx1 - bx0 + 1;
  const nby = by1 - by0 + 1;
  const blockM = S * res;

  // ---- block occupancy from the sample footprint (cells grown by one, pooled to ≤ 1/4 block)
  const occ = new Uint8Array(nbx * nby);
  {
    const { sw, sh } = sample;
    const grown = new Uint8Array(sw * sh);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        if (!sample.valid[y * sw + x]) continue;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < sw && yy < sh) grown[yy * sw + xx] = 1;
          }
        }
      }
    }
    const cellM = Math.max(sample.fx, sample.fy) * mercRes;
    const f2 = Math.max(1, Math.floor(blockM / (4 * cellM)));
    const pw = Math.ceil(sw / f2), ph = Math.ceil(sh / f2);
    const pooled = new Uint8Array(pw * ph);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (grown[y * sw + x]) pooled[Math.floor(y / f2) * pw + Math.floor(x / f2)] = 1;
    const corner = new Map<number, [number, number]>();
    const cornerMerc = (i: number, j: number) => {
      const key = j * (pw + 1) + i;
      let v = corner.get(key);
      if (!v) {
        v = pxToMerc(Math.min(W, i * f2 * sample.fx), Math.min(H, j * f2 * sample.fy));
        corner.set(key, v);
      }
      return v;
    };
    const gx0 = -ORIGIN + bx0 * blockM;
    const gy0 = ORIGIN - by0 * blockM;
    for (let j = 0; j < ph; j++) {
      for (let i = 0; i < pw; i++) {
        if (!pooled[j * pw + i]) continue;
        let ax = Infinity, ay = Infinity, bx = -Infinity, byy = -Infinity;
        for (const [ci, cj] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) {
          const [mx, my] = cornerMerc(ci, cj);
          if (!Number.isFinite(mx) || !Number.isFinite(my)) continue;
          ax = Math.min(ax, mx); bx = Math.max(bx, mx); ay = Math.min(ay, my); byy = Math.max(byy, my);
        }
        if (!Number.isFinite(ax)) continue;
        const qx0 = Math.max(0, Math.floor((ax - gx0) / blockM));
        const qx1 = Math.min(nbx - 1, Math.floor((bx - gx0) / blockM));
        const qy0 = Math.max(0, Math.floor((gy0 - byy) / blockM));
        const qy1 = Math.min(nby - 1, Math.floor((gy0 - ay) / blockM));
        for (let qy = qy0; qy <= qy1; qy++) for (let qx = qx0; qx <= qx1; qx++) occ[qy * nbx + qx] = 1;
      }
    }
    if (allZero(occ)) occ.fill(1);
  }
  const blocks: [number, number][] = [];
  for (let qy = 0; qy < nby; qy++) for (let qx = 0; qx < nbx; qx++) if (occ[qy * nbx + qx]) blocks.push([bx0 + qx, by0 + qy]);
  const totalBlocks = nbx * nby;

  // ---- strip feasibility: one block row of strips must fit the decode cache
  let cacheMax = baseCache;
  const stripCacheMax = opts.stripCacheMax ?? STRIP_CACHE_MAX;
  if (!main.tiled) {
    const srcRowsPerBlock = Math.ceil((blockM / mercRes) * 1.5) + 2 * main.tileH;
    const band = Math.min(H, srcRowsPerBlock) * W * main.spp * main.bytesPerSample;
    if (band * 1.25 > stripCacheMax) {
      throw new RasterError(
        `ไฟล์ GeoTIFF แบบ strip (ไม่ใช่ tiled) กว้างเกินไปสำหรับการแปลงในเบราว์เซอร์ (ต้องใช้หน่วยความจำ ~${Math.round(band / 2 ** 20)} MB ต่อแถว) — export ใหม่เป็น GeoTIFF แบบ tiled/COG หรือแปลงด้วยสคริปต์ scripts/raster_to_pmtiles.py`,
        `Stripped (untiled) GeoTIFF is too wide to convert in the browser (~${Math.round(band / 2 ** 20)} MB per block row) — re-export as tiled GeoTIFF/COG or use scripts/raster_to_pmtiles.py`,
        "stripped",
      );
    }
    cacheMax = Math.max(baseCache, Math.ceil(band * 1.25));
  }
  cache.clear();
  cache.maxBytes = cacheMax;

  timings.analyse = performance.now() - t0;
  // ---- tile format: WebP when the browser can encode it; otherwise JPEG for sources without any
  // transparency (Safari/iOS: PNG tiles are ~10× larger) and PNG only when alpha is needed
  Encoder.check();
  const webp = opts.format ? opts.format === "webp" : !opts.noWebp && (await Encoder.webpSupported());
  const transparent = plan.alpha >= 0 || !!plan.mask || plan.nodata !== null || plan.mode === "palette" || plan.mode === "elevation";
  const format: TileFormatName = opts.format ?? (webp ? "webp" : transparent ? "png" : "jpg");
  // ---- output budget (iOS / low-memory: Blobs stay in RAM): stop early when clearly too big
  const budget = opts.outputBudgetBytes ?? null;
  if (budget !== null) {
    const perTile = format === "webp" ? 14_000 : format === "jpg" ? 20_000 : 110_000;
    const estimate = estimateTiles(zmax, dataArea) * perTile;
    if (estimate > budget * 1.3) throw budgetError(budget);
  }
  const helperN = main.tiled && blocks.length >= 6 ? Math.max(0, opts.helpers ?? 0) : 0;
  const encoder = new EncoderPool(new Encoder(format), helperN > 0 ? 1 : Math.max(1, opts.encoders ?? 2));
  // bounded number of tiles waiting for the encoders (memory: ≤ MAX_INFLIGHT × 256 KB)
  const inflight = new Set<Promise<void>>();
  const MAX_INFLIGHT = 96;
  let encodeError: unknown = null;
  const store = new TileStore(budget);
  const nearest = plan.mode === "palette";

  // ---- sparse row-major pyramid above the block level
  const partial = new Map<string, Uint8ClampedArray>(); // key "z/x/y" → 256² RGBA, filled per quadrant
  const partialRows = new Map<number, Set<number>>(); // z → rows with partial tiles
  const lastRow = (z: number) => tileRange(boundsM, z)[3];
  const encodeAndStore = async (z: number, x: number, y: number, rgba: Uint8ClampedArray) => {
    if (encodeError) throw encodeError;
    const tid = zxyToTileId(z, x, y);
    const p: Promise<void> = encoder
      .encode(rgba)
      .then((bytes) => store.add(tid, bytes))
      .catch((err) => {
        encodeError = err;
      });
    inflight.add(p);
    p.finally(() => inflight.delete(p));
    while (inflight.size >= MAX_INFLIGHT) await Promise.race(inflight);
  };
  const addToParent = (z: number, x: number, y: number, tile: Uint8ClampedArray) => {
    const pz = z - 1, px = x >> 1, py = y >> 1;
    const key = `${pz}/${px}/${py}`;
    let buf = partial.get(key);
    if (!buf) {
      buf = new Uint8ClampedArray(TILE * TILE * 4);
      partial.set(key, buf);
      let rows = partialRows.get(pz);
      if (!rows) partialRows.set(pz, (rows = new Set()));
      rows.add(py);
    }
    const half = TILE / 2;
    down2(tile, TILE, TILE, nearest, buf, TILE, (y & 1) * half * TILE + (x & 1) * half);
  };
  /** All tiles of zoom z with row ≤ r have been added (r = Infinity: everything). */
  const completeRows = async (z: number, r: number) => {
    if (z - 1 < zmin) return;
    const pz = z - 1;
    const final = r >= lastRow(z);
    const limit = final ? Infinity : Math.floor((r - 1) / 2);
    const rows = partialRows.get(pz);
    if (rows) {
      const done = [...rows].filter((py) => py <= limit).sort((a, b) => a - b);
      for (const py of done) {
        rows.delete(py);
        const keys = [...partial.keys()].filter((key) => key.startsWith(`${pz}/`) && Number(key.split("/")[2]) === py);
        keys.sort((a, b) => Number(a.split("/")[1]) - Number(b.split("/")[1]));
        for (const key of keys) {
          const buf = partial.get(key)!;
          partial.delete(key);
          if (alphaState(buf, TILE, 0, 0) === 0) continue;
          const px = Number(key.split("/")[1]);
          if (pz > zmin) addToParent(pz, px, py, buf);
          await encodeAndStore(pz, px, py, buf); // transfers buf
        }
      }
    }
    if (pz > zmin) await completeRows(pz, final ? Infinity : limit);
  };

  // ---- main loop: blocks row-major (rendered here, or by parallel helper workers for tiled sources)
  const geom: Geometry = { zmin, zmax, level, k, S, res };
  progress("tiling", 0, `เริ่มสร้างไทล์ ซูม ${zmin}–${zmax} (${blocks.length} บล็อก) / Tiling zoom ${zmin}-${zmax} (${blocks.length} blocks)`, true);
  const helpers = helperN > 0 ? await BlockHelpers.start(file, plan, geom, format, helperN) : null;
  const processLocal = helpers ? null : makeBlockProcessor(plan, geom, cache, timings);
  helpersUsed = helpers ? helpers.size : 0;
  let doneBlocks = 0;
  let curRow = blocks.length ? blocks[0][1] : 0;
  try {
    for (let bi = 0; bi < blocks.length; bi++) {
      const [bx, by] = blocks[bi];
      if (by !== curRow) {
        if (level > zmin) await completeRows(level, curRow);
        curRow = by;
      }
      let top: Uint8ClampedArray | null;
      const te = performance.now();
      if (helpers) {
        const r = await helpers.result(bi, blocks);
        store.addBatch(r.tiles.map((t) => ({ tid: t.tid, bytes: new Uint8Array(t.bytes) }))); // already in tile-id order
        top = r.top ? new Uint8ClampedArray(r.top) : null;
        timings.read += r.readMs;
        timings.block += r.blockMs;
      } else {
        // encode the block's tiles in parallel, add them in tile-id order once all are done
        const batch: Promise<{ tid: number; bytes: Uint8Array }>[] = [];
        top = await processLocal!(bx, by, async (z, x, y, rgba) => {
          const tid = zxyToTileId(z, x, y);
          batch.push(encoder.encode(rgba).then((bytes) => ({ tid, bytes })));
        });
        const p: Promise<void> = Promise.all(batch)
          .then((tiles) => store.addBatch(tiles))
          .catch((err) => {
            encodeError = err;
          });
        inflight.add(p);
        p.finally(() => inflight.delete(p));
        while (inflight.size >= 3) await Promise.race(inflight); // ≤ 3 blocks of tiles waiting for encoders
        if (encodeError) throw encodeError;
      }
      if (top && level > zmin) addToParent(level, bx, by, top);
      if (encodeError) throw encodeError;
      timings.tiles += performance.now() - te;
      doneBlocks++;
      progress("tiling", doneBlocks / Math.max(1, blocks.length), `ซูม ${zmax}: บล็อก ${doneBlocks}/${blocks.length} · ${store.tileIds.length} ไทล์ / zoom ${zmax}: block ${doneBlocks}/${blocks.length} · ${store.tileIds.length} tiles`);
    }
  } finally {
    helpers?.terminate();
  }
  if (level > zmin) await completeRows(level, Infinity);
  await Promise.all([...inflight]);
  encoder.terminate();
  if (encodeError) throw encodeError;
  cache.clear();

  if (!store.tileIds.length) throw new RasterError("ไม่มีไทล์ที่มีข้อมูล (ภาพว่างหรือโปร่งใสทั้งหมด)", "No non-empty tiles were produced (raster is empty/transparent)", "empty");

  // ---- archive
  progress("writing", 0.5, "เขียนไฟล์ PMTiles / Writing PMTiles archive", true);
  const baseName = file.name.replace(/\.[^.]+$/, "") || "raster";
  const meta: Record<string, unknown> = {
    name: baseName,
    description: "Raster tiles generated in the browser by Grovi",
    attribution: "Grovi",
    type: "overlay",
    version: "1",
    format,
    bounds: `${w.toFixed(7)},${s.toFixed(7)},${e.toFixed(7)},${n.toFixed(7)}`,
    center: `${((w + e) / 2).toFixed(7)},${((s + n) / 2).toFixed(7)},${zmin}`,
    minzoom: zmin,
    maxzoom: zmax,
    tile_size: TILE,
    generator: "grovi-frontend raster/rasterPipeline.ts",
    render_mode: plan.mode,
    source: { file: file.name, crs: crs.label, width: W, height: H, bands: main.spp, dtype: dtypeName(main), pixel_size_m: round(groundRes, 4) },
  };
  if (plan.elevation) {
    Object.assign(meta, {
      elevation_min: round(plan.elevation.lo, 3),
      elevation_max: round(plan.elevation.hi, 3),
      elevation_data_min: round(plan.elevation.min, 3),
      elevation_data_max: round(plan.elevation.max, 3),
      elevation_stretch: "p2-p98",
      elevation_units: "m",
    });
  }
  const layout = await layoutArchive({
    tileIds: store.tileIds,
    contentOf: store.contentOf,
    contentLength: store.contentLength,
    tileType: TILE_TYPE[format],
    minZoom: zmin,
    maxZoom: zmax,
    bounds: boundsLL,
    metadata: meta,
    compress: gzipCompressor(),
  });
  const parts = store.parts(layout.contentOrder);
  const blob = new Blob([layout.header as BlobPart, layout.root as BlobPart, layout.metadata as BlobPart, layout.leaves as BlobPart, ...parts], { type: "application/vnd.pmtiles" });
  if (blob.size !== layout.size) throw new Error(`archive size mismatch ${blob.size} != ${layout.size}`);
  const info: ConvertInfo = {
    bounds: boundsLL.map((v) => round(v, 7)) as ConvertInfo["bounds"],
    minzoom: zmin,
    maxzoom: zmax,
    tile_format: format,
    tile_count: layout.addressed,
    tile_contents: layout.contents,
    size_bytes: blob.size,
    render_mode: plan.mode,
    crs: crs.label,
    source_width: W,
    source_height: H,
    pixel_size_m: round(groundRes, 4),
    seconds: round((performance.now() - t0) / 1000, 2),
    blocks: blocks.length,
    blocks_skipped: totalBlocks - blocks.length,
    used_overviews: sample.usedOverview,
    timings: { analyse_s: round(timings.analyse / 1000, 2), read_s: round(timings.read / 1000, 2), render_s: round((timings.block - timings.read) / 1000, 2), encode_pyramid_s: round(timings.tiles / 1000, 2), workers: helpersUsed },
    tiled_source: main.tiled,
    blob_parts: parts.length,
  };
  if (plan.elevation) {
    info.elevation_min = round(plan.elevation.lo, 3);
    info.elevation_max = round(plan.elevation.hi, 3);
  }
  return { blob, info };
}

/** A RasterError carrying an already combined "th / en" message (from another worker). */
function rasterErrorFrom(message: string, code: string): RasterError {
  const e = new RasterError("", "", code);
  e.message = message;
  return e;
}

/** Sanity guard: an all-zero occupancy grid means the footprint test failed → do not skip anything. */
function allZero(occ: Uint8Array) {
  for (let i = 0; i < occ.length; i++) if (occ[i]) return false;
  return true;
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

function dtypeName(l: TiffLevel) {
  return l.format === 3 ? `float${l.bits}` : `${l.format === 2 ? "int" : "uint"}${l.bits}`;
}

/** Coordinator entry (rasterConvert.worker.ts). */
export function runConvert(file: File, options: ConvertOptions) {
  convert(file, options).then(
    ({ blob, info }) => {
      progress("writing", 1, "เสร็จสิ้น / Done", true);
      scope.postMessage({ type: "done", blob, info });
    },
    (err) => {
      const message = err instanceof RasterError ? err.message : `แปลงไฟล์ไม่สำเร็จ / Conversion failed: ${String((err as Error)?.message ?? err)}`;
      scope.postMessage({ type: "error", message, code: err instanceof RasterError ? err.code : "internal" });
    },
  );
}


// ------------------------------------------------------------------ parallel block helpers

export interface HelperSetup {
  stretch: Plan["stretch"];
  elevation: Plan["elevation"];
  geom: Geometry;
  format: TileFormatName;
  cacheBytes: number;
  alphaMax: number;
}
export type HelperIn =
  | { type: "init"; file: File; setup: HelperSetup }
  | { type: "block"; id: number; bx: number; by: number };
export type HelperOut =
  | { type: "ready" }
  | { type: "init-error"; message: string; code: string }
  | { type: "block-done"; id: number; tiles: { tid: number; bytes: ArrayBuffer }[]; top: ArrayBuffer | null; readMs: number; blockMs: number }
  | { type: "block-error"; id: number; message: string; code: string };

interface BlockResult {
  tiles: { tid: number; bytes: ArrayBuffer }[];
  top: ArrayBuffer | null;
  readMs: number;
  blockMs: number;
}

/**
 * K workers (rasterBlock.worker.ts) render + encode blocks ahead of the coordinator, which consumes the
 * results strictly in block order (the row-major pyramid needs that). At most 2 blocks per helper are in
 * flight, so memory stays bounded (≈ K × (decode cache + window + block buffers)).
 */
class BlockHelpers {
  private workers: Worker[] = [];
  private results = new Map<number, Promise<BlockResult>>();
  private waiting = new Map<number, { resolve: (r: BlockResult) => void; reject: (e: Error) => void }>();
  private nextToSend = 0;
  private failed: Error | null = null;

  get size() {
    return this.workers.length;
  }

  static async start(file: File, plan: Plan, geom: Geometry, format: TileFormatName, count: number): Promise<BlockHelpers | null> {
    if (count < 1) return null;
    const h = new BlockHelpers();
    const setup: HelperSetup = { stretch: plan.stretch, elevation: plan.elevation, geom, format, cacheBytes: 96 * 2 ** 20, alphaMax: plan.alphaMax };
    try {
      const ready = [];
      for (let i = 0; i < count; i++) {
        const w = new Worker(new URL("./rasterBlock.worker.ts", import.meta.url), { type: "module", name: `grovi-raster-block-${i}` });
        h.workers.push(w);
        ready.push(
          new Promise<void>((resolve, reject) => {
            w.onmessage = (ev: MessageEvent<HelperOut>) => {
              const m = ev.data;
              if (m.type === "ready") resolve();
              else if (m.type === "init-error") reject(rasterErrorFrom(m.message, m.code));
              else h.onResult(m);
            };
            w.onerror = (ev) => {
              ev.preventDefault?.();
              const err = new Error(`block worker crashed (out of memory?): ${ev.message || "worker error"}`);
              h.fail(err);
              reject(err);
            };
          }),
        );
        const msg: HelperIn = { type: "init", file, setup };
        w.postMessage(msg);
      }
      await Promise.all(ready);
      return h;
    } catch {
      // nested workers unavailable / failed to start: render in this worker instead
      h.terminate();
      return null;
    }
  }

  private onResult(m: HelperOut) {
    if (m.type !== "block-done" && m.type !== "block-error") return;
    const job = this.waiting.get(m.id);
    if (!job) return;
    this.waiting.delete(m.id);
    if (m.type === "block-done") job.resolve(m);
    else job.reject(rasterErrorFrom(m.message, m.code));
  }

  private fail(err: Error) {
    this.failed = err;
    this.waiting.forEach((j) => j.reject(err));
    this.waiting.clear();
  }

  private send(i: number, blocks: [number, number][]) {
    const [bx, by] = blocks[i];
    const p = new Promise<BlockResult>((resolve, reject) => this.waiting.set(i, { resolve, reject }));
    p.catch(() => undefined);
    this.results.set(i, p);
    const msg: HelperIn = { type: "block", id: i, bx, by };
    this.workers[i % this.workers.length].postMessage(msg);
  }

  /** Result of block i (blocks are consumed in order). */
  async result(i: number, blocks: [number, number][]): Promise<BlockResult> {
    if (this.failed) throw this.failed;
    const ahead = this.workers.length * 2;
    while (this.nextToSend < blocks.length && this.nextToSend <= i + ahead) this.send(this.nextToSend++, blocks);
    const r = await this.results.get(i)!;
    this.results.delete(i);
    return r;
  }

  terminate() {
    this.workers.forEach((w) => w.terminate());
    this.workers = [];
  }
}

/** Helper entry (rasterBlock.worker.ts): renders and encodes the blocks it is sent, one at a time. */
export function runHelper() {
  interface HelperScope {
    postMessage(msg: HelperOut, transfer?: Transferable[]): void;
    onmessage: ((ev: MessageEvent<HelperIn>) => void) | null;
  }
  const hs = self as unknown as HelperScope;
  let processor: ReturnType<typeof makeBlockProcessor> | null = null;
  let encoder: Encoder | null = null;
  const timings = { read: 0, block: 0 };
  let chain: Promise<void> = Promise.resolve();
  const fail = (err: unknown) => ({
    message: err instanceof RasterError ? err.message : `แปลงไฟล์ไม่สำเร็จ / Conversion failed: ${String((err as Error)?.message ?? err)}`,
    code: err instanceof RasterError ? err.code : "internal",
  });
  hs.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === "init") {
      (async () => {
        const base = await basePlan(m.file);
        base.plan.stretch = m.setup.stretch;
        base.plan.elevation = m.setup.elevation;
        base.plan.alphaMax = m.setup.alphaMax;
        processor = makeBlockProcessor(base.plan, m.setup.geom, new BlockCache(m.setup.cacheBytes), timings);
        encoder = new Encoder(m.setup.format);
      })().then(
        () => hs.postMessage({ type: "ready" }),
        (err) => hs.postMessage({ type: "init-error", ...fail(err) }),
      );
      return;
    }
    if (m.type === "block") {
      chain = chain.then(async () => {
        try {
          const r0 = timings.read, b0 = timings.block;
          const encodes: Promise<void>[] = [];
          const tiles: { tid: number; bytes: ArrayBuffer }[] = [];
          const top = await processor!(m.bx, m.by, async (z, x, y, rgba) => {
            const tid = zxyToTileId(z, x, y);
            encodes.push(encoder!.encode(rgba).then((b) => void tiles.push({ tid, bytes: b.buffer as ArrayBuffer })));
          });
          await Promise.all(encodes);
          tiles.sort((a, b) => a.tid - b.tid);
          const topBuf = top ? top.slice().buffer : null;
          const transfer: Transferable[] = tiles.map((t) => t.bytes);
          if (topBuf) transfer.push(topBuf);
          hs.postMessage({ type: "block-done", id: m.id, tiles, top: topBuf, readMs: timings.read - r0, blockMs: timings.block - b0 }, transfer);
        } catch (err) {
          hs.postMessage({ type: "block-error", id: m.id, ...fail(err) });
        }
      });
    }
  };
}
