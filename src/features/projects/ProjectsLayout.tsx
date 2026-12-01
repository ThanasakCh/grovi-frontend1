import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { FeedbackProvider } from "./components/ui";
import { ProjectsAppProvider } from "./appState";
import { ProjectsRouteBoundary } from "./ProjectsRouteBoundary";
import "./projects.css";

/**
 * Wraps both projects routes (list + workspace): toasts/confirm + offline queue + uploads live here.
 * The inner boundary keeps these providers (and running uploads) alive if one page fails to load.
 */
export default function ProjectsLayout() {
  const { pathname } = useLocation();
  // Reset the inner boundary when moving between the list and a project.
  const boundaryKey = pathname.split("/").slice(0, 4).join("/");
  // Scope the feature's print CSS to while it is mounted.
  useEffect(() => {
    document.documentElement.classList.add("pw-active");
    // Edge-to-edge on phones (bottom bar reaches the screen edge); restored for the other pages.
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const original = meta?.getAttribute("content") ?? null;
    if (meta && original && !/viewport-fit/i.test(original)) {
      meta.setAttribute("content", `${original}, viewport-fit=cover`);
    }
    return () => {
      document.documentElement.classList.remove("pw-active");
      if (meta && original !== null) meta.setAttribute("content", original);
    };
  }, []);
  return (
    <FeedbackProvider>
      <ProjectsAppProvider>
        <ProjectsRouteBoundary key={boundaryKey}>
          <Outlet />
        </ProjectsRouteBoundary>
      </ProjectsAppProvider>
    </FeedbackProvider>
  );
}
