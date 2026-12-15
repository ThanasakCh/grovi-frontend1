import { parseSurfaceUrl, surfaceCompatible, surfaceDemSpec, surfaceTilesUrl, surfaceWithFallback, type TileAnswer } from "./demFallback";
import type { Terrain } from "../types";

const terrain = (over: Partial<Terrain> = {}): Terrain => ({
  id: "tpl-base", name: "base", dem_encoding: "mapbox", tile_size: 512, tile_format: "webp", minzoom: 5, maxzoom: 17,
  bounds: [98, 17, 100, 21], attribution: "GEM-15", size_bytes: 1, created_at: "", ...over,
});

const SURF = "dem-tpl-surface";
const BASE = "dem-tpl-base";
const tileUrl = (z: number, x: number, y: number) => surfaceTilesUrl(SURF, BASE).replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));

/** A pmtiles:// reader over two fake archives: key → (z/x/y → bytes); "throw" makes the archive fail. */
function reader(archives: Record<string, Record<string, number> | "throw">) {
  const calls: string[] = [];
  const read = async (url: string, ac: AbortController): Promise<TileAnswer> => {
    calls.push(url);
    if (ac.signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    const m = /^pmtiles:\/\/([^/]+)\/(\d+\/\d+\/\d+)$/.exec(url)!;
    const archive = archives[m[1]];
    if (archive === "throw") throw new Error("Bad response code: 403");
    const v = archive?.[m[2]];
    return { data: v === undefined ? null : new Uint8Array([v]) };
  };
  return { read, calls };
}

describe("surface tile URL", () => {
  test("round trip", () => {
    expect(surfaceTilesUrl(SURF, BASE)).toBe("grovi-dsm://dem-tpl-surface/dem-tpl-base/{z}/{x}/{y}");
    expect(parseSurfaceUrl(tileUrl(15, 25789, 14980))).toEqual({ surface: SURF, base: BASE, z: 15, x: 25789, y: 14980 });
  });
  test("anything else is refused", () => {
    expect(parseSurfaceUrl("pmtiles://dem-tpl-base/1/2/3")).toBeNull();
    expect(parseSurfaceUrl("grovi-dsm://a/b/1/2")).toBeNull();
    expect(parseSurfaceUrl("grovi-dsm://a/b/c/1/2/3")).toBeNull();
  });
});

describe("surfaceWithFallback", () => {
  test("a tile the surface has comes from the surface (terrain not read)", async () => {
    const { read, calls } = reader({ [SURF]: { "15/1/2": 7 }, [BASE]: { "15/1/2": 1 } });
    const r = await surfaceWithFallback(read, jest.fn())({ url: tileUrl(15, 1, 2) }, new AbortController());
    expect(Array.from(r.data as Uint8Array)).toEqual([7]);
    expect(calls).toEqual([`pmtiles://${SURF}/15/1/2`]);
  });

  test("a tile outside the DSM strip comes from the terrain at the same z/x/y", async () => {
    const { read, calls } = reader({ [SURF]: { "15/1/2": 7 }, [BASE]: { "15/9/9": 1 } });
    const onErr = jest.fn();
    const r = await surfaceWithFallback(read, onErr)({ url: tileUrl(15, 9, 9) }, new AbortController());
    expect(Array.from(r.data as Uint8Array)).toEqual([1]);
    expect(calls).toEqual([`pmtiles://${SURF}/15/9/9`, `pmtiles://${BASE}/15/9/9`]);
    expect(onErr).not.toHaveBeenCalled(); // a missing tile is not an error
  });

  test("missing from both archives: a 404 (MapLibre then uses the parent tile), never {data: null}", async () => {
    const { read } = reader({ [SURF]: {}, [BASE]: {} });
    await expect(surfaceWithFallback(read, jest.fn())({ url: tileUrl(18, 1, 1) }, new AbortController()))
      .rejects.toMatchObject({ status: 404 });
  });

  test("an unreadable surface falls back to the terrain and is reported", async () => {
    const { read } = reader({ [SURF]: "throw", [BASE]: { "14/3/4": 2 } });
    const onErr = jest.fn();
    const r = await surfaceWithFallback(read, onErr)({ url: tileUrl(14, 3, 4) }, new AbortController());
    expect(Array.from(r.data as Uint8Array)).toEqual([2]);
    expect(onErr).toHaveBeenCalledTimes(1);
    expect(onErr.mock.calls[0][0]).toBe(SURF);
  });

  test("a terrain error is passed on (the map's own error handling decides)", async () => {
    const { read } = reader({ [SURF]: {}, [BASE]: "throw" });
    await expect(surfaceWithFallback(read, jest.fn())({ url: tileUrl(14, 3, 4) }, new AbortController())).rejects.toThrow("403");
  });

  test("an aborted request is not turned into a fallback or an error report", async () => {
    const { read, calls } = reader({ [SURF]: { "14/3/4": 7 }, [BASE]: { "14/3/4": 2 } });
    const ac = new AbortController();
    ac.abort();
    const onErr = jest.fn();
    await expect(surfaceWithFallback(read, onErr)({ url: tileUrl(14, 3, 4) }, ac)).rejects.toMatchObject({ name: "AbortError" });
    expect(onErr).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  test("a malformed URL is an error", async () => {
    const { read } = reader({});
    await expect(surfaceWithFallback(read, jest.fn())({ url: "grovi-dsm://x" }, new AbortController())).rejects.toThrow("Invalid");
  });
});

describe("surfaceCompatible", () => {
  test("same encoding and tile size only", () => {
    expect(surfaceCompatible(terrain(), terrain({ id: "s" }))).toBe(true);
    expect(surfaceCompatible(terrain(), terrain({ dem_encoding: "terrarium" }))).toBe(false);
    expect(surfaceCompatible(terrain(), terrain({ tile_size: 256 }))).toBe(false);
    expect(surfaceCompatible(null, terrain())).toBe(false);
    expect(surfaceCompatible(terrain(), undefined)).toBe(false);
  });
});

describe("surfaceDemSpec", () => {
  test("decoding and area from the terrain, zooms covering both, both credits escaped", () => {
    const spec = surfaceDemSpec(terrain(), terrain({ minzoom: 12, maxzoom: 18, bounds: [98.9, 18.8, 99, 18.9], attribution: "DSM <b>x</b>" }), "grovi-dsm://a/b/{z}/{x}/{y}");
    expect(spec).toEqual({
      type: "raster-dem", tiles: ["grovi-dsm://a/b/{z}/{x}/{y}"], encoding: "mapbox", tileSize: 512,
      minzoom: 5, maxzoom: 18, bounds: [98, 17, 100, 21], attribution: "DSM &lt;b&gt;x&lt;/b&gt; · GEM-15",
    });
  });
  test("one credit when both say the same; none when neither has one", () => {
    expect(surfaceDemSpec(terrain(), terrain(), "u").attribution).toBe("GEM-15");
    expect("attribution" in surfaceDemSpec(terrain({ attribution: "" }), terrain({ attribution: "" }), "u")).toBe(false);
  });
});
