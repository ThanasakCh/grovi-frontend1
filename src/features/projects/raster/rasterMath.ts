/**
 * Pure helpers for the in-browser GeoTIFF → PMTiles converter (no DOM, no geotiff/proj4 imports):
 * Web-Mercator tile math, zoom choice, GeoTIFF CRS → proj4 definitions, 2×2 downsampling,
 * DSM colour ramp + hillshade, content hashing. Mirrors grovi-backend/services/raster_tiler.py.
 */

export const TILE = 256;
export const EARTH_R = 6378137;
export const ORIGIN = 20037508.342789244; // half of the Web-Mercator world width (m)
export const WORLD = 2 * ORIGIN;
export const MAX_LAT = 85.0511287798066;
export const AUTO_MAX_ZOOM_CAP = 22;
export const BLOCK_LEVELS = 3; // a block = 8×8 tiles at max zoom (2048 px)
export const MAX_TILES_DEFAULT = 400_000;

export type Bounds = [number, number, number, number]; // [minx, miny, maxx, maxy]

export class RasterError extends Error {
  /** Thai / English message (same convention as the backend `_err`). */
  constructor(th: string, en: string, readonly code = "raster") {
    super(`${th} / ${en}`);
    this.name = "RasterError";
  }
}

// ------------------------------------------------------------------ Web Mercator

const D2R = Math.PI / 180;

export function lonLatToMerc(lon: number, lat: number): [number, number] {
  const la = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  return [EARTH_R * lon * D2R, EARTH_R * Math.log(Math.tan(Math.PI / 4 + (la * D2R) / 2))];
}

export function mercToLonLat(x: number, y: number): [number, number] {
  return [x / EARTH_R / D2R, (2 * Math.atan(Math.exp(y / EARTH_R)) - Math.PI / 2) / D2R];
}

/** Inclusive tile range [x0, y0, x1, y1] of a Web-Mercator bbox at zoom z (as `_tile_range`). */
export function tileRange(b: Bounds, z: number): [number, number, number, number] {
  const n = 2 ** z;
  const ts = WORLD / n;
  const eps = ts * 1e-9;
  const clamp = (v: number) => Math.max(0, Math.min(n - 1, v));
  const x0 = clamp(Math.floor((b[0] + ORIGIN) / ts + 1e-9));
  const y0 = clamp(Math.floor((ORIGIN - b[3]) / ts + 1e-9));
  const x1 = Math.max(x0, clamp(Math.ceil((b[2] + ORIGIN - eps) / ts) - 1));
  const y1 = Math.max(y0, clamp(Math.ceil((ORIGIN - b[1] - eps) / ts) - 1));
  return [x0, y0, x1, y1];
}

/** (minZoom, maxZoom) from the native resolution (Mercator m/px) and the extent (as `_auto_zoom_range`). */
export function autoZoomRange(mercRes: number, boundsM: Bounds): [number, number] {
  let zmax = Math.ceil(Math.log2(WORLD / (TILE * mercRes * 1.001)));
  zmax = Math.max(0, Math.min(AUTO_MAX_ZOOM_CAP, zmax));
  const extent = Math.max(boundsM[2] - boundsM[0], boundsM[3] - boundsM[1], 1e-6);
  let zmin = Math.floor(Math.log2(WORLD / extent));
  zmin = Math.max(0, Math.min(zmax, zmin));
  return [zmin, zmax];
}

/**
 * Lower `zmax` until the estimated number of stored tiles fits `maxTiles`.
 * `dataAreaM2` = area with data in Mercator m²; every zoom adds ~1/4 of the next (×4/3) plus edges.
 */
export function capZoomForTiles(zmin: number, zmax: number, dataAreaM2: number, maxTiles: number): number {
  let z = zmax;
  while (z > zmin && estimateTiles(z, dataAreaM2) > maxTiles) z -= 1;
  return z;
}

export function estimateTiles(zmax: number, dataAreaM2: number): number {
  const ts = WORLD / 2 ** zmax;
  const side = Math.sqrt(Math.max(dataAreaM2, ts * ts));
  // tiles covering the area at zmax, with a one-tile rim (corridors are thin), then the pyramid
  const atMax = dataAreaM2 / (ts * ts) + 2 * (side / ts) + 1;
  return Math.ceil(atMax * 1.34);
}

