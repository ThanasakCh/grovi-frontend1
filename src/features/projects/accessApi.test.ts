import { accessOf, capabilitiesFor, deriveAccess, levelsFor, mayEditPoint, mayWrite, normalizeProject, pagesFor, roleLabelKey, ROLE_RANK } from "./accessApi";
import { clearViewAs, getViewAs, isProjectApiUrl, onViewAsSwitch, setViewAs, viewAsRequestHeaders } from "./viewAs";
import type { ProjectRole } from "./types";

// The approved matrix of SPEC-B section 2, written out by hand (columns: guest, contributor, viewer, editor, admin, owner).
const ROLES: ProjectRole[] = ["guest", "contributor", "viewer", "editor", "admin", "owner"];
const row = (...v: number[]) => Object.fromEntries(ROLES.map((r, i) => [r, Boolean(v[i])])) as Record<ProjectRole, boolean>;

const CAN = {
  create_report: row(0, 1, 0, 1, 1, 1),
  see_internal_points: row(0, 0, 1, 1, 1, 1),
  see_members: row(0, 0, 1, 1, 1, 1),
  see_others_pending: row(0, 0, 0, 1, 1, 1),
  create_survey_point: row(0, 0, 0, 1, 1, 1),
  edit_layers: row(0, 0, 0, 1, 1, 1),
  files: row(0, 0, 0, 1, 1, 1),
  export: row(0, 0, 0, 1, 1, 1),
  review_reports: row(0, 0, 0, 0, 1, 1),
  set_visibility: row(0, 0, 0, 0, 1, 1),
  manage_settings: row(0, 0, 0, 0, 1, 1),
  // SPEC-B addendum 2: a real system admin only (see the systemAdmin test below), not owner / project admin.
  manage_members: row(0, 0, 0, 0, 0, 0),
  see_member_emails: row(0, 0, 0, 0, 0, 0),
} as const;

const PAGES = {
  dashboard: row(0, 0, 1, 1, 1, 1),
  map: row(1, 1, 1, 1, 1, 1),
  points: row(1, 1, 1, 1, 1, 1),
  layers: row(1, 1, 1, 1, 1, 1),
  agencies: row(0, 0, 0, 1, 1, 1),
  settings: row(0, 0, 0, 0, 1, 1),
} as const;

const LEVELS: Record<ProjectRole, string[]> = {
  guest: ["public"],
  contributor: ["public"],
  viewer: ["public", "internal"],
  editor: ["public", "internal"],
  admin: ["public", "internal", "restricted"],
  owner: ["public", "internal", "restricted"],
};

describe("derived access mirrors the SPEC-B matrix", () => {
  test.each(ROLES)("%s: every capability", (role) => {
    const can = capabilitiesFor(role);
    expect(Object.keys(can).sort()).toEqual(Object.keys(CAN).sort());
    for (const [cap, byRole] of Object.entries(CAN)) expect([cap, can[cap as keyof typeof can]]).toEqual([cap, byRole[role]]);
  });
  test.each(ROLES)("%s: every page", (role) => {
    const pages = pagesFor(role);
    for (const [page, byRole] of Object.entries(PAGES)) expect([page, pages[page as keyof typeof pages]]).toEqual([page, byRole[role]]);
  });
  test.each(ROLES)("%s: layer levels", (role) => {
    expect(levelsFor(role)).toEqual(LEVELS[role]);
  });
  test("addendum 2: members and emails for a real system admin only, never in View-as", () => {
    expect(capabilitiesFor("admin", { systemAdmin: true })).toMatchObject({ manage_members: true, see_member_emails: true });
    expect(capabilitiesFor("owner", { systemAdmin: false })).toMatchObject({ manage_members: false, see_member_emails: false });
    // A system-admin flag never lifts a lower role.
    expect(capabilitiesFor("editor", { systemAdmin: true }).manage_members).toBe(false);
    expect(deriveAccess("viewer", "admin", "viewer", { systemAdmin: true }).can.manage_members).toBe(false);
    expect(accessOf({ ...base, my_role: "admin" }, null, { systemAdmin: true }).can.manage_members).toBe(true);
    setViewAs("p1", "editor");
    expect(accessOf({ ...base, my_role: "admin" }, undefined, { systemAdmin: true }).can.manage_members).toBe(false);
    clearViewAs();
  });
  test("rank order", () => {
    expect(ROLES.map((r) => ROLE_RANK[r])).toEqual([0, 1, 2, 3, 4, 4]);
  });
});

const base = { id: "p1", real_role: undefined, view_as: undefined, access: undefined } as const;

