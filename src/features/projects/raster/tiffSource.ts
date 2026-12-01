/**
 * Lazy GeoTIFF window reader on top of geotiff.js (worker only — imported by rasterConvert.worker.ts).
 *
 * geotiff.js `readRasters` copies sample by sample through a DataView and its tile cache is unbounded,
 * so we fetch + decode tiles/strips ourselves (`image.getTileOrStrip`) into a byte-bounded LRU and copy
 * rows with `TypedArray.set`. Windows can be read decimated (nearest, every `step`-th pixel).
 */
import { BaseDecoder, addDecoder, getDecoder, type GeoTIFFImage } from "geotiff";
import { RasterError } from "./rasterMath";

export type Samples = Uint8Array | Uint16Array | Uint32Array | Int8Array | Int16Array | Int32Array | Float32Array | Float64Array;

/** Compressions geotiff.js decodes (6 = old-style JPEG is not supported by geotiff.js). */
const SUPPORTED_COMPRESSION: Record<number, string> = {
  1: "none", 5: "LZW", 7: "JPEG", 8: "Deflate", 32946: "Deflate", 32773: "PackBits", 34887: "LERC", 50000: "ZSTD", 50001: "WebP",
};

type Decoder = Awaited<ReturnType<typeof getDecoder>>;

/** One IFD (full resolution, overview or mask) prepared for window reads. */
export class TiffLevel {
  readonly width: number;
  readonly height: number;
  readonly tileW: number;
  readonly tileH: number;
  readonly tiled: boolean;
  readonly spp: number;
  readonly planar: 1 | 2;
  readonly bits: number;
  readonly format: 1 | 2 | 3;
  readonly compression: number;
  readonly photometric: number;
  readonly tilesAcross: number;
  readonly tilesDown: number;
  /** decoded JPEG data is YCbCr → convert to RGB */
  readonly ycbcr: boolean;
  byteCounts: ArrayLike<number> | null = null;
  private decoder: Decoder | null = null;

  constructor(readonly image: GeoTIFFImage, readonly id: number) {
    const fd = image.fileDirectory;
    this.width = image.getWidth();
    this.height = image.getHeight();
    this.tiled = image.isTiled;
    this.tileW = image.getTileWidth();
    this.tileH = image.getTileHeight();
    this.spp = image.getSamplesPerPixel();
    this.planar = (fd.getValue("PlanarConfiguration") ?? 1) as 1 | 2;
    const bps = Array.from((fd.getValue("BitsPerSample") as ArrayLike<number> | undefined) ?? [8]);
    const sf = Array.from((fd.getValue("SampleFormat") as ArrayLike<number> | undefined) ?? [1]);
    this.bits = bps[0];
    this.format = (sf[0] ?? 1) as 1 | 2 | 3;
    this.compression = (fd.getValue("Compression") as number | undefined) ?? 1;
    this.photometric = (fd.getValue("PhotometricInterpretation") as number | undefined) ?? 1;
    this.tilesAcross = Math.ceil(this.width / this.tileW);
    this.tilesDown = Math.ceil(this.height / this.tileH);
    this.ycbcr = this.photometric === 6 && this.compression === 7;
    if (bps.some((b) => b !== this.bits) || sf.some((f) => f !== this.format)) {
      throw new RasterError("ไม่รองรับไฟล์ที่แต่ละแบนด์มีชนิดข้อมูลต่างกัน", "Bands with different data types are not supported", "format");
    }
    if (!SUPPORTED_COMPRESSION[this.compression]) {
      throw new RasterError(
        `การบีบอัดแบบ ${this.compression} ยังไม่รองรับในเบราว์เซอร์ — export ใหม่เป็น Deflate/LZW/JPEG (COG) หรือใช้สคริปต์ scripts/raster_to_pmtiles.py`,
        `Compression ${this.compression} is not supported in the browser — re-export with Deflate/LZW/JPEG (COG) or use scripts/raster_to_pmtiles.py`,
        "codec",
      );
    }
    if (this.format === 3 && this.bits === 16) {
      throw new RasterError("ไม่รองรับข้อมูล float16", "float16 rasters are not supported", "format");
    }
    if (this.format === 3 && this.bits !== 32 && this.bits !== 64) {
      throw new RasterError(`ไม่รองรับ float ${this.bits} บิต`, `Unsupported ${this.bits}-bit float`, "format");
    }
    if (this.format !== 3 && this.bits > 8 && this.bits % 8 !== 0) {
      throw new RasterError(`ไม่รองรับข้อมูล ${this.bits} บิต`, `Unsupported ${this.bits}-bit samples`, "format");
    }
    if ((this.format as number) > 3) {
      throw new RasterError("ไม่รองรับข้อมูลชนิด complex", "Complex-valued rasters are not supported", "format");
    }
    if (this.photometric === 6 && this.compression !== 7) {
      const sub = Array.from(((fd.getValue as (t: string) => unknown)("YCbCrSubSampling") as ArrayLike<number> | undefined) ?? [2, 2]);
      if (sub[0] !== 1 || sub[1] !== 1) {
        throw new RasterError("ไม่รองรับ YCbCr แบบไม่บีบอัด JPEG ที่มี subsampling", "Subsampled YCbCr without JPEG compression is not supported", "format");
      }
    }
  }

