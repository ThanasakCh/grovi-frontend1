import {
  LAST_SESSION_USER_KEY,
  clearSignedOutViewState,
  clearViewStateIfUserChanged,
  rememberEndedSessionUser,
} from "./signOutCleanup";

class MemStore {
  private m = new Map<string, string>();
  constructor(init: Record<string, string>) {
    Object.entries(init).forEach(([k, v]) => this.m.set(k, v));
  }
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  keys() {
    return [...this.m.keys()].sort();
  }
}

describe("clearSignedOutViewState", () => {
  it("drops per-project view state and keeps unsent work and device settings", () => {
    const local = new MemStore({
      token: "t",
      language: "EN",
      "pw-map-basemap": "{}",
      "pw-map-3d-v2": "{}",
      "pw-map-detail": "{}",
      "pw-map-removed:p1": "[\"l1\"]",
      "pw-map-removed:p2": "[]",
      "pw-layer-groups:map": "{}",
      "grovi.admin.usersProject": "p1",
      "pw-draft:u1|new:p1": "{}",
    });
    const session = new MemStore({
      "grovi:points-kind:p1": "pending",
      "pw-uploads-aborted:u1": "[\"a.tif\"]",
      "grovi.signedOutFrom": "/x",
    });
    clearSignedOutViewState(local, session);
    expect(local.keys()).toEqual(["language", "pw-draft:u1|new:p1", "pw-map-3d-v2", "pw-map-basemap", "pw-map-detail", "token"]);
    expect(session.keys()).toEqual(["grovi.signedOutFrom", "pw-uploads-aborted:u1"]);
  });

  it("never throws when storage is blocked", () => {
    const broken = {
      get length(): number {
        throw new Error("SecurityError");
      },
      key: () => null,
      removeItem: () => undefined,
    };
    expect(() => clearSignedOutViewState(broken, null)).not.toThrow();
  });
});

describe("view state across an expired session (review FE-1)", () => {
  const viewState = () => ({
    "pw-map-removed:p1": "[\"l1\"]",
    "pw-layer-groups:map": "{}",
    "pw-draft:u1|new:p1": "{}",
  });

  it("keeps the view state when the same user signs in again", () => {
    const local = new MemStore(viewState());
    const session = new MemStore({ "grovi:points-kind:p1": "pending" });
    rememberEndedSessionUser("u1", local);
    expect(local.getItem(LAST_SESSION_USER_KEY)).toBe("u1");
    clearViewStateIfUserChanged("u1", local, session);
    expect(local.keys()).toEqual(["pw-draft:u1|new:p1", "pw-layer-groups:map", "pw-map-removed:p1"]);
    expect(session.keys()).toEqual(["grovi:points-kind:p1"]);
  });

  it("clears it when another user signs in next, and keeps unsent drafts", () => {
    const local = new MemStore(viewState());
    const session = new MemStore({ "grovi:points-kind:p1": "pending" });
    rememberEndedSessionUser("u1", local);
    clearViewStateIfUserChanged("u2", local, session);
    expect(local.keys()).toEqual(["pw-draft:u1|new:p1"]);
    expect(session.keys()).toEqual([]);
  });

  it("treats an unknown new user as another user", () => {
    const local = new MemStore(viewState());
    rememberEndedSessionUser("u1", local);
    clearViewStateIfUserChanged(null, local, null);
    expect(local.keys()).toEqual(["pw-draft:u1|new:p1"]);
  });

  it("uses the mark once and does nothing without one", () => {
    const local = new MemStore(viewState());
    clearViewStateIfUserChanged("u2", local, null);
    expect(local.keys()).toEqual(["pw-draft:u1|new:p1", "pw-layer-groups:map", "pw-map-removed:p1"]);
    rememberEndedSessionUser("u1", local);
    clearViewStateIfUserChanged("u1", local, null);
    expect(local.getItem(LAST_SESSION_USER_KEY)).toBeNull();
    clearViewStateIfUserChanged("u2", local, null); // no mark left: nothing to compare with
    expect(local.keys()).toContain("pw-map-removed:p1");
  });

  it("ignores an unknown ended user and never throws on blocked storage", () => {
    const local = new MemStore({});
    rememberEndedSessionUser(null, local);
    expect(local.getItem(LAST_SESSION_USER_KEY)).toBeNull();
    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
      removeItem: () => undefined,
      length: 0,
      key: () => null,
    };
    expect(() => rememberEndedSessionUser("u1", blocked)).not.toThrow();
    expect(() => clearViewStateIfUserChanged("u1", blocked, null)).not.toThrow();
  });
});
