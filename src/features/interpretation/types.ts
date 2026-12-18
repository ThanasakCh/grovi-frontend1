// Shapes of the crop-interpretation API (backend docs: grovi-crop-engine/docs/API.md). System admins only.

export type AiPolicy = "off" | "after_answer" | "open";
export type ItemKind = "photo" | "point" | "plot";
export type ItemStatus = "new" | "answered" | "checked";
export type Visibility = "clear" | "partial" | "not_visible";
export type Confidence = "high" | "medium" | "low";
export type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export type JobType = "photo" | "satellite" | "area";

export interface Polygon {
  type: "Polygon";
  coordinates: number[][][];
}

export interface SetCounts {
  items: number;
  new: number;
  answered: number;
  checked: number;
}

export interface InterpSet {
  id: string;
  name: string;
  note: string | null;
  ai_policy: AiPolicy;
  class_list_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  counts: SetCounts;
}

export interface HumanAnswer {
  field_present: boolean | null;
  visibility: Visibility | null;
  crop_key: string | null;
  confidence: Confidence | null;
  human_note: string | null;
  answered_by: string | null;
  answered_at: string | null;
}

export interface ItemJob {
  id: string;
  type: JobType;
  status: JobStatus;
  error: string | null;
  attempts: number;
  created_at: string;
  finished_at: string | null;
}

export interface KeyP {
  key: string;
  p: number;
}

export interface PhotoAi {
  version?: string;
  field?: { p: number };
  visibility?: KeyP;
  top: KeyP[];
  unsure: boolean;
  job_id?: string;
  at?: string;
}

export interface SatelliteAi {
  version?: string;
  year?: number;
  top: KeyP[];
  unsure: boolean;
  /** Tiered answer: the crop class, only the crop group, or unsure (send to a person). Missing from older engines. */
  level?: "class" | "group" | "unsure" | null;
  /** Top crop group; `p` may be null for plots made from an older area run. */
  group?: { key: string; p: number | null } | null;
  pixels?: number;
  purity?: number;
  source?: string;
  ha?: number;
  job_id?: string;
  at?: string;
}

export interface Item {
  id: string;
  set_id: string;
  seq: number;
  kind: ItemKind;
  lon: number | null;
  lat: number | null;
  position_source: "given" | "exif" | "plot" | null;
  geometry: Polygon | null;
  year: number | null;
  client_ref: string | null;
  /** The area job, round and plot index an item was made from (newer servers; absent before). */
  source_job_id?: string | null;
  source_round?: number | null;
  source_index?: number | null;
  photo: { url: string; w: number | null; h: number | null; mime: string; size_bytes: number } | null;
  answer: HumanAnswer | null;
  first_crop_key: string | null;
  ai_revealed_at: string | null;
  changed_after_ai: boolean;
  status: ItemStatus;
  source: "" | "human" | "human_after_ai";
  ai_ready: { photo: boolean; satellite: boolean };
  /** Null until the AI may be shown and /reveal was called; the page never asks for it any other way. */
  ai: { photo: PhotoAi | null; satellite: SatelliteAi | null } | null;
  evidence_ready: boolean;
  jobs: ItemJob[];
  created_at: string;
  updated_at: string;
}

export interface ItemsPage {
  set: InterpSet;
  total: number;
  offset: number;
  limit: number;
  items: Item[];
}

export interface Job {
  id: string;
  type: JobType;
  status: JobStatus;
  item_id: string | null;
  set_id: string | null;
  attempts: number;
  max_attempts: number;
  worker_name: string | null;
  engine_version: string | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  leased_until: string | null;
  payload: Record<string, unknown>;
  result: AreaResult | null;
  result_hidden?: boolean;
  /** Area jobs: the newest pictures-only job made for this area ("สร้างภาพ"), or null. */
  pictures_job?: ItemJob | null;
}

