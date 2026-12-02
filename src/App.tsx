import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";
import { AuthProvider } from "./contexts/AuthContext";
import { FieldProvider } from "./contexts/FieldContext";
import { LanguageProvider } from "./contexts/LanguageContext";

import AuthPage from "./features/auth/AuthPage";
import PrivacyPage from "./features/legal/PrivacyPage";
import DrisProjectMapPage from "./features/map/MapPage";
import DrisProjectHealthPage from "./features/health/HealthPage";
import DrisProjectAnalysisPage from "./features/analysis/AnalysisPage";
import DrisProjectFieldDetailPage from "./features/field/FieldDetailPage";
import DrisProjectWeatherPage from "./features/weather/WeatherPage";
import DrisProjectDroughtPage from "./features/drought/DroughtPage";
import SurveyPage from "./features/survey/SurveyPage";
import SurveyHubPage from "./features/survey/SurveyHubPage";
import ProtectedRoute from "./features/auth/ProtectedRoute";

import { ProjectsRouteBoundary, lazyWithRetry } from "./features/projects/ProjectsRouteBoundary";

// Projects workspace is code-split so the main bundle does not grow. The boundary (error + Suspense +
// chunk-retry) is scoped to these routes only.
const ProjectsLayout = lazyWithRetry(() => import("./features/projects/ProjectsLayout"));
const ProjectsListPage = lazyWithRetry(() => import("./features/projects/ProjectsListPage"));
const ProjectWorkspacePage = lazyWithRetry(() => import("./features/projects/ProjectWorkspacePage"));

// Admin imports
import AdminLoginPage from "./features/admin/AdminLoginPage";
import AdminProtectedRoute from "./features/admin/AdminProtectedRoute";
import AdminLayout from "./features/admin/AdminLayout";
import AdminDashboardPage from "./features/admin/AdminDashboardPage";
import AdminFieldsPage from "./features/admin/AdminFieldsPage";
import AdminUsersPage from "./features/admin/AdminUsersPage";
import AdminAlertsPage from "./features/admin/AdminAlertsPage";
import AdminSecurityLogs from './features/admin/pages/AdminSecurityLogs';
import AdminGeeMonitorPage from './features/admin/AdminGeeMonitorPage';

function AppContent() {
  return (
    <div className="app">
      <Routes>
        <Route path="/auth" element={<AuthPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        
        {/* Admin Login Route */}
        <Route path="/admin/login" element={<AdminLoginPage />} />

        {/* Admin Protected Routes */}
        <Route element={<AdminProtectedRoute />}>
          <Route element={<AdminLayout />}>
            <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
            <Route path="/admin/dashboard" element={<AdminDashboardPage />} />
            <Route path="/admin/fields" element={<AdminFieldsPage />} />
            <Route path="/admin/users" element={<AdminUsersPage />} />
            <Route path="/admin/alerts" element={<AdminAlertsPage />} />
            <Route path="/admin/security" element={<AdminSecurityLogs />} />
            <Route path="/admin/gee-monitor" element={<AdminGeeMonitorPage />} />
          </Route>
        </Route>

        {/* Public Routes */}
        <Route path="/" element={<Navigate to="/Grovi-cropmonitoring" replace />} />
        <Route path="/Grovi-cropmonitoring" element={<DrisProjectMapPage />} />

        {/* Standard Protected Routes */}
        <Route element={<ProtectedRoute />}>
          <Route
            path="/Grovi-cropmonitoring/field/:fieldId"
            element={<DrisProjectFieldDetailPage />}
          />
          <Route
            path="/Grovi-cropmonitoring/health/:fieldId"
            element={<DrisProjectHealthPage />}
          />
          <Route
            path="/Grovi-cropmonitoring/analysis/:fieldId"
            element={<DrisProjectAnalysisPage />}
          />
          <Route
            path="/Grovi-cropmonitoring/weather/:fieldId"
            element={<DrisProjectWeatherPage />}
          />
          <Route
            path="/Grovi-cropmonitoring/drought/:fieldId"
            element={<DrisProjectDroughtPage />}
          />
          <Route
            path="/Grovi-cropmonitoring/survey"
            element={<SurveyHubPage />}
          />
          <Route
            path="/Grovi-cropmonitoring/survey/:fieldId"
            element={<SurveyPage />}
          />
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
    <LanguageProvider>
      <AuthProvider>
        <FieldProvider>
          <Router>
            <AppContent />
          </Router>
        </FieldProvider>
      </AuthProvider>
    </LanguageProvider>
  );
}

export default App;