describe("accessOf", () => {
  afterEach(() => clearViewAs());

  test("older server: derived from my_role", () => {
    const a = accessOf({ ...base, my_role: "viewer" });
    expect(a.source).toBe("derived");
    expect(a.role).toBe("viewer");
    expect(a.readOnly).toBe(false);
    expect(a.pages.dashboard).toBe(true);
    expect(a.pages.agencies).toBe(false);
  });

  test("older server + View-as of an owner: effective role is the preview, read-only", () => {
    setViewAs("p1", "contributor");
    const a = accessOf({ ...base, my_role: "owner" });
    expect(a).toMatchObject({ role: "contributor", real_role: "owner", view_as: "contributor", readOnly: true });
    expect(a.can.create_report).toBe(true);
    expect(mayWrite(a, "create_report")).toBe(false);
    expect(a.pages.dashboard).toBe(false);
  });

  test("View-as of another project or of a non-admin is ignored", () => {
    setViewAs("p2", "guest");
    expect(accessOf({ ...base, my_role: "owner" }).view_as).toBeNull();
    setViewAs("p1", "guest");
    expect(accessOf({ ...base, my_role: "editor" })).toMatchObject({ role: "editor", view_as: null, readOnly: false });
  });

  test("server access wins; missing keys fall back to the matrix", () => {
    const a = accessOf({
      ...base,
      my_role: "viewer",
      real_role: "admin",
      view_as: "viewer",
      access: {
        levels: ["public", "internal"],
        pages: { dashboard: true, map: true, points: true, layers: true, agencies: false, settings: false },
        can: {
          create_report: false, create_survey_point: false, review_reports: false, edit_layers: false, files: false, export: false,
          manage_members: false, set_visibility: false, manage_settings: false, see_others_pending: false,
        },
      },
    });
    expect(a).toMatchObject({ source: "server", role: "viewer", real_role: "admin", view_as: "viewer", readOnly: true });
    expect(a.can.see_members).toBe(true);
    expect(a.can.see_member_emails).toBe(false);
  });

  test("deriveAccess of the same role equals the derived accessOf", () => {
    expect(accessOf({ ...base, my_role: "editor" })).toEqual(deriveAccess("editor"));
  });
});

describe("View-as header", () => {
  afterEach(() => clearViewAs());

  test("GET to the previewed project only", () => {
    expect(viewAsRequestHeaders("get", "/projects/p1/layers")).toBeNull();
    setViewAs("p1", "viewer");
    expect(viewAsRequestHeaders("get", "/projects/p1/layers")).toEqual({ "X-Grovi-View-As": "viewer" });
    expect(viewAsRequestHeaders(undefined, "http://localhost:8000/projects/p1/layers/x/tiles/1/2/3")).toEqual({ "X-Grovi-View-As": "viewer" });
    expect(viewAsRequestHeaders("GET", "/projects/p1")).toEqual({ "X-Grovi-View-As": "viewer" });
    for (const m of ["post", "patch", "put", "delete", "head"]) expect(viewAsRequestHeaders(m, "/projects/p1/points")).toBeNull();
    expect(viewAsRequestHeaders("get", "/projects/p12/layers")).toBeNull();
    expect(viewAsRequestHeaders("get", "/projects")).toBeNull();
    expect(viewAsRequestHeaders("get", "/auth/me")).toBeNull();
  });

  test("url matcher", () => {
    expect(isProjectApiUrl("/projects/p1?x=1", "p1")).toBe(true);
    expect(isProjectApiUrl("/other/projects/p1x", "p1")).toBe(false);
  });

  test("switch handlers run on every change, not on a repeat", () => {
    let n = 0;
    const off = onViewAsSwitch(() => (n += 1));
    setViewAs("p1", "guest");
    setViewAs("p1", "guest");
    setViewAs("p1", "editor");
    clearViewAs("p2");
    clearViewAs("p1");
    off();
    expect(n).toBe(3);
    expect(getViewAs("p1")).toBeNull();
  });
});

describe("normalizeProject", () => {
  test("withheld emails become empty strings", () => {
    const p = normalizeProject({ members: [{ user_id: "u", name: "A", role: "viewer", email: null as unknown as string }] });
    expect(p.members[0].email).toBe("");
  });
});

// Backend round 2, may_edit_point, written out by hand: [role, review_status, mine] -> may edit.
describe("mayEditPoint (the server's rule)", () => {
  const cases: [ProjectRole, string | null, boolean, boolean][] = [
    ["owner", "approved", false, true], ["admin", "rejected", false, true], ["admin", null, false, true],
    ["editor", null, false, true], ["editor", "pending", false, false], ["editor", "approved", false, false],
    ["editor", "approved", true, true], ["editor", "pending", true, true],
    ["contributor", "pending", true, true], ["contributor", "approved", true, false], ["contributor", "rejected", true, false],
    ["contributor", null, true, false], ["contributor", "pending", false, false],
    ["viewer", null, false, false], ["viewer", "pending", true, false], ["guest", "approved", false, false],
  ];
  test.each(cases)("%s, status %s, mine %s -> %s", (role, status, mine, expected) => {
    expect(mayEditPoint(deriveAccess(role), { review_status: status }, mine)).toBe(expected);
  });
  test("nothing during View-as", () => {
    expect(mayEditPoint(deriveAccess("editor", "owner", "editor"), { review_status: null }, true)).toBe(false);
  });
});

describe("roleLabelKey", () => {
  test("admin reads system admin only for a system admin, project admin otherwise", () => {
    expect(roleLabelKey("admin", { systemAdmin: true })).toBe("role_admin");
    expect(roleLabelKey("admin", {})).toBe("roleProjectAdmin");
    expect(roleLabelKey("admin", { systemAdmin: true, member: true })).toBe("roleProjectAdmin");
    expect(roleLabelKey("owner", {})).toBe("role_owner");
  });
});
