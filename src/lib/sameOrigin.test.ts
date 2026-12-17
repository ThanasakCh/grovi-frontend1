import { isSameOrigin } from "./sameOrigin";

describe("isSameOrigin", () => {
  const base = "https://grovi-backend.onrender.com";
  it("accepts URLs on the API origin", () => {
    expect(isSameOrigin("https://grovi-backend.onrender.com/projects/1/layers/2/tiles/1/2/3", base)).toBe(true);
    expect(isSameOrigin("https://grovi-backend.onrender.com", base)).toBe(true);
  });
  it("rejects a host that only shares the string prefix (old startsWith check)", () => {
    expect(isSameOrigin("https://grovi-backend.onrender.com.evil.tld/x", base)).toBe(false);
    expect(isSameOrigin("https://grovi-backend.onrender.com@evil.tld/x", base)).toBe(false);
  });
  it("rejects other schemes, ports and hosts", () => {
    expect(isSameOrigin("http://grovi-backend.onrender.com/x", base)).toBe(false);
    expect(isSameOrigin("https://grovi-backend.onrender.com:8443/x", base)).toBe(false);
    expect(isSameOrigin("https://bucket.r2.cloudflarestorage.com/x", base)).toBe(false);
  });
  it("rejects relative, pmtiles and garbage URLs", () => {
    expect(isSameOrigin("/projects/1", base)).toBe(false);
    expect(isSameOrigin("pmtiles://https://grovi-backend.onrender.com/a.pmtiles", base)).toBe(false);
    expect(isSameOrigin("not a url", base)).toBe(false);
    expect(isSameOrigin("https://x.test/", "not a url")).toBe(false);
  });
  it("works with a local dev base", () => {
    expect(isSameOrigin("http://localhost:8000/auth/me", "http://localhost:8000")).toBe(true);
    expect(isSameOrigin("http://localhost:8001/auth/me", "http://localhost:8000")).toBe(false);
  });
});
