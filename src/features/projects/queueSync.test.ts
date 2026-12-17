import {
  classifyCreateConflict, createFailureAction, createKeyedSerializer, photoFailureAction, probeAction, rekeyed, rekeyOnRetry,
  restoreAfterStop, runIsCurrent, type QueueRun,
} from "./queueSync";
import { canSeeLevel } from "./accessApi";
import { jwtSubject } from "../../lib/jwt";
import type { QueuedPoint } from "./offlineStore";

// ------------------------------------------------------------------ N5: 409 on creating a point

const DELETED_TEXT = "จุดนี้ (client_id เดิม) ถูกลบไปแล้ว";
const UNUSABLE_TEXT =
  "รหัสอ้างอิงของรายการนี้ (client_id) ใช้ไม่ได้ กรุณาสร้างรหัสใหม่แล้วส่งอีกครั้ง / This client_id cannot be used: make a new one and send again";
const CODE_RETRY_TEXT = "สร้างรหัสจุดไม่สำเร็จ กรุณาลองใหม่";
const err = (status: number | null, code: string | null, message = "x") => ({ status, code, message });

describe("classifyCreateConflict", () => {
  it("classifies by the server's code first", () => {
    expect(classifyCreateConflict(err(409, "client_id_deleted", DELETED_TEXT))).toBe("deleted");
    expect(classifyCreateConflict(err(409, "client_id_unusable", UNUSABLE_TEXT))).toBe("unusable");
    expect(classifyCreateConflict(err(409, "point_code_retry", CODE_RETRY_TEXT))).toBe("retry");
    // The preview code is gone with View-as: like any code this version does not know, it is a retryable conflict.
    expect(classifyCreateConflict(err(409, "view_as_read_only"))).toBe("retry");
  });

  it("never trusts the text when a code is present", () => {
    // A known code with misleading text, and an unknown code with the "deleted" text: neither drops the item.
    expect(classifyCreateConflict(err(409, "client_id_unusable", DELETED_TEXT))).toBe("unusable");
    expect(classifyCreateConflict(err(409, "something_new", DELETED_TEXT))).toBe("retry");
    expect(classifyCreateConflict(err(409, "something_new", UNUSABLE_TEXT))).toBe("retry");
  });

  it("falls back to the two old messages only when the server sends no code", () => {
    expect(classifyCreateConflict(err(409, null, DELETED_TEXT))).toBe("deleted");
    expect(classifyCreateConflict(err(409, null, UNUSABLE_TEXT))).toBe("unusable");
    // The old point-code message and anything else: plain retry, never drop or re-key.
    expect(classifyCreateConflict(err(409, null, CODE_RETRY_TEXT))).toBe("retry");
    expect(classifyCreateConflict(err(409, null, "deleted"))).toBe("retry");
    expect(classifyCreateConflict(err(409, null, "HTTP 409"))).toBe("retry");
  });

  it("is null for anything that is not a 409", () => {
    expect(classifyCreateConflict(err(403, "point_locked"))).toBeNull();
    expect(classifyCreateConflict(err(404, null, DELETED_TEXT))).toBeNull();
    expect(classifyCreateConflict(err(null, null, "Network error"))).toBeNull();
  });
});

// ------------------------------------------------------------------ queued items

const item = (over: Partial<QueuedPoint> = {}): QueuedPoint => ({
  client_id: "c-old",
  project_id: "p1",
  payload: { client_id: "c-old", point_type: "report", lat: 18.8, lng: 98.9 } as QueuedPoint["payload"],
  point_id: null,
  point_code: null,
  photos: [],
  created_at: "2026-12-01T00:00:00Z",
  status: "pending",
  error: null,
  attempts: 0,
  next_attempt_at: null,
  last_status: null,
  last_code: null,
  user_id: "user-a",
  ...over,
});

