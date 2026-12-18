import type { AiPolicy, Item } from "../types";
import { satLevel } from "./tiers";

// What the AI policy of a set allows on the page. The server enforces all of it; these only decide what to offer.

export type RevealState =
  | { ok: true }
  | { ok: false; reason: "policy_off" | "need_answer" | "no_result" | "dirty" };

/** Can the "ดูความเห็น AI" button be pressed for this item now? */
export function revealState(policy: AiPolicy, item: Pick<Item, "ai_ready" | "answer">, draftDirty: boolean): RevealState {
  if (policy === "off") return { ok: false, reason: "policy_off" };
  if (!item.ai_ready?.photo && !item.ai_ready?.satellite) return { ok: false, reason: "no_result" };
  const a = item.answer;
  const answered = Boolean(a && (a.crop_key != null || a.field_present != null));
  if (policy === "after_answer" && !answered) return { ok: false, reason: "need_answer" };
  // The human answer must be saved first, so "first answer" on the server is really the human's own.
  if (policy === "after_answer" && draftDirty) return { ok: false, reason: "dirty" };
  return { ok: true };
}

/** Photo analysis by AI is refused with policy off; satellite then gives evidence only. */
export const canAnalyzePhoto = (policy: AiPolicy) => policy !== "off";
export const satelliteIsEvidenceOnly = (policy: AiPolicy) => policy === "off";
/** The export may carry AI columns only when the policy is not off. */
export const canExportAi = (policy: AiPolicy) => policy !== "off";

export type Verdict = "agree" | "disagree" | "agree_group" | "disagree_group" | "unsure" | "none";

/**
 * Do human and AI disagree on the crop? Only top-1 counts; an "unsure" AI never counts as agreement.
 * A satellite answer at group level (tiered answer) is compared at group level: the group of the human's crop
 * against the AI's group. Without `level` the old rule applies (unsure or top-1 class).
 */
export function disagreement(
  humanCrop: string | null | undefined,
  aiTop: { key: string }[] | undefined,
  unsure: boolean | undefined,
  tier?: { level?: string | null; group?: { key: string } | null; groupOf?: (classKey: string) => string | null | undefined },
): Verdict {
  if (!aiTop?.length || !humanCrop) return "none";
  const level = satLevel({ level: tier?.level, unsure });
  if (level === "unsure") return "unsure";
  if (level === "group") {
    const aiGroup = tier?.group?.key;
    if (!aiGroup || !tier?.groupOf) return "unsure";
    return tier.groupOf(humanCrop) === aiGroup ? "agree_group" : "disagree_group";
  }
  return aiTop[0].key === humanCrop ? "agree" : "disagree";
}
