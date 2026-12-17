import React, { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, LogOut, Pencil, X } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AppDatePicker } from "@/components/ui/AppDatePicker";
import { getUserDetail, roleLabel, updateUser, type AdminUserDetail, type AdminUserPatch } from "./services/adminApi";
import { serverDate } from "../../utils/serverDate";

const inputCls =
  "w-full bg-[#0b1326] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#4edea3]/50 focus:ring-1 focus:ring-[#4edea3]/50 transition-all placeholder:text-[#bbcabf]/50 disabled:opacity-50";
const labelCls = "text-xs font-semibold text-[#bbcabf]";

const ERRORS: Record<string, string> = {
  "Username already in use": "Username นี้มีผู้ใช้แล้ว",
  "Email already in use": "อีเมลนี้มีผู้ใช้แล้ว",
  "Cannot disable your own account": "ปิดใช้งานบัญชีของตัวเองไม่ได้",
  "Cannot remove your own admin role": "ถอดสิทธิ์ Admin ของตัวเองไม่ได้",
  "Date of birth is in the future": "วันเกิดเป็นวันในอนาคต",
  "Invalid role": "บทบาทไม่ถูกต้อง",
};

function errorText(err: any): string {
  const detail = err?.response?.data?.detail;
  if (typeof detail === "string") {
    if (detail.startsWith("Set a password before unlinking Google")) return "ต้องตั้งรหัสผ่านก่อนยกเลิกการผูก Google ไม่อย่างนั้นผู้ใช้จะเข้าระบบไม่ได้";
    return ERRORS[detail] ?? detail;
  }
  if (Array.isArray(detail) && detail.length) {
    const d = detail[0];
    const field = Array.isArray(d?.loc) ? d.loc[d.loc.length - 1] : "";
    if (field === "username") return "Username ใช้ได้เฉพาะ a-z A-Z 0-9 _ . - ความยาว 3–50 ตัว";
    if (field === "email") return "รูปแบบอีเมลไม่ถูกต้อง";
    if (field === "new_password") return String(d?.msg || "").replace(/^Value error,\s*/, "") || "รหัสผ่านไม่ผ่านเงื่อนไข";
    return String(d?.msg || "ข้อมูลไม่ถูกต้อง");
  }
  return "บันทึกไม่สำเร็จ";
}

const fmt = (v?: string | null) => (v ? serverDate(v).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }) : "–");

