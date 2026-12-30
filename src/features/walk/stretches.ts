// What the walk page shows. Everything under /assets is cached for a year: changed files need a new folder name.
import type { Surface, WalkData } from "./walkGrid";
import type { Axis } from "./chainage";
import { groundAt, waterAt } from "./walkGrid";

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
  /** The real ground everywhere, with the water level (same format): people may then leave the paths, swim and climb. */
  ground?: string;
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
export interface Spot {
  id: string;
  name: [th: string, en: string];
  /** Where people stand after the jump, metres east and north. */
  at: [number, number];
  look: number;
}
export interface Place {
  id: string;
  name: [th: string, en: string];
  /** Shown on the scene, when it needs a word of explanation. */
  note?: [th: string, en: string];
  /** Centreline of the canal, for the km shown. */
  axis?: Axis;
  /** The water in the pictures of the scene: its height, and how far it reaches to each side of the axis. It flows. */
  stream?: { level: number; half: number };
  /** Fixed points of the large plan; people jump to these and nowhere else. */
  spots?: Spot[];
  stretches: Stretch[];
}
export const PLACES: Place[] = [
  {
    id: "room3",
    name: ["ห้อง 3 ลานร่มไทร", "Room 3, Fig terrace"],
    axis: [[195, -25.1, 18.3], [200, -21, 15.4], [205, -16.9, 12.6], [210, -12.8, 9.7], [215, -8.6, 6.9], [220, -4.5, 4], [225, -0.4, 1.2], [230, 3.8, -1.5], [235, 8, -4.3], [240, 12.1, -7], [245, 16.3, -9.8], [250, 20.5, -12.6]],
    stream: { level: 0.32, half: 2.9 },
    spots: [
      { id: "west", name: ["ทางเดินหน้าศาลา", "Path before the pavilion"], at: [-12.77, 15.83], look: -0.63 },
      { id: "pavilion", name: ["ศาลา", "Pavilion"], at: [-4.8, 12.95], look: -2.12 },
      { id: "deck", name: ["ชานไม้หน้าไทรใหญ่", "Deck facing the big fig tree"], at: [-7.23, 9.43], look: -2.12 },
      { id: "bridge", name: ["บนสะพาน", "On the bridge"], at: [-0.83, 0.54], look: 2.54 },
      { id: "south", name: ["ฝั่งใต้ใกล้ไทร", "South bank near the fig tree"], at: [-2.94, -5.37], look: 1.22 },
      { id: "teak", name: ["ทางใต้ร่มสัก", "Path under the teak trees"], at: [9.29, -11.35], look: 2.69 },
      { id: "north", name: ["ทางฝั่งเหนือ", "North bank path"], at: [16.14, -1.01], look: 2.55 },
    ],
    stretches: [{
      id: "room3", base: "/assets/scenes/room3-v2", walk: "walk.json", ground: "ground.json", splat: "scene.sog", background: "far.jpg", bytes: 38_533_040, offset: [0, 0, 0],
      models: [{ mesh: "deck.glb", map: "deck.jpg" }, { mesh: "pavilion.glb", map: "pavilion.jpg" }, { mesh: "path.glb", map: "path.jpg" }],
    }],
  },
  {
    id: "bridge",
    name: ["สะพานไม้ กม. 0+174 ถึง 0+200", "Timber bridge, km 0+174 to 0+200"],
    note: ["ฉากทดลองรุ่นก่อน คนละแบบกับภาพ 360°", "Earlier trial scene, not the design in the 360° pictures"],
    axis: [[170, -12.8, 12], [175, -9.3, 8.3], [180, -5.7, 5], [185, -1.5, 2.2], [190, 2.6, -0.7], [195, 6.7, -3.6], [200, 10.8, -6.4], [205, 14.9, -9.3]],
    stream: { level: 0.32, half: 2.9 },
    spots: [
      { id: "bench", name: ["ม้านั่งริมคลอง", "Bench by the canal"], at: [-0.05, 9.6], look: -2.28 },
      { id: "start", name: ["ต้นสะพานไม้", "Start of the timber bridge"], at: [0.385, 8.159], look: -0.7 },
      { id: "middle", name: ["กลางสะพานไม้", "Middle of the timber bridge"], at: [5.34, 4.24], look: -0.6 },
      { id: "end", name: ["ปลายสะพานไม้", "End of the timber bridge"], at: [13.9, -1.82], look: 2.5 },
    ],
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
/** Metres from km 0+000 of the points of the tour. */
export const TOUR_METRES: Record<string, number> = {
  "r1-1": 21.5, "r1-2": 24.5, "r2-1": 62, "r2-2": 100, "r2-3": 134, "r3-1": 181, "r3-2": 196, "r3-3": 207, "r3-4": 214.7, "r3-5": 214.3, "r3-6": 225, "r3-7": 226.5, "r3-8": 240, "r3-9": 240,
  "r4-1": 255, "r4-2": 269, "r4-3": 274, "r4-4": 283, "r4-5": 300, "r5-1": 320.5, "r5-2": 333, "r5-3": 349, "r5-4": 362, "r5-5": 386.5, "r5-6": 338,
};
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
export function joined(parts: () => Part[], maxStep: number, cell: number, high: () => boolean = () => false): Surface {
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
    level: (x, y) => {
      for (const { walk, offset } of parts()) {
        const at = [x - offset[0], y - offset[1]] as const;
        if (groundAt(walk, ...at) === null) continue;
        const l = waterAt(walk, ...at, high());
        return l === null ? null : l + offset[2];
      }
      return null;
    },
  };
}
