import axios from "../../config/axios";
import type { CapturedPoint, MeasuredBoundary } from "./captureTypes";

export type GrowthStage =
  | "planting"
  | "vegetative"
  | "reproductive"
  | "ripening"
  | "harvested";

export type CropCondition = "favourable" | "watch" | "poor" | "failure";

export type PhotoCategory = "wide_overview" | "close_up" | "symptom" | "other";

export interface SurveyPhotoRecord {
  id: string;
  survey_id: string;
  storage_provider: string;
  object_key: string;
  photo_category: PhotoCategory;
  exif_lat: number | null;
  exif_lng: number | null;
  exif_captured_at: string | null;
  device_make: string | null;
  file_size_bytes: number;
  mime_type: string;
  width: number | null;
  height: number | null;
  caption: string | null;
  uploaded: boolean;
  view_url: string | null;
  created_at: string;
}

export interface SurveyRecord {
  id: string;
  field_id: string;
  field_name?: string | null;
  photo_count?: number;
  surveyor_id: string;
  observed_at: string;
  crop_type: string | null;
  growth_stage: GrowthStage;
  crop_condition: CropCondition;
  symptom_tags: string[];
  severity_score: number | null;
  notes: string | null;
  gps_point: { type: "Point"; coordinates: [number, number] };
  gps_track: { type: "LineString"; coordinates: number[][] } | null;
  gps_lat: number;
  gps_lng: number;
  gps_accuracy_m: number;
  gps_warning: boolean;
  gps_samples_n?: number | null;
  gps_window_s?: number | null;
  gps_scatter_m?: number | null;
  gps_best_accuracy_m?: number | null;
  gps_method?: CapturedPoint["method"] | null;
  gps_override_reason?: string | null;
  boundary_geometry?: MeasuredBoundary["geometry"] | null;
  boundary_method?: MeasuredBoundary["method"] | null;
  boundary_area_m2?: number | null;
  boundary_perimeter_m?: number | null;
  area_diff_pct?: number | null;
  boundary_quality?: MeasuredBoundary["quality"] | null;
  boundary_raw_track?: MeasuredBoundary["raw_track"] | null;
  is_within_field: boolean;
  distance_to_field_m: number;
  nearest_vi_date: string | null;
  nearest_vi_values: Record<string, number> | null;
  status: string;
  pdpa_consent_confirmed: boolean;
  photos: SurveyPhotoRecord[];
  created_at: string;
  updated_at: string;
}

export interface CreateSurveyPayload {
  field_id: string;
  observed_at: string;
  crop_type?: string | null;
  growth_stage: GrowthStage;
  crop_condition: CropCondition;
  symptom_tags: string[];
  severity_score?: number | null;
  notes?: string | null;
  gps: CapturedPoint;
  boundary?: MeasuredBoundary;
  gps_track?: { type: "LineString"; coordinates: number[][] } | null;
  pdpa_consent_confirmed: boolean;
}

export interface PhotoUploadUrlResponse {
  photo_id: string;
  upload_url: string;
  method: "PUT";
  headers: Record<string, string>;
  object_key: string;
  expires_in: number;
}

export interface PhotoCompletePayload {
  exif_lat: number | null;
  exif_lng: number | null;
  exif_captured_at: string | null;
  device_make: string | null;
  width: number;
  height: number;
  caption?: string | null;
}

export interface ListSurveysFilter {
  fieldId?: string;
  from?: string;
  to?: string;
}

export async function listSurveys(filters: ListSurveysFilter = {}): Promise<SurveyRecord[]> {
  const params: Record<string, string> = {};
  if (filters.fieldId) params.field_id = filters.fieldId;
  if (filters.from) params.from = filters.from;
  if (filters.to) params.to = filters.to;
  const response = await axios.get<SurveyRecord[]>("/surveys", { params });
  return response.data;
}

export async function listFieldSurveys(fieldId: string): Promise<SurveyRecord[]> {
  return listSurveys({ fieldId });
}

export async function createSurvey(payload: CreateSurveyPayload): Promise<SurveyRecord> {
  const response = await axios.post<SurveyRecord>("/surveys", payload);
  return response.data;
}

export async function deleteSurvey(surveyId: string): Promise<void> {
  await axios.delete(`/surveys/${surveyId}`);
}

export async function requestPhotoUploadUrl(
  surveyId: string,
  payload: {
    content_type: "image/jpeg" | "image/webp";
    file_size_bytes: number;
    photo_category: PhotoCategory;
  }
): Promise<PhotoUploadUrlResponse> {
  const response = await axios.post<PhotoUploadUrlResponse>(
    `/surveys/${surveyId}/photos/upload-url`,
    payload
  );
  return response.data;
}

/** PUT the photo to the presigned URL. XHR (not fetch) so we can report upload progress 0-100. */
export function uploadPhotoToPresignedUrl(
  uploadUrl: string,
  headers: Record<string, string>,
  blob: Blob,
  onProgress?: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl);
    Object.entries(headers).forEach(([name, value]) => xhr.setRequestHeader(name, value));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error(`Upload failed with HTTP ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("Upload failed: network error"));
    xhr.ontimeout = () => reject(new Error("Upload failed: timed out"));
    xhr.timeout = 120_000;
    xhr.send(blob);
  });
}

export async function completePhotoUpload(
  surveyId: string,
  photoId: string,
  payload: PhotoCompletePayload
): Promise<SurveyPhotoRecord> {
  const response = await axios.post<SurveyPhotoRecord>(
    `/surveys/${surveyId}/photos/${photoId}/complete`,
    payload
  );
  return response.data;
}

export async function exportSurveys(options: {
  fieldId?: string;
  format: "csv" | "geojson";
  from?: string;
  to?: string;
}): Promise<void> {
  const params: Record<string, string> = { format: options.format };
  if (options.fieldId) params.field_id = options.fieldId;
  if (options.from) params.from = options.from;
  if (options.to) params.to = options.to;
  const response = await axios.get("/surveys/export", {
    params,
    responseType: "blob",
  });
  const blobUrl = URL.createObjectURL(response.data);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = options.fieldId
    ? `field_surveys_${options.fieldId}.${options.format}`
    : `field_surveys_all.${options.format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(blobUrl);
}

export async function exportFieldSurveys(
  fieldId: string,
  format: "csv" | "geojson"
): Promise<void> {
  return exportSurveys({ fieldId, format });
}
