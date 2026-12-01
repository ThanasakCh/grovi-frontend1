/** Coordinator worker: GeoTIFF → PMTiles (see rasterPipeline.ts). */
import { runConvert } from "./rasterPipeline";
import type { WorkerIn } from "./convertTypes";

self.onmessage = (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  if (msg?.type === "start") runConvert(msg.file, msg.options ?? {});
};
