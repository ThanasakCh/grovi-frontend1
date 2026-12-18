// Reading the model scores file (GET /interpretation/accuracy) without trusting its exact shape: the engine and
// the supervisor write it, and its layout may grow. Unknown parts are ignored; missing numbers stay null.
//
// Current shape per model (satellite / ground):
//   model, version, measured_at, accuracy, top3, macro_f1, test (plain sentence), note,
//   unseen_region {accuracy, top3, macro_f1, test}, roadside {note}, per_class {key: {f1, precision, recall, n}},
//   sure [{threshold, share, accuracy}], confusion_pairs [{truth, answer, share}]
// Older engine files (nested test blocks such as test_closeup with per_class / confusion_top) are read too.

export interface ClassScore {
  key: string;
  f1: number | null;
  precision: number | null;
  recall: number | null;
  n: number | null;
  predicted: number | null;
}
export interface Confusion {
  truth: string;
  predicted: string;
  /** Share of the true class that went to the predicted class (0-1), when given. */
  share: number | null;
  /** Count, when given. */
  n: number | null;
}
export interface TestBlock {
  name: string;
  /** Plain sentence of what was tested, when given. */
  test: string | null;
  n: number | null;
  accuracy: number | null;
  macroF1: number | null;
  top3: number | null;
  /** Right at the level of the broader group (paddy, field crop, …), when given. */
  groupAccuracy: number | null;
  perClass: ClassScore[];
  confusion: Confusion[];
}
export interface SureRow {
  threshold: number;
  share: number | null;
  accuracy: number | null;
}
export interface ModelScores {
  model: string | null;
  version: string | null;
  measuredAt: string | null;
  note: string | null;
  unsureThreshold: number | null;
  /** The main measurement (top-level numbers), when the file has them. */
  main: TestBlock | null;
  /** The same model on a region it never saw, when given. */
  unseen: TestBlock | null;
  /** A plain warning about road-side photos (ground model), when given. */
  roadsideNote: string | null;
  sure: SureRow[];
  /** Other test blocks of older files. */
  tests: TestBlock[];
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function perClassOf(v: unknown): ClassScore[] {
  if (!isObj(v)) return [];
  return Object.entries(v)
    .filter(([, s]) => isObj(s))
    .map(([key, s]) => {
      const o = s as Record<string, unknown>;
      return { key, f1: num(o.f1), precision: num(o.precision ?? o.p), recall: num(o.recall ?? o.r), n: num(o.n ?? o.support), predicted: num(o.predicted) };
    });
}

function confusionOf(v: unknown): Confusion[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter(isObj)
    .map((c) => ({
      truth: String(c.truth ?? c.true ?? ""),
      predicted: String(c.answer ?? c.pred ?? c.predicted ?? ""),
      share: num(c.share),
      n: num(c.n ?? c.count),
    }))
    .filter((c) => c.truth && c.predicted && ((c.share ?? 0) > 0 || (c.n ?? 0) > 0));
}

function blockOf(name: string, o: Record<string, unknown>): TestBlock {
  return {
    name,
    test: str(o.test),
    n: num(o.n),
    accuracy: num(o.accuracy),
    macroF1: num(o.macro_f1),
    top3: num(o.top3 ?? o.top3_accuracy),
    groupAccuracy: num(o.group_accuracy),
    perClass: perClassOf(o.per_class),
    confusion: confusionOf(o.confusion_pairs ?? o.confusion_top),
  };
}
const hasNumbers = (b: TestBlock) => b.accuracy !== null || b.macroF1 !== null || b.top3 !== null || b.perClass.length > 0;

const SPECIAL = new Set(["unseen_region", "roadside", "per_class", "sure", "confusion_pairs", "confusion_top"]);

/** One model entry (satellite or ground). Null stays null: "not measured yet". */
export function parseModel(v: unknown): ModelScores | null {
  if (!isObj(v)) return null;
  const main = blockOf("main", v);
  const unseenRaw = v.unseen_region;
  const unseen = isObj(unseenRaw) ? blockOf("unseen_region", unseenRaw) : null;
  const tests: TestBlock[] = [];
  const visit = (name: string, o: Record<string, unknown>, depth: number) => {
    const b = blockOf(name, o);
    if (hasNumbers(b)) tests.push(b);
    if (depth > 1) return;
    for (const [k, s] of Object.entries(o)) if (isObj(s) && !SPECIAL.has(k)) visit(k, s, depth + 1);
  };
  for (const [k, s] of Object.entries(v)) if (isObj(s) && !SPECIAL.has(k)) visit(k, s, 1);
  const roadside = isObj(v.roadside) ? str(v.roadside.note) : str(v.roadside);
  const sure = Array.isArray(v.sure)
    ? v.sure.filter(isObj).map((r) => ({ threshold: num(r.threshold) ?? NaN, share: num(r.share), accuracy: num(r.accuracy) })).filter((r) => Number.isFinite(r.threshold))
    : [];
  return {
    model: str(v.model),
    version: str(v.version),
    measuredAt: str(v.measured_at),
    note: str(v.note),
    unsureThreshold: num(v.unsure_threshold),
    main: hasNumbers(main) ? main : null,
    unseen: unseen && hasNumbers(unseen) ? unseen : null,
    roadsideNote: roadside,
    sure,
    tests,
  };
}

export function parseScores(doc: unknown): { satellite: ModelScores | null; ground: ModelScores | null } {
  const o = isObj(doc) ? doc : {};
  return { satellite: parseModel(o.satellite), ground: parseModel(o.ground) };
}

export const pct = (v: number | null) => (v === null ? "–" : `${(v * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`);
/** "67 จาก 100" style: a share as a whole number out of 100. */
export const outOf100 = (v: number | null) => (v === null ? null : Math.round(v * 100));
