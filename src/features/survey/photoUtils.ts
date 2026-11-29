import * as exifr from "exifr";

export const MAX_COMPRESSED_PHOTO_BYTES = 600_000;

export interface ExtractedExif {
  exifLat: number | null;
  exifLng: number | null;
  exifCapturedAt: string | null;
  deviceMake: string | null;
}

export interface CompressedPhotoResult {
  blob: Blob;
  width: number;
  height: number;
  contentType: "image/jpeg";
  previewUrl: string;
}

export async function extractExifBeforeCompression(file: File): Promise<ExtractedExif> {
  let exifLat: number | null = null;
  let exifLng: number | null = null;
  let exifCapturedAt: string | null = null;
  let deviceMake: string | null = null;

  try {
    const parsed = await exifr.parse(file, {
      gps: true,
      pick: [
        "DateTimeOriginal",
        "CreateDate",
        "Make",
        "Model",
        "latitude",
        "longitude",
        "GPSLatitude",
        "GPSLongitude",
      ],
    });

    if (parsed) {
      if (typeof parsed.latitude === "number" && Number.isFinite(parsed.latitude)) {
        exifLat = parsed.latitude;
      }
      if (typeof parsed.longitude === "number" && Number.isFinite(parsed.longitude)) {
        exifLng = parsed.longitude;
      }
      const rawDate = parsed.DateTimeOriginal || parsed.CreateDate;
      if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
        exifCapturedAt = rawDate.toISOString();
      } else if (typeof rawDate === "string" && rawDate.trim()) {
        const dt = new Date(rawDate);
        if (!Number.isNaN(dt.getTime())) {
          exifCapturedAt = dt.toISOString();
        }
      }
      const makeParts = [parsed.Make, parsed.Model]
        .filter((v) => typeof v === "string" && v.trim().length > 0)
        .map((v) => String(v).trim());
      if (makeParts.length > 0) {
        deviceMake = makeParts.join(" ").slice(0, 100);
      }
    }

    if (exifLat === null || exifLng === null) {
      const gpsOnly = await exifr.gps(file);
      if (gpsOnly) {
        if (typeof gpsOnly.latitude === "number" && Number.isFinite(gpsOnly.latitude)) {
          exifLat = gpsOnly.latitude;
        }
        if (typeof gpsOnly.longitude === "number" && Number.isFinite(gpsOnly.longitude)) {
          exifLng = gpsOnly.longitude;
        }
      }
    }
  } catch {
    // Non-JPEG or stripped EXIF files simply leave EXIF fields null
  }

  return { exifLat, exifLng, exifCapturedAt, deviceMake };
}

function encodeCanvasJpeg(
  img: HTMLImageElement,
  origW: number,
  origH: number,
  longEdge: number,
  quality: number
): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, longEdge / Math.max(origW, origH));
  const width = Math.max(1, Math.round(origW * scale));
  const height = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return Promise.reject(new Error("Canvas 2D context unavailable"));
  }
  ctx.drawImage(img, 0, 0, width, height);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve({ blob: result, width, height });
        else reject(new Error("Canvas compression failed"));
      },
      "image/jpeg",
      quality
    );
  });
}

export async function compressImageToCanvas(
  file: File,
  maxLongEdge = 1600,
  initialQuality = 0.8
): Promise<CompressedPhotoResult> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to decode image"));
      el.src = objectUrl;
    });

    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;

    const qualitySteps = [initialQuality, 0.7, 0.6, 0.5].filter(
      (v, idx, arr) => v <= initialQuality && arr.indexOf(v) === idx
    );
    const edgeSteps = [maxLongEdge, 1280, 1024].filter(
      (v, idx, arr) => v <= maxLongEdge && arr.indexOf(v) === idx
    );

    let chosen: { blob: Blob; width: number; height: number } | null = null;
    for (let eIdx = 0; eIdx < edgeSteps.length; eIdx++) {
      const edge = edgeSteps[eIdx];
      const qualities = eIdx === 0 ? qualitySteps : [0.7, 0.6, 0.5];
      for (const q of qualities) {
        const candidate = await encodeCanvasJpeg(img, origW, origH, edge, q);
        if (candidate.blob.size <= MAX_COMPRESSED_PHOTO_BYTES) {
          chosen = candidate;
          break;
        }
      }
      if (chosen) break;
    }

    if (!chosen || chosen.blob.size > MAX_COMPRESSED_PHOTO_BYTES) {
      throw new Error("PHOTO_TOO_LARGE");
    }

    const previewUrl = URL.createObjectURL(chosen.blob);
    return {
      blob: chosen.blob,
      width: chosen.width,
      height: chosen.height,
      contentType: "image/jpeg",
      previewUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