describe("rekeyOnRetry / rekeyed", () => {
  it("re-keys only after client_id_unusable, for an item not yet created", () => {
    expect(rekeyOnRetry(item({ status: "error", last_status: 409, last_code: "client_id_unusable" }))).toBe(true);
    expect(rekeyOnRetry(item({ status: "error", last_status: 409, last_code: "point_code_retry" }))).toBe(false);
    expect(rekeyOnRetry(item({ status: "error", last_status: 409, last_code: null }))).toBe(false); // unknown / older record
    expect(rekeyOnRetry(item({ status: "error", last_status: 409, last_code: "client_id_unusable", point_id: "pt1" }))).toBe(false);
    expect(rekeyOnRetry(item({ status: "pending", last_status: 409, last_code: "client_id_unusable" }))).toBe(false);
  });

  it("keeps everything but the reference and the error state", () => {
    const photo = { id: "ph1", blob: new Blob(["x"]), width: 1, height: 1, exif_lat: null, exif_lng: null, exif_captured_at: null, caption: null };
    const before = item({ status: "error", error: "no", attempts: 3, last_status: 409, last_code: "client_id_unusable", photos: [photo] });
    const after = rekeyed(before, "c-new");
    expect(after.client_id).toBe("c-new");
    expect(after.payload.client_id).toBe("c-new");
    expect(after.photos).toEqual([photo]);
    expect(after.created_at).toBe(before.created_at);
    expect(after.user_id).toBe("user-a");
    expect(after).toMatchObject({ status: "pending", error: null, attempts: 0, last_status: null, last_code: null, next_attempt_at: null });
  });
});

// ------------------------------------------------------------------ N1: one run, one user

const run = (over: Partial<{ userId: string; epoch: number; aborted: boolean }> = {}): QueueRun => {
  const ac = new AbortController();
  if (over.aborted) ac.abort();
  return { userId: over.userId ?? "user-a", epoch: over.epoch ?? 1, signal: ac.signal };
};
const ctx = (over: Partial<{ epoch: number; tokenUserId: string | null; signedInUserId: string | null }> = {}) => ({
  epoch: 1,
  tokenUserId: "user-a",
  signedInUserId: "user-a",
  ...over,
});

describe("runIsCurrent", () => {
  it("lets the run of the signed-in user go on", () => {
    expect(runIsCurrent(run(), ctx())).toBe(true);
    expect(runIsCurrent(run(), ctx(), "user-a")).toBe(true);
  });

  it("stops when the run was aborted (sign-out, unmount, user change)", () => {
    expect(runIsCurrent(run({ aborted: true }), ctx())).toBe(false);
  });

  it("stops when the session epoch moved on", () => {
    expect(runIsCurrent(run({ epoch: 1 }), ctx({ epoch: 2 }))).toBe(false);
  });

  it("stops when requests no longer carry the run user's token", () => {
    expect(runIsCurrent(run(), ctx({ tokenUserId: null }))).toBe(false); // signed out: token removed
    expect(runIsCurrent(run(), ctx({ tokenUserId: "user-b" }))).toBe(false); // another user's token (refresh with B's cookie)
  });

  it("stops when another user is signed in, even with a stale token", () => {
    expect(runIsCurrent(run(), ctx({ signedInUserId: "user-b" }))).toBe(false);
    expect(runIsCurrent(run(), ctx({ signedInUserId: null }))).toBe(false);
  });

  it("never acts on another user's item", () => {
    expect(runIsCurrent(run(), ctx(), "user-b")).toBe(false);
    expect(runIsCurrent(run(), ctx(), null)).toBe(false);
  });

  it("a run without a user is never current", () => {
    expect(runIsCurrent(run({ userId: "" }), ctx({ tokenUserId: "", signedInUserId: "" }))).toBe(false);
  });
});

describe("restoreAfterStop", () => {
  it("keeps what was sent and puts the status back to what it was before the run", () => {
    const before = item({ status: "pending", attempts: 2, next_attempt_at: 123, last_status: 503, error: "busy" });
    const progressed = { ...before, status: "syncing" as const, attempts: 3, error: null, point_id: "pt1", point_code: "R-1", photos: [] };
    const restored = restoreAfterStop(progressed, before);
    expect(restored).toMatchObject({ point_id: "pt1", point_code: "R-1", status: "pending", attempts: 2, next_attempt_at: 123, last_status: 503, error: "busy" });
  });

  it("never leaves an item in error or syncing because its run ended", () => {
    const before = item({ status: "syncing" });
    expect(restoreAfterStop({ ...before, status: "error", error: "cancelled" }, before).status).toBe("pending");
  });
});

// ------------------------------------------------------------------ N3: user id of a token

