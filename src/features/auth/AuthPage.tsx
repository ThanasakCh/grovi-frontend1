import React, { useEffect, useRef, useState } from "react";
import { docTitle, useDocumentTitle } from "../../hooks/useDocumentTitle";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { afterSignInPath, useAuth } from "../../contexts/AuthContext";
import { useLanguage } from "../../contexts/LanguageContext";
import { AppDatePicker } from "../../components/ui/AppDatePicker";
import {
  ArrowLeft,
  UserPlus,
  User,
  AtSign,
  Mail,
  Lock,
  Info,
  CheckCircle,
  LogIn,
  ArrowRightCircle,
} from "lucide-react";
import logoImage from "../../assets/icons/logo.png";
import GoogleSignInButton from "./GoogleSignInButton";
import ForgotPasswordDialog from "./ForgotPasswordDialog";
import { ChristmasBackdrop, ChristmasScene } from "./ChristmasDecor"; // seasonal: delete after Christmas
import Swal from "sweetalert2";
import "./authFit.css"; // tighter spacing on short desktop screens so the page fits without scrolling

const mapValidationItem = (item: any, t: (key: string) => string): string => {
  const loc = Array.isArray(item?.loc) ? item.loc.map(String) : [];
  const field = loc.length > 0 ? loc[loc.length - 1] : "";
  const type = typeof item?.type === "string" ? item.type : "";
  const msg = typeof item?.msg === "string" ? item.msg : "";

  if (field === "password") {
    if (type === "string_too_short" || /at least 8/i.test(msg)) {
      return t("auth.errorPasswordTooShort");
    }
    if (type === "string_too_long" || /too long|128/i.test(msg)) {
      return t("auth.errorPasswordTooLong");
    }
    if (/common|breached/i.test(msg)) {
      return t("auth.errorPasswordTooCommon");
    }
    if (/empty/i.test(msg) || type === "missing") {
      return t("auth.errorPasswordRequired");
    }
    return t("auth.errorPasswordInvalid");
  }

  if (field === "username") {
    if (type === "string_pattern_mismatch" || /pattern|match/i.test(msg)) {
      return t("auth.errorUsernamePattern");
    }
    if (type === "string_too_short") {
      return t("auth.errorUsernameTooShort");
    }
    if (type === "string_too_long") {
      return t("auth.errorUsernameTooLong");
    }
    return t("auth.errorUsernameInvalid");
  }

  if (field === "email") {
    return t("auth.errorEmailInvalid");
  }

  if (field === "name") {
    if (type === "string_too_long") {
      return t("auth.errorNameTooLong");
    }
    return t("auth.errorNameInvalid");
  }

  if (field === "date_of_birth") {
    return t("auth.errorDobInvalid");
  }

  if (field === "username_or_email") {
    return t("auth.errorUsernameOrEmailRequired");
  }

  if (msg.trim()) {
    return msg.replace(/^Value error,\s*/i, "").trim();
  }
  return "";
};

const formatAuthError = (
  error: any,
  t: (key: string) => string,
  fallbackKey: string
): string => {
  const isNetworkOrTimeout =
    Boolean(error?.isNetworkError) ||
    error?.code === "ECONNABORTED" ||
    error?.code === "ERR_NETWORK" ||
    error?.code === "ETIMEDOUT" ||
    (!error?.response &&
      (Boolean(error?.isAxiosError) ||
        /network error|timeout/i.test(error?.message || "")));

  if (isNetworkOrTimeout) {
    return t("auth.errorNetworkTimeout");
  }

  const status = error?.status ?? error?.response?.status;
  // Too many attempts (the limiter's 429 has no `detail`), or the password check is busy for a moment (503 +
  // Retry-After). "Google sign-in is not configured" is also a 503, handled with the Google messages below.
  if (status === 429) {
    return t("auth.errorRateLimit");
  }
  if (status === 503 && (error?.detail ?? error?.response?.data?.detail) !== "Google sign-in is not configured") {
    return t("auth.errorBusy");
  }
  if (typeof status === "number" && status >= 500 && status !== 503) {
    return t("auth.errorServer");
  }

  const detail = error?.detail ?? error?.response?.data?.detail;

  if (Array.isArray(detail)) {
    const messages = Array.from(
      new Set(
        detail
          .map((item) => mapValidationItem(item, t))
          .filter((msg) => Boolean(msg) && !msg.includes("[object Object]"))
      )
    );
    if (messages.length > 0) {
      return messages.join(" • ");
    }
    return t(fallbackKey);
  }

  if (typeof detail === "string" && detail.trim()) {
    if (detail === "Incorrect username/email or password") {
      return t("auth.errorInvalidCredentials");
    }
    if (detail === "Username or email already registered") {
      return t("auth.errorAlreadyRegistered");
    }
    const googleErrors: Record<string, string> = {
      "Invalid Google sign-in": "auth.errorGoogleInvalid",
      "Google account email is not verified": "auth.errorGoogleUnverified",
      "This email is linked to another Google account": "auth.errorGoogleOtherAccount",
      "Account is disabled": "auth.errorAccountDisabled",
      "Google sign-in is not configured": "auth.googleUnavailable",
    };
    if (googleErrors[detail]) {
      return t(googleErrors[detail]);
    }
    if (!detail.includes("[object Object]")) {
      return detail;
    }
  }

  if (detail && typeof detail === "object") {
    const nested =
      typeof (detail as any).message === "string"
        ? (detail as any).message
        : typeof (detail as any).msg === "string"
        ? (detail as any).msg
        : "";
    if (nested.trim() && !nested.includes("[object Object]")) {
      return nested;
    }
    return t(fallbackKey);
  }


  if (
    typeof error?.message === "string" &&
    error.message.trim() &&
    !error.message.includes("[object Object]") &&
    !/^Request failed with status code \d+$/i.test(error.message)
  ) {
    return error.message;
  }

  return t(fallbackKey);
};

