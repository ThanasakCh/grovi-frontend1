import type { AreaPictureSeason, AreaPictures, ItemJob, PictureSeason } from "../types";

/** Seasons that have a picture the map can show. */
export function readySeasons(pics: AreaPictures | null | undefined): AreaPictureSeason[] {
  if (!pics?.bounds) return [];
  return pics.seasons.filter((s) => s.ready && Boolean(s.url));
}

/** The season to show: the wanted one when it has a picture, else the first one that has. */
export function activeSeason(pics: AreaPictures | null | undefined, wanted: PictureSeason): AreaPictureSeason | null {
  const ready = readySeasons(pics);
  return ready.find((s) => s.season === wanted) ?? ready[0] ?? null;
}

/** A pictures job is waiting or running. */
export const picturesJobOpen = (j: ItemJob | null | undefined) => j?.status === "queued" || j?.status === "running";

/**
 * Whether "make images" is offered: the job has no pictures yet (made before them), or a season failed for a reason
 * that may pass on a second try (error, timeout). Cloudy or empty seasons stay as they are: a retry gives the same.
 */
export function offerMake(pics: AreaPictures | null | undefined): boolean {
  if (!pics) return true;
  return pics.seasons.some((s) => !s.ready && (s.reason === "error" || s.reason === "timeout")) || pics.seasons.length === 0;
}
