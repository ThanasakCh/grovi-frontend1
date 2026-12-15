// Types mirroring the backend contract in grovi-backend/docs/projects-module.md.

/**
 * Role in one project (SPEC-B section 1). Rank: guest 0 < contributor 1 < viewer 2 < editor 3 < admin 4 = owner 4.
 * "admin" is a system admin or a project member with role "admin". "guest" = not signed in.
 */
export type ProjectRole = "owner" | "admin" | "editor" | "viewer" | "contributor" | "guest";
/** Role of an invited member ("admin" = project-level admin, SPEC-B section 3). */
export type MemberRole = "admin" | "editor" | "viewer";
/** projects.visibility: who may open the project at all (unchanged meaning; never confuse with LayerVisibility). */
export type ProjectVisibility = "shared" | "members";
/** Layer label "Visibility / ระดับการมองเห็น" (SPEC-B section 1): which roles see the layer. */
export type LayerVisibility = "public" | "internal" | "restricted";

/** Pages of the project workspace (SPEC-B section 6, `access.pages`). */
export interface ProjectPages {
  dashboard: boolean;
  map: boolean;
  points: boolean;
  layers: boolean;
  agencies: boolean;
  settings: boolean;
}

/**
 * Capabilities of the effective role (SPEC-B section 6, `access.can`). The last three are named in the policy
 * module (section 4) but not in the API contract: the server may or may not send them.
 */
export interface ProjectCapabilities {
  create_report: boolean;
  create_survey_point: boolean;
  review_reports: boolean;
  edit_layers: boolean;
  files: boolean;
  export: boolean;
  manage_members: boolean;
  set_visibility: boolean;
  manage_settings: boolean;
  see_others_pending: boolean;
  see_internal_points?: boolean;
  see_members?: boolean;
  see_member_emails?: boolean;
}

/** `project.access` as the server sends it (SPEC-B section 6). */
export interface ProjectAccessPayload {
  levels: LayerVisibility[];
  pages: ProjectPages;
  can: ProjectCapabilities;
}

export interface Segment {
  key: string;
  name: string;
  start_m: number;
  end_m: number;
  color: string;
}

export interface CenterlineRef {
  layer_id: string;
  feature_index: number;
  /** Measure chainage from the other end of the line (upstream ↔ downstream). */
  reverse?: boolean;
}

export interface ProjectSettings {
  centerline: CenterlineRef | null;
  segments: Segment[];
  point_code_prefixes: Record<string, string>;
  key_questions: string[];
  default_crs: string;
  [extra: string]: unknown;
}

export interface ProjectSummary {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  template: string | null;
  visibility?: ProjectVisibility;
  /** The caller's role in this project (equals real_role). */
  my_role: ProjectRole;
  /** The caller's own role (SPEC-B); absent from older servers. */
  real_role?: ProjectRole;
  /** Pages and capabilities of the role, when the server sends them (the list falls back to the role matrix). */
  access?: ProjectAccessPayload;
  is_member?: boolean;
  point_count: number;
  layer_count: number;
  updated_at: string;
}

export interface ProjectMember {
  user_id: string;
  /**
   * Sent only to roles with `can.manage_members` (SPEC-B section 6). The workspace normalises a missing or null
   * email to "" (accessApi.normalizeProject), so "" means "withheld by the server".
   */
  email: string;
  name: string | null;
  role: MemberRole | "owner";
}

export interface Project {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  template: string | null;
  visibility?: ProjectVisibility;
  owner_id: string;
  settings: ProjectSettings;
  /** Coarse box [west, south, east, north] of the project's working area (about 1 km): where the map opens,
   *  also for roles the centreline is hidden from. Null without a centreline; absent from older servers. */
  map_extent?: [number, number, number, number] | null;
  /** The caller's role in this project. */
  my_role: ProjectRole;
  /** The caller's own role (SPEC-B section 6); absent from older servers (then my_role is the real role). */
  real_role?: ProjectRole;
  /** Pages and capabilities of the effective role; absent from older servers (accessApi derives it then). */
  access?: ProjectAccessPayload;
  is_member?: boolean;
  /** Empty for contributor and guest (SPEC-B section 6). */
  members: ProjectMember[];
  created_at: string;
  updated_at: string;
  point_count?: number;
  layer_count?: number;
}

