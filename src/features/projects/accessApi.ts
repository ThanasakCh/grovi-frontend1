import type {
  LayerVisibility, Project, ProjectAccessPayload, ProjectCapabilities, ProjectPages, ProjectRole, ViewAsRole,
} from "./types";
import type { StringKey } from "./strings";
import { getViewAs, isViewAsRole } from "./viewAs";

/**
 * Access layer of the project workspace (SPEC-B sections 1, 2, 6).
 *
 * The server sends `project.access` (pages and capabilities of the effective role). An older server does not:
 * then `deriveAccess` builds the same structure from the role with the matrix of SPEC-B section 2, so every
 * screen reads one object either way. The server stays the authority: this only decides what the UI offers.
 *
 * Stable API for other screens: `accessOf(project)` and the type `ProjectAccess`. Inside the workspace use
 * `useWorkspace().access` (the same object, built once per project load).
 */

export type { LayerVisibility, ProjectCapabilities, ProjectPages, ProjectRole, ViewAsRole };

export type CapabilityKey = keyof ProjectCapabilities;
export type PageKey = keyof ProjectPages;

/** Capabilities that change data. While View-as is active none of them is offered (`mayWrite`). */
export const WRITE_CAPABILITIES: readonly CapabilityKey[] = [
  "create_report", "create_survey_point", "review_reports", "edit_layers", "manage_members", "set_visibility", "manage_settings",
];

export interface ProjectAccess {
  /** Effective role: the View-as role while a preview is active, else the caller's own role. */
  role: ProjectRole;
  /** The caller's own role. */
  real_role: ProjectRole;
  /** Active View-as role, or null. */
  view_as: ViewAsRole | null;
  /** guest 0, contributor 1, viewer 2, editor 3, admin/owner 4. */
  rank: number;
  /** Layer Visibility labels the effective role may see. */
  levels: LayerVisibility[];
  pages: ProjectPages;
  /** Capabilities of the effective role (what it may see and do; during View-as nothing may be written, see readOnly). */
  can: Required<ProjectCapabilities>;
  /** True while View-as is active: the UI offers no write action at all (the server answers 409 anyway). */
  readOnly: boolean;
  /** "server": read from project.access; "derived": built locally from the role (older server). */
  source: "server" | "derived";
}

export const ROLE_RANK: Record<ProjectRole, number> = {
  guest: 0, contributor: 1, viewer: 2, editor: 3, admin: 4, owner: 4,
};

const ROLES = Object.keys(ROLE_RANK) as ProjectRole[];
const isRole = (v: unknown): v is ProjectRole => typeof v === "string" && (ROLES as string[]).includes(v);

/** Admin and owner may preview the project as a lower role. */
export const canUseViewAs = (realRole: ProjectRole) => ROLE_RANK[realRole] >= 4;

/** Layer Visibility levels per rank (SPEC-B section 1). */
export function levelsFor(role: ProjectRole): LayerVisibility[] {
  const r = ROLE_RANK[role];
  if (r >= 4) return ["public", "internal", "restricted"];
  if (r >= 2) return ["public", "internal"];
  return ["public"];
}

/** Pages per role (SPEC-B section 2): map, points and layers for everyone (their content is filtered). */
export function pagesFor(role: ProjectRole): ProjectPages {
  const r = ROLE_RANK[role];
  return { dashboard: r >= 2, map: true, points: true, layers: true, agencies: r >= 3, settings: r >= 4 };
}

/** Who the caller is outside the project (only the system-admin flag matters). */
export interface AccessOptions {
  /** users.role == "admin". SPEC-B addendum 2: only a real system admin manages members and sees their emails. */
  systemAdmin?: boolean;
}

/**
 * Capabilities per role: the matrix of SPEC-B section 2, row by row, with addendum 2 (member management and
 * member emails belong to a real system admin only, never in View-as: pass systemAdmin false then).
 */
export function capabilitiesFor(role: ProjectRole, opts: AccessOptions = {}): Required<ProjectCapabilities> {
  const r = ROLE_RANK[role];
  const sysAdmin = Boolean(opts.systemAdmin) && r >= 4;
  return {
    // Row 3: contributor, editor, admin/owner (not guest, not viewer).
    create_report: role === "contributor" || r >= 3,
    // Row 4: viewer and up.
    see_internal_points: r >= 2,
    see_members: r >= 2,
    // Row 5: editor and up.
    see_others_pending: r >= 3,
    create_survey_point: r >= 3,
    edit_layers: r >= 3,
    files: r >= 3,
    export: r >= 3,
    // Row 6: admin/owner.
    review_reports: r >= 4,
    set_visibility: r >= 4,
    manage_settings: r >= 4,
    // Addendum 2: system admin only (not the owner, not a project-level admin).
    manage_members: sysAdmin,
    see_member_emails: sysAdmin,
  };
}

/** The whole access object for a role, built locally (an older server sends no `access`). */
export function deriveAccess(
  role: ProjectRole,
  realRole: ProjectRole = role,
  viewAs: ViewAsRole | null = null,
  opts: AccessOptions = {},
): ProjectAccess {
  return {
    role,
    real_role: realRole,
    view_as: viewAs,
    rank: ROLE_RANK[role],
    levels: levelsFor(role),
    pages: pagesFor(role),
    // View-as never grants manage_members (the effective role is below admin anyway).
    can: capabilitiesFor(role, viewAs ? {} : opts),
    readOnly: viewAs !== null,
    source: "derived",
  };
}

