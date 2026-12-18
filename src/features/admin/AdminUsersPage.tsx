import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Swal from "sweetalert2";
import { useNavigate, useOutletContext } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";
import { ADMIN_SIGN_IN_NOTICE_KEY } from "./signInNotice";
import { apiErrorDetail } from "../../lib/errorSummary";
import {
  getAllUsers,
  createUser,
  updateUserRole,
  updateUserStatus,
  deleteUser,
  getDashboardSummary,
  verifyAdmin,
  getRoles,
  roleLabel,
  getAdminProjects,
  getProjectMemberships,
  setUserMembership,
  projectRoleErrorText,
  type AdminUserDetail,
  type AdminProjectRow,
  type ProjectMemberships,
  type ProjectMembershipEntry,
} from "./services/adminApi";
import EditUserModal from "./EditUserModal";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { UserPlus, Users, UserCheck, Ban, Trash2, Search, SearchX, X, Pencil, FolderKanban, ShieldCheck, Loader2 } from "lucide-react";
import { AdminProjectsSharing, UserProjectRoles, confirmRoleChange, whenPageUnhidden } from "./UserProjectRoles";
import {
  effectiveRoleText,
  matchesProjectRoleFilter,
  MEMBER_ROLE_OPTIONS,
  ownershipConfirmText,
  pickUsersProject,
  PROJECT_ROLE_FILTER_OPTIONS,
  roleChoiceOf,
  roleForChoice,
  SHORT_ROLE_LABEL,
  SYSTEM_ADMIN_TEXT,
  USERS_PROJECT_STORAGE_KEY,
  type ProjectRoleChoice,
  type ProjectRoleKey,
} from "./projectRoles";
import { errorSummary } from "../../lib/errorSummary";

const readStoredProject = (): string | null => {
  try { return localStorage.getItem(USERS_PROJECT_STORAGE_KEY); } catch { return null; }
};
const storeProject = (id: string) => {
  try { localStorage.setItem(USERS_PROJECT_STORAGE_KEY, id); } catch { /* storage unavailable: the choice is not kept */ }
};

/** Labels of the system roles in the role filter; any other role name is shown as it is. */
const SYSTEM_ROLE_FILTER_LABEL: Record<string, string> = { admin: "Admin (ผู้ดูแลระบบ)", user: "Normal User (ผู้ใช้ทั่วไป)" };

