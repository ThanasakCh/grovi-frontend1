import { useNavigate } from "react-router-dom";
import { Globe } from "lucide-react";
import DesktopMenuSidebar from "../../layout/desktop/NavigationSidebar";
import MobileSidebar from "../../layout/mobile/NavigationSidebar";
import { INTERPRETATION_PATH, WALK_PATH, type NavPage } from "../../layout/navPages";
import { useLanguage } from "../../../contexts/LanguageContext";
import { useMediaQuery, btn, cx, useFeedback } from "./ui";
import { useProjectsApp } from "../appState";
import { useT } from "../strings";
import { DrawerUserBlock } from "./UserMenu";

/** The app-wide navigation drawer, with "projects" active. `role`: the account's role shown in the drawer's user block. */
export function AppNav({ open, onClose, role }: { open: boolean; onClose: () => void; role?: string }) {
  const navigate = useNavigate();
  const desktop = useMediaQuery("(min-width: 1024px)");
  const { uploads } = useProjectsApp();
  const { confirm } = useFeedback();
  const { t } = useT();
  const onNavigate = async (page: NavPage) => {
    onClose();
    // Leaving the projects area unmounts the upload manager (uploads are cancelled): ask first.
    if (page !== "projects" && uploads.active.length && !(await confirm(t("uploadsLeaveWarn"), { danger: true }))) return;
    if (page === "projects") navigate("/Grovi-cropmonitoring/projects");
    else if (page === "interpretation") navigate(INTERPRETATION_PATH);
    else if (page === "walk") navigate(WALK_PATH);
    else if (page === "survey") navigate("/Grovi-cropmonitoring/survey");
    else navigate("/Grovi-cropmonitoring", { state: { page } });
  };
  const Sidebar = desktop ? DesktopMenuSidebar : MobileSidebar;
  return <Sidebar isOpen={open} onClose={onClose} activeItem="projects" onNavigate={onNavigate} footer={<DrawerUserBlock onClose={onClose} role={role} />} />;
}

export function LanguageToggle({ className }: { className?: string }) {
  const { language, toggleLanguage } = useLanguage();
  const { t } = useT();
  return (
    <button
      type="button"
      onClick={toggleLanguage}
      title={t("language")}
      aria-label={`${t("language")} (${language})`}
      // min-w-11: a 44 px touch target on phones, where the globe is hidden and "TH" alone is narrower.
      className={cx(btn.ghost, "px-2.5 gap-1 min-w-11 justify-center text-xs border border-slate-200 bg-white", className)}
    >
      <Globe size={16} aria-hidden className="max-sm:hidden" />
      {language}
    </button>
  );
}
