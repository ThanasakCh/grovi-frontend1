import React from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { useLanguage } from "../../contexts/LanguageContext";
import logoImage from "../../assets/icons/logo.png";

/** Public privacy policy (linked from the login page and the Google sign-in consent screen). */

const UPDATED = { TH: "2 ธันวาคม 2569", EN: "2 December 2026" };

interface Section {
  title: string;
  body?: string;
  items?: string[];
}

const CONTENT: Record<"TH" | "EN", { title: string; intro: string; updated: string; sections: Section[] }> = {
  TH: {
    title: "นโยบายความเป็นส่วนตัว",
    updated: "ปรับปรุงล่าสุด",
    intro:
      "Grovi เป็นระบบติดตามแปลงเกษตรและสำรวจภาคสนาม หน้านี้อธิบายว่าระบบเก็บข้อมูลอะไร นำไปใช้อย่างไร และคุณจัดการข้อมูลของคุณได้อย่างไร",
    sections: [
      {
        title: "ข้อมูลที่เราเก็บ",
        items: [
          "ข้อมูลบัญชี: ชื่อ ชื่อผู้ใช้ อีเมล วันเกิด (ถ้ากรอก) และรหัสผ่านซึ่งเก็บแบบเข้ารหัสทางเดียว (hash) ไม่มีใครอ่านรหัสผ่านจริงได้",
          "เมื่อเข้าสู่ระบบด้วย Google: เราได้รับเฉพาะชื่อ อีเมล และรหัสประจำบัญชี Google เพื่อใช้ยืนยันตัวตน เราไม่ได้รับรหัสผ่าน Google และไม่เข้าถึง Gmail, Drive หรือข้อมูลอื่นในบัญชี Google ของคุณ",
          "ข้อมูลที่คุณบันทึก: แปลงเกษตร โครงการ จุดสำรวจ พิกัด ความแม่นยำ GPS บันทึก รูปถ่าย และไฟล์หรือชั้นข้อมูลที่อัปโหลด (เช่น ภาพโดรน)",
          "ตำแหน่งของอุปกรณ์: ใช้เฉพาะตอนที่คุณกดใช้ GPS เช่น ปักจุดสำรวจหรือดูตำแหน่งของฉัน และขอสิทธิ์จากเบราว์เซอร์ก่อนทุกครั้ง",
          "ข้อมูลด้านความปลอดภัย: เวลาเข้าสู่ระบบ ที่อยู่ IP และข้อมูลเบราว์เซอร์แบบย่อ เพื่อป้องกันการเข้าใช้โดยไม่ได้รับอนุญาต",
        ],
      },
      {
        title: "เรานำข้อมูลไปใช้เพื่อ",
        items: [
          "ให้คุณเข้าสู่ระบบและใช้งานระบบได้",
          "แสดงและวิเคราะห์ข้อมูลแปลง โครงการ และจุดสำรวจให้คุณและสมาชิกโครงการ",
          "ดูแลความปลอดภัยของระบบและตรวจสอบการใช้งานที่ผิดปกติ",
        ],
        body: "เราไม่ขายข้อมูล ไม่ใช้ข้อมูลเพื่อโฆษณา และไม่นำข้อมูลจากบัญชี Google ไปใช้เพื่อวัตถุประสงค์อื่นนอกจากการเข้าสู่ระบบ",
      },
      {
        title: "ใครเห็นข้อมูลของคุณ",
        items: [
          "สมาชิกในโครงการเห็นจุดสำรวจ รูป และชื่อผู้บันทึกในโครงการนั้น",
          "โครงการที่ตั้งเป็น \"แชร์\" ผู้ใช้อื่นที่เข้าสู่ระบบสามารถเปิดดูได้ ส่วนโครงการที่ตั้งเป็น \"เฉพาะสมาชิก\" จะเห็นเฉพาะสมาชิก",
          "ผู้ดูแลระบบเข้าถึงข้อมูลได้เท่าที่จำเป็นเพื่อดูแลระบบ",
        ],
      },
      {
        title: "ผู้ให้บริการที่ระบบใช้",
        body: "ข้อมูลถูกประมวลผลผ่านผู้ให้บริการเหล่านี้ตามหน้าที่ของแต่ละราย: Google (เข้าสู่ระบบด้วย Google และ Earth Engine สำหรับข้อมูลดาวเทียม), Cloudflare R2 (เก็บรูปและไฟล์), Render (เซิร์ฟเวอร์และฐานข้อมูล), Vercel (เว็บไซต์) และผู้ให้บริการแผนที่และสภาพอากาศ ซึ่งได้รับเฉพาะพิกัดหรือพื้นที่แผนที่ที่ต้องแสดง",
      },
      {
        title: "คุกกี้และข้อมูลในเบราว์เซอร์",
        body: "ระบบใช้คุกกี้ที่จำเป็นต่อการเข้าสู่ระบบและป้องกันการโจมตีเท่านั้น และเก็บค่าการตั้งค่า (เช่น ภาษา แผนที่พื้นหลัง) กับแบบร่างที่ยังไม่ได้ส่งไว้ในเบราว์เซอร์ของคุณ ไม่มีคุกกี้โฆษณาหรือติดตามข้ามเว็บไซต์",
      },
      {
        title: "การเก็บรักษาและการลบข้อมูล",
        items: [
          "ข้อมูลจะถูกเก็บไว้ตราบที่บัญชีหรือโครงการยังใช้งานอยู่",
          "คุณแก้ไขหรือลบจุดสำรวจและรูปที่คุณบันทึกเองได้ในระบบ",
          "หากต้องการลบบัญชีและข้อมูลทั้งหมด แจ้งผู้ดูแลระบบหรือผู้ดูแลโครงการของคุณ",
          "ยกเลิกการเชื่อมบัญชี Google ได้ทุกเมื่อที่ myaccount.google.com/permissions",
        ],
      },
      {
        title: "การเปลี่ยนแปลงนโยบาย",
        body: "หากมีการเปลี่ยนแปลงนโยบายนี้ เราจะแก้ไขวันที่ปรับปรุงล่าสุดด้านบน",
      },
    ],
  },
  EN: {
    title: "Privacy Policy",
    updated: "Last updated",
    intro:
      "Grovi is a crop-monitoring and field-survey system. This page explains what data it collects, how the data is used and how you can manage it.",
    sections: [
      {
        title: "What we collect",
        items: [
          "Account details: name, username, email, date of birth (if provided) and your password, stored only as a one-way hash that nobody can read back.",
          "When you sign in with Google: only your name, email address and Google account ID, used to identify you. We never receive your Google password and do not access Gmail, Drive or any other data in your Google account.",
          "What you record: fields, projects, survey points, coordinates, GPS accuracy, notes, photos, and files or layers you upload (such as drone imagery).",
          "Device location: only when you use a GPS feature (placing a survey point, showing your location), and only after your browser asks for permission.",
          "Security data: sign-in times, IP address and a shortened browser fingerprint, to prevent unauthorised access.",
        ],
      },
      {
        title: "How we use it",
        items: [
          "To sign you in and run the service.",
          "To show and analyse fields, projects and survey points for you and your project members.",
          "To keep the system secure and detect unusual activity.",
        ],
        body: "We do not sell data, use it for advertising, or use data from your Google account for anything other than signing in.",
      },
      {
        title: "Who can see your data",
        items: [
          "Project members see the survey points, photos and recorder names in that project.",
          "Projects set to \"shared\" can be viewed by other signed-in users; projects set to \"members only\" are visible to members only.",
          "System administrators can access data only as needed to run the system.",
        ],
      },
      {
        title: "Service providers",
        body: "Data is processed by these providers for their specific roles: Google (Sign in with Google, and Earth Engine for satellite data), Cloudflare R2 (photo and file storage), Render (server and database), Vercel (website hosting), and map and weather providers, which receive only the coordinates or map area being displayed.",
      },
      {
        title: "Cookies and browser storage",
        body: "We use only the cookies needed to keep you signed in and protect against attacks. Preferences (such as language and basemap) and unsent drafts are kept in your browser. There are no advertising or cross-site tracking cookies.",
      },
      {
        title: "Retention and deletion",
        items: [
          "Data is kept while your account or project is in use.",
          "You can edit or delete the survey points and photos you recorded.",
          "To delete your account and all its data, contact your system administrator or project owner.",
          "You can disconnect Google sign-in at any time at myaccount.google.com/permissions.",
        ],
      },
      {
        title: "Changes",
        body: "If this policy changes, the last-updated date above will change.",
      },
    ],
  },
};

