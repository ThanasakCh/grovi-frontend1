import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useLanguage } from "../../contexts/LanguageContext";
import { PROJECTS_HOME } from "../auth/SystemAdminRoute";
import { useWalkAccess } from "./access";

/** Inside ProtectedRoute: system admins and people of the Mae Kha project get the page, others their projects list. */
export default function WalkRoute({ children }: { children: ReactNode }) {
  const access = useWalkAccess();
  const { language } = useLanguage();
  const say = (th: string, en: string) => (language === "EN" ? en : th);
  if (access === "yes") return <>{children}</>;
  if (access === "no") return <Navigate to={PROJECTS_HOME} replace />;
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center text-[16px] leading-relaxed text-[#142030]" style={{ fontFamily: '"Prompt", sans-serif' }} role={access === "failed" ? "alert" : "status"}>
      <p>{access === "failed" ? say("ตรวจสิทธิ์ไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง", "Your access could not be checked. Check the connection and try again.") : say("กำลังตรวจสิทธิ์…", "Checking your access…")}</p>
      {access === "failed" && (
        <button type="button" onClick={() => window.location.reload()} className="min-h-11 px-5 rounded-xl bg-[#0f6b4f] text-white font-semibold">
          {say("ลองอีกครั้ง", "Try again")}
        </button>
      )}
    </div>
  );
}
