import type {
  AdminProjectRow, ProjectEffectiveRole, ProjectMemberRole, ProjectMembershipEntry, ProjectSharing,
} from "./services/adminApi";

/*
 * Shared by the "สิทธิ์ในโปรเจกต์" panel (UserProjectRoles.tsx) and the project-role column of the Users page,
 * so the two always show the same options and wording.
 */

/** Value of a role select: a member role, "owner" (transfer ownership) or "none" (no membership). */
export type ProjectRoleChoice = ProjectMemberRole | "owner" | "none";

export const MEMBER_ROLE_OPTIONS: { value: ProjectRoleChoice; label: string }[] = [
  { value: "none", label: "ไม่มี" },
  { value: "viewer", label: "Viewer (ดูได้อย่างเดียว)" },
  { value: "editor", label: "Editor (ทีมงาน)" },
  { value: "admin", label: "Admin (ผู้ดูแล)" },
  { value: "owner", label: "Owner (เจ้าของโครงการ)" },
];

/** Short text of a select value, for the narrow desktop column (the option list keeps the full labels). */
export const SHORT_ROLE_LABEL: Record<ProjectRoleChoice, string> = {
  none: "ไม่มี", viewer: "Viewer", editor: "Editor", admin: "Admin", owner: "Owner",
};

/** Current value of a role select for one user in one project. */
export const roleChoiceOf = (row: { is_owner: boolean; member_role: ProjectMemberRole | null }): ProjectRoleChoice =>
  row.is_owner ? "owner" : row.member_role ?? "none";

/** Role sent to PUT /projects/admin/memberships for a select value ("none" → null). */
export const roleForChoice = (choice: ProjectRoleChoice): ProjectMemberRole | "owner" | null => (choice === "none" ? null : choice);

/**
 * Confirmation text for a change that moves ownership, or null when the change needs no confirmation.
 * Choosing Owner transfers ownership (the previous owner becomes project Admin); moving the current owner to any
 * other role leaves the project without an owner.
 */
export function ownershipConfirmText(
  from: ProjectRoleChoice, to: ProjectRoleChoice, projectName: string, userName: string, oldOwnerName: string | null,
): string | null {
  if (from === to) return null;
  if (to === "owner") {
    return oldOwnerName
      ? `โอนความเป็นเจ้าของ ${projectName} ให้ ${userName}? เจ้าของเดิม (${oldOwnerName}) จะกลายเป็น Admin (ผู้ดูแล) ของโครงการ`
      : `โอนความเป็นเจ้าของ ${projectName} ให้ ${userName}?`;
  }
  if (from === "owner") return `โครงการ ${projectName} จะไม่มีเจ้าของ จนกว่าจะเลือกเจ้าของใหม่ ดำเนินการต่อ?`;
  return null;
}

export const SHARING_TEXT: Record<ProjectSharing, string> = {
  shared: "เปิดร่วม (shared)",
  members: "เฉพาะสมาชิก (members)",
};

export const OWNER_TEXT = "Owner (เจ้าของโครงการ)";
export const SYSTEM_ADMIN_TEXT = "Admin (ผู้ดูแลระบบ)";

/**
 * Thai text of the role a user really has in a project. `short` drops the "· โปรเจกต์เปิดร่วม" note
 * (the Users-page column has no room for it).
 */
export function effectiveRoleText(
  role: ProjectEffectiveRole | null,
  memberRole: ProjectMemberRole | null,
  systemAdmin: boolean,
  short = false,
): string {
  switch (role) {
    case "owner": return OWNER_TEXT;
    case "admin": return systemAdmin && !memberRole ? SYSTEM_ADMIN_TEXT : "Admin (ผู้ดูแล)";
    case "editor": return "Editor (ทีมงาน)";
    case "viewer": return "Viewer (ดูได้อย่างเดียว)";
    case "contributor": return short ? "Contributor (ผู้แจ้งเหตุ)" : "Contributor (ผู้แจ้งเหตุ) · โปรเจกต์เปิดร่วม";
    default: return "มองไม่เห็นโปรเจกต์นี้";
  }
}

/** localStorage key of the project chosen above the Users table. */
export const USERS_PROJECT_STORAGE_KEY = "grovi.admin.usersProject";

/**
 * Project shown in the Users-page column: the stored choice if it still exists, else MAEKHA-DEMO,
 * else the first Mae Kha template project, else the first project. null when there is no project.
 */
export function pickUsersProject(projects: Pick<AdminProjectRow, "project_id" | "code" | "template">[], storedId: string | null): string | null {
  if (!projects.length) return null;
  if (storedId && projects.some((p) => p.project_id === storedId)) return storedId;
  const demo = projects.find((p) => p.code === "MAEKHA-DEMO") ?? projects.find((p) => p.template === "mae_kha") ?? projects[0];
  return demo.project_id;
}

/** What the column shows for one user: owner chip, system-admin chip, or a member role / none. */
export type ProjectRoleKey = "owner" | "admin" | "editor" | "viewer" | "none";

export function projectRoleKey(entry: Pick<ProjectMembershipEntry, "is_owner" | "effective_role">, systemAdmin: boolean): ProjectRoleKey {
  if (entry.is_owner) return "owner";
  if (systemAdmin) return "admin";
  switch (entry.effective_role) {
    case "owner": return "owner";
    case "admin": return "admin";
    case "editor": return "editor";
    case "viewer": return "viewer";
    default: return "none";
  }
}

export const PROJECT_ROLE_FILTER_OPTIONS: { value: ProjectRoleKey | "all"; label: string }[] = [
  { value: "all", label: "สิทธิ์ในโครงการ (ทั้งหมด)" },
  { value: "owner", label: "Owner" },
  { value: "admin", label: "Admin" },
  { value: "editor", label: "Editor" },
  { value: "viewer", label: "Viewer" },
  { value: "none", label: "ไม่มี / Contributor" },
];

/**
 * Does a user pass the project-role filter? `entry` undefined = no data for this user in the chosen project
 * (not loaded yet, or the user is newer than the data): such a user matches only "all".
 */
export function matchesProjectRoleFilter(
  filter: ProjectRoleKey | "all",
  entry: Pick<ProjectMembershipEntry, "is_owner" | "effective_role"> | undefined,
  systemAdmin: boolean,
): boolean {
  if (filter === "all") return true;
  if (!entry) return false;
  return projectRoleKey(entry, systemAdmin) === filter;
}