const AdminUsersPage: React.FC = () => {
  const { searchQuery } = useOutletContext<{ searchQuery: string }>();
  const { logout } = useAuth();
  const navigate = useNavigate();
  // Own password changed (or Google unlinked): the server has ended every session, this one too. Sign in again.
  const handleOwnSessionEnded = async () => {
    setEditingId(null);
    // Kept in sessionStorage, not router state: the route guard also redirects to the sign-in page when the user
    // turns null, and that redirect carries no state.
    try {
      sessionStorage.setItem(ADMIN_SIGN_IN_NOTICE_KEY, "บันทึกแล้ว ระบบออกจากระบบทุกอุปกรณ์ของคุณ กรุณาเข้าสู่ระบบใหม่ / Saved. You were signed out on every device: please sign in again.");
    } catch {
      /* storage blocked: the sign-in page opens without the notice */
    }
    await logout({ localOnly: true });
    navigate("/admin/login", { replace: true });
  };

  const [users, setUsers] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Add User Modal State
  const [isAddUserModalOpen, setIsAddUserModalOpen] = useState(false);
  const [newUserData, setNewUserData] = useState({
    name: "",
    username: "",
    email: "",
    password: "",
    role: "user"
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Edit User Modal State
  const [editingId, setEditingId] = useState<string | null>(null);
  // "สิทธิ์ในโปรเจกต์" panel (SPEC-B addendum 2: project roles are assigned only here).
  const [rolesFor, setRolesFor] = useState<{ id: string; name: string } | null>(null);
  const [meId, setMeId] = useState<string | null>(null);
  const [roles, setRoles] = useState<string[]>(["admin", "user"]);
  useEffect(() => {
    verifyAdmin().then((me) => setMeId(String(me.id))).catch(() => undefined);
    getRoles().then((r) => r.length && setRoles(r)).catch(() => undefined);
  }, []);
  const handleUserSaved = (u: AdminUserDetail) => {
    setEditingId(null);
    setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, ...u } : x)));
    reloadMemberships();
    Swal.fire({
      toast: true,
      position: "top-end",
      icon: "success",
      title: "บันทึกข้อมูลผู้ใช้แล้ว",
      showConfirmButton: false,
      timer: 2000,
      background: "#1E293B",
      color: "#fff"
    });
  };

  // Filters
  const [selectedRole, setSelectedRole] = useState("all");
  // Role filter: the two system roles plus any other role an account actually holds (no legacy names nobody has).
  const roleFilterOptions = Array.from(new Set(["admin", "user", ...users.map((u) => u.role).filter((r): r is string => typeof r === "string" && r !== "")]));
  const [selectedStatus, setSelectedStatus] = useState("all");
  // Search on the page itself (the header search box is hidden below md, so phones had none).
  const [pageSearch, setPageSearch] = useState("");
  // The list could not be loaded completely: say so instead of showing a short or empty list.
  const [loadFailed, setLoadFailed] = useState(false);

  // Project-role column: one project chosen above the table, every user's role in it (one request).
  const [projects, setProjects] = useState<AdminProjectRow[] | null>(null);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [memb, setMemb] = useState<ProjectMemberships | null>(null);
  const [membError, setMembError] = useState<string | null>(null);
  // Rows whose project role is being saved: user id -> the value being saved (shown until the answer).
  const [pendingRole, setPendingRole] = useState<Record<string, ProjectRoleChoice>>({});
  const [projectRoleFilter, setProjectRoleFilter] = useState<ProjectRoleKey | "all">("all");
  // Bumped when ownership moves, so the sharing section below reloads its owner names.
  const [sharingKey, setSharingKey] = useState(0);
  const membSeq = useRef(0);

  const loadProjects = useCallback(async () => {
    setProjectsError(null);
    try {
      const rows = await getAdminProjects();
      setProjects(rows);
      setProjectId((prev) => (prev && rows.some((p) => p.project_id === prev) ? prev : pickUsersProject(rows, readStoredProject())));
    } catch (e) {
      setProjectsError(projectRoleErrorText(e));
    }
  }, []);
  useEffect(() => { loadProjects(); }, [loadProjects]);

  /** Load the column data; `keep` leaves the current data on screen while reloading (same project). */
  const loadMemberships = useCallback(async (pid: string, keep = false) => {
    const seq = ++membSeq.current;
    setMembError(null);
    if (!keep) setMemb(null);
    try {
      const d = await getProjectMemberships(pid);
      if (seq === membSeq.current) setMemb(d);
    } catch (e) {
      if (seq === membSeq.current) setMembError(projectRoleErrorText(e));
    }
  }, []);
  useEffect(() => { if (projectId) loadMemberships(projectId); }, [projectId, loadMemberships]);
  const reloadMemberships = () => { if (projectId) loadMemberships(projectId, true); };

  const membMap = useMemo(() => {
    const m = new Map<string, ProjectMembershipEntry>();
    if (memb && memb.project.project_id === projectId) for (const u of memb.users) m.set(u.user_id, u);
    return m;
  }, [memb, projectId]);
  const membReady = Boolean(memb && memb.project.project_id === projectId);

  const handleProjectPick = (id: string) => {
    if (id === projectId) return;
    storeProject(id);
    setPendingRole({});
    setProjectId(id);
  };

  const handleProjectRoleChange = async (user: any, value: string) => {
    const uid = String(user.id);
    const entry = membMap.get(uid);
    const proj = memb?.project;
    if (!proj || !entry || pendingRole[uid] !== undefined) return;
    const from = roleChoiceOf(entry);
    const to = value as ProjectRoleChoice;
    if (from === to) return;
    // Ownership moves (to or from Owner): confirm first, then reload the column (two rows change).
    const ownership = from === "owner" || to === "owner";
    if (ownership) {
      const ownerEntry = memb?.users.find((u) => u.is_owner);
      const oldOwnerName = ownerEntry
        ? users.find((u) => String(u.id) === ownerEntry.user_id)?.name ?? projects?.find((p) => p.project_id === proj.project_id)?.owner_name ?? null
        : null;
      const text = ownershipConfirmText(from, to, proj.name, user.name || user.username || "", oldOwnerName);
      if (text && !(await confirmRoleChange(text))) return;
    }
    setPendingRole((m) => ({ ...m, [uid]: to }));
    try {
      const saved = await setUserMembership(uid, proj.project_id, roleForChoice(to));
      if (ownership) {
        await loadMemberships(proj.project_id, true);
        loadProjects();
        setSharingKey((k) => k + 1);
      } else {
        setMemb((d) =>
          d && d.project.project_id === (saved.project_id ?? proj.project_id)
            ? { ...d, users: d.users.map((u) => (u.user_id === uid ? { ...u, is_owner: saved.is_owner, member_role: saved.member_role, effective_role: saved.effective_role } : u)) }
            : d
        );
      }
      Swal.fire({
        toast: true,
        position: "top-end",
        icon: "success",
        title: "บันทึกสิทธิ์แล้ว",
        showConfirmButton: false,
        timer: 2000,
        background: "#1E293B",
        color: "#fff"
      });
    } catch (err) {
      await whenPageUnhidden();
      Swal.fire({
        icon: "error",
        title: "บันทึกสิทธิ์ไม่สำเร็จ",
        text: projectRoleErrorText(err),
        confirmButtonColor: "#16a34a"
      });
    } finally {
      setPendingRole((m) => {
        const n = { ...m };
        delete n[uid];
        return n;
      });
    }
  };

  const loadData = async () => {
    try {
      setLoading(true);
      setLoadFailed(false);
      // Two independent requests: a failed users list must not blank the summary tiles (and the reverse).
      const [usersRes, summaryRes] = await Promise.allSettled([
        getAllUsers(),
        getDashboardSummary()
      ]);
      if (summaryRes.status === "fulfilled") setSummary(summaryRes.value);
      else console.error("Error loading the users summary:", errorSummary(summaryRes.reason));
      if (usersRes.status === "fulfilled") setUsers(usersRes.value);
      else {
        console.error("Error loading users:", errorSummary(usersRes.reason));
        setLoadFailed(true);
      }
    } catch (err) {
      console.error("Error loading users:", errorSummary(err));
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleRoleChange = async (userId: string, newRole: string) => {
    try {
      await updateUserRole(userId, newRole);
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, role: newRole } : u));
      reloadMemberships();
      Swal.fire({
        toast: true,
        position: "top-end",
        icon: "success",
        title: "เปลี่ยนบทบาทสำเร็จ",
        showConfirmButton: false,
        timer: 2000,
        background: "#1E293B",
        color: "#fff"
      });
    } catch (err) {
      Swal.fire({
        icon: "error",
        title: "เกิดข้อผิดพลาด",
        text: apiErrorDetail(err, "ไม่สามารถเปลี่ยนบทบาทผู้ใช้ได้"),
        confirmButtonColor: "#16a34a"
      });
    }
  };

  const handleStatusToggle = async (userId: string, currentStatus: boolean) => {
    const newStatus = !currentStatus;
    try {
      await updateUserStatus(userId, newStatus);
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, is_active: newStatus } : u));
      Swal.fire({
        toast: true,
        position: "top-end",
        icon: "success",
        title: newStatus ? "เปิดใช้งานบัญชีแล้ว" : "ปิดใช้งานบัญชีแล้ว",
        showConfirmButton: false,
        timer: 2000,
        background: "#1E293B",
        color: "#fff"
      });
    } catch (err) {
      Swal.fire({
        icon: "error",
        title: "เกิดข้อผิดพลาด",
        text: apiErrorDetail(err, "ไม่สามารถเปลี่ยนสถานะผู้ใช้ได้"),
        confirmButtonColor: "#16a34a"
      });
    }
  };

  const handleDeleteUser = async (userId: string, userName: string) => {
    const result = await Swal.fire({
      title: "ยืนยันการลบ?",
      text: `คุณต้องการลบผู้ใช้ "${userName}" ออกจากระบบใช่หรือไม่? การดำเนินการนี้ไม่สามารถย้อนกลับได้`,
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#EF4444",
      cancelButtonColor: "#1e293b",
      confirmButtonText: "ลบผู้ใช้",
      cancelButtonText: "ยกเลิก"
    });

    if (result.isConfirmed) {
      try {
        await deleteUser(userId);
        setUsers(prev => prev.filter(u => u.id !== userId));
        Swal.fire({
          icon: "success",
          title: "ลบผู้ใช้สำเร็จ",
          showConfirmButton: false,
          timer: 1500,
          background: "#1E293B",
          color: "#fff"
        });
      } catch (err) {
        Swal.fire({
          icon: "error",
          title: "ลบไม่สำเร็จ",
          text: apiErrorDetail(err, "เกิดข้อผิดพลาดระหว่างลบผู้ใช้รายนี้"),
          confirmButtonColor: "#16a34a"
        });
      }
    }
  };

  const handleAddUserClick = () => {
    setIsAddUserModalOpen(true);
    setNewUserData({
      name: "",
      username: "",
      email: "",
      password: "",
      role: "user"
    });
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    // Same rule as the backend (validate_password), sign-up and the edit dialog: at least 8 characters.
    if (newUserData.password.length < 8) {
      Swal.fire({
        icon: "error",
        title: "รหัสผ่านสั้นเกินไป",
        text: "รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร",
        confirmButtonColor: "#16a34a",
        background: "#1E293B",
        color: "#fff"
      });
      return;
    }
    try {
      setIsSubmitting(true);
      await createUser(newUserData);
      Swal.fire({
        toast: true,
        position: "top-end",
        icon: "success",
        title: "สร้างผู้ใช้สำเร็จ",
        showConfirmButton: false,
        timer: 2000,
        background: "#1E293B",
        color: "#fff"
      });
      setIsAddUserModalOpen(false);
      loadData();
      reloadMemberships();
    } catch (err: any) {
      Swal.fire({
        icon: "error",
        title: "เกิดข้อผิดพลาด",
        text: apiErrorDetail(err, "ไม่สามารถสร้างผู้ใช้ได้"),
        confirmButtonColor: "#16a34a",
        background: "#1E293B",
        color: "#fff"
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filter & Search Logic
  const textMatch = (u: any, q: string) => {
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return (
      !!u.name?.toLowerCase().includes(s) ||
      !!u.email?.toLowerCase().includes(s) ||
      !!u.username?.toLowerCase().includes(s)
    );
  };
  const filteredUsers = users.filter((u) => {
    const matchesSearch = textMatch(u, searchQuery || "") && textMatch(u, pageSearch);

    const matchesRole = selectedRole === "all" ? true : u.role === selectedRole;

    const matchesStatus =
      selectedStatus === "all"
        ? true
        : selectedStatus === "active"
        ? u.is_active === true
        : u.is_active === false;

    // Project-role filter (only once the chosen project's roles are loaded).
    const matchesProjectRole = membReady
      ? matchesProjectRoleFilter(projectRoleFilter, membMap.get(String(u.id)), u.role === "admin")
      : true;

    return matchesSearch && matchesRole && matchesStatus && matchesProjectRole;
  });

  const projectName = memb?.project.name ?? projects?.find((p) => p.project_id === projectId)?.name ?? "";
  const projectRolesProblem = projectsError ?? membError;
  const retryProjectRoles = () => (projectsError ? loadProjects() : reloadMemberships());
  const projectRolesErrorLine = (mobile: boolean) => (
    <span role="alert" data-testid={mobile ? "project-roles-error-mobile" : "project-roles-error"} className="block text-[11px] font-normal normal-case tracking-normal text-[#ffb4ab]">
      โหลดสิทธิ์ในโครงการไม่สำเร็จ
      <button type="button" onClick={retryProjectRoles} className={`${mobile ? "min-h-11" : ""} ml-1.5 px-1 text-[#4edea3] underline underline-offset-2`}>
        ลองอีกครั้ง
      </button>
    </span>
  );

  /** Project-role cell: a role select (Owner included), or the system-admin chip. `mobile` = phone card (44 px). */
  const renderProjectRole = (user: any, mobile: boolean) => {
    const entry = membMap.get(String(user.id));
    if (!projectId || !entry) {
      const loadingNow = Boolean(projectId) && !membReady && !membError;
      return <span className="text-[10px] text-[#bbcabf]" data-testid="project-role-empty">{loadingNow ? "กำลังโหลด…" : "–"}</span>;
    }
    const sysAdmin = user.role === "admin";
    // A system admin is admin in every project: a membership would change nothing (unless they own this project).
    if (sysAdmin && !entry.is_owner) {
      return (
        <div data-testid="project-role-cell" data-role="admin">
          {mobile ? (
            <span data-testid="project-role-sysadmin" className="inline-flex items-center gap-1.5 text-[11px] text-[#F59E0B] bg-[#F59E0B]/10 border border-[#F59E0B]/30 rounded-lg px-2.5 h-8">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden /> {SYSTEM_ADMIN_TEXT}
            </span>
          ) : (
            // Narrow desktop column: "Admin" over "ผู้ดูแลระบบ" (the full label is the accessible name).
            <span data-testid="project-role-sysadmin" aria-label={SYSTEM_ADMIN_TEXT} className="inline-flex flex-col text-[10px] leading-tight text-[#F59E0B] bg-[#F59E0B]/10 border border-[#F59E0B]/30 rounded-lg px-1.5 py-1">
              <span className="inline-flex items-center gap-1 font-semibold whitespace-nowrap" aria-hidden><ShieldCheck className="w-3 h-3 shrink-0" /> Admin</span>
              <span className="whitespace-nowrap" aria-hidden>ผู้ดูแลระบบ</span>
            </span>
          )}
        </div>
      );
    }
    const pending = pendingRole[String(user.id)];
    const value = pending ?? roleChoiceOf(entry);
    const effective = effectiveRoleText(entry.effective_role, entry.member_role, sysAdmin, true);
    const effectiveShort = entry.effective_role ? effective.split(" (")[0] : "มองไม่เห็น";
    const effectiveDiffers = entry.effective_role !== (value === "none" ? null : value);
    return (
      <div className={mobile ? "w-full" : "w-[4.25rem]"} data-testid="project-role-cell" data-role={value} aria-busy={pending !== undefined}>
        <Select value={value} onValueChange={(v) => handleProjectRoleChange(user, v)} disabled={pending !== undefined}>
          <SelectTrigger
            className={`bg-[#171f33] border-white/10 text-white focus:ring-[#4edea3] focus:border-[#4edea3] outline-none disabled:opacity-60 ${mobile ? "h-11 text-xs px-3" : "h-7 text-[11px] px-1.5 py-1"}`}
            aria-label={`สิทธิ์ใน ${projectName} ของ ${user.name || user.username}`}
            data-testid="project-role-select"
          >
            {/* Desktop: short text in the narrow column; the open list shows the full labels. */}
            {mobile ? <SelectValue /> : <SelectValue>{SHORT_ROLE_LABEL[value]}</SelectValue>}
          </SelectTrigger>
          <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[99999]">
            {MEMBER_ROLE_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value} className={`hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-white ${mobile ? "min-h-11 text-xs" : "text-[11px]"}`}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {pending !== undefined ? (
          <p className="text-[10px] text-[#4edea3] mt-1 leading-snug whitespace-nowrap" data-testid="project-effective-role">
            <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" aria-hidden /> {mobile ? "กำลังบันทึก…" : "บันทึก…"}</span>
          </p>
        ) : mobile ? (
          <p className="text-[10px] text-[#bbcabf] mt-1 leading-snug" data-testid="project-effective-role">
            สิทธิ์ที่ได้จริง: <span className="text-white font-semibold">{effective}</span>
          </p>
        ) : effectiveDiffers ? (
          // Desktop: one short line, only when the real role is not what the select says (ไม่มี → Contributor).
          <p className="text-[10px] text-[#bbcabf] mt-1 leading-snug truncate" title={`สิทธิ์ที่ได้จริง: ${effective}`} data-testid="project-effective-role">
            <span className="sr-only">สิทธิ์ที่ได้จริง: {effective}</span>
            <span aria-hidden className="text-white font-medium">{effectiveShort}</span>
          </p>
        ) : null}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-[#4edea3]">
        <div className="w-12 h-12 border-4 border-[#4edea3] border-t-transparent rounded-full animate-spin mb-4"></div>
        <p className="text-sm text-[#bbcabf]">กำลังดึงข้อมูลสมาชิก...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-white md:text-3xl">Users Management</h2>
          <p className="text-sm text-[#bbcabf] mt-1">จัดการบทบาท เปิด/ปิดใช้งาน และลบข้อมูลผู้ดูแลระบบและสมาชิกฟาร์ม</p>
        </div>
        <button
          onClick={handleAddUserClick}
          className="flex items-center justify-center gap-2 bg-[#4edea3]/10 hover:bg-[#4edea3]/20 text-[#4edea3] border border-[#4edea3]/20 px-5 py-2.5 rounded-lg text-xs font-semibold transition-colors"
        >
          <UserPlus className="w-4.5 h-4.5" />
          Add New User
        </button>
      </div>

      {/* Statistical Bento Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Total Users */}
        <div className="bg-[#1E293B]/60 backdrop-blur-xl border border-white/10 rounded-xl p-5 relative overflow-hidden group hover:border-[#4edea3]/30 transition-all duration-300">
          <div className="absolute top-0 right-0 w-24 h-24 bg-[#4edea3]/5 rounded-bl-full -mr-4 -mt-4 transition-transform group-hover:scale-110"></div>
          <div className="flex justify-between items-start mb-4">
            <p className="text-[10px] font-bold text-[#bbcabf] uppercase tracking-wider">Total Registered</p>
            <div className="w-9 h-9 rounded-lg bg-[#171f33] flex items-center justify-center text-[#4edea3]">
              <Users className="w-5 h-5" />
            </div>
          </div>
          <h3 className="text-3xl font-bold text-white tracking-tight">{summary?.total_users || users.length}</h3>
          <p className="text-[10px] text-[#bbcabf] mt-2">สมาชิกผู้ใช้งานในระบบทั้งหมด</p>
        </div>

        {/* Active Now */}
        <div className="bg-[#1E293B]/60 backdrop-blur-xl border border-white/10 rounded-xl p-5 relative overflow-hidden group hover:border-[#60A5FA]/30 transition-all duration-300">
          <div className="absolute top-0 right-0 w-24 h-24 bg-[#60A5FA]/5 rounded-bl-full -mr-4 -mt-4 transition-transform group-hover:scale-110"></div>
          <div className="flex justify-between items-start mb-4">
            <p className="text-[10px] font-bold text-[#bbcabf] uppercase tracking-wider">Active Status</p>
            <div className="w-9 h-9 rounded-lg bg-[#171f33] flex items-center justify-center text-[#60A5FA]">
              <UserCheck className="w-5 h-5" />
            </div>
          </div>
          <h3 className="text-3xl font-bold text-white tracking-tight">{summary?.active_users || users.filter(u => u.is_active).length}</h3>
          <p className="text-[10px] text-[#bbcabf] mt-2">สมาชิกที่เปิดใช้งานอยู่ขณะนี้</p>
        </div>

        {/* Inactive users */}
        <div className="bg-[#1E293B]/60 backdrop-blur-xl border border-white/10 rounded-xl p-5 relative overflow-hidden group hover:border-[#F59E0B]/30 transition-all duration-300">
          <div className="absolute top-0 right-0 w-24 h-24 bg-[#F59E0B]/5 rounded-bl-full -mr-4 -mt-4 transition-transform group-hover:scale-110"></div>
          <div className="flex justify-between items-start mb-4">
            <p className="text-[10px] font-bold text-[#bbcabf] uppercase tracking-wider">Disabled Accounts</p>
            <div className="w-9 h-9 rounded-lg bg-[#171f33] flex items-center justify-center text-[#F59E0B]">
              <Ban className="w-5 h-5" />
            </div>
          </div>
          <h3 className="text-3xl font-bold text-white tracking-tight">{users.filter(u => !u.is_active).length}</h3>
          <p className="text-[10px] text-[#bbcabf] mt-2">บัญชีผู้ใช้ที่ถูกระงับชั่วคราว</p>
        </div>
      </div>

      {/* Table & Controls Container */}
      <div className="bg-[#1E293B]/60 backdrop-blur-xl border border-white/10 rounded-xl overflow-hidden">
        
        {loadFailed && (
          <div role="alert" data-testid="users-load-failed" className="p-4 border-b border-red-400/30 bg-red-500/10 text-sm text-red-200 flex flex-wrap items-center justify-between gap-3">
            <span>โหลดรายชื่อผู้ใช้ไม่สำเร็จ รายชื่อด้านล่างอาจไม่ครบ</span>
            <button type="button" onClick={() => loadData()} className="min-h-11 sm:min-h-9 px-4 rounded-md border border-red-300/40 text-red-100 hover:bg-red-500/20 focus:outline-none focus:ring-1 focus:ring-red-300">
              ลองใหม่
            </button>
          </div>
        )}
        {/* Table Controls */}
        <div className="p-4 border-b border-white/10 flex flex-col sm:flex-row sm:flex-wrap justify-between items-center gap-4 bg-[#0b1326]/30">
          {/* Search by name, username or e-mail (client-side over every loaded user). */}
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[#bbcabf] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={pageSearch}
              onChange={(e) => setPageSearch(e.target.value)}
              placeholder="ค้นหาชื่อ ชื่อผู้ใช้ หรืออีเมล"
              aria-label="ค้นหาผู้ใช้ด้วยชื่อ ชื่อผู้ใช้ หรืออีเมล"
              data-testid="users-search"
              className="w-full h-11 sm:h-9 bg-[#171f33] border border-white/10 rounded-md pl-9 pr-3 text-sm sm:text-xs text-white placeholder:text-[#bbcabf]/70 focus:outline-none focus:ring-1 focus:ring-[#4edea3] focus:border-[#4edea3]"
            />
          </div>
          <div className="flex items-center gap-3 w-full sm:w-auto">
            {/* Filter by Role */}
            <div className="relative w-full sm:w-auto min-w-[150px]">
              <Select value={selectedRole} onValueChange={(value) => setSelectedRole(value)}>
                <SelectTrigger className="w-full bg-[#171f33] border-white/10 text-white text-xs h-11 sm:h-9 focus:ring-[#4edea3] focus:border-[#4edea3] outline-none">
                  <SelectValue placeholder="Roles (ทั้งหมด)" />
                </SelectTrigger>
                <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[99999]">
                  <SelectItem value="all" className="hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-xs text-white">Roles (ทั้งหมด)</SelectItem>
                  {/* Only roles that exist on accounts (admin and user always). */}
                  {roleFilterOptions.map((r) => (
                    <SelectItem key={r} value={r} className="hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-xs text-white">
                      {SYSTEM_ROLE_FILTER_LABEL[r] ?? r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Filter by Status */}
            <div className="relative w-full sm:w-auto min-w-[140px]">
              <Select value={selectedStatus} onValueChange={(value) => setSelectedStatus(value)}>
                <SelectTrigger className="w-full bg-[#171f33] border-white/10 text-white text-xs h-11 sm:h-9 focus:ring-[#4edea3] focus:border-[#4edea3] outline-none">
                  <SelectValue placeholder="Status (ทั้งหมด)" />
                </SelectTrigger>
                <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[99999]">
                  <SelectItem value="all" className="hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-xs text-white">Status (ทั้งหมด)</SelectItem>
                  <SelectItem value="active" className="hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-xs text-white">Active Only</SelectItem>
                  <SelectItem value="inactive" className="hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-xs text-white">Inactive Only</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Project roles: which project the "สิทธิ์ในโครงการ" column shows, and a filter by role in it. */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full sm:w-auto" data-testid="users-project-controls">
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
              <span id="users-project-label" className="text-xs text-[#bbcabf] whitespace-nowrap">สิทธิ์ในโครงการ:</span>
              <Select value={projectId ?? ""} onValueChange={handleProjectPick} disabled={!projects || projects.length === 0}>
                <SelectTrigger
                  className="w-full sm:w-72 bg-[#171f33] border-white/10 text-white text-xs h-11 sm:h-9 focus:ring-[#4edea3] focus:border-[#4edea3] outline-none"
                  aria-labelledby="users-project-label"
                  data-testid="users-project-picker"
                >
                  <SelectValue placeholder={projects ? "ยังไม่มีโครงการ" : "กำลังโหลด…"} />
                </SelectTrigger>
                <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[99999] max-w-[calc(100vw-2rem)]">
                  {(projects ?? []).map((p) => (
                    <SelectItem key={p.project_id} value={p.project_id} className="hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-xs text-white min-h-11 sm:min-h-0">
                      {p.name}{p.code ? ` · ${p.code}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="relative w-full sm:w-auto min-w-[170px]">
              <Select value={projectRoleFilter} onValueChange={(v) => setProjectRoleFilter(v as ProjectRoleKey | "all")} disabled={!membReady}>
                <SelectTrigger
                  className="w-full bg-[#171f33] border-white/10 text-white text-xs h-11 sm:h-9 focus:ring-[#4edea3] focus:border-[#4edea3] outline-none"
                  aria-label="กรองตามสิทธิ์ในโครงการ"
                  data-testid="users-project-role-filter"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[99999]">
                  {PROJECT_ROLE_FILTER_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value} className="hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-xs text-white min-h-11 sm:min-h-0">{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {projectRolesProblem && <div className="sm:hidden">{projectRolesErrorLine(true)}</div>}
          </div>
          
          <div className="text-xs text-[#bbcabf] self-end sm:self-auto">
            พบสมาชิก <span className="text-[#4edea3] font-bold">{filteredUsers.length}</span> ราย
          </div>
        </div>

        {/* User Table (Desktop & Tablet) / Cards list (Mobile) */}
        <div className="overflow-x-auto hidden sm:block">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/10 bg-[#060e20]/20">
                <th className="py-4 px-6 text-[10px] font-bold text-[#bbcabf] uppercase tracking-wider">User / ชื่อผู้ใช้</th>
                <th className="py-4 px-6 text-[10px] font-bold text-[#bbcabf] uppercase tracking-wider">Role / หน้าที่</th>
                <th className="py-4 px-1 text-[10px] font-bold text-[#bbcabf] uppercase tracking-wider w-[4.75rem]" data-testid="project-roles-th">
                  สิทธิ์ในโครงการ
                  {projectRolesProblem && projectRolesErrorLine(false)}
                </th>
                <th className="py-4 px-6 text-[10px] font-bold text-[#bbcabf] uppercase tracking-wider">Status / สถานะ</th>
                <th className="py-4 px-6 text-[10px] font-bold text-[#bbcabf] uppercase tracking-wider">แปลงที่ครอบครอง</th>
                <th className="py-4 px-6 text-right text-[10px] font-bold text-[#bbcabf] uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {filteredUsers.map((user) => (
                <tr key={user.id} className="hover:bg-white/5 transition-colors group" data-user-id={user.id}>
                  <td className="py-4 px-6">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-[#171f33] overflow-hidden border border-white/10 flex items-center justify-center text-[#4edea3] font-bold">
                        {user.name ? user.name.substring(0, 2).toUpperCase() : "US"}
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-white">{user.name}</p>
                        <p className="text-[10px] text-[#bbcabf]">{user.email || user.username}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-4 px-6">
                    <div className="relative inline-block min-w-[110px]">
                      <Select
                        value={user.role || "user"}
                        onValueChange={(value) => handleRoleChange(user.id, value)}
                      >
                        <SelectTrigger className="h-7 bg-[#171f33] border-white/10 text-white text-[11px] px-2.5 py-1 focus:ring-[#4edea3] focus:border-[#4edea3] outline-none">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[99999]">
                          {roles.map((r) => (
                            <SelectItem key={r} value={r} className="hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-[11px] text-white">{roleLabel(r)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </td>
                  <td className="py-4 px-1 align-middle">{renderProjectRole(user, false)}</td>
                  <td className="py-4 px-6">
                    <button
                      onClick={() => handleStatusToggle(user.id, user.is_active)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[10px] font-bold transition-all whitespace-nowrap ${
                        user.is_active
                          ? "bg-[#4edea3]/10 text-[#4edea3] border-[#4edea3]/30"
                          : "bg-[#EF4444]/10 text-[#EF4444] border-[#EF4444]/30"
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${user.is_active ? "bg-[#4edea3]" : "bg-[#EF4444]"}`}></span>
                      <span>{user.is_active ? "Active" : "Disabled"}</span>
                    </button>
                  </td>
                  <td className="py-4 px-6">
                    <span className="text-xs text-white bg-white/5 px-2 py-0.5 rounded border border-white/10 font-mono whitespace-nowrap">
                      {user.fields_count || 0} แปลง
                    </span>
                  </td>
                  <td className="py-4 px-6 text-right whitespace-nowrap">
                    <button
                      onClick={() => setRolesFor({ id: user.id, name: user.name })}
                      className="min-h-11 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#4edea3] hover:bg-[#4edea3]/10 transition-all mr-1"
                      title="สิทธิ์ในโปรเจกต์"
                      aria-label={`สิทธิ์ในโปรเจกต์ของ ${user.name}`}
                      data-testid="project-roles-btn"
                    >
                      <FolderKanban className="w-4 h-4" /> สิทธิ์ในโปรเจกต์
                    </button>
                    <button
                      onClick={() => setEditingId(user.id)}
                      className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#bbcabf] hover:bg-white/10 hover:text-white transition-all mr-1"
                      title="Edit User"
                      aria-label={`แก้ไข ${user.name}`}
                      data-testid="edit-user-btn"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteUser(user.id, user.name)}
                      className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#ffb4ab] hover:bg-[#93000a]/20 hover:text-[#ffb4ab] transition-all"
                      title="Delete User"
                    >
                      <Trash2 className="w-4.5 h-4.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* User list (Mobile View) */}
        <div className="divide-y divide-white/5 sm:hidden">
          {filteredUsers.map((user) => (
            <div key={user.id} className="p-4 flex flex-col gap-3 hover:bg-white/5" data-user-id={user.id}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-[#171f33] overflow-hidden border border-white/10 flex items-center justify-center text-[#4edea3] font-bold text-xs">
                    {user.name ? user.name.substring(0, 2).toUpperCase() : "US"}
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-white">{user.name}</p>
                    <p className="text-[10px] text-[#bbcabf]">{user.email || user.username}</p>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                <button
                  onClick={() => setRolesFor({ id: user.id, name: user.name })}
                  className="w-11 h-11 rounded-lg flex items-center justify-center text-[#4edea3] hover:bg-[#4edea3]/10"
                  aria-label={`สิทธิ์ในโปรเจกต์ของ ${user.name}`}
                  title="สิทธิ์ในโปรเจกต์"
                  data-testid="project-roles-btn-mobile"
                >
                  <FolderKanban className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setEditingId(user.id)}
                  className="w-11 h-11 rounded-lg flex items-center justify-center text-[#bbcabf] hover:bg-white/10"
                  aria-label={`แก้ไข ${user.name}`}
                  data-testid="edit-user-btn-mobile"
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  onClick={() => handleDeleteUser(user.id, user.name)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[#ffb4ab] hover:bg-[#93000a]/20"
                >
                  <Trash2 className="w-4.5 h-4.5" />
                </button>
                </div>
              </div>

              <div className="flex justify-between items-center mt-1 pt-2 border-t border-white/5 text-xs">
                <div className="flex flex-col gap-1 min-w-[100px]">
                  <span className="text-[10px] text-[#bbcabf]">Role</span>
                  <Select
                    value={user.role || "user"}
                    onValueChange={(value) => handleRoleChange(user.id, value)}
                  >
                    <SelectTrigger className="h-11 sm:h-7 bg-[#171f33] border-white/10 text-white text-[11px] px-2 py-0.5 focus:ring-[#4edea3] focus:border-[#4edea3] outline-none">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[99999]">
                      {roles.map((r) => (
                        <SelectItem key={r} value={r} className="hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-[11px] text-white">{roleLabel(r)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-col gap-1 items-end">
                  <span className="text-[10px] text-[#bbcabf]">Status</span>
                  <button
                    onClick={() => handleStatusToggle(user.id, user.is_active)}
                    className={`px-2 py-0.5 rounded border text-[9px] font-bold ${
                      user.is_active
                        ? "bg-[#4edea3]/10 text-[#4edea3] border-[#4edea3]/30"
                        : "bg-[#EF4444]/10 text-[#EF4444] border-[#EF4444]/30"
                    }`}
                  >
                    {user.is_active ? "Active" : "Disabled"}
                  </button>
                </div>

                <div className="flex flex-col gap-1 items-end">
                  <span className="text-[10px] text-[#bbcabf]">Fields</span>
                  <span className="bg-white/5 px-1.5 py-0.5 rounded border border-white/10 text-[10px] font-mono">
                    {user.fields_count || 0}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1 pt-2 border-t border-white/5 text-xs" data-testid="project-role-field-mobile">
                <span className="text-[10px] text-[#bbcabf]">สิทธิ์ในโครงการ{projectName ? ` · ${projectName}` : ""}</span>
                {renderProjectRole(user, true)}
              </div>
            </div>
          ))}
        </div>

        {filteredUsers.length === 0 && (
          <div className="text-center py-12 text-[#bbcabf] bg-[#1E293B]/40">
            <SearchX className="w-10 h-10 text-white/20 mb-2 mx-auto" />
            <p className="text-xs">ไม่พบรายชื่อผู้ใช้งานที่ตรงตามเงื่อนไขที่ระบุ</p>
          </div>
        )}
      </div>

      {/* Sharing mode per project (system admin only; SPEC-B addendum 2). */}
      <AdminProjectsSharing refreshKey={sharingKey} />

      {rolesFor && (
        <UserProjectRoles
          userId={rolesFor.id}
          userName={rolesFor.name}
          onClose={() => {
            setRolesFor(null);
            // The panel may have changed roles (or moved ownership): reload so the column and the panel agree.
            reloadMemberships();
            loadProjects();
            setSharingKey((k) => k + 1);
          }}
        />
      )}

      {editingId && (
        <EditUserModal
          userId={editingId}
          isSelf={editingId === meId}
          roles={roles}
          onClose={() => setEditingId(null)}
          onSaved={handleUserSaved}
          onOwnSessionEnded={handleOwnSessionEnded}
        />
      )}

      {/* Add User Modal */}
      {isAddUserModalOpen && (
        <div className="fixed inset-0 z-[100000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm transition-opacity">
          <div className="bg-[#171f33] border border-white/10 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl relative animate-in fade-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="px-6 py-4 border-b border-white/10 flex justify-between items-center bg-[#1E293B]/50">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#4edea3]/20 flex items-center justify-center text-[#4edea3]">
                  <UserPlus className="w-4 h-4" />
                </div>
                <h3 className="text-lg font-bold text-white">Add New User</h3>
              </div>
              <button 
                onClick={() => setIsAddUserModalOpen(false)}
                className="text-[#bbcabf] hover:text-white transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleCreateUser} className="p-6 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[#bbcabf]">ชื่อ-นามสกุล (Name)</label>
                <input 
                  type="text"
                  required
                  value={newUserData.name}
                  onChange={(e) => setNewUserData({...newUserData, name: e.target.value})}
                  className="w-full bg-[#0b1326] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#4edea3]/50 focus:ring-1 focus:ring-[#4edea3]/50 transition-all placeholder:text-[#bbcabf]/50"
                  placeholder="เช่น สมชาย ใจดี"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[#bbcabf]">ชื่อผู้ใช้ (Username)</label>
                <input 
                  type="text"
                  required
                  value={newUserData.username}
                  onChange={(e) => setNewUserData({...newUserData, username: e.target.value})}
                  className="w-full bg-[#0b1326] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#4edea3]/50 focus:ring-1 focus:ring-[#4edea3]/50 transition-all placeholder:text-[#bbcabf]/50"
                  placeholder="เช่น somchai123"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[#bbcabf]">อีเมล (Email)</label>
                <input 
                  type="email"
                  required
                  value={newUserData.email}
                  onChange={(e) => setNewUserData({...newUserData, email: e.target.value})}
                  className="w-full bg-[#0b1326] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#4edea3]/50 focus:ring-1 focus:ring-[#4edea3]/50 transition-all placeholder:text-[#bbcabf]/50"
                  placeholder="เช่น somchai@example.com"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[#bbcabf]">รหัสผ่าน (Password)</label>
                <input 
                  type="password"
                  required
                  minLength={8}
                  value={newUserData.password}
                  onChange={(e) => setNewUserData({...newUserData, password: e.target.value})}
                  className="w-full bg-[#0b1326] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#4edea3]/50 focus:ring-1 focus:ring-[#4edea3]/50 transition-all placeholder:text-[#bbcabf]/50"
                  placeholder="อย่างน้อย 8 ตัวอักษร"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[#bbcabf]">บทบาท (Role)</label>
                <Select
                  value={newUserData.role}
                  onValueChange={(value) => setNewUserData({...newUserData, role: value})}
                >
                  <SelectTrigger className="w-full bg-[#0b1326] border-white/10 text-white text-sm h-11 sm:h-10 focus:ring-[#4edea3]/50 focus:border-[#4edea3]/50 outline-none">
                    <SelectValue placeholder="เลือกบทบาท" />
                  </SelectTrigger>
                  <SelectContent className="bg-[#171f33] border border-white/10 text-white z-[100001]">
                    {roles.map((r) => (
                      <SelectItem key={r} value={r} className="hover:bg-[#31394d]/50 focus:bg-[#31394d]/50 focus:text-white text-sm text-white">{roleLabel(r)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Actions */}
              <div className="flex justify-end gap-3 mt-4 pt-4 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setIsAddUserModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-[#bbcabf] hover:text-white hover:bg-white/5 transition-colors"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 rounded-lg text-sm font-bold bg-[#4edea3] text-[#0b1326] hover:bg-[#3bce93] transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  {isSubmitting ? (
                    <div className="w-4 h-4 border-2 border-[#0b1326] border-t-transparent rounded-full animate-spin"></div>
                  ) : null}
                  ยืนยันการสร้าง
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default AdminUsersPage;
