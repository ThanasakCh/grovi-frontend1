import { activeSeason, offerMake, picturesJobOpen, readySeasons } from "./pictures";
import type { AreaPictures } from "../types";

const B: [number, number][] = [[98.9, 18.8], [99, 18.8], [99, 18.7], [98.9, 18.7]];
const pics = (over: Partial<AreaPictures> = {}): AreaPictures => ({
  bounds: B,
  seasons: [
    { season: "early", ready: true, url: "https://x/early", date: "2025-02-14" },
    { season: "mid", ready: false, url: null, reason: "cloudy", clear: 0.31 },
    { season: "late", ready: true, url: "https://x/late", date: "2025-11-02" },
  ],
  ...over,
});

describe("area pictures", () => {
  it("lists only seasons with a picture and a place on the map", () => {
    expect(readySeasons(pics()).map((s) => s.season)).toEqual(["early", "late"]);
    expect(readySeasons(pics({ bounds: null }))).toEqual([]);
    expect(readySeasons(null)).toEqual([]);
  });

  it("keeps the wanted season when it has a picture, else falls back to the first", () => {
    expect(activeSeason(pics(), "late")?.season).toBe("late");
    expect(activeSeason(pics(), "mid")?.season).toBe("early");
    expect(activeSeason(pics({ seasons: [] }), "early")).toBeNull();
  });

  it("offers to make pictures for old jobs and after errors, not for cloudy seasons", () => {
    expect(offerMake(null)).toBe(true);
    expect(offerMake(pics())).toBe(false);
    expect(offerMake(pics({ seasons: [{ season: "early", ready: false, url: null, reason: "timeout" }] }))).toBe(true);
    expect(offerMake(pics({ bounds: null, seasons: [] }))).toBe(true);
  });

  it("knows an open pictures job", () => {
    const j = { id: "1", type: "area" as const, error: null, attempts: 0, created_at: "", finished_at: null };
    expect(picturesJobOpen({ ...j, status: "queued" })).toBe(true);
    expect(picturesJobOpen({ ...j, status: "running" })).toBe(true);
    expect(picturesJobOpen({ ...j, status: "failed" })).toBe(false);
    expect(picturesJobOpen(null)).toBe(false);
  });
});