export const tileLat = (z: number, y: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / D2R;

// ------------------------------------------------------------------ affine geotransform

/** x = a·col + b·row + c ; y = d·col + e·row + f (pixel corner convention, like GDAL / rasterio). */
export interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export function invertAffine(t: Affine): Affine {
  const det = t.a * t.e - t.b * t.d;
  if (!det || !Number.isFinite(det)) {
    throw new RasterError("ไฟล์ไม่มีข้อมูลอ้างอิงพิกัดที่ถูกต้อง (geotransform)", "Raster has an invalid geotransform", "georef");
  }
  const a = t.e / det;
  const b = -t.b / det;
  const d = -t.d / det;
  const e = t.a / det;
  return { a, b, c: -(a * t.c + b * t.f), d, e, f: -(d * t.c + e * t.f) };
}

export const applyAffine = (t: Affine, x: number, y: number): [number, number] => [t.a * x + t.b * y + t.c, t.d * x + t.e * y + t.f];

/**
 * Geotransform from GeoTIFF tags. PixelIsPoint rasters are shifted by half a pixel, as GDAL does.
 */
export function geotransformFromTags(tags: {
  modelTransformation?: ArrayLike<number> | null;
  modelTiepoint?: ArrayLike<number> | null;
  modelPixelScale?: ArrayLike<number> | null;
  pixelIsPoint?: boolean;
}): Affine {
  let t: Affine;
  const m = tags.modelTransformation;
  if (m && m.length >= 16) {
    t = { a: m[0], b: m[1], c: m[3], d: m[4], e: m[5], f: m[7] };
  } else if (tags.modelTiepoint && tags.modelTiepoint.length >= 6 && tags.modelPixelScale && tags.modelPixelScale.length >= 2) {
    const tp = tags.modelTiepoint;
    const sc = tags.modelPixelScale;
    if (tp.length > 6) {
      throw new RasterError(
        "ไฟล์อ้างอิงพิกัดด้วยจุด GCP เท่านั้น ยังไม่รองรับ — ใช้ gdalwarp/QGIS แปลงเป็น GeoTIFF ก่อน",
        "GCP-only georeferencing is not supported — warp it to a regular GeoTIFF first (gdalwarp / QGIS)",
        "georef",
      );
    }
    t = { a: sc[0], b: 0, c: tp[3] - tp[0] * sc[0], d: 0, e: -sc[1], f: tp[4] + tp[1] * sc[1] };
  } else if (tags.modelTiepoint && tags.modelTiepoint.length > 6) {
    throw new RasterError(
      "ไฟล์อ้างอิงพิกัดด้วยจุด GCP เท่านั้น ยังไม่รองรับ — ใช้ gdalwarp/QGIS แปลงเป็น GeoTIFF ก่อน",
      "GCP-only georeferencing is not supported — warp it to a regular GeoTIFF first (gdalwarp / QGIS)",
      "georef",
    );
  } else {
    throw new RasterError("ไฟล์ไม่มีข้อมูลอ้างอิงพิกัด (georeference/geotransform)", "Raster is not georeferenced (no geotransform)", "georef");
  }
  if (tags.pixelIsPoint) {
    // GDAL: the tiepoint refers to the pixel centre → move the origin half a pixel up-left
    t = { ...t, c: t.c - 0.5 * t.a - 0.5 * t.b, f: t.f - 0.5 * t.d - 0.5 * t.e };
  }
  invertAffine(t); // validates
  return t;
}

// ------------------------------------------------------------------ CRS

export interface CrsDef {
  /** EPSG code (or 0 for a user-defined CRS built from GeoKeys) */
  epsg: number;
  label: string;
  /** proj4 definition string; "" for EPSG:3857 (handled with the closed-form Mercator) */
  proj4: string;
  geographic: boolean;
  /** source CRS is EPSG:3857 (no proj4 needed) */
  webMercator?: boolean;
}

const WGS84_LL = "+proj=longlat +datum=WGS84 +no_defs";
/** Everest 1830 (1937 Adjustment) = PROJ `evrst30`. */
const EVEREST_1830 = "+a=6377276.345 +rf=300.8017";
/**
 * Indian 1975 → WGS 84. PROJ's default for EPSG:24047/24048/4240 in Thailand is EPSG:1812
 * "Indian 1975 to WGS 84 (4)" (position vector, accuracy 3 m):
 *   tx=293 ty=836 tz=318 m, rx=0.5 ry=1.6 rz=-2.8 arc-sec, s=2.1 ppm.
 * Checked with pyproj 3.6.1 / PROJ (TransformerGroup at Chiang Mai) and with rasterio/GDAL 3.6.4, i.e.
 * the backend's raster_tiler.py and QGIS place the raster with exactly these parameters, so the browser
 * output lines up with them (verified to < 0.01 m).
 * NOTE: the 3-parameter sets used by many Thai agencies — RTSD 204.4798,837.8940,294.7765 and
 * EPSG:1304 "Indian 1975 to WGS 84 (2)" 210,814,289 — differ from EPSG:1812 by ~190 m around Chiang Mai.
 * If imagery was exported with one of those, switch this constant (one place).
 */
export const INDIAN_1975_TOWGS84 = "+towgs84=293,836,318,0.5,1.6,-2.8,2.1";
/** Indian 1954 → WGS 84: EPSG:1153 "Indian 1954 to WGS 84 (1)" (DMA, Thailand), PROJ's only/default choice. */
export const INDIAN_1954_TOWGS84 = "+towgs84=217,823,299,0,0,0,0";

const utm = (zone: number, south: boolean, datum: string) =>
  `+proj=utm +zone=${zone}${south ? " +south" : ""} ${datum} +units=m +no_defs`;

/** proj4 definition for an EPSG code we support, or null. */
export function crsForEpsg(code: number): CrsDef | null {
  if (code === 4326) return { epsg: 4326, label: "EPSG:4326 (WGS 84)", proj4: WGS84_LL, geographic: true };
  if (code === 3857 || code === 900913 || code === 3785 || code === 102100) {
    return { epsg: 3857, label: "EPSG:3857 (Web Mercator)", proj4: "", geographic: false, webMercator: true };
  }
  if (code > 32600 && code <= 32660) return { epsg: code, label: `EPSG:${code} (WGS 84 / UTM ${code - 32600}N)`, proj4: utm(code - 32600, false, "+datum=WGS84"), geographic: false };
  if (code > 32700 && code <= 32760) return { epsg: code, label: `EPSG:${code} (WGS 84 / UTM ${code - 32700}S)`, proj4: utm(code - 32700, true, "+datum=WGS84"), geographic: false };
  if (code === 24047 || code === 24048) {
    return { epsg: code, label: `EPSG:${code} (Indian 1975 / UTM ${code - 24000}N)`, proj4: utm(code - 24000, false, `${EVEREST_1830} ${INDIAN_1975_TOWGS84}`), geographic: false };
  }
  if (code === 23947 || code === 23948) {
    return { epsg: code, label: `EPSG:${code} (Indian 1954 / UTM ${code - 23900}N)`, proj4: utm(code - 23900, false, `${EVEREST_1830} ${INDIAN_1954_TOWGS84}`), geographic: false };
  }
  if (code === 4240) return { epsg: 4240, label: "EPSG:4240 (Indian 1975)", proj4: `+proj=longlat ${EVEREST_1830} ${INDIAN_1975_TOWGS84} +no_defs`, geographic: true };
  if (code === 4239) return { epsg: 4239, label: "EPSG:4239 (Indian 1954)", proj4: `+proj=longlat ${EVEREST_1830} ${INDIAN_1954_TOWGS84} +no_defs`, geographic: true };
  return null;
}

const USER_DEFINED = 32767;

/** CRS from parsed GeoKeys (geotiff.js `image.getGeoKeys()`). Throws a RasterError when unsupported. */
export function crsFromGeoKeys(keys: Record<string, unknown> | null | undefined): CrsDef {
  const num = (k: string) => {
    const v = keys?.[k];
    return typeof v === "number" ? v : null;
  };
  const unsupported = (what: string) =>
    new RasterError(
      `ระบบพิกัดของไฟล์ (${what}) ยังไม่รองรับในการแปลงบนเบราว์เซอร์ — รองรับ EPSG:4326, 3857, WGS 84 UTM (326xx/327xx), Indian 1975/1954 UTM 47N/48N · ให้ export เป็น EPSG:32647 หรือแปลงด้วยสคริปต์ scripts/raster_to_pmtiles.py`,
      `The file's coordinate system (${what}) is not supported by the in-browser converter — supported: EPSG:4326, 3857, WGS 84 UTM (326xx/327xx), Indian 1975/1954 UTM 47N/48N. Re-export as EPSG:32647 or convert with scripts/raster_to_pmtiles.py`,
      "crs",
    );
  if (!keys) {
    throw new RasterError(
      "ไฟล์ไม่มีระบบพิกัด (CRS) — กรุณา export เป็น GeoTIFF ที่มีพิกัด เช่น EPSG:32647",
      "Raster has no coordinate reference system (CRS) — export a georeferenced GeoTIFF, e.g. EPSG:32647",
      "crs",
    );
  }
  const model = num("GTModelTypeGeoKey");
  const pcs = num("ProjectedCSTypeGeoKey");
  const gcs = num("GeographicTypeGeoKey");
  if (model === 3) throw unsupported("geocentric");
  if (pcs && pcs !== USER_DEFINED) {
    const def = crsForEpsg(pcs);
    if (!def) throw unsupported(`EPSG:${pcs}`);
    const lin = num("ProjLinearUnitsGeoKey");
    if (lin && lin !== 9001 && !def.webMercator) throw unsupported(`EPSG:${pcs}, linear unit ${lin}`);
    return def;
  }
  if (pcs === USER_DEFINED || model === 1) {
    // user-defined projected CRS: accept UTM by ProjectionGeoKey (16000+zone N / 16100+zone S) on a known datum
    const proj = num("ProjectionGeoKey");
    const zoneN = proj && proj > 16000 && proj <= 16060 ? proj - 16000 : null;
    const zoneS = proj && proj > 16100 && proj <= 16160 ? proj - 16100 : null;
    const zone = zoneN ?? zoneS;
    const lin = num("ProjLinearUnitsGeoKey");
    if (zone && (!lin || lin === 9001)) {
      const south = zoneS !== null;
      const datum = gcs === 4326 || num("GeogGeodeticDatumGeoKey") === 6326 ? "+datum=WGS84"
        : gcs === 4240 || num("GeogGeodeticDatumGeoKey") === 6240 ? `${EVEREST_1830} ${INDIAN_1975_TOWGS84}`
        : gcs === 4239 || num("GeogGeodeticDatumGeoKey") === 6239 ? `${EVEREST_1830} ${INDIAN_1954_TOWGS84}`
        : null;
      if (datum) return { epsg: 0, label: `UTM ${zone}${south ? "S" : "N"} (${gcs ?? "user-defined"})`, proj4: utm(zone, south, datum), geographic: false };
    }
    throw unsupported(pcs === USER_DEFINED ? "user-defined projected CRS" : "projected CRS without EPSG code");
  }
  if (gcs && gcs !== USER_DEFINED) {
    const def = crsForEpsg(gcs);
    if (!def) throw unsupported(`EPSG:${gcs}`);
    const ang = num("GeogAngularUnitsGeoKey");
    if (ang && ang !== 9102) throw unsupported(`EPSG:${gcs}, angular unit ${ang}`);
    return def;
  }
  if (model === 2 && (gcs === USER_DEFINED || num("GeogGeodeticDatumGeoKey") === 6326)) {
    if (num("GeogGeodeticDatumGeoKey") === 6326) return crsForEpsg(4326)!;
  }
  throw unsupported(gcs === USER_DEFINED ? "user-defined geographic CRS" : "unknown");
}

// ------------------------------------------------------------------ RGBA tiles

/**
 * 2×2 downsample of an RGBA image (w×h, even): alpha-weighted (premultiplied) box filter like
 * Pillow's `convert("RGBa").reduce(2)`, or nearest (top-left) for categorical data.
 */
export function down2(src: Uint8ClampedArray, w: number, h: number, nearest: boolean, out?: Uint8ClampedArray, outStride?: number, outOffset = 0): Uint8ClampedArray {
  const w2 = w >> 1;
  const h2 = h >> 1;
  const stride = outStride ?? w2;
  const dst = out ?? new Uint8ClampedArray(w2 * h2 * 4);
  const row = w * 4;
  for (let y = 0; y < h2; y++) {
    let s = 2 * y * row;
    let d = (outOffset + y * stride) * 4;
    for (let x = 0; x < w2; x++, s += 8, d += 4) {
      if (nearest) {
        dst[d] = src[s];
        dst[d + 1] = src[s + 1];
        dst[d + 2] = src[s + 2];
        dst[d + 3] = src[s + 3];
        continue;
      }
      const s2 = s + row;
      const a0 = src[s + 3];
      const a1 = src[s + 7];
      const a2 = src[s2 + 3];
      const a3 = src[s2 + 7];
      const sa = a0 + a1 + a2 + a3;
      if (sa === 1020) {
        dst[d] = (src[s] + src[s + 4] + src[s2] + src[s2 + 4] + 2) >> 2;
        dst[d + 1] = (src[s + 1] + src[s + 5] + src[s2 + 1] + src[s2 + 5] + 2) >> 2;
        dst[d + 2] = (src[s + 2] + src[s + 6] + src[s2 + 2] + src[s2 + 6] + 2) >> 2;
        dst[d + 3] = 255;
      } else if (sa === 0) {
        dst[d] = dst[d + 1] = dst[d + 2] = dst[d + 3] = 0;
      } else {
        const half = sa >> 1;
        dst[d] = (src[s] * a0 + src[s + 4] * a1 + src[s2] * a2 + src[s2 + 4] * a3 + half) / sa;
        dst[d + 1] = (src[s + 1] * a0 + src[s + 5] * a1 + src[s2 + 1] * a2 + src[s2 + 5] * a3 + half) / sa;
        dst[d + 2] = (src[s + 2] * a0 + src[s + 6] * a1 + src[s2 + 2] * a2 + src[s2 + 6] * a3 + half) / sa;
        dst[d + 3] = (sa + 2) >> 2;
      }
    }
  }
  return dst;
}

/** Copy the 256×256 tile (tx, ty) out of a square RGBA image of side `size`. */
export function cropTile(src: Uint8ClampedArray, size: number, tx: number, ty: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(TILE * TILE * 4);
  const row = size * 4;
  for (let y = 0; y < TILE; y++) {
    const s = (ty * TILE + y) * row + tx * TILE * 4;
    out.set(src.subarray(s, s + TILE * 4), y * TILE * 4);
  }
  return out;
}

/** 0 = fully transparent, 1 = partly, 2 = fully opaque. Considers the tile (tx,ty) of a square image. */
export function alphaState(src: Uint8ClampedArray, size: number, tx: number, ty: number): 0 | 1 | 2 {
  let any = false;
  let all = true;
  const row = size * 4;
  for (let y = 0; y < TILE; y++) {
    let s = (ty * TILE + y) * row + tx * TILE * 4 + 3;
    for (let x = 0; x < TILE; x++, s += 4) {
      if (src[s]) any = true;
      else all = false;
    }
  }
  return !any ? 0 : all ? 2 : 1;
}

/**
 * JPEG has no alpha: composite partly/fully transparent pixels onto white in place (as the backend's
 * `_encode(..., "jpg")`). Fully opaque pixels are left untouched.
 */
export function flattenOnWhite(rgba: Uint8ClampedArray): void {
  for (let i = 3; i < rgba.length; i += 4) {
    const a = rgba[i];
    if (a === 255) continue;
    const k = 255 - a;
    rgba[i - 3] = (rgba[i - 3] * a + 255 * k) / 255;
    rgba[i - 2] = (rgba[i - 2] * a + 255 * k) / 255;
    rgba[i - 1] = (rgba[i - 1] * a + 255 * k) / 255;
    rgba[i] = 255;
  }
}

// ------------------------------------------------------------------ DSM rendering

const RAMP_STOPS = [0.0, 0.15, 0.35, 0.55, 0.75, 0.9, 1.0];
const RAMP_COLORS = [
  [38, 115, 77], // deep green (low)
  [98, 168, 84],
  [196, 214, 120],
  [240, 214, 140],
  [205, 140, 80],
  [150, 95, 70],
  [245, 242, 238], // near white (high)
];

let shadedLut: Uint8Array | null = null;

/** (elevation level << 8 | hillshade level) → RGB, same table as `_SHADED_LUT`. */
export function getShadedLut(): Uint8Array {
  if (shadedLut) return shadedLut;
  const ramp = new Float64Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < RAMP_STOPS.length - 2 && t > RAMP_STOPS[k + 1]) k++;
    const f = (t - RAMP_STOPS[k]) / (RAMP_STOPS[k + 1] - RAMP_STOPS[k]);
    for (let c = 0; c < 3; c++) ramp[i * 3 + c] = RAMP_COLORS[k][c] + (RAMP_COLORS[k + 1][c] - RAMP_COLORS[k][c]) * f;
  }
  const lut = new Uint8Array(65536 * 3);
  for (let e = 0; e < 256; e++) {
    for (let s = 0; s < 256; s++) {
      const factor = Math.min(1.2, Math.max(0, 0.35 + (0.65 / 0.70710678) * (s / 255)));
      for (let c = 0; c < 3; c++) {
        // numpy rounds half to even; the difference (≤ 1 level on exact .5) is irrelevant here
        lut[((e << 8) | s) * 3 + c] = Math.min(255, Math.max(0, Math.round(ramp[e * 3 + c] * factor)));
      }
    }
  }
  shadedLut = lut;
  return lut;
}

