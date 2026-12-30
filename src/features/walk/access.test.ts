jest.mock("axios", () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ user: null }) }));
jest.mock("../auth/SystemAdminRoute", () => ({ isSystemAdmin: () => false }));
import { inMaeKha } from "./access";

describe("who may open the 3D walk", () => {
  it("lets in everyone who belongs to the Mae Kha project", () => {
    expect(inMaeKha([{ template: null, is_member: true }, { template: "mae_kha", is_member: true }])).toBe(true);
  });
  it("keeps out people who only see it as a shared project, or belong to another one", () => {
    expect(inMaeKha([{ template: "mae_kha", is_member: false }, { template: null, is_member: true }])).toBe(false);
    expect(inMaeKha([{ template: "mae_kha" }])).toBe(false);
    expect(inMaeKha([])).toBe(false);
  });
  it("keeps out on an answer that is not a list", () => {
    expect(inMaeKha("<!doctype html>")).toBe(false);
    expect(inMaeKha([null])).toBe(false);
  });
});
