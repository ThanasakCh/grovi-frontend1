/** Pages of the app-wide navigation drawer. "interpretation" (crop interpretation) is for system admins only; "walk" (3D walk) also for people of the Mae Kha project. */
export type NavPage = "health" | "survey" | "projects" | "interpretation" | "walk" | "about";

/** Route of the crop-interpretation workbench inside the main app (system admins only). */
export const INTERPRETATION_PATH = "/Grovi-cropmonitoring/interpretation";

/** Route of the 3D walk through a canal design concept (system admins only). */
export const WALK_PATH = "/Grovi-cropmonitoring/walk";
