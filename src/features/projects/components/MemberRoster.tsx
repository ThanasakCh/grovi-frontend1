import { useEffect, useMemo, useState } from "react";
import type { Project, ProjectMember } from "../types";
import { roleLabelKey } from "../accessApi";
import { useT } from "../strings";
import { Pager } from "./Pager";

/** Members shown per page: the card stays short however big the team is. */
export const MEMBERS_PER_PAGE = 3;
const ROLE_ORDER: Record<ProjectMember["role"], number> = { owner: 0, admin: 1, editor: 2, viewer: 3 };

/** Owner first, then Admin, Editor, Viewer; within a role by name (Thai-aware). */
export function sortMembers(members: ProjectMember[]) {
  return [...members].sort(
    (a, b) =>
      (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) ||
      (a.name || a.email || "").localeCompare(b.name || b.email || "", "th"),
  );
}

/**
 * Read-only roster of the project's members (names and roles; emails only when the server sends them, i.e. to a
 * system admin). SPEC-B matrix row 4 and addendum 2: viewer and up see it; roles are changed only in the system
 * admin page. The server sends an empty list below viewer. Sorted by role and paged, 3 per page.
 */
export default function MemberRoster({ project, testId = "members-roster" }: { project: Project; testId?: string }) {
  const { t } = useT();
  const sorted = useMemo(() => sortMembers(project.members), [project.members]);
  const pages = Math.max(1, Math.ceil(sorted.length / MEMBERS_PER_PAGE));
  const [page, setPage] = useState(1);
  // Another project starts on its first page; a shorter list never leaves the page past its end.
  useEffect(() => setPage(1), [project.id]);
  const current = Math.min(page, pages);
  const shown = sorted.slice((current - 1) * MEMBERS_PER_PAGE, current * MEMBERS_PER_PAGE);
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">{t("membersAdminPageOnly")}</p>
      {sorted.length === 0 ? (
        <p className="text-sm text-slate-500">{t("noData")}</p>
      ) : (
        <>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200" data-testid={testId}>
            {shown.map((m) => {
              const who = m.name || m.email || t("memberEmailHidden");
              return (
                <li key={m.user_id} className="flex items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900 truncate">{who}</div>
                    {m.name && m.email && <div className="text-xs text-slate-600 truncate">{m.email}</div>}
                  </div>
                  <span className="text-xs font-semibold rounded-full px-2 py-0.5 bg-slate-100 text-slate-700 shrink-0">{t(roleLabelKey(m.role, { member: true }))}</span>
                </li>
              );
            })}
          </ul>
          {sorted.length > MEMBERS_PER_PAGE && (
            <Pager
              page={current}
              pages={pages}
              countText={t("membersCount", { n: sorted.length })}
              onPage={setPage}
              label={t("membersPager")}
              prevAria={t("membersPrevAria")}
              nextAria={t("membersNextAria")}
              testId={testId}
            />
          )}
        </>
      )}
    </div>
  );
}
