import React, { useCallback, useEffect, useState } from "react";
import Swal from "sweetalert2";
import { FolderKanban, X } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  getAdminProjects, getUserMemberships, projectRoleErrorText, setProjectSharing, setUserMembership,
  type AdminProjectRow, type ProjectEffectiveRole, type ProjectSharing, type UserMemberships,
  type UserProjectMembership,
} from "./services/adminApi";
import {
  effectiveRoleText, MEMBER_ROLE_OPTIONS, ownershipConfirmText, roleChoiceOf, roleForChoice, SHARING_TEXT, type ProjectRoleChoice,
} from "./projectRoles";

/*
 * SPEC-B addendum 2: who has which role in a project is changed only by a system admin, here and in the
 * project-role column of the Users page (AdminUsersPage; options and wording shared in ./projectRoles).
 * - UserProjectRoles: the "สิทธิ์ในโปรเจกต์" panel of one user (a role per project; Owner = transfer ownership).
 * - AdminProjectsSharing: the project list with the sharing mode (projects.visibility) per project.
 */

const effectiveText = (role: ProjectEffectiveRole | null, row: UserProjectMembership, systemAdmin: boolean) =>
  effectiveRoleText(role, row.member_role, systemAdmin);

const triggerCls = "h-11 min-h-11 bg-[#0b1326] border-white/10 text-white text-xs px-2.5 focus:ring-[#4edea3]/50 focus:border-[#4edea3]/50 outline-none disabled:opacity-50";
const itemCls = "hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-xs text-white";

const toast = (title: string) =>
  Swal.fire({ toast: true, position: "top-end", icon: "success", title, showConfirmButton: false, timer: 2000, background: "#1E293B", color: "#fff" });

/**
 * A confirmation dialog that resolves only once it has fully closed.
 * - It opens only after the role select that triggered it has let go of the page: an open Radix select marks #root
 *   aria-hidden until its close animation ends, SweetAlert would record that as the page's own state and put it
 *   back on close, leaving the whole page hidden from screen readers.
 * - It resolves after SweetAlert has restored the page, so a toast fired next cannot cut that short.
 */
/** Waits (up to 1 s) until no select/menu still marks #root aria-hidden; call before opening a SweetAlert dialog. */
export const whenPageUnhidden = async () => {
  const root = document.getElementById("root");
  for (let i = 0; i < 50 && root?.getAttribute("aria-hidden") === "true"; i++) await new Promise((r) => setTimeout(r, 20));
};

const confirmDialog = async (title: string, text: string, onTop = false): Promise<boolean> => {
  await whenPageUnhidden();
  let closed: () => void = () => undefined;
  const done = new Promise<void>((resolve) => { closed = resolve; });
  const r = await Swal.fire({
    title,
    text,
    icon: "warning",
    showCancelButton: true,
    confirmButtonColor: "#16a34a",
    cancelButtonColor: "#1e293b",
    confirmButtonText: "ยืนยัน",
    cancelButtonText: "ยกเลิก",
    didOpen: () => {
      // Above the roles panel (z-[100000]) so it is never hidden behind it.
      const c = Swal.getContainer();
      if (onTop && c) c.style.zIndex = "100002";
    },
    didClose: () => closed(),
  });
  await done;
  return r.isConfirmed;
};

/** Confirmation before a change that moves project ownership (same style as the sharing confirmation). */
export const confirmRoleChange = (text: string): Promise<boolean> => confirmDialog("ยืนยันการเปลี่ยนเจ้าของ?", text, true);