const b64url = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (payload: object) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(payload)}.signature`;

describe("jwtSubject", () => {
  it("reads sub from a bare token and from a Bearer header", () => {
    const token = jwt({ sub: "6f0c1a2b-0000-4000-8000-000000000001", perms: [] });
    expect(jwtSubject(token)).toBe("6f0c1a2b-0000-4000-8000-000000000001");
    expect(jwtSubject(`Bearer ${token}`)).toBe("6f0c1a2b-0000-4000-8000-000000000001");
  });

  it("is null for anything that is not a JWT with a subject", () => {
    expect(jwtSubject(null)).toBeNull();
    expect(jwtSubject("")).toBeNull();
    expect(jwtSubject("dev-mock-token-12345")).toBeNull();
    expect(jwtSubject("a.b.c")).toBeNull();
    expect(jwtSubject(jwt({ perms: [] }))).toBeNull();
    expect(jwtSubject(jwt({ sub: "" }))).toBeNull();
  });

  it("tells two users apart", () => {
    expect(jwtSubject(jwt({ sub: "a" }))).not.toBe(jwtSubject(jwt({ sub: "b" })));
  });
});

// ------------------------------------------------------------------ N10: a layer without a level

describe("canSeeLevel", () => {
  const viewer = { levels: ["public", "internal"] as ("public" | "internal" | "restricted")[] };
  const admin = { levels: ["public", "internal", "restricted"] as ("public" | "internal" | "restricted")[] };
  it("treats a missing or unknown level as Restricted, as the server does", () => {
    expect(canSeeLevel(viewer, null)).toBe(false);
    expect(canSeeLevel(viewer, undefined)).toBe(false);
    expect(canSeeLevel(viewer, "secret")).toBe(false);
    expect(canSeeLevel(admin, null)).toBe(true);
    expect(canSeeLevel(viewer, "internal")).toBe(true);
    expect(canSeeLevel(viewer, "restricted")).toBe(false);
  });
});

// ------------------------------------------------------------------ V13: the runner's decisions

const fe = (status: number | null, code: string | null = null, extra: Partial<{ aborted: boolean; network: boolean; message: string }> = {}) => ({
  status, code, message: extra.message ?? "x", aborted: extra.aborted ?? false, network: extra.network ?? false,
});

describe("createFailureAction", () => {
  it("drops an item only for 409 client_id_deleted", () => {
    expect(createFailureAction(fe(409, "client_id_deleted"), true, false)).toBe("drop");
    const others = [
      fe(409, "client_id_unusable"), fe(409, "point_code_retry"), fe(409, "something_new"), fe(409, "view_as_read_only"),
      fe(400), fe(401), fe(403), fe(404), fe(422), fe(500), fe(null, null, { network: true }), fe(null, null, { aborted: true }),
    ];
    for (const e of others) expect(createFailureAction(e, true, e.status === 500 || e.network)).not.toBe("drop");
  });
  it("never decides anything for a cancelled request or a run that ended", () => {
    expect(createFailureAction(fe(null, null, { aborted: true }), true, false)).toBe("abandon");
    expect(createFailureAction(fe(409, "client_id_deleted"), false, false)).toBe("abandon");
    expect(createFailureAction(fe(500), false, true)).toBe("abandon");
  });
  it("maps the other answers", () => {
    expect(createFailureAction(fe(409, "client_id_unusable"), true, false)).toBe("unusable");
    expect(createFailureAction(fe(409, "point_code_retry"), true, false)).toBe("conflict");
    expect(createFailureAction(fe(409, "view_as_read_only"), true, false)).toBe("conflict");
    expect(createFailureAction(fe(503), true, true)).toBe("schedule");
    expect(createFailureAction(fe(401), true, false)).toBe("schedule");
    expect(createFailureAction(fe(422), true, false)).toBe("fail");
  });
});

describe("photoFailureAction / probeAction", () => {
  const ok = { alive: true, locked: false, retryable: false };
  it("a 404 on a photo only asks the probe; it drops nothing itself", () => {
    expect(photoFailureAction(fe(404), ok)).toBe("probe");
  });
  it("a cancelled upload or an ended run decides nothing", () => {
    expect(photoFailureAction(fe(null, null, { aborted: true }), ok)).toBe("abandon");
    expect(photoFailureAction(fe(404), { ...ok, alive: false })).toBe("abandon");
    expect(photoFailureAction(fe(403, "point_locked"), { ...ok, alive: false, locked: true })).toBe("abandon");
  });
  it("other answers", () => {
    expect(photoFailureAction(fe(403, "point_locked"), { ...ok, locked: true })).toBe("drop-locked");
    expect(photoFailureAction(fe(502), { ...ok, retryable: true })).toBe("schedule");
    expect(photoFailureAction(fe(400), ok)).toBe("fail");
  });
  it("a 404 probe after an abort does not drop", () => {
    expect(probeAction({ aborted: true, status: 404 }, { alive: true })).toBe("abandon");
    expect(probeAction({ aborted: false, status: 404 }, { alive: false })).toBe("abandon");
  });
  it("only a real 404 probe in a current run drops; a found point or another error waits", () => {
    expect(probeAction({ aborted: false, status: 404 }, { alive: true })).toBe("drop");
    expect(probeAction(null, { alive: true })).toBe("later");
    expect(probeAction({ aborted: false, status: 500 }, { alive: true })).toBe("later");
  });
});

describe("a stopped run writes the item back without an error", () => {
  it("restoreAfterStop clears the run's error and status", () => {
    const before = { client_id: "c", status: "pending", error: null, attempts: 2, next_attempt_at: null, last_status: null, last_code: null, point_id: null, point_code: null, photos: [] } as unknown as QueuedPoint;
    const during = { ...before, status: "syncing", error: "Network Error", attempts: 3, point_id: "p1", point_code: "P-1", last_status: 503 } as unknown as QueuedPoint;
    const back = restoreAfterStop(during, before);
    expect(back.status).toBe("pending");
    expect(back.error).toBeNull();
    expect(back.attempts).toBe(2);
    expect(back.last_status).toBeNull();
    expect(back.point_id).toBe("p1");
  });
});

// ------------------------------------------------------------------ V5: ordered writes per item

describe("createKeyedSerializer", () => {
  const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
  it("runs the writes of one key in call order even when an earlier one is slower", async () => {
    const serial = createKeyedSerializer();
    const landed: string[] = [];
    const a = serial("item", async () => { await delay(30); landed.push("put 1 (slow blobs)"); });
    const b = serial("item", async () => { await delay(1); landed.push("put 2"); });
    const c = serial("item", async () => { landed.push("delete"); });
    await Promise.all([a, b, c]);
    expect(landed).toEqual(["put 1 (slow blobs)", "put 2", "delete"]);
  });
  it("a failed write does not block the next one, and its caller sees the failure", async () => {
    const serial = createKeyedSerializer();
    const landed: string[] = [];
    const a = serial("k", async () => { throw new Error("quota"); });
    const b = serial("k", async () => { landed.push("next"); });
    await expect(a).rejects.toThrow("quota");
    await b;
    expect(landed).toEqual(["next"]);
  });
  it("different keys do not wait for each other", async () => {
    const serial = createKeyedSerializer();
    const landed: string[] = [];
    const a = serial("x", async () => { await delay(30); landed.push("x"); });
    const b = serial("y", async () => { landed.push("y"); });
    await Promise.all([a, b]);
    expect(landed).toEqual(["y", "x"]);
  });
});

// Package B caps (2026-12-18): a contributor's report over the pending cap, or a photo slot over the rate limit, is
// answered 429 with code pending_limit / photo_rate_limit and a detail text. projectsApi.isRetryable() is true for 429,
// so the runner gets retryable=true: the item is scheduled (stays in the outbox, status pending, the server's text kept
// as its error by appState.schedule) and is sent again later. It is never failed or dropped.
describe("429 caps keep the item in the outbox", () => {
  for (const code of ["pending_limit", "photo_rate_limit"]) {
    it(`create: 429 ${code} is scheduled for later`, () => {
      expect(createFailureAction(fe(429, code, { message: "server text" }), true, true)).toBe("schedule");
    });
    it(`photo: 429 ${code} is scheduled for later`, () => {
      expect(photoFailureAction(fe(429, code), { alive: true, locked: false, retryable: true })).toBe("schedule");
    });
  }
});