const PrivacyPage: React.FC = () => {
  const navigate = useNavigate();
  // "default" = first page of this visit (e.g. opened from Google's consent screen): nowhere to go back to.
  const cameFromApp = useLocation().key !== "default";
  const { language, toggleLanguage, t } = useLanguage();
  const lang: "TH" | "EN" = language === "TH" ? "TH" : "EN";
  const c = CONTENT[lang];

  // Tab title: "Privacy · Grovi", always English (set on the route in App.tsx).

  return (
    // Own scroll container: on phones index.css pins html/body for the map (see AuthPage).
    <div className="bg-gray-50 font-sans antialiased fixed inset-0 overflow-y-auto overscroll-contain">
      <nav className="sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-black/5">
        <div className="max-w-3xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-2.5">
            <img src={logoImage} alt="Grovi" className="w-8 h-8 rounded-lg shadow" />
            <span className="font-display font-bold text-lg text-primary-900">GROVI</span>
          </Link>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleLanguage}
              aria-label={t("header.switchLanguage")}
              className="px-3 py-2 text-xs font-medium text-gray-700 bg-white border border-gray-200 rounded-full"
            >
              {language}
            </button>
            <button
              type="button"
              onClick={() => (cameFromApp ? navigate(-1) : navigate("/auth"))}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-gray-700 bg-white border border-gray-200 rounded-full"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden /> {lang === "TH" ? "ย้อนกลับ" : "Back"}
            </button>
          </div>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto px-4 py-8 lg:py-12">
        <article className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 lg:p-10">
          <h1 className="text-2xl lg:text-3xl font-display font-bold text-primary-900 flex items-center gap-2">
            <ShieldCheck className="w-7 h-7 text-primary-500 shrink-0" aria-hidden />
            {c.title}
          </h1>
          <p className="text-xs text-gray-500 mt-2">
            {c.updated}: {UPDATED[lang]}
          </p>
          <p className="mt-5 text-gray-700 leading-relaxed">{c.intro}</p>

          {c.sections.map((s) => (
            <section key={s.title} className="mt-8">
              <h2 className="text-lg font-display font-semibold text-primary-900">{s.title}</h2>
              {s.items && (
                <ul className="mt-3 space-y-2 list-disc pl-5 text-gray-700 leading-relaxed marker:text-primary-400">
                  {s.items.map((it) => (
                    <li key={it}>{it}</li>
                  ))}
                </ul>
              )}
              {s.body && <p className="mt-3 text-gray-700 leading-relaxed">{s.body}</p>}
            </section>
          ))}
        </article>
        <p className="mt-6 text-center text-xs text-gray-400">© {new Date().getFullYear()} Grovi Geo-Informatics Platform</p>
      </main>
    </div>
  );
};

export default PrivacyPage;
