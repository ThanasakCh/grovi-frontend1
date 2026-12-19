import axios, { type AxiosError } from "axios";
import type {
  AnswerPatch,
  AreaAnswer,
  AreaPoint,
  AreaShape,
  GuidanceCounts,
  SinceLatest,
  Check,
  CheckAnswer,
  CheckPoint,
  CheckReport,
  CheckSize,
  Confidence,
  RoundDetail,
  ShapeOpBody,
  SkipReason,
  AreaJob,
  ClassList,
  EngineStatus,
  Evidence,
  InterpSet,
  Item,
  ItemsPage,
  Job,
  JobType,
  NewItem,
  Polygon,
  PracticeAnswer,
  PracticeList,
  AiPolicy,
} from "./types";

// Every call goes through the app's axios (bearer token, refresh). The server answers {"detail": "<Thai> / <English>"}.

export class InterpError extends Error {
  status: number | null;
  /** 409 with the server's current item (answer conflict). */
  item: Item | null;
  network: boolean;
  constructor(message: string, status: number | null, item: Item | null = null, network = false) {
    super(message);
    this.name = "InterpError";
    this.status = status;
    this.item = item;
    this.network = network;
  }
}

/** Pick the Thai or English half of a "<Thai> / <English>" server message. */
export function pickLang(text: string, lang: "TH" | "EN"): string {
  const parts = text.split(" / ");
  if (parts.length < 2) return text;
  const thai = /[฀-๿]/;
  if (!thai.test(parts[0])) return text;
  return lang === "TH" ? parts[0].trim() : parts.slice(1).join(" / ").trim();
}

function toError(err: unknown): InterpError {
  if (err instanceof InterpError) return err;
  const e = err as AxiosError<{ detail?: unknown }>;
  const status = e?.response?.status ?? null;
  if (status === null) return new InterpError("network", null, null, true);
  const detail = e.response?.data?.detail as unknown;
  if (typeof detail === "string") return new InterpError(detail, status);
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const d = detail as { message?: string; item?: Item };
    return new InterpError(d.message ?? `HTTP ${status}`, status, d.item ?? null);
  }
  if (Array.isArray(detail)) {
    const msgs = detail
      .map((d: { msg?: string; loc?: unknown[] }) => {
        const where = Array.isArray(d?.loc) ? d.loc.filter((x) => x !== "body").join(".") : "";
        const msg = String(d?.msg ?? "").replace(/^Value error,\s*/i, "");
        return where ? `${where}: ${msg}` : msg;
      })
      .filter(Boolean);
    return new InterpError(msgs.join(" • ") || `HTTP ${status}`, status);
  }
  return new InterpError(`HTTP ${status}`, status);
}

async function call<T>(fn: () => Promise<{ data: T }>): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw toError(err);
  }
}

const B = "/interpretation";

export const getStatus = () => call(() => axios.get<EngineStatus>(`${B}/status`));
export const getClasses = () => call(() => axios.get<ClassList>(`${B}/classes`));
export const getAccuracy = () => call(() => axios.get<Record<string, unknown>>(`${B}/accuracy`));

export const listSets = () => call(() => axios.get<{ sets: InterpSet[] }>(`${B}/sets`)).then((r) => r.sets);
export const getSet = (id: string) => call(() => axios.get<InterpSet>(`${B}/sets/${id}`));
export const createSet = (body: { name: string; note?: string; ai_policy: AiPolicy }) =>
  call(() => axios.post<InterpSet>(`${B}/sets`, body));
export const updateSet = (id: string, body: { name?: string; note?: string; ai_policy?: AiPolicy }) =>
  call(() => axios.patch<InterpSet>(`${B}/sets/${id}`, body));
export const deleteSet = (id: string) => call(() => axios.delete<{ id: string; deleted: boolean; items: number }>(`${B}/sets/${id}`));

export const listItems = (setId: string, params: { status?: string; crop?: string; offset?: number; limit?: number }) =>
  call(() => axios.get<ItemsPage>(`${B}/sets/${setId}/items`, { params }));
export const createItems = (setId: string, items: NewItem[]) =>
  call(() => axios.post<{ created: number; items: Item[] }>(`${B}/sets/${setId}/items`, { items }));

export const getItem = (id: string) => call(() => axios.get<Item>(`${B}/items/${id}`));
export const patchItem = (id: string, body: AnswerPatch) => call(() => axios.patch<Item>(`${B}/items/${id}`, body));
export const deleteItem = (id: string) => call(() => axios.delete<{ id: string; deleted: boolean }>(`${B}/items/${id}`));
export const analyzeItem = (id: string, types: ("photo" | "satellite")[], year?: number | null) =>
  call(() => axios.post<{ jobs: Job[] }>(`${B}/items/${id}/analyze`, year ? { types, year } : { types }));
