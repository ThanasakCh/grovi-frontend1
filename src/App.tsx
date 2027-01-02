import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router-dom";
import { INTERPRETATION_PATH, WALK_PATH } from "./features/layout/navPages";
import { AuthProvider } from "./contexts/AuthContext";
import { FieldProvider, FieldsRouteSync } from "./contexts/FieldContext";
import { LanguageProvider } from "./contexts/LanguageContext";

import ProtectedRoute from "./features/auth/ProtectedRoute";
import SystemAdminRoute, { PublicMapRoute } from "./features/auth/SystemAdminRoute";
import WalkRoute from "./features/walk/WalkRoute";
import { AppErrorBoundary, RouteBoundary } from "./components/RouteBoundary";
import { DocumentTitle, docTitle } from "./hooks/useDocumentTitle";

// Global stylesheets that the page modules below used to pull into the main CSS when they were
// imported statically. Kept here, in exactly the same order, so the cascade on every page (including
// the projects pages) is unchanged now that the pages' JavaScript is code-split. Do not reorder.
import "react-datepicker/dist/react-datepicker.css";
import "maplibre-gl/dist/maplibre-gl.css";
import "@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css";
import "leaflet/dist/leaflet.css";
import "./components/ui/DatePicker.css";
import "./features/weather/WeatherSection.css";
import "./features/drought/DroughtSection.css";
import "./features/survey/surveyCaptureMap.css";
import "./features/admin/AdminLoginPage.css";

import { ProjectsRouteBoundary, lazyWithRetry } from "./features/projects/ProjectsRouteBoundary";

// Projects workspace is code-split so the main bundle does not grow. The boundary (error + Suspense +
// chunk-retry) is scoped to these routes only.
const ProjectsLayout = lazyWithRetry(() => import("./features/projects/ProjectsLayout"));
const ProjectsListPage = lazyWithRetry(() => import("./features/projects/ProjectsListPage"));
const ProjectWorkspacePage = lazyWithRetry(() => import("./features/projects/ProjectWorkspacePage"));

// Every other page is code-split too, so each page downloads only its own code. Each element is wrapped
// in a RouteBoundary (Suspense fallback + chunk-failure message).
const AuthPage = lazyWithRetry(() => import("./features/auth/AuthPage"));
const PrivacyPage = lazyWithRetry(() => import("./features/legal/PrivacyPage"));
const DrisProjectMapPage = lazyWithRetry(() => import("./features/map/MapPage"));
const DrisProjectHealthPage = lazyWithRetry(() => import("./features/health/HealthPage"));
const DrisProjectAnalysisPage = lazyWithRetry(() => import("./features/analysis/AnalysisPage"));
const DrisProjectFieldDetailPage = lazyWithRetry(() => import("./features/field/FieldDetailPage"));
const DrisProjectWeatherPage = lazyWithRetry(() => import("./features/weather/WeatherPage"));
const DrisProjectDroughtPage = lazyWithRetry(() => import("./features/drought/DroughtPage"));
const SurveyPage = lazyWithRetry(() => import("./features/survey/SurveyPage"));
const SurveyHubPage = lazyWithRetry(() => import("./features/survey/SurveyHubPage"));

// Admin imports
import AdminProtectedRoute from "./features/admin/AdminProtectedRoute";
const AdminLoginPage = lazyWithRetry(() => import("./features/admin/AdminLoginPage"));
const AdminLayout = lazyWithRetry(() => import("./features/admin/AdminLayout"));
const AdminDashboardPage = lazyWithRetry(() => import("./features/admin/AdminDashboardPage"));
const AdminFieldsPage = lazyWithRetry(() => import("./features/admin/AdminFieldsPage"));
const AdminUsersPage = lazyWithRetry(() => import("./features/admin/AdminUsersPage"));
const AdminAlertsPage = lazyWithRetry(() => import("./features/admin/AdminAlertsPage"));
const AdminSecurityLogs = lazyWithRetry(() => import("./features/admin/pages/AdminSecurityLogs"));
const AdminGeeMonitorPage = lazyWithRetry(() => import("./features/admin/AdminGeeMonitorPage"));
// Crop-interpretation workbench: system admins only, a page of the main app (drawer menu "แปลภาพพืช").
const InterpretationPage = lazyWithRetry(() => import("./features/interpretation/InterpretationPage"));
// 3D walk through a canal design concept: system admins and people of the Mae Kha project; loads three.js and the scene by itself.
const WalkPage = lazyWithRetry(() => import("./features/walk/WalkPage"));

/** /admin/interpretation?tab=… → the main-app page, keeping the query (the tab). */
function InterpretationRedirect() {
  const { search } = useLocation();
  return <Navigate to={`${INTERPRETATION_PATH}${search}`} replace />;
}