/**
 * DSM block → RGBA. `z` is (size+2)² (1-px pad), `valid` marks pixels with data (same layout).
 * Hillshade: light azimuth 315° / altitude 45°, as `_render_block`.
 */
export function renderElevation(
  z: Float32Array, valid: Uint8Array, size: number, lo: number, hi: number, groundPx: number, out: Uint8ClampedArray,
): void {
  const lut = getShadedLut();
  const W = size + 2;
  // fill invalid pixels with the mean of the valid ones so slopes at the edge stay sane
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < z.length; i++) if (valid[i]) {
    sum += z[i];
    cnt++;
  }
  const fill = cnt ? sum / cnt : lo;
  for (let i = 0; i < z.length; i++) if (!valid[i]) z[i] = fill;
  const k = 1 / (2 * Math.max(groundPx, 1e-6));
  const scale = 255 / (hi - lo);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y + 1) * W + (x + 1);
      const o = (y * size + x) * 4;
      if (!valid[i]) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
        continue;
      }
      const gx = (z[i + 1] - z[i - 1]) * k;
      const gn = (z[i - W] - z[i + W]) * k;
      let shade = ((gx - gn) * 0.5 + 0.70710678) / Math.sqrt(gx * gx + gn * gn + 1);
      shade = Math.min(255, Math.max(0, shade * 255));
      let t = (z[i] - lo) * scale;
      t = Math.min(255, Math.max(0, t));
      const li = (((t | 0) << 8) | (shade | 0)) * 3;
      out[o] = lut[li];
      out[o + 1] = lut[li + 1];
      out[o + 2] = lut[li + 2];
      out[o + 3] = 255;
    }
  }
}