export const analyzeSet = (setId: string, body: { types?: ("photo" | "satellite")[]; year?: number }) =>
  call(() =>
    axios.post<{ queued: number; skipped_limit: number; skipped: Record<string, number>; open_jobs: number; max_open_jobs: number }>(
      `${B}/sets/${setId}/analyze`,
      body,
    ),
  );
/** Shows the AI opinion: the only way the page ever receives AI values of an item. */
export const revealItem = (id: string) => call(() => axios.post<Item>(`${B}/items/${id}/reveal`));
export const getEvidence = (id: string) => call(() => axios.get<Evidence>(`${B}/items/${id}/evidence`));

export const createArea = (body: { geometry: Polygon; year: number; name?: string }) =>
  call(() => axios.post<Job>(`${B}/areas`, body));
export const listAreas = () => call(() => axios.get<{ areas: AreaJob[]; limit: number }>(`${B}/areas`)).then((r) => r.areas);
/** Soft delete: an open job is cancelled, and the job leaves the list. */
export const deleteArea = (id: string) => call(() => axios.delete<{ id: string; deleted: boolean; status: string }>(`${B}/areas/${id}`));
export const getJob = (id: string) => call(() => axios.get<Job>(`${B}/jobs/${id}`));
/** Queue the season pictures of one's own finished area job; an open pictures job is returned instead of a second. */
export const queueAreaPictures = (id: string) => call(() => axios.post<Job>(`${B}/areas/${id}/pictures`));
export const cancelJob = (id: string) => call(() => axios.post<Job>(`${B}/jobs/${id}/cancel`));
export const retryJob = (id: string) => call(() => axios.post<Job>(`${B}/jobs/${id}/retry`));
export const jobToSet = (id: string, start: number, body: { set_id: string; year?: number; round?: number; indexes?: number[] }) =>
  call(() =>
    axios.post<{ created: number; rejected: number; skipped?: number; next_start: number | null; total_features: number; set_id: string; round?: number; items?: { id: string; seq: number; source_index: number | null; existing?: boolean }[] }>(
      `${B}/jobs/${id}/to-set`,
      body,
      { params: { start } },
    ),
  );

// ---- area jobs after the first pass: guided re-runs, edited shapes, point answers, accuracy checks (own jobs only)
/** Queue a re-run guided by the answers; an open re-run job is returned instead of a second one. */
export const rerunArea = (id: string) => call(() => axios.post<Job>(`${B}/areas/${id}/rerun`, {}));
export const getRound = (id: string, n: number) => call(() => axios.get<RoundDetail>(`${B}/areas/${id}/rounds/${n}`));
/** Every plot of this job sent to a person, with its answer state (one call instead of reading every set). */
/** The plots of an area job sent to a person; newer servers add what a re-run would use now (`guidance`, counted like
 * the re-run) and what changed since the latest round took its answers (`since_latest`). */
export const areaAnswers = (id: string) =>
  call(() => axios.get<{ area_job_id: string; answers: AreaAnswer[]; guidance?: GuidanceCounts | null; since_latest?: SinceLatest | null }>(`${B}/areas/${id}/answers`));
export const listShapes = (id: string) => call(() => axios.get<{ shapes: AreaShape[]; max: number; replaced_features?: { round: number; index: number }[] }>(`${B}/areas/${id}/shapes`));
export const createShapeOp = (id: string, body: ShapeOpBody) => call(() => axios.post<{ op_id: string; shapes: AreaShape[] }>(`${B}/areas/${id}/shapes`, body));
export const patchShape = (id: string, sid: string, body: { geometry?: Polygon; crop_key?: string | null; confidence?: Confidence | null; note?: string | null }) =>
  call(() => axios.patch<AreaShape>(`${B}/areas/${id}/shapes/${sid}`, body));
/** Undo the whole operation the shape belongs to; the plots it replaced come back. */
export const undoShapeOp = (id: string, sid: string) => call(() => axios.delete<{ op_id: string; undone: number; restored: string[] }>(`${B}/areas/${id}/shapes/${sid}`));
export const listPoints = (id: string) => call(() => axios.get<{ points: AreaPoint[]; max: number }>(`${B}/areas/${id}/points`));
export const createPoint = (id: string, body: { lon: number; lat: number; crop_key: string; confidence?: Confidence | null; note?: string | null }) =>
  call(() => axios.post<AreaPoint>(`${B}/areas/${id}/points`, body));
export const deletePoint = (id: string, pid: string) => call(() => axios.delete<{ id: string; deleted: boolean }>(`${B}/areas/${id}/points/${pid}`));