export interface AreaFeature {
  type: "Feature";
  geometry: Polygon;
  properties: {
    key: string;
    p: number;
    second?: string | null;
    p2?: number | null;
    ha?: number;
    unsure?: boolean;
    /** Tiered answer of the polygon, with its top crop group and that group's probability (newer engines). */
    level?: "class" | "group" | "unsure" | null;
    group?: string | null;
    pg?: number | null;
  };
}
export interface AreaResult {
  type: "FeatureCollection";
  features: AreaFeature[];
  /** Sentinel-2 pictures of the drawn area for the year the AI used (absent on jobs made before them). */
  pictures?: AreaPictures | null;
}

/** early = Jan-Apr (dry season), mid = May-Aug (wet season), late = Sep-Dec. */
export type PictureSeason = "early" | "mid" | "late";
export interface AreaPictureSeason {
  season: PictureSeason;
  ready: boolean;
  /** Signed link, about an hour. */
  url: string | null;
  /** The main (clearest) scene, YYYY-MM-DD; `dates` lists every scene used, main first. */
  date?: string;
  dates?: string[];
  /** Share of the area clear of cloud, 0-1. */
  clear?: number;
  scenes?: number;
  w?: number;
  h?: number;
  /** Why there is no picture. */
  reason?: "cloudy" | "no_scene" | "error" | "timeout";
}
export interface AreaPictures {
  /** lon/lat corners: top-left, top-right, bottom-right, bottom-left. Null when no season has a picture. */
  bounds: [number, number][] | null;
  seasons: AreaPictureSeason[];
  note?: string | null;
  year?: number | null;
  job_id?: string | null;
  at?: string | null;
}

export interface EngineStatus {
  worker_online: boolean;
  worker_api_enabled: boolean;
  workers: { name: string; version: string | null; last_seen_at: string | null; online: boolean; info?: Record<string, unknown> }[];
  queue: { queued: number; running: number; done_24h: number; failed_24h: number; max_open: number };
  scores: Record<string, unknown>;
  class_list: string;
}

export interface CropGroup {
  key: string;
  th: string;
  en: string;
}
export interface CropClass {
  key: string;
  th: string;
  en: string;
  group: string;
  hint_th?: string;
  look_alikes?: string[];
  calendar?: { plant_months: number[]; harvest_months: number[]; note_th?: string };
  source?: string[];
}
export interface ClassList {
  version: string;
  updated?: string;
  note_th?: string;
  groups: CropGroup[];
  classes: CropClass[];
}

export interface Evidence {
  item_id: string;
  ready: boolean;
  year: number | null;
  series: { month: string; ndvi: number | null; ndwi: number | null; clouds: number | null }[];
  months: string[];
  picture_url: string | null;
  updated_at?: string | null;
}

export interface PracticeItem {
  n: number;
  view?: string;
  license?: string;
  attribution?: string;
  source_url?: string;
  image: string;
}
export interface PracticeStats {
  answered: number;
  correct: number;
  accuracy: number | null;
  by_class: Record<string, { answered: number; correct: number }>;
  confusion: { truth: string; answer: string; count: number }[];
}
export interface PracticeList {
  note?: string;
  items: PracticeItem[];
  stats: PracticeStats;
}
export interface PracticeAnswer {
  n: number;
  correct: boolean;
  answer: string;
  truth: string;
  why_th?: string;
  attribution?: string;
  stats: PracticeStats;
}

/** One item to create (POST /sets/{id}/items). */
export type NewItem =
  | { kind: "point"; lon: number; lat: number; year?: number; client_ref?: string }
  | { kind: "plot"; geometry: Polygon; year?: number; client_ref?: string };

export interface AnswerPatch {
  updated_at: string;
  field_present?: boolean | null;
  visibility?: Visibility | null;
  crop_key?: string | null;
  confidence?: Confidence | null;
  human_note?: string;
  status?: "answered" | "checked";
}

/** One of the signed-in admin's area jobs (GET /interpretation/areas), without the result body. */
export interface AreaJob {
  id: string;
  name: string | null;
  year: number | null;
  km2: number | null;
  status: JobStatus;
  error: string | null;
  attempts: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  /** `unsure`: polygons whose crop is not sure (includes the group-level ones); `group`: answered at group level. */
  counts: { features: number; ha: number; unsure: number; group?: number; by_class: Record<string, number> } | null;
  /** The result carries at least one season picture. */
  pictures?: boolean;
}