export interface CreateProjectPayload {
  name: string;
  code?: string | null;
  description?: string | null;
  template?: "mae_kha" | null;
  visibility?: ProjectVisibility;
}

export interface UpdateProjectPayload {
  name?: string;
  code?: string | null;
  description?: string | null;
  visibility?: ProjectVisibility;
  /** Partial: only the keys sent are changed. */
  settings?: Partial<ProjectSettings>;
}

// ---------------------------------------------------------------- layers

/** "dem" is a terrain archive for the 3D view: never drawn or listed as a layer (filtered in listLayers). */
export type LayerKind = "vector" | "raster" | "dem";
export type SourceFormat =
  | "geojson" | "kml" | "kmz" | "shp" | "gpx" | "csv" | "gpkg" | "dxf" | "pmtiles" | "geotiff";
export type RasterStatus = "ready" | "queued" | "processing" | "failed";

export interface LayerStyle {
  color?: string;
  width?: number;
  opacity?: number;
  fill_opacity?: number;
  label_field?: string | null;
  /** "station": labels drawn as the small dark station tag and points as a small dark dot (no icon). */
  label_style?: "station" | null;
  /** Attribute order of the source file (set on import): popup rows and the label picker follow it. */
  field_order?: string[];
  /** Icon key from map/layerIcons (badge on the map and in lists); null/absent = plain dot. */
  icon?: string | null;
  /** Colour features by one attribute (map/colorBy.ts); style.color stays the layer's single colour. */
  color_by?: ColorByStyle | null;
  [extra: string]: unknown;
}

/** style.color_by as the backend stores it (SPEC-A section 2). */
export interface ColorByStyle {
  field: string;
  kind: "categorical" | "steps";
  stops: { value?: string | number; min?: number; color: string; label: string }[];
  other_color?: string;
  other_label?: string;
}

export interface Layer {
  id: string;
  project_id: string;
  name: string;
  kind: LayerKind;
  source_format: SourceFormat;
  feature_count: number | null;
  geometry_types: string[] | null;
  bbox: [number, number, number, number] | null;
  source_crs: string | null;
  style: LayerStyle | null;
  visible: boolean;
  sort_order: number;
  file_id: string | null;
  status: RasterStatus | null;
  status_message: string | null;
  minzoom: number | null;
  maxzoom: number | null;
  tile_format: string | null;
  is_template?: boolean;
  template?: string | null;
  opacity?: number;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  geojson?: GeoJSON.FeatureCollection;
  /** Vector template layers: theme heading in the layer panel, and a note on what the layer shows / where it came from. */
  group?: string | null;
  description?: string | null;
  /** Ships with the backend (synced from its bundle): read-only for everyone, admins included (PATCH/DELETE answer 409). */
  is_bundled?: boolean;
  /** Built-in layers: the bundle slug (stable identity, e.g. "monitoring-stations"); null otherwise. */
  bundle_slug?: string | null;
  source?: string | null;
  /** Effective Visibility in this project (SPEC-B section 6); absent from older servers (then treated as internal). */
  visibility?: LayerVisibility;
  /** Template layers only: the template's own Visibility (the project may override it). */
  visibility_default?: LayerVisibility | null;
  /** Template layers: this project changed the style ("คืนค่าเริ่มต้น" sends style: null). Absent = false. */
  style_overridden?: boolean;
}

export interface TemplateLayerAdmin {
  id: string;
  layer_id: string;
  template: string;
  name: string;
  kind: LayerKind;
  source_format: SourceFormat;
  object_key: string;
  bbox: [number, number, number, number] | null;
  minzoom: number | null;
  maxzoom: number | null;
  metadata: Record<string, unknown>;
  default_visible: boolean;
  opacity: number;
  sort_order: number;
  created_by: string | null;
  created_at: string;
}

export interface PromoteTemplatePayload {
  name?: string;
  default_visible?: boolean;
  opacity?: number;
  sort_order?: number;
}