// ------------------------------------------------------------------ stats

/** Percentile (0–100) of a numeric sample (sorted copy, linear interpolation like numpy). */
export function percentile(sorted: Float64Array, p: number): number {
  if (!sorted.length) return NaN;
  const pos = ((sorted.length - 1) * p) / 100;
  const i = Math.floor(pos);
  const f = pos - i;
  return i + 1 < sorted.length ? sorted[i] + (sorted[i + 1] - sorted[i]) * f : sorted[i];
}

/** p2–p98 stretch range with the same fallbacks as the backend. */
export function stretchRange(values: Float64Array): [number, number] {
  if (!values.length) return [0, 1];
  const sorted = values.slice().sort();
  let lo = percentile(sorted, 2);
  let hi = percentile(sorted, 98);
  if (!(hi > lo)) {
    lo = sorted[0];
    hi = sorted[sorted.length - 1];
    if (!(hi > lo)) hi = lo + 1;
  }
  return [lo, hi];
}

// ------------------------------------------------------------------ hashing

/** 2×32-bit FNV-1a + length: content key for de-duplicating identical encoded tiles. */
export function contentKey(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 = Math.imul(h1 ^ b, 0x01000193);
    h2 = Math.imul(h2 ^ b ^ (i & 0xff), 0x5bd1e995);
  }
  return `${bytes.length.toString(36)}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}
