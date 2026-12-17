import { isTruncatedAnswer } from "./answerHeaders";

describe("isTruncatedAnswer", () => {
  it("is true only for the header value 1", () => {
    expect(isTruncatedAnswer({ "x-grovi-truncated": "1" })).toBe(true);
    expect(isTruncatedAnswer({ get: (k: string) => (k === "x-grovi-truncated" ? "1" : undefined) })).toBe(true);
  });
  it("is false when the header is absent or anything else (nothing changes)", () => {
    expect(isTruncatedAnswer({})).toBe(false);
    expect(isTruncatedAnswer(undefined)).toBe(false);
    expect(isTruncatedAnswer({ "x-grovi-truncated": "0" })).toBe(false);
    expect(isTruncatedAnswer({ get: () => null })).toBe(false);
  });
});
