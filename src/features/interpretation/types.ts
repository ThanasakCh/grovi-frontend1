// Shapes of the crop-interpretation API (backend docs: grovi-crop-engine/docs/API.md). System admins only.

export type AiPolicy = "off" | "after_answer" | "open";
export type ItemKind = "photo" | "point" | "plot";
export type ItemStatus = "new" | "answered" | "checked";
export type Visibility = "clear" | "partial" | "not_visible";
export type Confidence = "high" | "medium" | "low";
export type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export type JobType = "photo" | "satellite" | "area" | "area_rerun";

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
  /** Finished area jobs: round summaries (1 = the first pass, 2+ = guided re-runs; no maps), the newest round and
   * the newest re-run job. Absent on older servers. */
  rounds?: RoundBrief[];
  latest_round?: number;
  rerun_job?: ItemJob | null;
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
    /** Re-run rounds: the person's answer was used for this plot, and the class of the round before. */
    human?: boolean | null;
    prev_key?: string | null;
    prev_group?: string | null;
    prev_level?: string | null;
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

// ------------------------------------------------------------------ area jobs after the first pass (Part 2-4)

/** What the engine reports about one guided re-run. */
export interface RerunReport {
  fallback: boolean;
  method?: string | null;
  beta?: number | null;
  tau?: number | null;
  /** Leave-one-plot-out accuracy (0-1) of the round before and of this round, over `lopo_n` answered plots. */
  lopo_before?: number | null;
  lopo_after?: number | null;
  lopo_n?: number | null;
  changed_ha?: number | null;
  changed_share?: number | null;
  fallback_reason?: string | null;
  backoff?: boolean | null;
  used?: { plots: number; points: number; shapes: number; dropped: number } | null;
  dropped?: { ref: string; reason: string }[];
  suggestions?: { index: number; lon?: number | null; lat?: number | null; reason?: string | null }[];
  note?: string | null;
}

export interface RoundSummary {
  features: number;
  ha: number;
  unsure?: number;
  group?: number;
  by_class?: Record<string, number>;
}

export interface RoundBrief {
  round: number;
  job_id: string | null;
  engine_version: string | null;
  created_at: string | null;
  report: RerunReport | null;
  summary: RoundSummary | null;
  guidance?: Record<string, number> | null;
}
export interface RoundDetail extends RoundBrief {
  result: { type: "FeatureCollection"; features: AreaFeature[] } | null;
}

/** One plot of an area job sent to a person (GET /areas/{id}/answers). */
export interface AreaAnswer {
  round: number;
  index: number | null;
  item_id: string;
  set_id: string;
  seq: number;
  status: ItemStatus;
  crop_key: string | null;
  confidence: Confidence | null;
  field_present: boolean | null;
  answered_at: string | null;
}

export type ShapeOpKind = "new" | "edit" | "delete" | "split" | "merge";
/** An edited, new, split, merged or deleted plot (geometry null = a delete). */
export interface AreaShape {
  id: string;
  op: ShapeOpKind;
  op_id: string;
  base_round: number;
  replaces: number[];
  replaces_shapes: string[];
  geometry: Polygon | null;
  crop_key: string | null;
  confidence: Confidence | null;
  note: string | null;
  created_at: string | null;
  updated_at: string | null;
}
export interface ShapeOpBody {
  op: ShapeOpKind;
  base_round: number;
  replaces: number[];
  replaces_shapes: string[];
  shapes: { geometry: Polygon; crop_key?: string | null; confidence?: Confidence | null; note?: string | null }[];
}
export interface AreaPoint {
  id: string;
  lon: number;
  lat: number;
  crop_key: string;
  confidence: Confidence | null;
  note: string | null;
  created_at: string | null;
}

export type CheckSize = "quick" | "standard" | "thorough";
export type SkipReason = "cloud" | "no_image" | "image_error" | "no_access" | "other";
export interface CheckAnswer {
  field_present: boolean;
  ref_key: string | null;
  ref_group: string | null;
  confidence: Confidence;
  mixed: boolean;
  note: string | null;
}
/** A check point. Before the check is locked the server sends no stratum and no map class. */
export interface CheckPoint {
  id: string;
  order: number;
  lon: number;
  lat: number;
  answer: CheckAnswer | null;
  answered_at: string | null;
  changed: boolean;
  skipped: boolean;
  skip_reason: SkipReason | null;
  replaces_id: string | null;
  stratum?: string;
  map?: { key: string; level: string; group: string | null; index: number | null };
}
export interface CheckStratum {
  key: string;
  kind: string;
  map_keys: string[];
  area_m2: number;
  area_rai: number;
  weight: number;
  n: number;
  reserves: number;
  warn_small?: boolean;
  n_used?: number;
}
export interface Check {
  id: string;
  area_job_id: string;
  round: number;
  size: CheckSize;
  status: "open" | "locked" | "discarded";
  n_min: number;
  created_at: string | null;
  locked_at: string | null;
  progress: { points: number; answered: number; skipped: number; replaced: number };
  total_rai: number;
  strata?: CheckStratum[];
  points?: CheckPoint[];
}
export interface CI {
  estimate: number | null;
  se: number | null;
  ci_low: number | null;
  ci_high: number | null;
}
export interface CheckClassRow {
  label: string;
  map_rai: number | null;
  n_mapped: number;
  users: CI;
  producers: CI;
  area_share: CI;
  area_rai: CI;
  users_wilson?: { ci_low: number | null; ci_high: number | null; n: number };
}
export interface CheckLevel {
  labels: string[];
  overall: CI;
  classes: CheckClassRow[];
  /** matrix[map label][reference label] = share of the whole area. */
  matrix: Record<string, Record<string, number>>;
  answered_part: { accuracy: CI; area_share: CI };
}
export interface CheckReport {
  check_id: string;
  area_job_id: string;
  round: number;
  drawn_round: number;
  size: CheckSize;
  seed: string;
  total_rai: number;
  strata: CheckStratum[];
  class_level: CheckLevel;
  group_level: CheckLevel;
  unsure: { map_share: number | null; estimated_share: CI };
  counts: { answered: number; skipped: number; replaced: number; low_confidence: number; mixed: number; group_only_answers: number; no_field: number; changed_answers: number };
  sensitivity: { overall_without_low_confidence: CI; n: number } | null;
  warnings: { code: string; strata?: string[]; share?: number }[];
  method: string;
  paired?: { against_round: number; n: number; class_overall_change: CI; group_overall_change: CI };
}

/** What a re-run queued now would use (GET /areas/{id}/answers `guidance`; the re-run's own counts). */
export interface GuidanceCounts {
  work_items?: number;
  shapes?: number;
  boundary_only?: number;
  points?: number;
  deleted?: number;
  answers?: number;
}
/** Answers added or changed since the latest round's re-run took its answers (GET /areas/{id}/answers `since_latest`). */
export interface SinceLatest {
  round: number;
  items?: number | null;
  shapes?: number | null;
  points?: number | null;
  total: number;
}