  get littleEndian() {
    return (this.image as unknown as { littleEndian: boolean }).littleEndian;
  }

  /** Bytes per decoded pixel (all samples, one plane for planar=2 counts one sample). */
  get bytesPerSample() {
    return this.format === 3 ? this.bits / 8 : this.bits <= 8 ? 1 : this.bits / 8;
  }

  private preparing: Promise<void> | null = null;

  prepare(): Promise<void> {
    if (!this.preparing) this.preparing = this.doPrepare();
    return this.preparing;
  }

  private async doPrepare(): Promise<void> {
    const fd = this.image.fileDirectory;
    // load offsets/byte counts once (deferred arrays) so per-tile lookups are memory reads
    const offTag = this.tiled ? "TileOffsets" : "StripOffsets";
    const cntTag = this.tiled ? "TileByteCounts" : "StripByteCounts";
    await fd.loadValue(offTag);
    const counts = await fd.loadValue(cntTag);
    this.byteCounts = counts ? Array.from(counts as ArrayLike<number | bigint>, Number) : null;
    const params: Record<string, unknown> = {
      tileWidth: this.tiled ? this.tileW : this.width,
      tileHeight: this.tiled ? this.tileH : ((await fd.loadValue("RowsPerStrip")) || this.height),
      planarConfiguration: this.planar,
      bitsPerSample: await fd.loadValue("BitsPerSample"),
      predictor: (await fd.loadValue("Predictor")) || 1,
      samplesPerPixel: this.spp,
    };
    if (this.compression === 7 && fd.hasTag("JPEGTables")) params.JPEGTables = await fd.loadValue("JPEGTables");
    if (this.compression === 34887 && fd.hasTag("LercParameters")) params.LercParameters = await fd.loadValue("LercParameters");
    try {
      this.decoder = await getDecoder(this.compression, params as never);
    } catch (err) {
      throw new RasterError(
        `โหลดตัวถอดรหัส ${SUPPORTED_COMPRESSION[this.compression]} ไม่สำเร็จ — ใช้สคริปต์ scripts/raster_to_pmtiles.py`,
        `Could not load the ${SUPPORTED_COMPRESSION[this.compression]} decoder (${String((err as Error)?.message ?? err)}) — use scripts/raster_to_pmtiles.py`,
        "codec",
      );
    }
  }

  /** Typed view of a decoded block in the file's sample type (byte-swapped for big-endian files). */
  view(buf: ArrayBufferLike): Samples {
    const b = buf as ArrayBuffer;
    const bytes = this.bytesPerSample;
    if (bytes > 1 && !this.littleEndian) swapBytes(new Uint8Array(b), bytes);
    if (this.format === 3) return this.bits === 64 ? new Float64Array(b) : new Float32Array(b);
    if (this.format === 2) return this.bits === 8 ? new Int8Array(b) : this.bits === 16 ? new Int16Array(b) : new Int32Array(b);
    return bytes === 1 ? new Uint8Array(b) : bytes === 2 ? new Uint16Array(b) : new Uint32Array(b);
  }

