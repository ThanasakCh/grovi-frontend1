import { BUSY_RETRY_MAX_SECONDS, busyRetryDelaySeconds, withOneBusyRetry } from "./busyRetry";

const busy = (retryAfter?: unknown, status = 503) => ({
  response: { status, headers: retryAfter === undefined ? {} : { "retry-after": retryAfter } },
});

describe("busyRetryDelaySeconds", () => {
  it("uses the seconds of a 503's Retry-After", () => {
    expect(busyRetryDelaySeconds(busy("10"))).toBe(10);
    expect(busyRetryDelaySeconds(busy("3"))).toBe(3);
    expect(busyRetryDelaySeconds(busy(4))).toBe(4);
  });

  it("caps the wait at 10 seconds and waits at least 1", () => {
    expect(BUSY_RETRY_MAX_SECONDS).toBe(10);
    expect(busyRetryDelaySeconds(busy("120"))).toBe(10);
    expect(busyRetryDelaySeconds(busy("0"))).toBe(1);
  });

  it("reads an AxiosHeaders-like object and any header case", () => {
    const headers = { get: (n: string) => (n.toLowerCase() === "retry-after" ? "7" : undefined) };
    expect(busyRetryDelaySeconds({ response: { status: 503, headers } })).toBe(7);
    expect(busyRetryDelaySeconds({ response: { status: 503, headers: { "Retry-After": "2" } } })).toBe(2);
  });

  it("accepts an HTTP date", () => {
    const now = Date.parse("2026-12-18T08:00:00Z");
    expect(busyRetryDelaySeconds(busy("Fri, 18 Dec 2026 08:00:05 GMT"), now)).toBe(5);
    expect(busyRetryDelaySeconds(busy("Fri, 18 Dec 2026 07:00:00 GMT"), now)).toBe(1);
  });

  it("never retries other answers", () => {
    expect(busyRetryDelaySeconds(busy("5", 429))).toBeNull();
    expect(busyRetryDelaySeconds(busy("5", 500))).toBeNull();
    expect(busyRetryDelaySeconds(busy(undefined))).toBeNull(); // a proxy's 503 without the header
    expect(busyRetryDelaySeconds(busy("soon"))).toBeNull();
    expect(busyRetryDelaySeconds({ code: "ERR_NETWORK" })).toBeNull();
    expect(busyRetryDelaySeconds(null)).toBeNull();
  });
});

describe("withOneBusyRetry", () => {
  const noSleep = jest.fn(async () => undefined);
  beforeEach(() => noSleep.mockClear());

  it("returns a first success without waiting", async () => {
    const request = jest.fn(async () => "ok");
    const onRetry = jest.fn();
    await expect(withOneBusyRetry(request, onRetry, noSleep)).resolves.toBe("ok");
    expect(request).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
    expect(noSleep).not.toHaveBeenCalled();
  });

  it("retries once after the stated wait when the server is busy", async () => {
    const request = jest.fn().mockRejectedValueOnce(busy("3")).mockResolvedValueOnce("ok");
    const onRetry = jest.fn();
    await expect(withOneBusyRetry(request, onRetry, noSleep)).resolves.toBe("ok");
    expect(request).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledWith(3);
    expect(noSleep).toHaveBeenCalledWith(3000);
  });

  it("gives up after the one retry and passes the second error on", async () => {
    const second = busy("10");
    const request = jest.fn().mockRejectedValueOnce(busy("10")).mockRejectedValueOnce(second);
    await expect(withOneBusyRetry(request, undefined, noSleep)).rejects.toBe(second);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not retry a wrong password or the sign-in limiter", async () => {
    for (const err of [busy(undefined, 401), busy("60", 429)]) {
      const request = jest.fn().mockRejectedValue(err);
      await expect(withOneBusyRetry(request, undefined, noSleep)).rejects.toBe(err);
      expect(request).toHaveBeenCalledTimes(1);
    }
    expect(noSleep).not.toHaveBeenCalled();
  });
});