export interface TemplateLayerPatchPayload {
  name?: string;
  /** Vector templates only: colour, label field, line width. */
  style?: LayerStyle;
  default_visible?: boolean;
  opacity?: number;
  sort_order?: number;
}

/** The template's terrain archive for the 3D view (GET /projects/{pid}/terrain). */
export interface Terrain {
  id: string;
  name: string;
  dem_encoding: "mapbox" | "terrarium";
  tile_size: 256 | 512;
  tile_format: string | null;
  minzoom: number | null;
  maxzoom: number | null;
  bounds: [number, number, number, number] | null;
  attribution: string;
  size_bytes: number | null;
  created_at: string;
}

/** Which template elevation archive: the terrain ("dem") or the optional surface model ("dsm": roofs, tree tops). */
export type ElevationRole = "terrain" | "surface";

export interface RegisterTerrainPayload {
  name?: string;
  dem_encoding?: "mapbox" | "terrarium";
  tile_size?: 256 | 512;
  attribution?: string;
}

/** The two vector-tile archives of the detailed 3D map, per template (GET /projects/{pid}/terrain, "map_detail"). */
export type MapDetailRole = "buildings" | "detail";
export interface MapDetailEntry {
  id: string;
  name: string;
  minzoom: number | null;
  maxzoom: number | null;
  bounds: [number, number, number, number] | null;
  attribution: string;
  size_bytes: number | null;
  created_at: string;
}
export type TemplateMapDetail = Record<MapDetailRole, MapDetailEntry | null>;

export interface RegisterMapDetailPayload {
  role: MapDetailRole;
  name?: string;
  attribution?: string;
}

export interface LayerAccess {
  url: string;
  expires_at: string;
  minzoom: number | null;
  maxzoom: number | null;
  bounds: [number, number, number, number] | null;
  tile_format: string | null;
  tile_url_template?: string | null;
}

export interface ImportResult {
  layers: Layer[];
  warnings: string[];
}

export interface UpdateLayerPayload {
  name?: string;
  style?: LayerStyle;
  visible?: boolean;
  sort_order?: number;
}

export interface CenterlineResult {
  centerline_length_m: number;
  points_updated: number;
}

// ---------------------------------------------------------------- files

export type FileCategory = "drone" | "gis" | "cad" | "document" | "photo" | "other";

export interface ProjectFile {
  id: string;
  project_id?: string;
  filename: string;
  content_type: string | null;
  size_bytes: number;
  category: FileCategory;
  uploaded: boolean;
  note: string | null;
  created_by: string | null;
  created_by_name?: string | null;
  created_by_email?: string | null;
  created_at: string;
}

export interface FileUploadPart {
  part_number: number;
  url: string;
  headers?: Record<string, string>;
}

export interface FileUploadInit {
  file_id: string;
  mode: "multipart" | "single";
  part_size: number;
  parts: FileUploadPart[];
}

// ---------------------------------------------------------------- points

/** "report" = citizen/staff report (SPEC-B section 3, code prefix RP); the survey form does not offer it. */
export type PointType =
  | "observation" | "outfall" | "structure" | "cross_section" | "hazard" | "other" | "report"
  // Area types ("วาดพื้นที่", backend feat/geom): normally drawn as areas; like every type except "report" they may be
  // a point, a line or an area.
  | "encroachment" | "bank_erosion" | "waste_weeds" | "ponding" | "work_area";
/** Shape of a point (the server derives it from `geometry`; never sent). */
export type GeometryType = "point" | "line" | "polygon";
/** A drawn line or area: GeoJSON, EPSG:4326, one closed ring (first vertex repeated last). */
export type PointShape = { type: "Polygon"; coordinates: number[][][] } | { type: "LineString"; coordinates: number[][] };
/** Review state of a point (SPEC-B section 3); null = survey point (internal). */
export type ReviewStatus = "pending" | "approved" | "rejected";
export type GpsMethod = "gps" | "map" | "manual";