  makeArray(n: number): Samples {
    const bytes = this.bytesPerSample;
    if (this.format === 3) return this.bits === 64 ? new Float64Array(n) : new Float32Array(n);
    if (this.format === 2) return bytes === 1 ? new Int8Array(n) : bytes === 2 ? new Int16Array(n) : new Int32Array(n);
    return bytes === 1 ? new Uint8Array(n) : bytes === 2 ? new Uint16Array(n) : new Uint32Array(n);
  }

  /** Decode one tile/strip (one plane when planar=2). */
  async decodeBlock(bx: number, by: number, plane: number): Promise<Samples> {
    await this.prepare();
    let res: { data: ArrayBufferLike };
    try {
      res = await this.image.getTileOrStrip(bx, by, plane, this.decoder!);
    } catch (err) {
      if (err instanceof RasterError) throw err;
      throw new RasterError(
        "อ่าน/ถอดรหัสข้อมูลภาพไม่สำเร็จ (ไฟล์อาจเสียหายหรือใช้การบีบอัดที่ไม่รองรับ)",
        `Failed to decode raster data (file may be corrupt or use an unsupported codec): ${String((err as Error)?.message ?? err)}`,
        "decode",
      );
    }
    const arr = this.view(res.data);
    if (this.ycbcr && this.spp >= 3 && arr instanceof Uint8Array) ycbcrToRgb(arr, this.spp);
    return arr;
  }
}

function swapBytes(u8: Uint8Array, size: number) {
  for (let i = 0; i + size <= u8.length; i += size) {
    for (let a = i, b = i + size - 1; a < b; a++, b--) {
      const t = u8[a];
      u8[a] = u8[b];
      u8[b] = t;
    }
  }
}