/** Panel over the Users page: every project and this user's role in it. Each change is saved at once (PUT). */
export const UserProjectRoles: React.FC<{ userId: string; userName: string; onClose: () => void }> = ({ userId, userName, onClose }) => {
  const [data, setData] = useState<UserMemberships | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    setLoadError(null);
    getUserMemberships(userId).then(setData).catch((e) => setLoadError(projectRoleErrorText(e)));
  }, [userId]);
  useEffect(load, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  const change = async (row: UserProjectMembership, value: string) => {
    const from = roleChoiceOf(row);
    const to = value as ProjectRoleChoice;
    if (from === to) return;
    // Ownership moves (to or from Owner): confirm first, then reload (two users' roles change).
    const ownership = from === "owner" || to === "owner";
    if (ownership) {
      setBusy(row.project_id);
      const oldOwner = to === "owner"
        ? await getAdminProjects().then((ps) => ps.find((p) => p.project_id === row.project_id)?.owner_name ?? null).catch(() => null)
        : null;
      setBusy(null);
      const text = ownershipConfirmText(from, to, row.name, data?.user.name || userName, oldOwner);
      if (text && !(await confirmRoleChange(text))) return;
    }
    setBusy(row.project_id);
    setRowError((m) => ({ ...m, [row.project_id]: "" }));
    try {
      const saved = await setUserMembership(userId, row.project_id, roleForChoice(to));
      if (ownership) load();
      else setData((d) => (d ? { ...d, projects: d.projects.map((p) => (p.project_id === row.project_id ? { ...p, ...saved } : p)) } : d));
      toast("บันทึกสิทธิ์แล้ว");
    } catch (e) {
      setRowError((m) => ({ ...m, [row.project_id]: projectRoleErrorText(e) }));
    } finally {
      setBusy(null);
    }
  };

  const systemAdmin = data?.user.role === "admin";
  return (
    <div className="fixed inset-0 z-[100000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="สิทธิ์ในโปรเจกต์" data-testid="user-project-roles">
      <div className="bg-[#171f33] border border-white/10 rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-white/10 flex justify-between items-center bg-[#1E293B]/50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#4edea3]/20 flex items-center justify-center text-[#4edea3] shrink-0">
              <FolderKanban className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-white truncate">สิทธิ์ในโปรเจกต์</h3>
              <p className="text-[11px] text-[#bbcabf] truncate">{data?.user.name || userName}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-[#bbcabf] hover:text-white min-h-11 min-w-11 inline-flex items-center justify-center" aria-label="ปิด" disabled={Boolean(busy)}>
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-6 pt-4 text-[11px] text-[#bbcabf] leading-relaxed shrink-0">
          เปลี่ยนแล้วบันทึกทันที · เลือก Owner = โอนความเป็นเจ้าของ (เจ้าของเดิมจะเป็น Admin) · ในโปรเจกต์ที่เปิดร่วม ผู้ที่ไม่มีสิทธิ์ใด ๆ จะเป็น Contributor
          {systemAdmin && <span className="block text-[#F59E0B]">ผู้ใช้นี้เป็นผู้ดูแลระบบ: เห็นทุกโปรเจกต์ในฐานะ Admin อยู่แล้ว</span>}
        </div>
        {!data ? (
          <div className="p-6 text-sm text-[#bbcabf]" role={loadError ? "alert" : undefined}>
            {loadError ?? "กำลังโหลด…"}
            {loadError && (
              <button type="button" onClick={load} className="ml-3 min-h-11 px-1 text-[#4edea3] underline underline-offset-2">ลองอีกครั้ง</button>
            )}
          </div>
        ) : data.projects.length === 0 ? (
          <div className="p-6 text-sm text-[#bbcabf]">ยังไม่มีโปรเจกต์ในระบบ</div>
        ) : (
          <ul className="p-4 sm:p-6 flex flex-col gap-2 overflow-y-auto">
            {data.projects.map((row) => (
              <li key={row.project_id} className="rounded-xl border border-white/10 bg-[#0b1326]/40 p-3 flex flex-col sm:flex-row sm:items-center gap-2" data-testid="project-role-row">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white break-words">
                    {row.name} {row.code && <span className="text-[10px] font-mono text-[#bbcabf]">{row.code}</span>}
                  </p>
                  <p className="text-[11px] text-[#bbcabf]">
                    {SHARING_TEXT[row.sharing] ?? row.sharing} · สิทธิ์ที่ได้จริง: <span className="text-white font-semibold" data-testid="effective-role">{effectiveText(row.effective_role, row, systemAdmin)}</span>
                  </p>
                  {rowError[row.project_id] && <p className="text-[11px] text-[#ffb4ab] mt-1" role="alert">{rowError[row.project_id]}</p>}
                </div>
                <div className="w-full sm:w-52 shrink-0">
                  <Select value={roleChoiceOf(row)} onValueChange={(v) => change(row, v)} disabled={busy !== null}>
                    <SelectTrigger className={triggerCls} aria-label={`สิทธิ์ใน ${row.name}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[100001]">
                      {MEMBER_ROLE_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value} className={itemCls}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

/**
 * Section of the Users page: every project with its sharing mode (only a system admin may change it).
 * A new `refreshKey` reloads the list (owner names change when ownership is moved on the page).
 */
export const AdminProjectsSharing: React.FC<{ refreshKey?: number }> = ({ refreshKey = 0 }) => {
  const [rows, setRows] = useState<AdminProjectRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    getAdminProjects().then(setRows).catch((e) => setError(projectRoleErrorText(e)));
  }, []);
  useEffect(load, [load, refreshKey]);

  const change = async (row: AdminProjectRow, value: string) => {
    const next = value as ProjectSharing;
    if (next === row.sharing) return;
    const ok = await confirmDialog(
      next === "shared" ? "เปิดโปรเจกต์ให้ร่วมได้?" : "จำกัดเฉพาะสมาชิก?",
      next === "shared"
        ? `ทุกคนที่เข้าสู่ระบบจะเปิด “${row.name}” ได้ในฐานะ Contributor (ส่งรายงานได้ เห็นเฉพาะข้อมูลสาธารณะ)`
        : `เฉพาะเจ้าของและสมาชิกเท่านั้นที่เปิด “${row.name}” ได้ Contributor เดิมจะเข้าไม่ได้อีก`,
    );
    if (!ok) return;
    setBusy(row.project_id);
    try {
      await setProjectSharing(row.project_id, next);
      setRows((prev) => prev?.map((r) => (r.project_id === row.project_id ? { ...r, sharing: next } : r)) ?? prev);
      toast("บันทึกการแชร์แล้ว");
    } catch (e) {
      Swal.fire({ icon: "error", title: "บันทึกไม่สำเร็จ", text: projectRoleErrorText(e), confirmButtonColor: "#16a34a" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="bg-[#1E293B]/60 backdrop-blur-xl border border-white/10 rounded-xl overflow-hidden" aria-labelledby="admin-projects-sharing" data-testid="admin-projects-sharing">
      <div className="p-4 border-b border-white/10 bg-[#0b1326]/30">
        <h3 id="admin-projects-sharing" className="text-base font-bold text-white">Projects / การแชร์โปรเจกต์</h3>
        <p className="text-[11px] text-[#bbcabf] mt-0.5">ตั้งว่าโปรเจกต์ใดเปิดให้ทุกคนที่เข้าสู่ระบบร่วมได้ (Contributor) หรือเฉพาะสมาชิก · สิทธิ์ของแต่ละคนตั้งที่ปุ่ม “สิทธิ์ในโปรเจกต์” ของผู้ใช้</p>
      </div>
      {error ? (
        <div className="p-4 text-xs text-[#ffb4ab]" role="alert">
          {error}
          <button type="button" onClick={load} className="ml-3 min-h-11 px-1 text-[#4edea3] underline underline-offset-2">ลองอีกครั้ง</button>
        </div>
      ) : !rows ? (
        <div className="p-4 text-xs text-[#bbcabf]">กำลังโหลด…</div>
      ) : rows.length === 0 ? (
        <div className="p-4 text-xs text-[#bbcabf]">ยังไม่มีโปรเจกต์ในระบบ</div>
      ) : (
        <ul className="divide-y divide-white/5">
          {rows.map((r) => (
            <li key={r.project_id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-2 hover:bg-white/5">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-white break-words">
                  {r.name} {r.code && <span className="text-[10px] font-mono text-[#bbcabf]">{r.code}</span>}
                </p>
                <p className="text-[10px] text-[#bbcabf]">
                  เจ้าของ: {r.owner_name || "–"} · สมาชิก {r.member_count} คน{r.template ? ` · แม่แบบ ${r.template}` : ""}
                </p>
              </div>
              <div className="w-full sm:w-56 shrink-0">
                <Select value={r.sharing} onValueChange={(v) => change(r, v)} disabled={busy !== null}>
                  <SelectTrigger className={triggerCls} aria-label={`การแชร์ของ ${r.name}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[99999]">
                    {(Object.keys(SHARING_TEXT) as ProjectSharing[]).map((s) => (
                      <SelectItem key={s} value={s} className={itemCls}>{SHARING_TEXT[s]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default UserProjectRoles;
