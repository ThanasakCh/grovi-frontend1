import {
  effectiveRoleText, matchesProjectRoleFilter, MEMBER_ROLE_OPTIONS, ownershipConfirmText, pickUsersProject, projectRoleKey,
  PROJECT_ROLE_FILTER_OPTIONS, roleChoiceOf, roleForChoice,
} from "./projectRoles";

const P = (project_id: string, code: string | null = null, template: string | null = null) => ({ project_id, code, template });

describe("pickUsersProject", () => {
  const list = [P("a"), P("b", null, "mae_kha"), P("c", "MAEKHA-DEMO", "mae_kha"), P("d", "X")];
  it("keeps a stored project that still exists", () => expect(pickUsersProject(list, "d")).toBe("d"));
  it("falls back to MAEKHA-DEMO when the stored id is gone or empty", () => {
    expect(pickUsersProject(list, "gone")).toBe("c");
    expect(pickUsersProject(list, null)).toBe("c");
  });
  it("then the first Mae Kha template project, then the first project", () => {
    expect(pickUsersProject([P("a"), P("b", null, "mae_kha")], null)).toBe("b");
    expect(pickUsersProject([P("a"), P("e")], null)).toBe("a");
  });
  it("null without projects", () => expect(pickUsersProject([], "x")).toBeNull());
});

describe("projectRoleKey / filter", () => {
  const e = (is_owner: boolean, effective_role: any) => ({ is_owner, effective_role });
  it("owner first, then system admin, then the effective role", () => {
    expect(projectRoleKey(e(true, "owner"), true)).toBe("owner");
    expect(projectRoleKey(e(false, "contributor"), true)).toBe("admin");
    expect(projectRoleKey(e(false, "editor"), false)).toBe("editor");
    expect(projectRoleKey(e(false, "viewer"), false)).toBe("viewer");
    expect(projectRoleKey(e(false, "admin"), false)).toBe("admin");
    expect(projectRoleKey(e(false, "contributor"), false)).toBe("none");
    expect(projectRoleKey(e(false, null), false)).toBe("none");
  });
  it("filter: all matches everyone, others only the same key, no data matches only all", () => {
    expect(matchesProjectRoleFilter("all", undefined, false)).toBe(true);
    expect(matchesProjectRoleFilter("editor", undefined, false)).toBe(false);
    expect(matchesProjectRoleFilter("editor", e(false, "editor"), false)).toBe(true);
    expect(matchesProjectRoleFilter("editor", e(false, "viewer"), false)).toBe(false);
    expect(matchesProjectRoleFilter("none", e(false, "contributor"), false)).toBe(true);
    expect(matchesProjectRoleFilter("admin", e(false, "contributor"), true)).toBe(true);
  });
  it("filter options: all + the five keys", () =>
    expect(PROJECT_ROLE_FILTER_OPTIONS.map((o) => o.value)).toEqual(["all", "owner", "admin", "editor", "viewer", "none"]));
});

describe("role select values", () => {
  it("options include none and owner", () =>
    expect(MEMBER_ROLE_OPTIONS.map((o) => o.value)).toEqual(["none", "viewer", "editor", "admin", "owner"]));
  it("current value: owner, member role or none", () => {
    expect(roleChoiceOf({ is_owner: true, member_role: null })).toBe("owner");
    expect(roleChoiceOf({ is_owner: false, member_role: "editor" })).toBe("editor");
    expect(roleChoiceOf({ is_owner: false, member_role: null })).toBe("none");
  });
  it("none is sent as null", () => {
    expect(roleForChoice("none")).toBeNull();
    expect(roleForChoice("owner")).toBe("owner");
    expect(roleForChoice("viewer")).toBe("viewer");
  });
});

describe("ownershipConfirmText", () => {
  it("no confirmation for ordinary changes", () => {
    expect(ownershipConfirmText("none", "viewer", "P", "U", "O")).toBeNull();
    expect(ownershipConfirmText("owner", "owner", "P", "U", "O")).toBeNull();
  });
  it("transfer names the project, the new and the old owner", () =>
    expect(ownershipConfirmText("editor", "owner", "คลอง", "สมชาย", "สมหญิง")).toBe(
      "โอนความเป็นเจ้าของ คลอง ให้ สมชาย? เจ้าของเดิม (สมหญิง) จะกลายเป็น Admin (ผู้ดูแล) ของโครงการ"));
  it("transfer into an ownerless project has no old-owner sentence", () =>
    expect(ownershipConfirmText("none", "owner", "คลอง", "สมชาย", null)).toBe("โอนความเป็นเจ้าของ คลอง ให้ สมชาย?"));
  it("moving the owner elsewhere warns that the project becomes ownerless", () =>
    expect(ownershipConfirmText("owner", "admin", "คลอง", "สมชาย", null)).toBe(
      "โครงการ คลอง จะไม่มีเจ้าของ จนกว่าจะเลือกเจ้าของใหม่ ดำเนินการต่อ?"));
});

describe("effectiveRoleText", () => {
  it("short contributor text drops the shared-project note", () => {
    expect(effectiveRoleText("contributor", null, false, true)).toBe("Contributor (ผู้แจ้งเหตุ)");
    expect(effectiveRoleText("contributor", null, false)).toBe("Contributor (ผู้แจ้งเหตุ) · โปรเจกต์เปิดร่วม");
  });
  it("system admin without membership reads ผู้ดูแลระบบ", () => {
    expect(effectiveRoleText("admin", null, true)).toBe("Admin (ผู้ดูแลระบบ)");
    expect(effectiveRoleText("admin", "editor", true)).toBe("Admin (ผู้ดูแล)");
    expect(effectiveRoleText(null, null, false)).toBe("มองไม่เห็นโปรเจกต์นี้");
  });
});
