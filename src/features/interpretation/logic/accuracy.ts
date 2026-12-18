// Reading the model scores file (GET /interpretation/accuracy) without trusting its exact shape: the engine and
// the supervisor write it, and its layout may grow. Unknown parts are ignored; missing numbers stay null.
//
// Current shape per model (satellite / ground):
//   model, version, measured_at, accuracy, top3, macro_f1, test (plain sentence), note,
//   unseen_region {accuracy, top3, macro_f1, test}, roadside {note}, per_class {key: {f1, precision, recall, n}},
//   sure [{threshold, share, accuracy}], confusion_pairs [{truth, answer, share}],
//   tiers {t1, t2, bar, test, trained {class_share, class_correct, group_share, group_correct, unsure_share,
//          answered_correct, ci95 [lo, hi]}, unseen {…}} (or tiers.py's parts.test_block / parts.test_prov)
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
  /** Tiered answer (class / group / unsure) with the acceptance bar, when measured. */
  tiers: Tiers | null;
}

/** One measured place of the tiered answer: shares of fields per tier (0-1) and how often each tier was right. */
export interface TierPart {
  fields: number | null;
  classShare: number | null;
  classCorrect: number | null;
  groupShare: number | null;
  groupCorrect: number | null;
  unsureShare: number | null;
  /** Right among all answers given (class and group together). */
  answeredCorrect: number | null;
  /** 95% interval of answeredCorrect, when given. */
  ci: [number, number] | null;
}
export interface Tiers {
  t1: number | null;
  t2: number | null;
  /** Acceptance bar for answeredCorrect (0.85 when the file gives none). */
  bar: number;
  test: string | null;
  /** Provinces the model was trained on (other blocks of them). */
  trained: TierPart | null;
  /** Provinces the model never saw. */
  unseen: TierPart | null;
}
export const DEFAULT_BAR = 0.85;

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

const SPECIAL = new Set(["unseen_region", "roadside", "per_class", "sure", "confusion_pairs", "confusion_top", "tiers"]);

function tierPartOf(v: unknown): TierPart | null {
  if (!isObj(v)) return null;
  const o = isObj(v.tiered) ? v.tiered : v; // tiers.py output: parts.<name>.tiered + parts.<name>.ci95
  const ciRaw = Array.isArray(v.ci95) ? v.ci95 : isObj(v.ci95) ? v.ci95.answered_correct : null;
  const ci = Array.isArray(ciRaw) && ciRaw.length === 2 && num(ciRaw[0]) !== null && num(ciRaw[1]) !== null ? ([ciRaw[0], ciRaw[1]] as [number, number]) : null;
  const part: TierPart = {
    fields: num(o.fields),
    classShare: num(o.class_share),
    classCorrect: num(o.class_correct),
    groupShare: num(o.group_share),
    groupCorrect: num(o.group_correct),
    unsureShare: num(o.unsure_share),
    answeredCorrect: num(o.answered_correct),
    ci,
  };
  return part.answeredCorrect === null && part.classShare === null ? null : part;
}

/** The tiered-answer block (also the output of the engine's tiers.py pasted as is). Null when nothing usable. */
export function parseTiers(v: unknown): Tiers | null {
  if (!isObj(v)) return null;
  const parts = isObj(v.parts) ? v.parts : {};
  const trained = tierPartOf(v.trained ?? parts.test_block);
  const unseen = tierPartOf(v.unseen ?? parts.test_prov);
  if (!trained && !unseen) return null;
  const bar = num(v.bar);
  return { t1: num(v.t1), t2: num(v.t2), bar: bar !== null && bar > 0 && bar <= 1 ? bar : DEFAULT_BAR, test: str(v.test), trained, unseen };
}

/** Does the part reach the bar? Judged on the measured share right; null when not measured. */
export const meetsBar = (p: TierPart | null, bar: number): boolean | null => (p && p.answeredCorrect !== null ? p.answeredCorrect >= bar : null);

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
    tiers: parseTiers(v.tiers),
  };
}

/** Both models; a `tiers` block at the top of the file belongs to the satellite model. */
export function parseScores(doc: unknown): { satellite: ModelScores | null; ground: ModelScores | null } {
  const o = isObj(doc) ? doc : {};
  const satellite = parseModel(o.satellite);
  if (satellite && !satellite.tiers) satellite.tiers = parseTiers(o.tiers);
  return { satellite, ground: parseModel(o.ground) };
}

export const pct = (v: number | null) => (v === null ? "–" : `${(v * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`);
/** "67 จาก 100" style: a share as a whole number out of 100. */
export const outOf100 = (v: number | null) => (v === null ? null : Math.round(v * 100));
