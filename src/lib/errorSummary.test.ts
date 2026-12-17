import { errorSummary } from "./errorSummary";

describe("errorSummary", () => {
  it("never includes the request body or headers of an axios error", () => {
    const axiosLike = {
      name: "AxiosError",
      code: "ERR_BAD_REQUEST",
      message: "Request failed with status code 401",
      config: { data: JSON.stringify({ username_or_email: "qa", password: "s3cret-pass" }), headers: { Authorization: "Bearer abc.def.ghi" } },
      response: { status: 401, data: { detail: "x" } },
    };
    const out = errorSummary(axiosLike);
    expect(out).toBe("HTTP 401");
    expect(out).not.toContain("s3cret");
    expect(out).not.toContain("Bearer");
  });
  it("falls back to the code, then the name", () => {
    expect(errorSummary({ code: "ERR_NETWORK" })).toBe("ERR_NETWORK");
    expect(errorSummary(new TypeError("boom"))).toBe("TypeError");
    expect(errorSummary(null)).toBe("unknown error");
  });
});
