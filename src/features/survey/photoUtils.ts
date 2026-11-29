import * as exifr from "exifr";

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

export async function compressImageToCanvas(
  file: File,
  maxLongEdge = 1600,
  quality = 0.8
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
    const scale = Math.min(1, maxLongEdge / Math.max(origW, origH));
    const width = Math.max(1, Math.round(origW * scale));
    const height = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error("Canvas compression failed"));
        },
        "image/jpeg",
        quality
      );
    });

    const previewUrl = URL.createObjectURL(blob);
    return {
      blob,
      width,
      height,
      contentType: "image/jpeg",
      previewUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
