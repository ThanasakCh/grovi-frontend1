import { apiErrorDetail, errorSummary } from "./errorSummary";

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
    expect(errorSummary({ name: "AxiosError", message: "timeout", config: { headers: { Authorization: "Bearer x" } } })).toBe("AxiosError");
    expect(errorSummary(null)).toBe("unknown error");
  });
  it("keeps a short message of errors that are not requests, without query strings", () => {
    expect(errorSummary(new TypeError("boom"))).toBe("TypeError: boom");
    const out = errorSummary(new Error("AJAXError: Not Found (404): https://tiles.example/x.pbf?key=SECRETKEY&v=1"));
    expect(out).toBe("Error: AJAXError: Not Found (404): https://tiles.example/x.pbf?…");
    expect(out).not.toContain("SECRETKEY");
    expect(errorSummary(new Error("x".repeat(500))).length).toBeLessThanOrEqual(7 + 160);
  });
  it("names a numeric code (a geolocation error)", () => {
    expect(errorSummary({ code: 1, message: "User denied Geolocation" })).toBe("error code 1: User denied Geolocation");
  });
});

describe("apiErrorDetail", () => {
  const fb = "fallback";
  it("shows the server text of a 400/409", () => {
    expect(apiErrorDetail({ response: { status: 409, data: { detail: "The last active admin cannot be removed" } } }, fb)).toBe("The last active admin cannot be removed");
    expect(apiErrorDetail({ response: { status: 400, data: { detail: "Password is too common" } } }, fb)).toBe("Password is too common");
  });
  it("joins a 422 validation list and never prints [object Object]", () => {
    const out = apiErrorDetail({ response: { status: 422, data: { detail: [{ loc: ["body", "new_password"], msg: "Value error, too short" }, { loc: ["body"], msg: { x: 1 } }] } } }, fb);
    expect(out).toBe("too short");
    expect(out).not.toContain("[object Object]");
    expect(apiErrorDetail({ response: { status: 422, data: { detail: [{ a: 1 }] } } }, fb)).toBe(fb);
  });
  it("falls back for 5xx, network errors and slowapi 429 bodies without detail", () => {
    expect(apiErrorDetail({ response: { status: 500, data: { detail: "trace" } } }, fb)).toBe(fb);
    expect(apiErrorDetail({ code: "ERR_NETWORK" }, fb)).toBe(fb);
    expect(apiErrorDetail({ response: { status: 429, data: { error: "Rate limit exceeded" } } }, fb)).toBe(fb);
  });
});
