import { readFileSync, statSync } from "node:fs";
import { damp, Look, Sharpness, turnTo } from "./motion";
import { cadence, weights } from "./character";
import { typing } from "./stage";
import { FRONT_M, inFrontOf, Sitting } from "./sitting";
import { CHARACTER, distanceTo, joined, OLD_PLACE, type Part, PICTURE, PLACES, TOUR } from "./stretches";
import { isTour, linkAhead, linksOf, roomsOf, type TourData } from "./tour";
import { roomBehind, RUN_SPEED, stepTo, surfaceOf, WALK_SPEED, type Seat, type WalkData } from "./walkGrid";

jest.mock("three", () => ({}));

const grid = (nx: number, z = 0): WalkData => ({ cell: 0.5, x0: 0, y0: 0, nx, ny: nx, eyeHeight: 1.6, maxStep: 0.25, start: { pos: [1, 1, 0], look: 0 }, seats: [], z: Array(nx * nx).fill(z) });

describe("look input", () => {
  it("arrives at the same place whatever the frame rate, without passing the target", () => {
    let a: [number, number] = [0, 0];
    let b: [number, number] = [0, 0];
    for (let i = 0; i < 10; i++) a = damp(a[0], a[1], 1, 0.1, 0.02);
    for (let i = 0; i < 2; i++) b = damp(b[0], b[1], 1, 0.1, 0.1);
    expect(a[0]).toBeCloseTo(b[0], 6);
    expect(a[0]).toBeGreaterThan(0.85);
    expect(a[0]).toBeLessThanOrEqual(1);
  });
  it("glides on after a quick release, and not after a pause", () => {
    const run = (wait: number) => {
      const l = new Look();
      for (let t = 0; t <= 60; t += 10) l.drag(0.02, 0, t);
      l.release(60 + wait);
      for (let i = 0; i < 200; i++) l.step(0.016);
      expect(l.moving).toBe(false);
      return l.yaw;
    };
    expect(run(0)).toBeGreaterThan(0.2);
    expect(run(400)).toBeCloseTo(0.14, 3);
  });
  it("never looks past the limits and aims the short way round", () => {
    const l = new Look();
    l.drag(0, 9, 0);
    for (let i = 0; i < 100; i++) l.step(0.016);
    expect(l.pitch).toBeCloseTo(1.1);
    l.set(3, 0);
    l.aim(-3);
    for (let i = 0; i < 100; i++) l.step(0.016);
    expect(l.yaw).toBeCloseTo(2 * Math.PI - 3);
    expect(turnTo(3, -3)).toBeCloseTo(0.2832, 3);
  });
});

describe("keys", () => {
  const at = (inside: string, code: string) => typing({ code, target: { closest: (q: string) => (q.split(", ").includes(inside) ? {} : null) } } as unknown as KeyboardEvent);
  it("walk right after a tab was chosen; lists and text fields keep theirs", () => {
    expect(at("[role=tablist]", "KeyW")).toBe(false);
    expect(at("[role=tablist]", "ArrowRight")).toBe(true);
    expect(at("select", "KeyW")).toBe(true);
    expect(at("", "ArrowUp")).toBe(false);
  });
});

describe("sharpness while moving", () => {
  // A device whose frame time follows the number of pixels.
  const settle = (cost: number) => {
    const s = new Sharpness(0.6, 0.4, 1);
    for (let i = 0; i < 4000; i++) s.sample(Math.max(6.9, cost * s.ratio ** 2));
    return s;
  };
  it("settles near 50 frames a second and stays between its limits", () => {
    const s = settle(45);
    expect(45 * s.ratio ** 2).toBeLessThanOrEqual(20.5);
    expect(s.ratio).toBeGreaterThan(0.55);
    expect(settle(900).ratio).toBe(0.4);
    expect(settle(5).ratio).toBe(1);
  });
});

describe("walking body", () => {
  it("blends idle, walk and run without gaps", () => {
    for (const v of [0, 0.4, WALK_SPEED, 2.4, RUN_SPEED]) expect(Object.values(weights(v)).reduce((a, b) => a + b)).toBeCloseTo(1);
    expect(weights(0).idle).toBe(1);
    expect(weights(WALK_SPEED).walk).toBe(1);
    expect(weights(RUN_SPEED).run).toBe(1);
  });
  it("plays the clips at speed over clip speed, so the feet do not slide", () => {
    expect(cadence(1.4)).toBeCloseTo(1 / 1.0686, 3); // walk clip as recorded: 1.07 s a cycle at 1.4 m/s
    expect(cadence(RUN_SPEED) * 2.357).toBeCloseTo(RUN_SPEED);
    expect(cadence(0)).toBe(0);
  });
  it("keeps the camera on open ground behind the person", () => {
    const s = surfaceOf(grid(20));
    expect(roomBehind(s, 5, 5, 0, 2.6, 1)).toBe(2.6);
    expect(roomBehind(s, 2, 5, 0, 2.6, 1)).toBe(2);
    expect(roomBehind(s, 0.5, 5, 0, 2.6, 1)).toBe(1);
  });
});

