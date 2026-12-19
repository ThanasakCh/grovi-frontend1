import { fireEvent, render, screen } from "@testing-library/react";
import { PlotPopup, showSecond } from "./AreaResult";
import type { PopupData } from "./logic/areaView";

// v2 fix 2026-12-19: the compact plot popup.
// ts-jest runs without esModuleInterop, so default imports of CommonJS packages are stubbed.
jest.mock("clsx", () => ({ __esModule: true, default: (...a: unknown[]) => a.filter((x) => typeof x === "string" && x).join(" ") }));
jest.mock("./api", () => ({ pickLang: (s: string) => s }));
jest.mock("./context", () => ({ useInterp: () => ({}) }));
jest.mock("../../contexts/LanguageContext", () => ({ useLanguage: () => ({ language: "TH", toggleLanguage: () => undefined }) }));
jest.mock("../../components/ui/AppSelect", () => ({ __esModule: true, default: () => null }));

const base: PopupData = {
  index: 4,
  key: "rice",
  guess: false,
  ldd: "A101",
  level: "class",
  group: null,
  ha: 39.25,
  conf: 1,
  second: { key: "aquaculture", p: 0.002 },
  year: 2025,
  answer: null,
};
const cb = () => ({ onClose: jest.fn(), onAnswer: jest.fn(), onOpen: jest.fn(), onZoom: jest.fn() });

describe("compact plot popup", () => {
  test("class, LDD code and level as the header; area and confidence side by side; year in the small line", () => {
    render(<PlotPopup data={base} classes={null} {...cb()} />);
    const cls = screen.getByTestId("area-popup-class");
    expect(cls.textContent).toContain("A101");
    expect(screen.getByTestId("area-popup-level").textContent).toContain("ระบุชนิดได้");
    const facts = screen.getByTestId("area-popup-facts").textContent ?? "";
    expect(facts).toContain("245.3 ไร่");
    expect(facts).toContain("39.25 เฮกตาร์");
    expect(facts).toContain("AI มั่นใจ 100%");
    expect(facts).toContain("ไม่ใช่ความแม่น");
    expect(screen.getByTestId("area-popup-meta").textContent).toContain("ภาพปี 2568");
  });
  test("a second guess of about 0% is hidden; a real one is shown", () => {
    const { rerender } = render(<PlotPopup data={base} classes={null} {...cb()} />);
    expect(screen.queryByTestId("area-popup-second")).toBeNull();
    rerender(<PlotPopup data={{ ...base, second: { key: "maize", p: 0.21 } }} classes={null} {...cb()} />);
    expect(screen.getByTestId("area-popup-second").textContent).toContain("21%");
    expect(showSecond({ key: "x", p: 0.004 })).toBe(false);
    expect(showSecond({ key: "x", p: 0.006 })).toBe(true);
    expect(showSecond({ key: "x", p: null })).toBe(true);
    expect(showSecond(null)).toBe(false);
  });
  test("unsure plots say it is the AI's guess; buttons answer, open, zoom and close", () => {
    const f = cb();
    const { rerender } = render(<PlotPopup data={{ ...base, guess: true, level: "unsure" }} classes={null} {...f} />);
    expect(screen.getByText("AI เดาว่า")).toBeTruthy();
    fireEvent.click(screen.getByTestId("area-popup-answer-btn"));
    fireEvent.click(screen.getByTestId("area-popup-zoom"));
    fireEvent.click(screen.getByTestId("area-popup-close"));
    expect(f.onAnswer).toHaveBeenCalled();
    expect(f.onZoom).toHaveBeenCalled();
    expect(f.onClose).toHaveBeenCalled();
    rerender(<PlotPopup data={{ ...base, answer: { seq: 5, setName: "ชุดทดสอบ 01", answered: true, cropKey: "maize", ldd: "A202", same: false } }} classes={null} {...f} />);
    expect(screen.getByTestId("area-popup-answer").textContent).toContain("ไม่ตรงกับที่ AI ทาย");
    fireEvent.click(screen.getByTestId("area-popup-open"));
    expect(f.onOpen).toHaveBeenCalled();
  });
});