export type BankType = "earth" | "concrete" | "block" | "gabion" | "natural" | "mixed" | "other";
export type WaterColor = "clear" | "brown" | "green" | "grey" | "black";
export type WaterOdor = "none" | "earthy" | "algae" | "rotten";
export type Flow = "none" | "slow" | "moderate" | "fast";
export type Finding =
  | "pipe" | "weir" | "bridge" | "gate" | "pump" | "trash" | "encroachment"
  | "erosion" | "sediment" | "vegetation" | "flood_mark" | "other";
export type BankSide = "left" | "right" | "both" | "center";
export type Condition = "good" | "fair" | "poor" | "damaged";

export interface PointAttributes {
  bank_type?: BankType;
  width_m?: number;
  depth_m?: number;
  bank_height_m?: number;
  water_color?: WaterColor;
  water_odor?: WaterOdor;
  flow?: Flow;
  findings?: Finding[];
  bank_side?: BankSide;
  pipe_diameter_mm?: number;
  outfall_flowing?: boolean;
  outfall_source?: string;
  structure_kind?: string;
  condition?: Condition;
  informant?: string;
}

export interface Photo {
  id: string;
  point_id: string;
  filename: string;
  mime_type: string;
  file_size_bytes: number;
  width: number | null;
  height: number | null;
  caption: string | null;
  exif_lat: number | null;
  exif_lng: number | null;
  exif_captured_at: string | null;
  uploaded: boolean;
  view_url: string | null;
  thumb_url?: string | null;
  created_at: string;
}

/** Street-level photo near a point (GET /external/street-photos; KartaView, CC BY-SA). */
export interface StreetPhoto {
  id: string;
  lat: number;
  lng: number;
  distance_m: number;
  heading: number | null;
  taken_at: string | null;
  thumb_url: string;
  image_url: string;
  page_url: string | null;
}
export interface StreetPhotos {
  photos: StreetPhoto[];
  radius_m: number;
  stale: boolean;
  attribution: string;
}

/** Live readings around a project (GET /external/water-status). */
export interface CanalSensor {
  id: number;
  name: string;
  lat: number;
  lng: number;
  active: boolean;
  water_level_m: number | null;
  observed_at: string | null;
  age_hours: number | null;
  status_label: string | null;
  status_color: string | null;
  bank_capacity_percent: number | null;
  bank_height_m: number | null;
  warning_m: number | null;
  critical_m: number | null;
  page_url: string | null;
}
export interface RiverLevel {
  id: number;
  code: string | null;
  name: string;
  agency: string | null;
  distance_m: number;
  observed_at: string | null;
  age_hours: number | null;
  level_msl: number | null;
  below_bank_m: number | null;
  critical_msl: number | null;
  discharge_cms: number | null;
}
export interface RainGauge {
  id: number;
  code: string | null;
  name: string;
  distance_m: number;
  rain_24h_mm: number | null;
  observed_at: string | null;
}
export interface WaterStatus {
  generated_at: string;
  canal_sensors: CanalSensor[];
  river_levels: RiverLevel[];
  rain: RainGauge[];
  rain_max_24h_mm: number | null;
  errors: Record<string, string>;
  sources: { name: string; url: string }[];
}

/** One survey-log entry (see GET /projects/{id}/activity and /points/{pid}/history). */
export interface PointEventChange {
  field: string;
  old: unknown;
  new: unknown;
  distance_m?: number;
  /** field "geometry": the measures before and after the shape change. */
  old_area_m2?: number | null;
  new_area_m2?: number | null;
  old_length_m?: number | null;
  new_length_m?: number | null;
}
export interface PointEvent {
  id: string;
  point_id: string;
  point_code: string;
  point_deleted: boolean;
  /** "review": approve/reject of a report (SPEC-B section 6). */
  action: "create" | "update" | "move" | "photo_add" | "photo_delete" | "delete" | "review";
  changes: PointEventChange[] | { filename?: string } | null;
  user_id: string | null;
  user_name: string | null;
  created_at: string;
}

