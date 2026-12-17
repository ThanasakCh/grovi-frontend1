// Reading the model scores file (GET /interpretation/accuracy) without trusting its exact shape: the engine
// writes it, and its layout may grow. Unknown parts are ignored; missing numbers stay null (never invented).

export interface ClassScore {
  key: string;
  f1: number | null;
  precision: number | null;
  recall: number | null;
  n: number | null;
  predicted: number | null;
}
export interface TestBlock {
  name: string;
  n: number | null;
  accuracy: number | null;
  macroF1: number | null;
  top3: number | null;
  perClass: ClassScore[];
  confusion: { truth: string; predicted: string; n: number }[];
}
export interface ModelScores {
  model: string | null;
  version: string | null;
  measuredAt: string | null;
  note: string | null;
  unsureThreshold: number | null;
  accuracy: number | null;
  macroF1: number | null;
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
      return { key, f1: num(o.f1), precision: num(o.p ?? o.precision), recall: num(o.r ?? o.recall), n: num(o.n ?? o.support), predicted: num(o.predicted) };
    });
}

function confusionOf(v: unknown): TestBlock["confusion"] {
  if (!Array.isArray(v)) return [];
  return v
    .filter(isObj)
    .map((c) => ({ truth: String(c.true ?? c.truth ?? ""), predicted: String(c.pred ?? c.predicted ?? c.answer ?? ""), n: num(c.n ?? c.count) ?? 0 }))
    .filter((c) => c.truth && c.predicted && c.n > 0);
}

function testOf(name: string, o: Record<string, unknown>): TestBlock | null {
  if (!("per_class" in o) && num(o.accuracy) === null && num(o.macro_f1) === null) return null;
  return {
    name,
    n: num(o.n),
    accuracy: num(o.accuracy),
    macroF1: num(o.macro_f1),
    top3: num(o.top3_accuracy),
    perClass: perClassOf(o.per_class),
    confusion: confusionOf(o.confusion_top ?? o.confusion_pairs),
  };
}

/** One model entry (satellite or ground). Null stays null: "not measured yet". */
export function parseModel(v: unknown): ModelScores | null {
  if (!isObj(v)) return null;
  const tests: TestBlock[] = [];
  const visit = (name: string, o: Record<string, unknown>, depth: number) => {
    const t = testOf(name, o);
    if (t && (t.perClass.length || t.accuracy !== null || t.macroF1 !== null)) tests.push(t);
    if (depth > 1) return;
    for (const [k, s] of Object.entries(o)) if (isObj(s) && k !== "per_class") visit(k, s, depth + 1);
  };
  for (const [k, s] of Object.entries(v)) if (isObj(s)) visit(k, s, 1);
  return {
    model: str(v.model),
    version: str(v.version),
    measuredAt: str(v.measured_at),
    note: str(v.note),
    unsureThreshold: num(v.unsure_threshold),
    accuracy: num(v.accuracy),
    macroF1: num(v.macro_f1),
    tests,
  };
}

export function parseScores(doc: unknown): { satellite: ModelScores | null; ground: ModelScores | null } {
  const o = isObj(doc) ? doc : {};
  return { satellite: parseModel(o.satellite), ground: parseModel(o.ground) };
}

export const pct = (v: number | null) => (v === null ? "–" : `${(v * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`);
