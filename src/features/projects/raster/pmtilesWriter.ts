/**
 * PMTiles v3 writer (pure, no DOM): Hilbert tile ids, varint directories, root/leaf split, header.
 * Port of `_PMTilesWriter` in grovi-backend/services/raster_tiler.py; the output must pass
 * `_validate_pmtiles` (routers/projects.py) + services/project_pmtiles.py:
 *  - magic "PMTiles", version 3, header = 127 bytes (`<7sB8Q3Q6B4iB2i`);
 *  - root directory inside the first 16 384 bytes, every section inside the archive;
 *  - directories ≤ 16 MB decompressed and ≤ 1 000 000 entries (leaf directories hold ≤ 4096+ entries);
 *  - tile_type png/jpg/webp, min ≤ max zoom ≤ 30.
 * Spec: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md
 *
 * Numbers are JS doubles: tile ids stay exact up to z26 (4^26 < 2^53) — we never go above z24.
 */

export const HEADER_LEN = 127;
export const ROOT_SECTION_MAX = 16384;

export const TILE_TYPE = { png: 2, jpg: 3, webp: 4 } as const;
export type TileFormat = keyof typeof TILE_TYPE;

/** 1 = none, 2 = gzip (PMTiles compression enum). */
export type InternalCompression = 1 | 2;
export type CompressFn = (data: Uint8Array) => Promise<Uint8Array>;

export interface DirEntry {
  tileId: number;
  offset: number;
  length: number;
  /** 0 = pointer to a leaf directory. */
  runLength: number;
}

/** Hilbert tile id (PMTiles v3). Same as `_zxy_to_tileid` / `zxy_to_tile_id` in the backend. */
export function zxyToTileId(z: number, x: number, y: number): number {
  if (z > 26) throw new RangeError("zoom > 26");
  const n = 2 ** z;
  if (x < 0 || y < 0 || x >= n || y >= n) throw new RangeError("tile outside the zoom level");
  const acc = (4 ** z - 1) / 3;
  let d = 0;
  let tx = x;
  let ty = y;
  for (let s = n / 2; s >= 1; s /= 2) {
    const rx = (tx & s) !== 0 ? 1 : 0;
    const ry = (ty & s) !== 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) {
        tx = n - 1 - tx;
        ty = n - 1 - ty;
      }
      const t = tx;
      tx = ty;
      ty = t;
    }
  }
  return acc + d;
}

/** Growable byte buffer with LEB128 varints that are exact for any non-negative double < 2^53. */
export class ByteWriter {
  private buf = new Uint8Array(1024);
  length = 0;