export interface Point {
  id: string;
  project_id: string;
  code: string;
  point_type: PointType;
  title: string | null;
  observed_at: string;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  gps_method: GpsMethod | null;
  chainage_m: number | null;
  chainage_label?: string | null;
  offset_m: number | null;
  segment_key: string | null;
  attributes: PointAttributes | null;
  notes: string | null;
  client_id: string | null;
  created_by: string | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at: string;
  photos: Photo[];
  photo_count?: number;
  thumb_url?: string | null;
  /** SPEC-B section 6; absent from older servers. */
  review_status?: ReviewStatus | null;
  reviewed_at?: string | null;
  review_note?: string | null;
  /** The caller created this point. */
  is_mine?: boolean;
  /** Report points only: derived by the server from severity and extent (SPEC-B addendum 1). */
  urgent?: boolean;
  /** Lines and areas (absent from older servers = "point"); lat/lng are then the representative point. */
  geometry_type?: GeometryType | null;
  geometry?: PointShape | null;
  /** UTM 47N metres / square metres, computed by the server. */
  length_m?: number | null;
  area_m2?: number | null;
  chainage_from_m?: number | null;
  chainage_to_m?: number | null;
  chainage_from_label?: string | null;
  chainage_to_label?: string | null;
}

export interface CreatePointPayload {
  point_type: PointType;
  observed_at: string;
  lat: number;
  lng: number;
  accuracy_m?: number | null;
  gps_method?: GpsMethod;
  title?: string | null;
  attributes?: PointAttributes;
  notes?: string | null;
  client_id?: string;
  /** A drawn line / area: the server then derives lat/lng itself (the ones sent are only this device's preview). */
  geometry?: PointShape;
}

export type UpdatePointPayload = Partial<Omit<CreatePointPayload, "client_id" | "geometry">> & {
  /** A new shape; null = back to a plain point. */
  geometry?: PointShape | null;
};

export interface PointsFilter {
  type?: PointType;
  segment?: string;
  from?: string;
  to?: string;
  q?: string;
  /** SPEC-B section 6: GET /points?review_status=… */
  review_status?: ReviewStatus;
  /** SPEC-B section 6: GET /points?mine=1 */
  mine?: boolean;
}

export interface PhotoUploadSlot {
  photo_id: string;
  upload_url: string;
  method: "PUT";
  headers: Record<string, string>;
  filename: string;
  expires_in: number;
}

export interface PhotoCompletePayload {
  width: number;
  height: number;
  exif_lat?: number | null;
  exif_lng?: number | null;
  exif_captured_at?: string | null;
  caption?: string | null;
}

// ---------------------------------------------------------------- agencies

export type ChecklistStatus = "pending" | "requested" | "received" | "na";

export interface AgencyContact {
  name: string;
  role?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface ChecklistItem {
  key: string;
  label: string;
  status: ChecklistStatus;
  note?: string | null;
}

export interface Agency {
  id: string;
  project_id?: string;
  name: string;
  short_name: string | null;
  visit_date: string | null;
  visit_label: string | null;
  contacts: AgencyContact[];
  key_answers: Record<string, string>;
  agreements: string | null;
  notes: string | null;
  checklist: ChecklistItem[];
  sort_order: number;
  created_at?: string;
  updated_at?: string;
}

export type AgencyPayload = Partial<Omit<Agency, "id" | "project_id" | "created_at" | "updated_at">>;

// ---------------------------------------------------------------- dashboard

export interface DashboardTotals {
  points: number;
  points_today: number;
  outfalls: number;
  outfalls_flowing: number;
  photos: number;
  photos_today: number;
  layers: number;
  files: number;
  agencies: number;
}

export interface DashboardSegment {
  key: string;
  name: string;
  color: string;
  count: number;
  outfalls: number;
}

export interface DashboardCoverage {
  centerline_length_m: number | null;
  covered_m: number;
  covered_pct: number;
  intervals: [number, number][];
}

export interface DashboardAgency {
  id: string;
  name: string;
  short_name: string | null;
  visit_label: string | null;
  answered: number;
  docs_received: number;
  docs_total: number;
}

export interface Dashboard {
  totals: DashboardTotals;
  by_type: Partial<Record<PointType, number>>;
  by_day: { date: string; count: number }[];
  by_segment: DashboardSegment[];
  coverage: DashboardCoverage;
  agencies: DashboardAgency[];
  recent: Point[];
}

export type ExportFormat = "kml" | "geojson" | "csv";
