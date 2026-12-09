import type { Project } from "../types";
import { roleLabelKey } from "../accessApi";
import { useT } from "../strings";

/**
 * Read-only roster of the project's members (names and roles; emails only when the server sends them, i.e. to a
 * system admin). SPEC-B matrix row 4 and addendum 2: viewer and up see it; roles are changed only in the system
 * admin page. The server sends an empty list below viewer.
 */
export default function MemberRoster({ project, testId = "members-roster" }: { project: Project; testId?: string }) {
  const { t } = useT();
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">{t("membersAdminPageOnly")}</p>
      {project.members.length === 0 ? (
        <p className="text-sm text-slate-500">{t("noData")}</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200" data-testid={testId}>
          {project.members.map((m) => {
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
      )}
    </div>
  );
}
