/** Pages of the app-wide navigation drawer. "interpretation" (crop interpretation) and "walk" (3D walk) are for system admins only. */
export type NavPage = "health" | "survey" | "projects" | "interpretation" | "walk" | "about";

/** Route of the crop-interpretation workbench inside the main app (system admins only). */
export const INTERPRETATION_PATH = "/Grovi-cropmonitoring/interpretation";

/** Route of the 3D walk through a canal design concept (system admins only). */
export const WALK_PATH = "/Grovi-cropmonitoring/walk";
