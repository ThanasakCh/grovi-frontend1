import React from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";
import { useLanguage } from "../../contexts/LanguageContext";

/** Where everyone who is not a system admin works: the Projects workspace. */
export const PROJECTS_HOME = "/Grovi-cropmonitoring/projects";

/** A system admin is `users.role == "admin"` (not a project role). */
export const isSystemAdmin = (user: { role?: string | null } | null | undefined): boolean =>
  user?.role === "admin";

/**
 * Guard for the rice health monitoring module and its field survey (owner's decision, 9 Dec):
 * not signed in → /auth (the attempted page is kept so a system admin returns to it after sign-in);
 * signed in but not a system admin → the projects list; system admin → the page as before.
 */
const SystemAdminRoute: React.FC = () => {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();
  const { t } = useLanguage();

  if (isLoading) {
    return (
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          height: "100vh",
        }}
      >
        <div>{t("loading.message")}</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/auth" state={{ from: location }} replace />;
  }

  if (!isSystemAdmin(user)) {
    return <Navigate to={PROJECTS_HOME} replace />;
  }

  return <Outlet />;
};

/**
 * Guard for the public interactive globe/map landing page:
 * signed out → public map preview (no login wall, no private API calls);
 * signed in as a non-admin → the projects list (SPEC-B addendum 3);
 * system admin → the full map page as before.
 */
export const PublicMapRoute: React.FC = () => {
  const { isAuthenticated, isLoading, user } = useAuth();
  const { t } = useLanguage();

  if (isLoading) {
    return (
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          height: "100vh",
        }}
      >
        <div>{t("loading.message")}</div>
      </div>
    );
  }

  if (isAuthenticated && !isSystemAdmin(user)) {
    return <Navigate to={PROJECTS_HOME} replace />;
  }

  return <Outlet />;
};

export default SystemAdminRoute;