  private ensure(extra: number) {
    if (this.length + extra <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.length + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }

  varint(value: number) {
    if (!(value >= 0) || !Number.isInteger(value)) throw new RangeError(`bad varint ${value}`);
    this.ensure(10);
    let n = value;
    while (n >= 0x80) {
      this.buf[this.length++] = (n % 0x80) | 0x80;
      n = Math.floor(n / 0x80);
    }
    this.buf[this.length++] = n;
  }

  bytes(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/** Uncompressed directory bytes. Entries must be sorted by tile id. */
export function serializeDirectory(entries: readonly DirEntry[]): Uint8Array {
  const w = new ByteWriter();
  w.varint(entries.length);
  let last = 0;
  for (const e of entries) {
    w.varint(e.tileId - last);
    last = e.tileId;
  }
  for (const e of entries) w.varint(e.runLength);
  for (const e of entries) w.varint(e.length);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (i > 0 && e.offset === entries[i - 1].offset + entries[i - 1].length) w.varint(0);
    else w.varint(e.offset + 1);
  }
  return w.bytes();
}

/** gzip via CompressionStream (Chrome 80+, Safari 16.4+, Firefox 113+, Node 18+); null when missing. */
export function gzipCompressor(): CompressFn | null {
  if (typeof CompressionStream === "undefined") return null;
  return async (data: Uint8Array) => {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };
}

/**
 * Root (+ leaf) directories. The root must fit `rootBudget` bytes; otherwise entries are split into
 * leaf directories of 4096, 8192, … entries (same strategy as the Python writer).
 */
export async function buildDirectories(
  entries: readonly DirEntry[],
  rootBudget: number,
  compress: CompressFn | null,
): Promise<{ root: Uint8Array; leaves: Uint8Array }> {
  const enc = async (list: readonly DirEntry[]) => {
    const raw = serializeDirectory(list);
    return compress ? compress(raw) : raw;
  };
  const root = await enc(entries);
  if (root.length <= rootBudget) return { root, leaves: new Uint8Array(0) };
  for (let leafSize = 4096; ; leafSize *= 2) {
    const rootEntries: DirEntry[] = [];
    const parts: Uint8Array[] = [];
    let leafLen = 0;
    for (let i = 0; i < entries.length; i += leafSize) {
      const chunk = entries.slice(i, i + leafSize);
      const ser = await enc(chunk);
      rootEntries.push({ tileId: chunk[0].tileId, offset: leafLen, length: ser.length, runLength: 0 });
      parts.push(ser);
      leafLen += ser.length;
    }
    const r = await enc(rootEntries);
    if (r.length <= rootBudget) {
      const leaves = new Uint8Array(leafLen);
      let o = 0;
      for (const p of parts) {
        leaves.set(p, o);
        o += p.length;
      }
      return { root: r, leaves };
    }
  }
}

export interface HeaderFields {
  rootOffset: number;
  rootLength: number;
  metadataOffset: number;
  metadataLength: number;
  leafOffset: number;
  leafLength: number;
  dataOffset: number;
  dataLength: number;
  addressedTiles: number;
  tileEntries: number;
  tileContents: number;
  clustered: boolean;
  internalCompression: InternalCompression;
  tileType: number;
  minZoom: number;
  maxZoom: number;
  /** [w, s, e, n] degrees */
  bounds: readonly [number, number, number, number];
  centerZoom: number;
  center: readonly [number, number];
}

const e7 = (v: number) => Math.round(v * 1e7);

/** 127-byte header, little endian, layout `<7sB8Q3Q6B4iB2i`. */
export function writeHeader(h: HeaderFields): Uint8Array {
  const out = new Uint8Array(HEADER_LEN);
  const dv = new DataView(out.buffer);
  out.set([0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73], 0); // "PMTiles"
  out[7] = 3;
  const q = [
    h.rootOffset, h.rootLength, h.metadataOffset, h.metadataLength, h.leafOffset, h.leafLength, h.dataOffset, h.dataLength,
    h.addressedTiles, h.tileEntries, h.tileContents,
  ];
  q.forEach((v, i) => dv.setBigUint64(8 + i * 8, BigInt(v), true));
  out[96] = h.clustered ? 1 : 0;
  out[97] = h.internalCompression;
  out[98] = 1; // tile compression: none (images are already compressed)
  out[99] = h.tileType;
  out[100] = h.minZoom;
  out[101] = h.maxZoom;
  dv.setInt32(102, e7(h.bounds[0]), true);
  dv.setInt32(106, e7(h.bounds[1]), true);
  dv.setInt32(110, e7(h.bounds[2]), true);
  dv.setInt32(114, e7(h.bounds[3]), true);
  out[118] = h.centerZoom;
  dv.setInt32(119, e7(h.center[0]), true);
  dv.setInt32(123, e7(h.center[1]), true);
  return out;
}

export interface ArchiveLayout {
  header: Uint8Array;
  root: Uint8Array;
  metadata: Uint8Array;
  leaves: Uint8Array;
  /** Unique contents in the order they must follow the leaves (tile-id order → clustered). */
  contentOrder: number[];
  addressed: number;
  entries: number;
  contents: number;
  size: number;
}

/**
 * Lay out a clustered archive.
 * @param tileIds  tile id of every stored tile (any order, unique)
 * @param contentOf content index of every stored tile (identical tiles share a content)
 * @param contentLength byte length of every content
 */
export async function layoutArchive(opts: {
  tileIds: ArrayLike<number>;
  contentOf: ArrayLike<number>;
  contentLength: ArrayLike<number>;
  tileType: number;
  minZoom: number;
  maxZoom: number;
  bounds: readonly [number, number, number, number];
  metadata: Record<string, unknown>;
  compress: CompressFn | null;
}): Promise<ArchiveLayout> {
  const n = opts.tileIds.length;
  const order = new Float64Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  // sort indices by tile id (Float64Array sort is numeric)
  const idx = Array.from(order).sort((a, b) => opts.tileIds[a] - opts.tileIds[b]);
  const finalOff = new Float64Array(opts.contentLength.length).fill(-1);
  const contentOrder: number[] = [];
  const entries: DirEntry[] = [];
  let cur = 0;
  let prev = -1;
  for (const i of idx) {
    const tid = opts.tileIds[i];
    if (tid === prev) throw new Error(`duplicate tile id ${tid}`);
    prev = tid;
    const ci = opts.contentOf[i];
    const length = opts.contentLength[ci];
    let off = finalOff[ci];
    if (off < 0) {
      off = cur;
      finalOff[ci] = off;
      cur += length;
      contentOrder.push(ci);
    }
    const last = entries.length ? entries[entries.length - 1] : null;
    if (last && last.offset === off && last.tileId + last.runLength === tid) last.runLength += 1;
    else entries.push({ tileId: tid, offset: off, length, runLength: 1 });
  }
  const dataLength = cur;
  const internalCompression: InternalCompression = opts.compress ? 2 : 1;
  const { root, leaves } = await buildDirectories(entries, ROOT_SECTION_MAX - HEADER_LEN, opts.compress);
  const metaRaw = new TextEncoder().encode(JSON.stringify(opts.metadata));
  const metadata = opts.compress ? await opts.compress(metaRaw) : metaRaw;
  const rootOffset = HEADER_LEN;
  const metadataOffset = rootOffset + root.length;
  const leafOffset = metadataOffset + metadata.length;
  const dataOffset = leafOffset + leaves.length;
  const [w, s, e, nn] = opts.bounds;
  const header = writeHeader({
    rootOffset, rootLength: root.length, metadataOffset, metadataLength: metadata.length,
    leafOffset, leafLength: leaves.length, dataOffset, dataLength,
    addressedTiles: n, tileEntries: entries.length, tileContents: contentOrder.length,
    clustered: true, internalCompression, tileType: opts.tileType,
    minZoom: opts.minZoom, maxZoom: opts.maxZoom, bounds: opts.bounds,
    centerZoom: opts.minZoom, center: [(w + e) / 2, (s + nn) / 2],
  });
  return {
    header, root, metadata, leaves, contentOrder,
    addressed: n, entries: entries.length, contents: contentOrder.length, size: dataOffset + dataLength,
  };
}