function fromServer(payload: ProjectAccessPayload, role: ProjectRole, realRole: ProjectRole, viewAs: ViewAsRole | null, opts: AccessOptions): ProjectAccess {
  const derived = capabilitiesFor(role, viewAs ? {} : opts);
  const can = { ...derived };
  // Every key the server sends wins; the three keys the contract does not name fall back to the matrix.
  for (const k of Object.keys(derived) as CapabilityKey[]) {
    const v = payload.can?.[k];
    if (typeof v === "boolean") can[k] = v;
  }
  const pages = { ...pagesFor(role) };
  for (const k of Object.keys(pages) as PageKey[]) {
    const v = payload.pages?.[k];
    if (typeof v === "boolean") pages[k] = v;
  }
  const levels = Array.isArray(payload.levels) ? payload.levels.filter((l): l is LayerVisibility => l === "public" || l === "internal" || l === "restricted") : levelsFor(role);
  return { role, real_role: realRole, view_as: viewAs, rank: ROLE_RANK[role], levels, pages, can, readOnly: viewAs !== null, source: "server" };
}

/**
 * Access of the caller in this project.
 *
 * - Server sent `access`: used as is; `my_role` is the effective role, `real_role` / `view_as` come from the server.
 * - Older server (no `access`): derived from the matrix. The effective role is then the active View-as role of
 *   this project (viewAs.ts, only when the real role is admin/owner and the preview goes down), else `my_role`.
 *
 * `viewAs` defaults to the in-memory View-as of this project; pass it only to compute another case.
 * `opts.systemAdmin` (users.role == "admin") matters only for an older server: it decides manage_members /
 * see_member_emails (SPEC-B addendum 2). Without it those two are false.
 */
export function accessOf(
  project: Pick<Project, "id" | "my_role" | "real_role" | "view_as" | "access">,
  viewAs: ViewAsRole | null = getViewAs(project.id),
  opts: AccessOptions = {},
): ProjectAccess {
  const myRole: ProjectRole = isRole(project.my_role) ? project.my_role : "guest";
  if (project.access) {
    const serverViewAs = isViewAsRole(project.view_as) ? project.view_as : null;
    const realRole = isRole(project.real_role) ? project.real_role : myRole;
    return fromServer(project.access, myRole, realRole, serverViewAs, opts);
  }
  const realRole = isRole(project.real_role) ? project.real_role : myRole;
  if (viewAs && canUseViewAs(realRole) && ROLE_RANK[viewAs] < ROLE_RANK[realRole]) return deriveAccess(viewAs, realRole, viewAs);
  return deriveAccess(myRole, realRole, null, opts);
}

/** A capability that changes data, offered only outside View-as. */
export function mayWrite(access: ProjectAccess, cap: CapabilityKey): boolean {
  return access.can[cap] && !access.readOnly;
}

/**
 * May the caller change this point (PATCH, move, delete, add or remove photos)? The server's `may_edit_point`
 * (backend round 2), so the UI never offers a control the server refuses:
 * - admin/owner: any point;
 * - editor: survey points (no review status) and their own points in any status, never other people's reports;
 * - contributor: their own points while pending;
 * - viewer, guest, and anyone during View-as: none.
 * `mine`: the point's `is_mine` (or, from an older server, created_by === the signed-in user).
 */
export function mayEditPoint(
  access: ProjectAccess,
  point: { review_status?: string | null },
  mine: boolean,
): boolean {
  if (access.readOnly) return false;
  if (access.rank >= 4) return true;
  const status = point.review_status ?? null;
  if (access.can.create_survey_point) return status === null || mine;
  if (access.can.create_report) return mine && status === "pending";
  return false;
}

/**
 * May the effective role see a layer with this Visibility? A layer without one (or with a label this version does
 * not know) counts as Restricted, as on the server (services/project_access.py `Access.sees_level`).
 */
export function canSeeLevel(access: Pick<ProjectAccess, "levels">, visibility: LayerVisibility | string | null | undefined): boolean {
  const level: LayerVisibility = visibility === "public" || visibility === "internal" || visibility === "restricted" ? visibility : "restricted";
  return access.levels.includes(level);
}

/** A member list entry without an email (withheld by the server) gets "", so `m.email` stays a string everywhere. */
export function normalizeProject<T extends Pick<Project, "members">>(project: T): T {
  if (!Array.isArray(project.members)) return { ...project, members: [] };
  if (project.members.every((m) => typeof m.email === "string")) return project;
  return { ...project, members: project.members.map((m) => ({ ...m, email: typeof m.email === "string" ? m.email : "" })) };
}

/**
 * strings.ts key of a role. "admin" reads "system admin" when it comes from the caller's system role
 * (users.role == "admin": the server gives a system admin "admin" in every project, before any membership) and
 * "project admin" otherwise (a project member with role admin). Pass `systemAdmin` = the signed-in user's
 * system role is admin; a member row of another person (`member: true`) is always the project role.
 */
export function roleLabelKey(role: ProjectRole, who: { systemAdmin?: boolean; member?: boolean } = {}): StringKey {
  if (role === "admin" && (who.member || !who.systemAdmin)) return "roleProjectAdmin";
  return `role_${role}` as StringKey;
}

/** True when the server answered 409 because View-as is read-only (SPEC-B section 5). */
export function isViewAsReadOnlyError(err: unknown): boolean {
  const e = err as { response?: { status?: number; data?: unknown }; status?: number | null; message?: string } | null;
  if (!e) return false;
  const data = e.response?.data as { code?: unknown } | undefined;
  if (e.response?.status === 409 && data && typeof data === "object" && data.code === "view_as_read_only") return true;
  return e.status === 409 && typeof e.message === "string" && /view_as_read_only/.test(e.message);
}