export const createCheck = (id: string, body: { size: CheckSize; round?: number }) => call(() => axios.post<Check>(`${B}/areas/${id}/check`, body));
export const listChecks = (id: string) => call(() => axios.get<{ checks: Check[] }>(`${B}/areas/${id}/checks`)).then((r) => r.checks);
export const getCheck = (cid: string) => call(() => axios.get<Check>(`${B}/checks/${cid}`));
export const discardCheck = (cid: string) => call(() => axios.delete<{ id: string; status: string }>(`${B}/checks/${cid}`));
export const answerCheckPoint = (cid: string, pid: string, body: CheckAnswer) => call(() => axios.patch<CheckPoint>(`${B}/checks/${cid}/points/${pid}`, body));
export const skipCheckPoint = (cid: string, pid: string, body: { reason: SkipReason; note?: string | null }) =>
  call(() => axios.post<{ skipped: string; replacement: CheckPoint | null }>(`${B}/checks/${cid}/points/${pid}/skip`, body));
export const lockCheck = (cid: string) => call(() => axios.post<Check>(`${B}/checks/${cid}/lock`));
export const checkReport = (cid: string, round?: number) => call(() => axios.get<CheckReport>(`${B}/checks/${cid}/report`, { params: round ? { round } : {} }));
export const exportCheck = (cid: string, what: "points" | "report", round?: number) =>
  downloadFile(`${B}/checks/${cid}/export`, { what, ...(round ? { round } : {}) }, "accuracy_check.csv");

export const getPractice = () => call(() => axios.get<PracticeList>(`${B}/practice`));
export const answerPractice = (n: number, answer: string) =>
  call(() => axios.post<PracticeAnswer>(`${B}/practice/answers`, { n, answer }));
/** The practice image needs the bearer header: fetched as a blob, shown through an object URL. */
export const practiceImage = (n: number) =>
  call(() => axios.get<Blob>(`${B}/practice/${n}/image`, { responseType: "blob" }));

// ------------------------------------------------------------------ photo upload
export interface UploadSlot {
  item_id: string;
  upload_url: string;
  method: string;
  headers: Record<string, string>;
  expires_in: number;
  max_bytes: number;
}
export const photoUploadUrl = (
  setId: string,
  body: { content_type: string; file_size_bytes: number; client_ref?: string; year?: number; lon?: number | null; lat?: number | null },
) => call(() => axios.post<UploadSlot>(`${B}/sets/${setId}/photos/upload-url`, body));
export const photoComplete = (setId: string, itemId: string) =>
  call(() => axios.post<Item>(`${B}/sets/${setId}/photos/${itemId}/complete`, {}));

/** PUT the bytes to the signed link (R2 or local dev). No bearer header and no cookies go along. */
export function putBytes(slot: UploadSlot, file: Blob, onProgress: (f: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(slot.method || "PUT", slot.upload_url);
    xhr.withCredentials = false;
    for (const [k, v] of Object.entries(slot.headers ?? {})) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else {
        let msg = `HTTP ${xhr.status}`;
        try {
          const d = JSON.parse(xhr.responseText)?.detail;
          if (typeof d === "string") msg = d;
        } catch {
          // not JSON (R2 answers XML)
        }
        reject(new InterpError(msg, xhr.status));
      }
    };
    xhr.onerror = () => reject(new InterpError("network", null, null, true));
    xhr.onabort = () => reject(new InterpError("aborted", null));
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(file);
  });
}

// ------------------------------------------------------------------ export
export const exportSet = (setId: string, format: "csv" | "geojson", includeAi: boolean) =>
  downloadFile(`${B}/sets/${setId}/export`, { format, include_ai: includeAi ? 1 : 0 }, `interpretation.${format === "csv" ? "csv" : "geojson"}`);

/** GET a file (blob) with the server's file name from Content-Disposition. */
async function downloadFile(url: string, params: Record<string, string | number>, fallback: string): Promise<{ blob: Blob; filename: string }> {
  try {
    const res = await axios.get<Blob>(url, { params, responseType: "blob" });
    const cd = String(res.headers["content-disposition"] ?? "");
    const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) ?? /filename="?([^";]+)"?/i.exec(cd);
    const filename = m ? decodeURIComponent(m[1]) : fallback;
    return { blob: res.data, filename };
  } catch (err) {
    // A blob error body: read it back as JSON for the server's message.
    const e = err as AxiosError;
    const data = e?.response?.data;
    if (data instanceof Blob) {
      try {
        const j = JSON.parse(await data.text());
        throw new InterpError(typeof j?.detail === "string" ? j.detail : `HTTP ${e.response?.status}`, e.response?.status ?? null);
      } catch (inner) {
        if (inner instanceof InterpError) throw inner;
      }
    }
    throw toError(err);
  }
}

export type { JobType };
