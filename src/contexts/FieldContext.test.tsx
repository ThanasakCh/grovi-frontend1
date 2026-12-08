/**
 * The legacy field list (`GET /fields/`) is not requested while a projects page is shown, and is
 * requested exactly once as soon as a legacy page is shown — on a direct load and after an in-app
 * navigation from a projects page — so legacy pages still get their fields.
 */
import { act, render, screen } from "@testing-library/react";
import { BrowserRouter, Route, Routes, useNavigate } from "react-router-dom";
import { FieldProvider, FieldsRouteSync, isProjectsPath, useField } from "./FieldContext";

const mockGet = jest.fn();
jest.mock("../config/axios", () => ({
  __esModule: true,
  default: { get: (...args: unknown[]) => mockGet(...args) },
}));

let mockAuthenticated = true;
jest.mock("./AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: mockAuthenticated }),
}));

const FIELDS = [{ id: "f1", name: "Field one" }];

function FieldNames() {
  const { fields } = useField();
  return <ul data-testid="fields">{fields.map((f) => <li key={f.id}>{f.name}</li>)}</ul>;
}

let navigate: ReturnType<typeof useNavigate>;
function CaptureNavigate() {
  navigate = useNavigate();
  return null;
}

function renderAppAt(path: string) {
  window.history.pushState({}, "", path);
  return render(
    <FieldProvider>
      <BrowserRouter>
        <FieldsRouteSync />
        <CaptureNavigate />
        <Routes>
          <Route path="/Grovi-cropmonitoring/projects/*" element={<div>projects page</div>} />
          <Route path="*" element={<FieldNames />} />
        </Routes>
      </BrowserRouter>
    </FieldProvider>,
  );
}

const flush = () => act(async () => { await Promise.resolve(); });

beforeEach(() => {
  mockGet.mockReset();
  mockGet.mockResolvedValue({ data: FIELDS });
  mockAuthenticated = true;
});

test("isProjectsPath matches only the projects routes", () => {
  expect(isProjectsPath("/Grovi-cropmonitoring/projects")).toBe(true);
  expect(isProjectsPath("/Grovi-cropmonitoring/projects/abc/map")).toBe(true);
  expect(isProjectsPath("/Grovi-cropmonitoring")).toBe(false);
  expect(isProjectsPath("/Grovi-cropmonitoring/survey")).toBe(false);
  expect(isProjectsPath("/Grovi-cropmonitoring/projectsX")).toBe(false);
});

test("a legacy page loads the fields once on a direct load", async () => {
  renderAppAt("/Grovi-cropmonitoring/survey");
  await flush();
  expect(mockGet).toHaveBeenCalledTimes(1);
  expect(mockGet).toHaveBeenCalledWith("/fields/");
  expect(await screen.findByText("Field one")).toBeTruthy();
});

test("projects pages do not request /fields/; going to a legacy page without a reload does", async () => {
  renderAppAt("/Grovi-cropmonitoring/projects/p1/dashboard");
  await flush();
  expect(screen.getByText("projects page")).toBeTruthy();
  // moving around inside the projects workspace still sends nothing
  await act(async () => { navigate("/Grovi-cropmonitoring/projects/p1/map"); });
  await flush();
  expect(mockGet).not.toHaveBeenCalled();

  await act(async () => { navigate("/Grovi-cropmonitoring/survey"); });
  await flush();
  expect(mockGet).toHaveBeenCalledTimes(1);
  expect(mockGet).toHaveBeenCalledWith("/fields/");
  expect(await screen.findByText("Field one")).toBeTruthy();

  // back to projects and to a legacy page again: no second initial load (as before: once per sign-in)
  await act(async () => { navigate("/Grovi-cropmonitoring/projects"); });
  await act(async () => { navigate("/Grovi-cropmonitoring"); });
  await flush();
  expect(mockGet).toHaveBeenCalledTimes(1);
});

test("signed-out users send nothing, as before", async () => {
  mockAuthenticated = false;
  renderAppAt("/Grovi-cropmonitoring");
  await flush();
  expect(mockGet).not.toHaveBeenCalled();
});
