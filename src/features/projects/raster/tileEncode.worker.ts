/**
 * Tile encoder sub-worker (spawned by the converter): RGBA 256×256 → WebP/JPEG/PNG bytes with
 * OffscreenCanvas. Chrome's WebP encoder is slow (~15–60 ms per tile), so a few of these run in
 * parallel while the converter keeps rendering.
 */
import { flattenOnWhite } from "./rasterMath";

export type EncodeRequest = { id: number; rgba: ArrayBuffer; format: "webp" | "png" | "jpg"; quality: number };
export type EncodeResponse = { id: number; bytes?: ArrayBuffer; error?: string };

interface Scope {
  postMessage(msg: EncodeResponse, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<EncodeRequest>) => void) | null;
}
const scope = self as unknown as Scope;
const SIZE = 256;
const canvas = new OffscreenCanvas(SIZE, SIZE);
const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;

scope.onmessage = (ev) => {
  const { id, rgba, format, quality } = ev.data;
  try {
    const px = new Uint8ClampedArray(rgba);
    if (format === "jpg") flattenOnWhite(px);
    ctx.putImageData(new ImageData(px, SIZE, SIZE), 0, 0);
    // convertToBlob snapshots the bitmap synchronously → the canvas can take the next tile right away
    canvas
      .convertToBlob(format === "webp" ? { type: "image/webp", quality } : format === "jpg" ? { type: "image/jpeg", quality } : { type: "image/png" })
      .then((blob) => blob.arrayBuffer())
      .then(
        (bytes) => scope.postMessage({ id, bytes }, [bytes]),
        (err) => scope.postMessage({ id, error: String((err as Error)?.message ?? err) }),
      );
  } catch (err) {
    scope.postMessage({ id, error: String((err as Error)?.message ?? err) });
  }
};
