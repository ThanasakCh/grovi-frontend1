import { clearSignedOutViewState } from "./signOutCleanup";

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
