import React, { useEffect, useRef, useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import axios from "../../config/axios";
import { useLanguage } from "../../contexts/LanguageContext";

/** Minimal typing of Google Identity Services (https://accounts.google.com/gsi/client). */
interface GsiApi {
  initialize: (opts: {
    client_id: string;
    callback: (res: { credential?: string }) => void;
    ux_mode?: "popup" | "redirect";
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }) => void;
  renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
}
declare global {
  interface Window {
    google?: { accounts?: { id?: GsiApi } };
  }
}

const GSI_SRC = "https://accounts.google.com/gsi/client";
let gsiLoading: Promise<GsiApi> | null = null;
let clientIdLoading: Promise<string | null> | null = null;

function loadGsi(): Promise<GsiApi> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  gsiLoading ??= new Promise<GsiApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = GSI_SRC;
    script.async = true;
    script.onload = () => (window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error("gsi")));
    script.onerror = () => {
      gsiLoading = null;
      script.remove();
      reject(new Error("gsi"));
    };
    document.head.appendChild(script);
  });
  return gsiLoading;
}

/** The backend's Google client id (null when Google sign-in is not set up there). */
function loadClientId(): Promise<string | null> {
  clientIdLoading ??= axios
    .get("/auth/google/config")
    .then((r) => (typeof r.data?.client_id === "string" && r.data.client_id ? r.data.client_id : null))
    .catch(() => {
      clientIdLoading = null;
      return null;
    });
  return clientIdLoading;
}

/** Google blocks its sign-in inside apps' built-in browsers (LINE, Facebook, Instagram…). */
export function isInAppBrowser(ua = navigator.userAgent): boolean {
  return /\bLine\/|FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|; wv\)/i.test(ua);
}

interface Props {
  /** "signin" on the login form, "signup" on the register form (only changes the button wording). */
  mode: "signin" | "signup";
  disabled?: boolean;
  onCredential: (credential: string) => void;
}

/**
 * "Sign in with Google" button (Google Identity Services, popup mode) plus an "or" divider.
 * Renders nothing when the backend has no Google client id; in in-app browsers it explains how to open
 * the page in Safari/Chrome instead, because Google refuses to sign in there.
 */
const GoogleSignInButton: React.FC<Props> = ({ mode, disabled, onCredential }) => {
  const { t, language } = useLanguage();
  const box = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  callback.current = onCredential;
  const [clientId, setClientId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const inApp = isInAppBrowser();

  useEffect(() => {
    let alive = true;
    loadClientId().then((id) => alive && setClientId(id));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!clientId || inApp || !box.current) return;
    let alive = true;
    const el = box.current;
    loadGsi()
      .then((gsi) => {
        if (!alive) return;
        gsi.initialize({
          client_id: clientId,
          ux_mode: "popup",
          auto_select: false,
          cancel_on_tap_outside: true,
          callback: (res) => res.credential && callback.current(res.credential),
        });
        el.innerHTML = "";
        gsi.renderButton(el, {
          type: "standard",
          theme: "outline",
          size: "large",
          shape: "pill",
          text: mode === "signup" ? "signup_with" : "signin_with",
          logo_alignment: "center",
          width: Math.max(200, Math.min(400, Math.round(el.getBoundingClientRect().width || 320))),
          locale: language === "TH" ? "th" : "en",
        });
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [clientId, inApp, mode, language]);

  if (!clientId) return null;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the hint text still tells the user what to do */
    }
  };

  return (
    <div className="w-full" data-testid={`google-${mode}`}>
      {inApp ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="flex items-start gap-2">
            <ExternalLink className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
            <span>{t("auth.googleInAppHint")}</span>
          </p>
          <button
            type="button"
            onClick={copyLink}
            className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-white px-3 py-1.5 font-semibold"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden /> {copied ? t("auth.linkCopied") : t("auth.copyLink")}
          </button>
        </div>
      ) : failed ? (
        <p className="text-xs text-gray-500 text-center">{t("auth.googleUnavailable")}</p>
      ) : (
        <div className={`relative flex justify-center min-h-[44px] ${disabled ? "opacity-50 pointer-events-none" : ""}`}>
          <div ref={box} className="w-full max-w-[400px] flex justify-center" />
        </div>
      )}
      <div className="auth-google-divider flex items-center gap-3 my-4 text-xs text-gray-400" aria-hidden>
        <span className="h-px flex-1 bg-gray-200" />
        {t("auth.orWithPassword")}
        <span className="h-px flex-1 bg-gray-200" />
      </div>
    </div>
  );
};

export default GoogleSignInButton;
