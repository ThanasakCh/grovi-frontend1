import { AVATAR_TONES, avatarInitial, avatarTone } from "./avatarLetters";

describe("avatarInitial", () => {
  it("first letter of the name, upper-cased", () => {
    expect(avatarInitial({ name: "google qa" })).toBe("G");
    expect(avatarInitial({ name: "  qa admin " })).toBe("Q");
  });
  it("falls back to username, then e-mail, then ?", () => {
    expect(avatarInitial({ name: "", username: "fieldtest" })).toBe("F");
    expect(avatarInitial({ name: null, username: " ", email: "x@example.com" })).toBe("X");
    expect(avatarInitial({})).toBe("?");
    expect(avatarInitial(null)).toBe("?");
  });
  it("skips leading punctuation", () => expect(avatarInitial({ name: "(dev) Somchai" })).toBe("D"));
  it("Thai: combining vowels and tone marks stay with their consonant", () => {
    expect(avatarInitial({ name: "ผู้ทดสอบ QA" })).toBe("ผู้");
    expect(avatarInitial({ name: "ทดสอบภาคสนาม" })).toBe("ท");
    expect(avatarInitial({ name: "สิทธิ์" })).toBe("สิ");
  });
  it("Thai: a leading vowel keeps its consonant", () => {
    expect(avatarInitial({ name: "เกษม" })).toBe("เก");
    expect(avatarInitial({ name: "ไพโรจน์" })).toBe("ไพ");
    expect(avatarInitial({ name: "แม่ข่า" })).toBe("แม่");
  });
  it("never returns a lone combining mark", () => {
    for (const n of ["ผู้ทดสอบ", "สิทธิ์", "เก่ง", "ปั๊ม", "กุ้ง"]) expect(avatarInitial({ name: n })).not.toMatch(/^[ัิ-ฺ็-๎]/);
  });
});

describe("avatarTone", () => {
  it("is stable per id and from the palette", () => {
    expect(avatarTone("abc")).toBe(avatarTone("abc"));
    expect(AVATAR_TONES).toContain(avatarTone("50eb338b-71a4-4d38-b1a0-a1b0c7e39173"));
    expect(AVATAR_TONES).toContain(avatarTone(null));
  });
  it("spreads ids over several tones", () => {
    const seen = new Set(Array.from({ length: 40 }, (_, i) => avatarTone(`user-${i}`)));
    expect(seen.size).toBeGreaterThanOrEqual(4);
  });
});