function AppContent() {
  return (
    <div className="app">
      <FieldsRouteSync />
      <Routes>
        <Route path="/auth" element={<><DocumentTitle title={docTitle("Sign in")} /><RouteBoundary><AuthPage /></RouteBoundary></>} />
        <Route path="/privacy" element={<><DocumentTitle title={docTitle("Privacy")} /><RouteBoundary><PrivacyPage /></RouteBoundary></>} />
        <Route path="/about" element={<><DocumentTitle title={docTitle("About")} /><RouteBoundary><DrisProjectMapPage initialPage="about" /></RouteBoundary></>} />

        {/* Public globe/map landing page for portfolio visitors.
            Signed out → public interactive globe; signed in non-admin → projects list; admin → full map. */}
        <Route element={<PublicMapRoute />}>
          <Route path="/" element={<Navigate to="/Grovi-cropmonitoring" replace />} />
          <Route path="/Grovi-cropmonitoring" element={<><DocumentTitle title={docTitle("Explore")} /><RouteBoundary><DrisProjectMapPage /></RouteBoundary></>} />
        </Route>

        {/* Admin Login Route */}
        <Route path="/admin/login" element={<><DocumentTitle title={docTitle("Admin sign in")} /><RouteBoundary><AdminLoginPage /></RouteBoundary></>} />

        {/* Admin Protected Routes */}
        <Route element={<AdminProtectedRoute />}>
          {/* Old address of the crop-interpretation workbench (admin menu, bookmarks): now a page of the main app */}
          <Route path="/admin/interpretation" element={<InterpretationRedirect />} />
          <Route element={<RouteBoundary><AdminLayout /></RouteBoundary>}>
            <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
            <Route path="/admin/dashboard" element={<RouteBoundary variant="content"><AdminDashboardPage /></RouteBoundary>} />
            <Route path="/admin/fields" element={<RouteBoundary variant="content"><AdminFieldsPage /></RouteBoundary>} />
            <Route path="/admin/users" element={<RouteBoundary variant="content"><AdminUsersPage /></RouteBoundary>} />
            <Route path="/admin/alerts" element={<RouteBoundary variant="content"><AdminAlertsPage /></RouteBoundary>} />
            <Route path="/admin/security" element={<RouteBoundary variant="content"><AdminSecurityLogs /></RouteBoundary>} />
            <Route path="/admin/gee-monitor" element={<RouteBoundary variant="content"><AdminGeeMonitorPage /></RouteBoundary>} />
          </Route>
        </Route>

        {/* Rice health monitoring module and its field survey: system admins only (SPEC-B addendum 3).
            Signed out → /auth; signed in but not a system admin → the projects list. */}
        <Route element={<SystemAdminRoute />}>
          <Route
            path="/Grovi-cropmonitoring/field/:fieldId"
            element={<><DocumentTitle title={docTitle("Field detail")} /><RouteBoundary><DrisProjectFieldDetailPage /></RouteBoundary></>}
          />
          <Route
            path="/Grovi-cropmonitoring/health/:fieldId"
            element={<><DocumentTitle title={docTitle("Health")} /><RouteBoundary><DrisProjectHealthPage /></RouteBoundary></>}
          />
          <Route
            path="/Grovi-cropmonitoring/analysis/:fieldId"
            element={<><DocumentTitle title={docTitle("Analysis")} /><RouteBoundary><DrisProjectAnalysisPage /></RouteBoundary></>}
          />
          <Route
            path="/Grovi-cropmonitoring/weather/:fieldId"
            element={<><DocumentTitle title={docTitle("Weather")} /><RouteBoundary><DrisProjectWeatherPage /></RouteBoundary></>}
          />
          <Route
            path="/Grovi-cropmonitoring/drought/:fieldId"
            element={<><DocumentTitle title={docTitle("Drought")} /><RouteBoundary><DrisProjectDroughtPage /></RouteBoundary></>}
          />
          <Route
            path="/Grovi-cropmonitoring/survey"
            element={<><DocumentTitle title={docTitle("Field survey")} /><RouteBoundary><SurveyHubPage /></RouteBoundary></>}
          />
          {/* Crop-interpretation workbench (CONFIDENTIAL): a page of the main app with the same drawer menu */}
          <Route path={INTERPRETATION_PATH} element={<RouteBoundary><InterpretationPage /></RouteBoundary>} />
          <Route
            path="/Grovi-cropmonitoring/survey/:fieldId"
            element={<><DocumentTitle title={docTitle("Field survey form")} /><RouteBoundary><SurveyPage /></RouteBoundary></>}
          />
        </Route>

        {/* Projects workspace: every signed-in user. 3D walk: system admins and people of the Mae Kha project */}
        <Route element={<ProtectedRoute />}>
          <Route path={WALK_PATH} element={<RouteBoundary><WalkRoute><WalkPage /></WalkRoute></RouteBoundary>} />
          <Route
            path="/Grovi-cropmonitoring/projects"
            element={<ProjectsRouteBoundary><ProjectsLayout /></ProjectsRouteBoundary>}
          >
            <Route index element={<ProjectsListPage />} />
            <Route path=":projectId/:tab?/*" element={<ProjectWorkspacePage />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/Grovi-cropmonitoring" replace />} />
      </Routes>
    </div>
  );
}

function App() {
  return (
    // Last line of defence: an uncaught render or effect error shows a message with reload, never a blank page.
    <AppErrorBoundary>
      <LanguageProvider>
        <AuthProvider>
          <FieldProvider>
            <Router>
              <AppContent />
            </Router>
          </FieldProvider>
        </AuthProvider>
      </LanguageProvider>
    </AppErrorBoundary>
  );
}

export default App;