/** In-place JFIF YCbCr → RGB (same coefficients as geotiff.js `fromYCbCr`). */
function ycbcrToRgb(a: Uint8Array, spp: number) {
  for (let i = 0; i + 2 < a.length; i += spp) {
    const y = a[i];
    const cb = a[i + 1] - 128;
    const cr = a[i + 2] - 128;
    a[i] = clamp255(y + 1.402 * cr);
    a[i + 1] = clamp255(y - 0.34414 * cb - 0.71414 * cr);
    a[i + 2] = clamp255(y + 1.772 * cb);
  }
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/** Source offset of the first sample of a decimated read: window sample i is source pixel c0 + i·step + off. */
export const windowOffset = (step: number) => (step > 1 ? Math.floor(step / 2) : 0);

export interface Window {
  /** interleaved samples, `spp` per pixel, row-major */
  data: Samples;
  w: number;
  h: number;
  /** source-pixel origin and decimation */
  c0: number;
  r0: number;
  step: number;
}

/**
 * Byte-bounded LRU of decoded tiles/strips shared by every level of one file.
 * In-flight decodes are shared too (two windows needing the same tile decode it once).
 */
export class BlockCache {
  private map = new Map<string, Promise<Samples>>();
  private sizes = new Map<string, number>();
  private bytes = 0;
  decodedBytes = 0;
  constructor(public maxBytes: number) {}

  get(level: TiffLevel, bx: number, by: number, plane: number): Promise<Samples> {
    const key = `${level.id}:${bx}:${by}:${plane}`;
    const hit = this.map.get(key);
    if (hit) {
      this.map.delete(key);
      this.map.set(key, hit);
      return hit;
    }
    const p = level.decodeBlock(bx, by, plane);
    this.map.set(key, p);
    p.then(
      (arr) => {
        if (this.map.get(key) !== p) return;
        this.sizes.set(key, arr.byteLength);
        this.bytes += arr.byteLength;
        this.decodedBytes += arr.byteLength;
        this.evict();
      },
      () => this.map.delete(key),
    );
    return p;
  }

  private evict() {
    for (const k of this.map.keys()) {
      if (this.bytes <= this.maxBytes) break;
      const sz = this.sizes.get(k);
      if (sz === undefined) continue; // still decoding
      this.map.delete(k);
      this.sizes.delete(k);
      this.bytes -= sz;
    }
  }

  clear() {
    this.map.clear();
    this.sizes.clear();
    this.bytes = 0;
  }
}

/**
 * Read source pixels [c0,c1)×[r0,r1) of `level` (clamped by the caller), every `step`-th pixel
 * (nearest, centre of each step×step cell). All samples, interleaved.
 */
export async function readWindow(level: TiffLevel, cache: BlockCache, c0: number, r0: number, c1: number, r1: number, step = 1): Promise<Window> {
  const off = windowOffset(step);
  // only samples that fall inside [c0, c1) × [r0, r1) (never a sample beyond the image edge: it would read
  // as a valid zero pixel and leave a dark fringe)
  const w = c1 - c0 > off ? Math.floor((c1 - c0 - off - 1) / step) + 1 : 0;
  const h = r1 - r0 > off ? Math.floor((r1 - r0 - off - 1) / step) + 1 : 0;
  const spp = level.spp;
  const out = level.makeArray(w * h * spp);
  if (!w || !h) return { data: out, w, h, c0, r0, step };
  // source rows/cols actually sampled
  const firstC = c0 + off;
  const lastC = c0 + (w - 1) * step + off;
  const firstR = r0 + off;
  const lastR = r0 + (h - 1) * step + off;
  const tx0 = Math.floor(firstC / level.tileW);
  const tx1 = Math.floor(Math.min(lastC, level.width - 1) / level.tileW);
  const ty0 = Math.floor(firstR / level.tileH);
  const ty1 = Math.floor(Math.min(lastR, level.height - 1) / level.tileH);
  const planes = level.planar === 2 ? spp : 1;

  const jobs: Promise<void>[] = [];
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      for (let p = 0; p < planes; p++) {
        jobs.push(
          cache.get(level, tx, ty, p).then((blk) => {
            copyBlock(level, blk, tx, ty, p, out, w, h, c0, r0, step, off);
          }),
        );
      }
    }
  }
  await Promise.all(jobs);
  return { data: out, w, h, c0, r0, step };
}

function copyBlock(
  level: TiffLevel, blk: Samples, tx: number, ty: number, plane: number,
  out: Samples, w: number, h: number, c0: number, r0: number, step: number, off: number,
) {
  const spp = level.spp;
  const bw = level.tileW; // strips: tileW = image width
  const bh = level.tileH;
  const sx0 = tx * bw;
  const sy0 = ty * bh;
  const blockRows = Math.min(bh, level.height - sy0);
  const blockCols = Math.min(bw, level.width - sx0);
  const sppIn = level.planar === 2 ? 1 : spp;
  // output index range covered by this block
  const i0 = Math.max(0, Math.ceil((sx0 - c0 - off) / step));
  const i1 = Math.min(w - 1, Math.floor((sx0 + blockCols - 1 - c0 - off) / step));
  const j0 = Math.max(0, Math.ceil((sy0 - r0 - off) / step));
  const j1 = Math.min(h - 1, Math.floor((sy0 + blockRows - 1 - r0 - off) / step));
  if (i1 < i0 || j1 < j0) return;
  for (let j = j0; j <= j1; j++) {
    const sy = r0 + j * step + off - sy0;
    const rowBase = sy * bw * sppIn;
    const outRow = j * w * spp;
    if (step === 1 && level.planar === 1) {
      const sxa = c0 + i0 - sx0;
      const n = (i1 - i0 + 1) * spp;
      const src = rowBase + sxa * spp;
      if (src + n <= blk.length) (out as Uint8Array).set((blk as Uint8Array).subarray(src, src + n), outRow + i0 * spp);
      continue;
    }
    for (let i = i0; i <= i1; i++) {
      const sx = c0 + i * step + off - sx0;
      const s = rowBase + sx * sppIn;
      const o = outRow + i * spp;
      if (level.planar === 2) out[o + plane] = blk[s];
      else for (let b = 0; b < spp; b++) out[o + b] = blk[s + b];
    }
  }
}

