import { framesOf } from "./filmstrip";

test("filmstrip: the 12 months of the year, each with its frame index in the strip, missing months marked", () => {
  const f = framesOf(["2025-01", "2025-02", "2025-04", "2025-12"], 2025);
  expect(f).toHaveLength(12);
  expect(f[0]).toEqual({ month: 1, index: 0, label: "2025-01" });
  expect(f[2].index).toBeNull(); // March missing
  expect(f[3].index).toBe(2);
  expect(f[11].index).toBe(3);
  expect(f.filter((x) => x.index === null)).toHaveLength(8);
  expect(framesOf(["2024-06"], null)[5].index).toBe(0); // year from the months when not given
});