/** Admin form to edit every detail of one account (opens over the Users Management page). */
const EditUserModal: React.FC<{
  userId: string;
  isSelf: boolean;
  roles: string[];
  onClose: () => void;
  onSaved: (u: AdminUserDetail) => void;
  /** Own account saved with a change that ends every session (new password, Google unlinked): sign in again. */
  onOwnSessionEnded?: () => void;
}> = ({ userId, isSelf, roles, onClose, onSaved, onOwnSessionEnded }) => {
  const [user, setUser] = useState<AdminUserDetail | null>(null);
  const [form, setForm] = useState({ name: "", username: "", email: "", date_of_birth: "", role: "user", is_active: true });
  const [newPassword, setNewPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [unlinkGoogle, setUnlinkGoogle] = useState(false);
  const [signOut, setSignOut] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getUserDetail(userId)
      .then((u) => {
        if (!alive) return;
        setUser(u);
        setForm({
          name: u.name ?? "",
          username: u.username ?? "",
          email: u.email ?? "",
          date_of_birth: u.date_of_birth ? u.date_of_birth.slice(0, 10) : "",
          role: u.role || "user",
          is_active: u.is_active,
        });
      })
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [userId]);

  useEffect(() => {
    // Escape in an open dropdown / calendar closes only that, not the whole dialog.
    const popupOpen = () => Boolean(document.querySelector("[data-radix-popper-content-wrapper], .react-datepicker-popper, .react-datepicker__portal"));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && !popupOpen() && onClose();
    // Capture phase: runs before the dropdown / calendar handles the key, while it is still open.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, saving]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const patch: AdminUserPatch = {};
    if (form.name.trim() !== user.name) patch.name = form.name.trim();
    if (form.username.replace(/\s+/g, "") !== user.username) patch.username = form.username.replace(/\s+/g, "");
    if (form.email.trim().toLowerCase() !== (user.email || "").toLowerCase()) patch.email = form.email.trim();
    const dob = user.date_of_birth ? user.date_of_birth.slice(0, 10) : "";
    if (form.date_of_birth !== dob) patch.date_of_birth = form.date_of_birth ? `${form.date_of_birth}T00:00:00` : null;
    if (form.role !== (user.role || "user")) patch.role = form.role;
    if (form.is_active !== user.is_active) patch.is_active = form.is_active;
    if (newPassword) patch.new_password = newPassword;
    if (unlinkGoogle) patch.unlink_google = true;
    if (signOut) patch.sign_out_everywhere = true;
    if (!Object.keys(patch).length) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await updateUser(userId, patch);
      // The server ends every session of the account, this one included, for these changes (no request may follow).
      if (isSelf && onOwnSessionEnded && (patch.new_password || patch.unlink_google || patch.sign_out_everywhere)) onOwnSessionEnded();
      else onSaved(saved);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="แก้ไขผู้ใช้" data-testid="edit-user">
      <div className="bg-[#171f33] border border-white/10 rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-white/10 flex justify-between items-center bg-[#1E293B]/50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#4edea3]/20 flex items-center justify-center text-[#4edea3] shrink-0">
              <Pencil className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-white truncate">แก้ไขผู้ใช้</h3>
              {user && <p className="text-[11px] text-[#bbcabf] truncate">{user.email}</p>}
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-[#bbcabf] hover:text-white" aria-label="ปิด" disabled={saving}>
            <X className="w-5 h-5" />
          </button>
        </div>

        {!user ? (
          <div className="p-6 text-sm text-[#bbcabf]">{error ?? "กำลังโหลด…"}</div>
        ) : (
          <form onSubmit={save} className="p-6 flex flex-col gap-4 overflow-y-auto">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              {[
                ["สมัครเมื่อ", fmt(user.created_at)],
                ["เข้าระบบล่าสุด", fmt(user.last_login_at)],
                ["โครงการ", `เจ้าของ ${user.projects_owned} · สมาชิก ${user.projects_member}`],
                ["แปลง", String(user.fields_count)],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2">
                  <p className="text-[#bbcabf]">{k}</p>
                  <p className="text-white font-semibold mt-0.5">{v}</p>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2 text-[11px]">
              <span className={`px-2 py-0.5 rounded-full border ${user.google_linked ? "border-sky-400/40 text-sky-300" : "border-white/10 text-[#bbcabf]"}`}>
                {user.google_linked ? "ผูกบัญชี Google แล้ว" : "ไม่ได้ผูก Google"}
              </span>
              <span className={`px-2 py-0.5 rounded-full border ${user.has_password ? "border-white/10 text-[#bbcabf]" : "border-amber-400/40 text-amber-300"}`}>
                {user.has_password ? "มีรหัสผ่าน" : "ไม่มีรหัสผ่าน (เข้าด้วย Google อย่างเดียว)"}
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className={labelCls} htmlFor="eu-name">ชื่อ-นามสกุล (Name)</label>
              <input id="eu-name" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label className={labelCls} htmlFor="eu-username">Username</label>
                <input id="eu-username" required minLength={3} maxLength={50} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className={inputCls} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className={labelCls} htmlFor="eu-dob">วันเกิด</label>
                <AppDatePicker id="eu-dob" tone="dark" max={new Date().toISOString().slice(0, 10)} value={form.date_of_birth} onChange={(v) => setForm({ ...form, date_of_birth: v })} data-testid="eu-dob" />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className={labelCls} htmlFor="eu-email">อีเมล (Email)</label>
              <input id="eu-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputCls} autoCapitalize="none" />
              {user.google_linked && form.email.trim().toLowerCase() !== user.email.toLowerCase() && (
                <p className="text-[11px] text-amber-300">บัญชีนี้ผูก Google ไว้ การเปลี่ยนอีเมลไม่กระทบการเข้าด้วย Google เดิม</p>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <span className={labelCls}>บทบาท (Role)</span>
                <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                  <SelectTrigger className="w-full bg-[#0b1326] border-white/10 text-white text-sm h-11 sm:h-10" aria-label="บทบาท" data-testid="eu-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[100001]">
                    {Array.from(new Set([...roles, form.role])).map((r) => (
                      <SelectItem key={r} value={r} className={`text-sm ${r === "admin" ? "text-[#4edea3] font-bold" : "text-white"}`}>{roleLabel(r)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className={labelCls}>สถานะ</span>
                <button
                  type="button"
                  disabled={isSelf}
                  onClick={() => setForm({ ...form, is_active: !form.is_active })}
                  className={`h-10 rounded-lg border text-sm font-bold disabled:opacity-50 ${form.is_active ? "bg-[#4edea3]/10 text-[#4edea3] border-[#4edea3]/30" : "bg-[#EF4444]/10 text-[#EF4444] border-[#EF4444]/30"}`}
                  data-testid="eu-status"
                  title={isSelf ? "ปิดใช้งานบัญชีของตัวเองไม่ได้" : undefined}
                >
                  {form.is_active ? "Active · กดเพื่อปิดใช้งาน" : "Disabled · กดเพื่อเปิดใช้งาน"}
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5 pt-2 border-t border-white/10">
              <label className={`${labelCls} flex items-center gap-1.5`} htmlFor="eu-pw">
                <KeyRound className="w-3.5 h-3.5" /> ตั้งรหัสผ่านใหม่ (เว้นว่าง = ไม่เปลี่ยน)
              </label>
              <div className="relative">
                <input id="eu-pw" type={showPw ? "text" : "password"} minLength={8} maxLength={128} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={`${inputCls} pr-10`} autoComplete="new-password" placeholder="อย่างน้อย 8 ตัว ไม่ใช่รหัสที่เดาง่าย" />
                <button type="button" onClick={() => setShowPw((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 text-[#bbcabf] hover:text-white" aria-label={showPw ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}>
                  {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {user.google_linked && (
              <label className="flex items-start gap-2 text-xs text-[#dae2fd]">
                <input type="checkbox" checked={unlinkGoogle} onChange={(e) => setUnlinkGoogle(e.target.checked)} className="mt-0.5 accent-[#4edea3]" />
                <span>ยกเลิกการผูกบัญชี Google {!user.has_password && !newPassword && <span className="text-amber-300">(ต้องตั้งรหัสผ่านใหม่ด้วย)</span>}</span>
              </label>
            )}
            {!isSelf && (
              <label className="flex items-start gap-2 text-xs text-[#dae2fd]">
                <input type="checkbox" checked={signOut} onChange={(e) => setSignOut(e.target.checked)} className="mt-0.5 accent-[#4edea3]" />
                <span className="flex items-center gap-1"><LogOut className="w-3.5 h-3.5" /> ออกจากระบบทุกอุปกรณ์ของผู้ใช้นี้</span>
              </label>
            )}
            <p className="text-[11px] text-[#bbcabf]">เปลี่ยนรหัสผ่าน บทบาท ปิดใช้งาน หรือยกเลิกการผูก Google จะทำให้ผู้ใช้ต้องเข้าระบบใหม่</p>

            {error && <div className="text-sm text-[#ffb4ab] bg-[#93000a]/20 border border-[#93000a]/40 rounded-lg px-3 py-2" role="alert">{error}</div>}

            <div className="flex justify-end gap-3 pt-4 border-t border-white/10">
              <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 rounded-lg text-sm font-semibold text-[#bbcabf] hover:text-white hover:bg-white/5">
                ยกเลิก
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 rounded-lg text-sm font-bold bg-[#4edea3] text-[#0b1326] hover:bg-[#3bce93] disabled:opacity-50 flex items-center gap-2" data-testid="eu-save">
                {saving && <span className="w-4 h-4 border-2 border-[#0b1326] border-t-transparent rounded-full animate-spin" />}
                บันทึก
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default EditUserModal;