/**
 * geotiff.js source over a File/Blob that reads aligned 2 MB chunks (byte-bounded LRU) instead of one
 * FileReader round-trip per tile: COG tiles are stored row by row, so neighbouring tiles share chunks.
 */
export class ChunkedBlobSource {
  private chunks = new Map<number, Promise<ArrayBuffer>>();
  constructor(private blob: Blob, private chunkSize = 2 * 2 ** 20, private maxChunks = 24) {}

  get fileSize() {
    return this.blob.size;
  }

  async close() {
    this.chunks.clear();
  }

  private chunk(i: number): Promise<ArrayBuffer> {
    const hit = this.chunks.get(i);
    if (hit) {
      this.chunks.delete(i);
      this.chunks.set(i, hit);
      return hit;
    }
    const start = i * this.chunkSize;
    const p = this.blob.slice(start, Math.min(this.blob.size, start + this.chunkSize)).arrayBuffer();
    this.chunks.set(i, p);
    p.catch(() => this.chunks.delete(i));
    while (this.chunks.size > this.maxChunks) this.chunks.delete(this.chunks.keys().next().value as number);
    return p;
  }

  private async read(offset: number, length: number): Promise<ArrayBuffer> {
    const end = Math.min(this.blob.size, offset + length);
    if (end <= offset) return new ArrayBuffer(0);
    if (end - offset > this.chunkSize) return this.blob.slice(offset, end).arrayBuffer();
    const c0 = Math.floor(offset / this.chunkSize);
    const c1 = Math.floor((end - 1) / this.chunkSize);
    const out = new Uint8Array(end - offset);
    for (let c = c0; c <= c1; c++) {
      const buf = new Uint8Array(await this.chunk(c));
      const cs = c * this.chunkSize;
      const a = Math.max(offset, cs);
      const b = Math.min(end, cs + buf.length);
      out.set(buf.subarray(a - cs, b - cs), a - offset);
    }
    return out.buffer;
  }

  fetch(slices: { offset: number; length: number }[]): Promise<ArrayBuffer[]> {
    return Promise.all(slices.map((s) => this.read(s.offset, s.length)));
  }
}

/** Deflate tiles through the browser's native zlib (DecompressionStream) — several times faster than pako. */
type DecoderCtor = new (params: unknown) => { decodeBlock(buffer: ArrayBufferLike): ArrayBufferLike | Promise<ArrayBufferLike> };
/** geotiff.js' own (pako) deflate decoder, captured before ours replaces it in the registry. */
let fallbackDeflate: DecoderCtor | null = null;

class NativeDeflateDecoder extends BaseDecoder {
  async decodeBlock(buffer: ArrayBufferLike): Promise<ArrayBufferLike> {
    try {
      const stream = new Blob([buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("deflate"));
      return await new Response(stream).arrayBuffer();
    } catch (err) {
      // DecompressionStream rejects e.g. trailing bytes after the zlib stream; pako tolerates them
      if (!fallbackDeflate) throw err;
      return new fallbackDeflate((this as unknown as { parameters: unknown }).parameters).decodeBlock(buffer);
    }
  }
}

let nativeRegistered: Promise<void> | null = null;
/** Swap in native decoders where the browser has them (await once per worker before decoding). */
export function registerNativeDecoders(): Promise<void> {
  if (nativeRegistered) return nativeRegistered;
  nativeRegistered = (async () => {
    if (typeof DecompressionStream === "undefined") return;
    try {
      const orig = await getDecoder(8, { tileWidth: 1, tileHeight: 1, predictor: 1, bitsPerSample: [8], planarConfiguration: 1 } as never);
      fallbackDeflate = (orig as unknown as { constructor: DecoderCtor }).constructor;
    } catch {
      fallbackDeflate = null;
    }
    addDecoder([8, 32946], () => Promise.resolve(NativeDeflateDecoder as never));
  })();
  return nativeRegistered;
}