type AuthMessageState =
  | { kind: "key"; key: string }
  | { kind: "error"; error: any; fallbackKey: string }
  | null;

const AuthPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login, loginWithGoogle, register, isAuthenticated, user } = useAuth();
  const { t, language, toggleLanguage } = useLanguage();

  // The session can become valid without this page's forms: the stored token was accepted once the network came
  // back. Then go on to the page that was asked for (only when the guard sent the visitor here from one; a
  // signed-in user who opened this page on purpose stays). The forms' own submits navigate themselves.
  const ownSubmit = useRef(false);
  const wasSignedIn = useRef(isAuthenticated);
  useEffect(() => {
    const before = wasSignedIn.current;
    wasSignedIn.current = isAuthenticated;
    if (before || !isAuthenticated || ownSubmit.current) return;
    const asked = location.state?.from?.pathname;
    if (asked) navigate(afterSignInPath(asked, "/Grovi-cropmonitoring"), { replace: true });
  }, [isAuthenticated]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mobile tab state (Login default)
  const [activeTab, setActiveTab] = useState<"login" | "register">("login");
  const [forgotOpen, setForgotOpen] = useState(false);
  useDocumentTitle(docTitle(activeTab === "register" ? "Sign up" : "Sign in"));

  // Registration form state
  const [regData, setRegData] = useState({
    name: "",
    username: "",
    email: "",
    password: "",
    date_of_birth: "",
  });

  // Login form state
  const [loginData, setLoginData] = useState({
    username_or_email: "",
    password: "",
  });

  // UI state (store structured message state so errors re-render on language switch)
  const [regErrorState, setRegErrorState] = useState<AuthMessageState>(null);
  const [regSuccessState, setRegSuccessState] = useState<AuthMessageState>(null);
  const [loginErrorState, setLoginErrorState] = useState<AuthMessageState>(null);
  const [isLoading, setIsLoading] = useState(false);
  // The server said its password check was busy; the request is sent once more after the stated wait.
  const [retrying, setRetrying] = useState(false);
  const onBusyRetry = () => setRetrying(true);

  const resolveMessage = (state: AuthMessageState): string => {
    if (!state) return "";
    if (state.kind === "key") return t(state.key);
    return formatAuthError(state.error, t, state.fallbackKey);
  };

  const regError = resolveMessage(regErrorState);
  const regSuccess = resolveMessage(regSuccessState);
  const loginError = resolveMessage(loginErrorState);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegErrorState(null);
    setRegSuccessState(null);

    if (
      !regData.name ||
      !regData.username ||
      !regData.email ||
      !regData.password
    ) {
      setRegErrorState({ kind: "key", key: "auth.fillAllFields" });
      return;
    }

    if (regData.password.length < 8) {
      setRegErrorState({ kind: "key", key: "auth.passwordMinLength" });
      return;
    }

    try {
      setIsLoading(true);
      // Autofill and phone keyboards often add stray spaces, which the username/email rules reject.
      ownSubmit.current = true;
      await register(
        {
          ...regData,
          name: regData.name.trim(),
          username: regData.username.replace(/\s+/g, ""),
          email: regData.email.trim(),
        },
        onBusyRetry,
      );
      setRegSuccessState({ kind: "key", key: "auth.registerSuccess" });

      setTimeout(() => {
        const from = afterSignInPath(location.state?.from?.pathname, "/Grovi-cropmonitoring");
        navigate(from, { replace: true });
      }, 1000);
    } catch (error: any) {
      ownSubmit.current = false;
      setRegErrorState({ kind: "error", error, fallbackKey: "auth.registerFailed" });
    } finally {
      setRetrying(false);
      setIsLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoginErrorState(null);

    if (!loginData.username_or_email || !loginData.password) {
      setLoginErrorState({ kind: "key", key: "auth.fillAllFields" });
      return;
    }

    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && e.currentTarget.contains(focused)) focused.blur();

    try {
      setIsLoading(true);
      ownSubmit.current = true;
      await login(loginData.username_or_email.trim(), loginData.password, onBusyRetry);

      const from = afterSignInPath(location.state?.from?.pathname, "/Grovi-cropmonitoring");
      navigate(from, { replace: true });
    } catch (error: any) {
      ownSubmit.current = false;
      setLoginErrorState({ kind: "error", error, fallbackKey: "auth.loginFailed" });
    } finally {
      setRetrying(false);
      setIsLoading(false);
    }
  };

  const handleGoogle = async (credential: string) => {
    setLoginErrorState(null);
    setRegErrorState(null);
    try {
      setIsLoading(true);
      ownSubmit.current = true;
      const { passwordRemoved } = await loginWithGoogle(credential);
      if (passwordRemoved) {
        // First Google sign-in to a password account: the server removed the password and signed the other
        // devices out (review A-5). Say so once, before leaving this page.
        await Swal.fire({
          icon: "info",
          title: t("auth.googleLinkedTitle"),
          text: t("auth.googleLinkedText"),
          confirmButtonText: t("auth.googleLinkedOk"),
        });
      }
      const from = afterSignInPath(location.state?.from?.pathname, "/Grovi-cropmonitoring");
      navigate(from, { replace: true });
    } catch (error: any) {
      ownSubmit.current = false;
      const state: AuthMessageState = { kind: "error", error, fallbackKey: "auth.googleFailed" };
      if (activeTab === "register") setRegErrorState(state);
      else setLoginErrorState(state);
    } finally {
      setIsLoading(false);
    }
  };

  // "Back home" only means something to a signed-in user: the landing page (the rice module) is for system
  // admins only and sends everyone else on, so a signed-out visitor would come straight back here. A system admin
  // goes to the rice map, every other signed-in user to the projects list (no redirect on the way).
  const canGoHome = isAuthenticated;
  const handleBackHome = () => {
    navigate(user?.role === "admin" ? "/Grovi-cropmonitoring" : "/Grovi-cropmonitoring/projects");
  };
  const logo = (
    <>
      <img
        src={logoImage}
        alt="Grovi Logo"
        className="w-8 h-8 lg:w-10 lg:h-10 rounded-lg shadow-lg group-hover:scale-105 transition"
      />
      <div className="flex flex-col">
        <span className="font-display font-bold text-lg lg:text-xl text-primary-900 leading-none">
          GROVI
        </span>
        <span className="text-[10px] text-gray-500 uppercase tracking-wider">
          Crop Monitoring Platform
        </span>
      </div>
    </>
  );

  return (
    // Own scroll container: on phones (≤768px) index.css pins html/body/#root (position: fixed,
    // overflow: hidden) for the map, so a page in normal flow cannot be scrolled and the lower part of
    // the form (register submit, or anything under the keyboard / in landscape) would be unreachable.
    <div className="bg-gray-50 font-sans antialiased fixed inset-0 overflow-y-auto overscroll-contain flex flex-col">
      <ChristmasBackdrop />
      {/* Background Pattern */}
      <div
        className="fixed inset-0 opacity-60 z-0 pointer-events-none"
        style={{
          backgroundImage:
            "linear-gradient(to right, #e5e7eb 1px, transparent 1px), linear-gradient(to bottom, #e5e7eb 1px, transparent 1px)",
          backgroundSize: "40px 40px",
        }}
      ></div>
      <div className="fixed right-0 top-0 w-1/2 h-full bg-gradient-to-l from-gray-100/50 to-transparent z-0 pointer-events-none"></div>

      {/* Navbar */}
      <nav
        className="fixed w-full z-50"
        style={{
          background: "rgba(255, 255, 255, 0.95)",
          backdropFilter: "blur(8px)",
          borderBottom: "1px solid rgba(0, 0, 0, 0.05)",
        }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16 lg:h-20">
            {canGoHome ? (
              <button
                onClick={handleBackHome}
                className="flex items-center gap-3 group relative z-10"
              >
                {logo}
              </button>
            ) : (
              <div className="flex items-center gap-3 relative z-10">{logo}</div>
            )}

            {/* Navbar Actions: Language Switch + Back Button */}
            <div className="flex items-center gap-2 relative z-10 shrink-0">
              <button
                type="button"
                title={t("header.switchLanguage")}
                aria-label={t("header.switchLanguage")}
                onClick={toggleLanguage}
                className="flex items-center justify-center px-3 py-2 text-xs lg:text-sm font-medium text-gray-700 bg-white border border-gray-200 rounded-full hover:border-primary-200 hover:text-primary-700 hover:shadow-md transition-all duration-300 cursor-pointer whitespace-nowrap"
              >
                <span style={{ pointerEvents: "none" }}>{language}</span>
              </button>

              {/* Back Button (signed-in users only, see handleBackHome) */}
              {canGoHome && <button
                type="button"
                onClick={handleBackHome}
                className="group flex items-center gap-2 lg:gap-3 px-1 py-1 pr-3 lg:pr-4 text-xs lg:text-sm font-medium text-gray-600 bg-white border border-gray-200 rounded-full hover:border-primary-200 hover:text-primary-700 hover:shadow-md transition-all duration-300 whitespace-nowrap"
              >
                <div className="w-7 h-7 lg:w-8 lg:h-8 rounded-full bg-gray-100 flex items-center justify-center group-hover:bg-primary-50 transition-colors text-gray-500 group-hover:text-primary-600">
                  <ArrowLeft className="w-3 h-3 lg:w-4 lg:h-4 transition-transform group-hover:-translate-x-0.5" />
                </div>
                <span>{t("auth.backHome")}</span>
              </button>}
            </div>
          </div>
        </div>
      </nav>

      {/* Main Content */}
      <div className="auth-main flex-1 pt-20 lg:pt-24 pb-8 px-4 flex flex-col items-center justify-center relative z-10">
        {/* Auth Card */}
        <div className="w-full max-w-5xl bg-white rounded-2xl shadow-xl shadow-gray-200/50 border border-gray-100 overflow-hidden flex flex-col lg:grid lg:grid-cols-2 lg:items-stretch">
          {/* Mobile Tab Switch (< 1024px) */}
          <div className="lg:hidden grid grid-cols-2 border-b border-gray-100 bg-gray-50/70 p-1.5 gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab("login")}
              className={`py-2.5 px-3 rounded-xl text-sm font-display font-semibold transition flex items-center justify-center gap-2 ${
                activeTab === "login"
                  ? "bg-primary-900 text-white shadow-sm"
                  : "text-gray-600 hover:text-primary-900 hover:bg-white/70"
              }`}
            >
              <LogIn className="w-4 h-4" />
              <span>{t("auth.tabLogin")}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("register")}
              className={`py-2.5 px-3 rounded-xl text-sm font-display font-semibold transition flex items-center justify-center gap-2 ${
                activeTab === "register"
                  ? "bg-secondary-600 text-white shadow-sm"
                  : "text-gray-600 hover:text-primary-900 hover:bg-white/70"
              }`}
            >
              <UserPlus className="w-4 h-4" />
              <span>{t("auth.tabRegister")}</span>
            </button>
          </div>

          {/* Register Section (Left on Desktop) */}
          <div
            className={`${
              activeTab === "register" ? "flex" : "hidden"
            } auth-col lg:flex p-6 lg:p-10 lg:border-r border-gray-100 flex-col justify-center`}
          >
            <div className="auth-head mb-4 lg:mb-6">
              <h2 className="text-xl lg:text-2xl font-display font-bold text-primary-900 flex items-center gap-2">
                <UserPlus className="w-5 h-5 lg:w-6 lg:h-6 text-secondary-500" />
                {t("auth.register")}
              </h2>
              <p className="text-gray-500 text-xs lg:text-sm mt-1">
                {t("auth.registerDesc")}
              </p>
            </div>

            <GoogleSignInButton mode="signup" disabled={isLoading} onCredential={handleGoogle} />

            <form
              className="auth-grid grid grid-cols-1 md:grid-cols-2 gap-3 lg:gap-4"
              onSubmit={handleRegister}
            >
              <div className="md:col-span-2">
                <label className="block text-xs lg:text-sm font-medium text-gray-700 mb-1">
                  {t("auth.fullName")}
                </label>
                <div className="relative group">
                  <User className="absolute left-3 top-2.5 w-4 h-4 text-gray-400 group-focus-within:text-primary-500 transition-colors" />
                  <input
                    type="text"
                    placeholder={t("auth.fullNamePlaceholder")}
                    value={regData.name}
                    onChange={(e) =>
                      setRegData({ ...regData, name: e.target.value })
                    }
                    disabled={isLoading}
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-200 bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-primary-100 focus:border-primary-500 outline-none transition text-sm"
                  />
                </div>
              </div>

              <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-3 lg:gap-4">
                <div>
                  <label className="block text-xs lg:text-sm font-medium text-gray-700 mb-1">
                    {t("auth.username")}
                  </label>
                  <div className="relative group">
                    <AtSign className="absolute left-3 top-2.5 w-4 h-4 text-gray-400 group-focus-within:text-primary-500 transition-colors" />
                    <input
                      type="text"
                      placeholder={t("auth.usernamePlaceholder")}
                      value={regData.username}
                      onChange={(e) =>
                        setRegData({ ...regData, username: e.target.value })
                      }
                      disabled={isLoading}
                      className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-200 bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-primary-100 focus:border-primary-500 outline-none transition text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs lg:text-sm font-medium text-gray-700 mb-1">
                    {t("auth.dateOfBirth")}
                  </label>
                  {/* The app-wide date picker (no native month/year lists); same "yyyy-MM-dd" value, never emptied. */}
                  <AppDatePicker
                    value={regData.date_of_birth}
                    onChange={(v) => {
                      if (v) setRegData({ ...regData, date_of_birth: v });
                    }}
                    max={new Date()}
                    disabled={isLoading}
                    clearable={false}
                    placeholder={t("auth.selectBirthday")}
                    aria-label={t("auth.dateOfBirth")}
                    data-testid="reg-dob"
                  />
                </div>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs lg:text-sm font-medium text-gray-700 mb-1">
                  {t("auth.email")}
                </label>
                <div className="relative group">
                  <Mail className="absolute left-3 top-2.5 w-4 h-4 text-gray-400 group-focus-within:text-primary-500 transition-colors" />
                  <input
                    type="email"
                    placeholder={t("auth.emailPlaceholder")}
                    value={regData.email}
                    onChange={(e) =>
                      setRegData({ ...regData, email: e.target.value })
                    }
                    disabled={isLoading}
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-200 bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-primary-100 focus:border-primary-500 outline-none transition text-sm"
                  />
                </div>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs lg:text-sm font-medium text-gray-700 mb-1">
                  {t("auth.password")}
                </label>
                <div className="relative group">
                  <Lock className="absolute left-3 top-2.5 w-4 h-4 text-gray-400 group-focus-within:text-primary-500 transition-colors" />
                  <input
                    type="password"
                    placeholder={t("auth.passwordPlaceholder")}
                    value={regData.password}
                    onChange={(e) =>
                      setRegData({ ...regData, password: e.target.value })
                    }
                    disabled={isLoading}
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-200 bg-gray-50/50 focus:bg-white focus:ring-2 focus:ring-primary-100 focus:border-primary-500 outline-none transition text-sm"
                  />
                </div>
                <p className="text-[11px] lg:text-xs text-gray-500 mt-1.5 flex items-start gap-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-gray-400" />
                  <span>{t("auth.passwordRules")}</span>
                </p>
              </div>

              {regError && (
                <div className="md:col-span-2 text-red-500 text-sm bg-red-50 p-2.5 rounded-lg">
                  {regError}
                </div>
              )}

              {regSuccess && (
                <div className="md:col-span-2 text-green-600 text-sm bg-green-50 p-2.5 rounded-lg">
                  {regSuccess}
                </div>
              )}

              <div className="md:col-span-2 mt-2">
                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full bg-secondary-600 hover:bg-secondary-700 text-white font-display font-bold py-2.5 rounded-xl shadow-lg shadow-secondary-600/20 hover:shadow-xl hover:shadow-secondary-600/30 transition transform hover:-translate-y-0.5 flex items-center justify-center gap-2 text-sm lg:text-base disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <CheckCircle className="w-4 h-4 lg:w-5 lg:h-5" />
                  {isLoading
                    ? retrying
                      ? t("auth.retrying")
                      : t("auth.creatingAccount")
                    : t("auth.createAccount")}
                </button>
              </div>
            </form>
          </div>

          {/* Login Section (Right on Desktop) */}
          <div
            className={`${
              activeTab === "login" ? "flex" : "hidden"
            } auth-col lg:flex p-6 lg:p-10 bg-gray-50/30 flex-col justify-center`}
          >
            <div className="auth-head mb-6 lg:mb-8">
              <h2 className="text-xl lg:text-2xl font-display font-bold text-primary-900 flex items-center gap-2">
                <LogIn className="w-5 h-5 lg:w-6 lg:h-6 text-primary-500" />
                {t("auth.login")}
              </h2>
              <p className="text-gray-500 text-xs lg:text-sm mt-1">
                {t("auth.loginDesc")}
              </p>
            </div>

            <GoogleSignInButton mode="signin" disabled={isLoading} onCredential={handleGoogle} />

            <form className="space-y-4 lg:space-y-5" onSubmit={handleLogin}>
              <div>
                <label className="block text-xs lg:text-sm font-medium text-gray-700 mb-1">
                  {t("auth.usernameOrEmail")}
                </label>
                <div className="relative group">
                  <User className="absolute left-3 top-2.5 w-4 h-4 text-gray-400 group-focus-within:text-primary-500 transition-colors" />
                  <input
                    type="text"
                    placeholder={t("auth.usernameOrEmailPlaceholder")}
                    value={loginData.username_or_email}
                    onChange={(e) =>
                      setLoginData({
                        ...loginData,
                        username_or_email: e.target.value,
                      })
                    }
                    disabled={isLoading}
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-200 bg-white focus:ring-2 focus:ring-primary-100 focus:border-primary-500 outline-none transition text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs lg:text-sm font-medium text-gray-700 mb-1">
                  {t("auth.password")}
                </label>
                <div className="relative group">
                  <Lock className="absolute left-3 top-2.5 w-4 h-4 text-gray-400 group-focus-within:text-primary-500 transition-colors" />
                  <input
                    type="password"
                    placeholder={t("auth.passwordLoginPlaceholder")}
                    value={loginData.password}
                    onChange={(e) =>
                      setLoginData({ ...loginData, password: e.target.value })
                    }
                    disabled={isLoading}
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-200 bg-white focus:ring-2 focus:ring-primary-100 focus:border-primary-500 outline-none transition text-sm"
                  />
                </div>
                <div className="flex justify-end mt-1.5">
                  {/* No password-reset service on the server: the dialog says whom to ask instead. */}
                  <button
                    type="button"
                    onClick={() => setForgotOpen(true)}
                    aria-haspopup="dialog"
                    className="inline-flex items-center min-h-11 px-1 -mr-1 -my-1.5 text-xs text-primary-600 hover:text-primary-800 font-medium hover:underline"
                    data-testid="forgot-password"
                  >
                    {t("auth.forgotPassword")}
                  </button>
                </div>
                {forgotOpen && <ForgotPasswordDialog onClose={() => setForgotOpen(false)} />}
              </div>

              {loginError && (
                <div className="text-red-500 text-sm bg-red-50 p-2.5 rounded-lg">
                  {loginError}
                </div>
              )}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-primary-900 hover:bg-primary-800 text-white font-display font-bold py-2.5 rounded-xl shadow-lg shadow-primary-900/20 hover:shadow-xl hover:shadow-primary-900/30 transition transform hover:-translate-y-0.5 flex items-center justify-center gap-2 text-sm lg:text-base disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ArrowRightCircle className="w-4 h-4 lg:w-5 lg:h-5" />
                {isLoading ? (retrying ? t("auth.retrying") : t("auth.loggingIn")) : t("auth.login")}
              </button>
            </form>
          </div>
        </div>

        {/* Footer Info */}
        <div className="auth-footer mt-4 text-center w-full z-10 text-gray-400 text-[10px] lg:text-xs">
          © 2025 Grovi Geo-Informatics Platform. All rights reserved.
          <span className="mx-1.5">·</span>
          <Link to="/privacy" className="underline hover:text-gray-600">
            {t("auth.privacyPolicy")}
          </Link>
        </div>
      </div>
      <ChristmasScene />
    </div>
  );
};

export default AuthPage;