describe("sitting", () => {
  const seat: Seat = { id: "s", pos: [2, 0, 0.45], eye: 0.78, look: Math.PI };
  const run = (s: Sitting, sec: number) => {
    let at = s.step(0);
    let before = s.part;
    for (let i = 0; i < sec * 50; i++) {
      at = s.step(0.02) ?? at;
      expect(Math.abs(s.part - before)).toBeLessThan(0.05); // no jumps
      before = s.part;
    }
    return at;
  };
  it("walks to the front of the seat, sits, and leaves people standing there", () => {
    const s = new Sitting();
    s.start(seat, 0, 0, 0);
    const at = run(s, 1);
    expect(at?.x).toBeCloseTo(2 - FRONT_M);
    expect(Math.cos(at?.face ?? 0)).toBeCloseTo(-1);
    s.rise(); // too early: nothing happens
    expect(s.pose).toBe("down");
    run(s, 3);
    expect([s.pose, s.part]).toEqual(["sit", 1]);
    s.rise();
    run(s, 2.6);
    expect([s.pose, s.part, s.seat]).toEqual(["free", 0, null]);
  });
});

describe("several stretches", () => {
  const a: Part = { walk: grid(20), offset: [0, 0, 0] };
  const b: Part = { walk: grid(20, 0.1), offset: [9, 0, 0] };
  it("lets people cross into the next stretch only when it is there", () => {
    const on = [a];
    const s = joined(() => on, 0.25, 0.5);
    expect(stepTo(s, [8, 4, 0], 6, 0)[0]).toBeLessThan(9.5);
    on.push(b);
    const p = stepTo(s, [8, 4, 0], 6, 0);
    expect(p[0]).toBeCloseTo(14);
    expect(p[2]).toBeCloseTo(0.1);
  });
  it("measures how far a stretch is", () => {
    expect(distanceTo(b, 10, 4)).toBe(0);
    expect(distanceTo(b, 4, 4)).toBe(5);
  });
});

describe("the places that ship", () => {
  it("have all their files, each with its true size in the progress bar", () => {
    for (const p of [...PLACES, OLD_PLACE])
      for (const x of p.stretches) {
        const names = [x.splat, x.background, ...(x.models ?? []).flatMap((m) => [m.mesh, m.map])].filter((n): n is string => Boolean(n));
        expect(names.reduce((a, n) => a + statSync(`public${x.base}/${n}`).size, 0)).toBe(x.bytes);
        const w = JSON.parse(readFileSync(`public${x.base}/${x.walk}`, "utf8")) as WalkData;
        for (const s of w.seats) expect(surfaceOf(w).ground(...inFrontOf(s))).not.toBeNull();
      }
    expect(statSync(`public${CHARACTER.url}`).size).toBe(CHARACTER.bytes);
    expect(readFileSync("public/assets/scenes/runner-v1/LICENSE.txt", "utf8")).toContain("MIT License");
  });
});

describe("the 360° tour that ships", () => {
  const d: unknown = JSON.parse(readFileSync(`public${TOUR.base}/${TOUR.data}`, "utf8"));
  if (!isTour(d)) throw new Error("not a tour");
  it("has every picture, both names, links both ways, and no point out of reach", () => {
    for (const p of d.points) {
      expect(statSync(`public${TOUR.base}/${p.file}`).size).toBeGreaterThan(500_000);
      expect(p.name_en && p.room && p.room_en).toBeTruthy();
      for (const l of p.links) expect(d.points.find((q) => q.id === l)?.links).toContain(p.id);
    }
    const seen = new Set([d.points[0].id]);
    for (const id of seen) for (const l of linksOf(d, d.points.find((p) => p.id === id)!)) seen.add(l.to.id);
    expect(seen.size).toBe(d.points.length);
    expect(new Set(d.points.map((p) => p.name)).size).toBe(d.points.length);
    expect(statSync(`public${PICTURE}`).size).toBeGreaterThan(500_000);
  });
  it("lists the five rooms in order, room 3 opening at the start point", () => {
    const r = roomsOf(d);
    expect(r.map((x) => x.room_en[5])).toEqual(["1", "2", "3", "4", "5"]);
    expect(r[2].start).toBe(d.points[0]);
  });
});

describe("360° tour", () => {
  const point = (id: string, x: number, y: number, links: string[]) => ({ id, name: id, file: `${id}.jpg`, pos: [x, y, 1.6] as [number, number, number], north: 0, links });
  const t: TourData = { points: [point("a", 0, 0, ["b", "c", "d", "gone", "a"]), point("b", 5, 0, ["a"]), point("c", 9, 0.5, ["b"]), point("d", 0, 5, ["a"])] };
  it("lays arrows towards existing points, one behind the other when they are in line", () => {
    const l = linksOf(t, t.points[0]);
    expect(l.map((x) => x.to.id)).toEqual(["b", "d", "c"]);
    expect(l[1].heading).toBeCloseTo(Math.PI / 2);
    expect(l[2].reach).toBeGreaterThan(l[0].reach + 1);
  });
  it("goes to the point people look at", () => {
    const l = linksOf(t, t.points[0]);
    expect(linkAhead(l, 1.4)?.to.id).toBe("d");
    expect(linkAhead(l, Math.PI)).toBeNull();
  });
  it("refuses a page that is not a tour, and file names that leave the folder", () => {
    expect(isTour("<!doctype html>")).toBe(false);
    expect(isTour({ points: [] })).toBe(false);
    expect(isTour({ points: [{ ...t.points[0], file: "../x.jpg" }] })).toBe(false);
    expect(isTour(t)).toBe(true);
  });
});
