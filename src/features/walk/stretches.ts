// What the walk page shows. Everything under /assets is cached for a year: changed files need a new folder name.
import type { Surface, WalkData } from "./walkGrid";
import { groundAt } from "./walkGrid";

/** A real model in the scene: y up, the same origin as the splat, with its light painted into the picture. */
export interface Model {
  mesh: string;
  map: string;
}
export interface Stretch {
  id: string;
  /** Folder with all files below. */
  base: string;
  /** Walking heights, start and seats. */
  walk: string;
  splat: string;
  /** Deck, bridge, path: sharp close up, where splats are not. */
  models?: Model[];
  /** Sky and far trees, equirectangular, centre = east. */
  background?: string;
  /** All of the above together, for the progress bar. */
  bytes: number;
  /** Added to the coordinates of all files: metres east, north, up. */
  offset: [number, number, number];
}
/** One entry of the list people choose from. Its first stretch is where they start; the others load as they come near. */
export interface Place {
  id: string;
  name: [th: string, en: string];
  /** Shown on the scene, when it needs a word of explanation. */
  note?: [th: string, en: string];
  stretches: Stretch[];
}
export const PLACES: Place[] = [
  {
    id: "room3",
    name: ["ห้อง 3 ลานร่มไทร", "Room 3, Fig terrace"],
    stretches: [{
      id: "room3", base: "/assets/scenes/room3-v1", walk: "walk-2.json", splat: "scene.sog", background: "far.jpg", bytes: 32_201_023, offset: [0, 0, 0],
      models: [{ mesh: "deck.glb", map: "deck.jpg" }, { mesh: "pavilion.glb", map: "pavilion.jpg" }, { mesh: "path.glb", map: "path.jpg" }],
    }],
  },
  {
    id: "bridge",
    name: ["สะพานไม้ กม. 0+174 ถึง 0+200", "Timber bridge, km 0+174 to 0+200"],
    note: ["ฉากทดลองรุ่นก่อน คนละแบบกับภาพ 360°", "Earlier trial scene, not the design in the 360° pictures"],
    stretches: [{
      id: "bridge", base: "/assets/scenes/bridge-v2", walk: "walk-2.json", splat: "bridge.sog", background: "far.jpg", bytes: 21_925_774, offset: [0, 0, 0],
      models: [{ mesh: "timber.glb", map: "timber.jpg" }, { mesh: "path.glb", map: "path.jpg" }],
    }],
  },
];
/** Splats only: the older kind of scene. The page lists it in development builds, to test the chooser. */
export const OLD_PLACE: Place = {
  id: "old",
  name: ["ฉากเก่า (ทดสอบ)", "Old scene (test)"],
  stretches: [{ id: "old", base: "/assets/scenes/bridge-v1", walk: "walk.json", splat: "bridge.sog", bytes: 17_636_887, offset: [0, 0, 0] }],
};

/** Folder with the pictures and the list of points. Changed files get a new name; the others stay in people's caches. */
export const TOUR = { base: "/assets/scenes/rooms-v3", data: "tour-2.json", name: ["คลองเส้นเดียว 5 ห้อง", "One canal, five rooms"] };
/** One still picture, for devices without WebGL2 and when tour.json does not load. */
export const PICTURE = "/assets/scenes/rooms-v3/r3-4.jpg";
/** Clips idle, walk, run, sit_down, sit_idle, stand_up; the MIT notice of the model is LICENSE.txt beside it. */
export const CHARACTER = { url: "/assets/scenes/runner-v1/character.glb", bytes: 2_435_832 };

export const LOAD_WITHIN_M = 30;
export const DROP_BEYOND_M = 60;

export interface Part {
  walk: WalkData;
  offset: [number, number, number];
}

/** Metres from a point to the rectangle of a stretch; 0 inside. */
export function distanceTo({ walk: w, offset: o }: Part, x: number, y: number): number {
  const x0 = w.x0 + o[0];
  const y0 = w.y0 + o[1];
  return Math.hypot(Math.max(x0 - x, 0, x - (x0 + (w.nx - 1) * w.cell)), Math.max(y0 - y, 0, y - (y0 + (w.ny - 1) * w.cell)));
}

/** One walking surface out of the stretches that are on screen. */
export function joined(parts: () => Part[], maxStep: number, cell: number): Surface {
  return {
    cell,
    maxStep,
    ground: (x, y) => {
      for (const { walk, offset } of parts()) {
        const z = groundAt(walk, x - offset[0], y - offset[1]);
        if (z !== null) return z + offset[2];
      }
      return null;
    },
  };
}
