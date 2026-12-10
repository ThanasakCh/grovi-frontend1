/**
 * Admin dashboard API service — wraps all admin dashboard endpoints.
 */
import axios from '../../../config/axios';

// === Admin Auth ===
export const adminLogin = async (username: string, password: string) => {
  const res = await axios.post('/auth/login', { username_or_email: username, password });
  
  // Extract role and verify admin
  const user = res.data.user;
  if (user.role !== 'admin') {
      throw new Error("User does not have admin privileges");
  }
  
  return {
      access_token: res.data.access_token,
      admin_name: user.name,
      role: user.role
  };
};

export const verifyAdmin = async () => {
  const res = await axios.get('/auth/me');
  if (res.data.role !== 'admin') {
      throw new Error("Not an admin");
  }
  return res.data;
};

// === Dashboard Summary ===
export const getDashboardSummary = async () => {
  const res = await axios.get('/dashboard/summary');
  return res.data;
};

// === Fields Health ===
export interface VIStatus {
  vi_type: string;
  available: boolean;
  latest_date?: string | null;
  total_assets: number;
  north_asset: string;
  south_asset: string;
  active_task_state?: string | null;
}

export const getFieldsHealth = async (params?: {
  health_status?: string;
  crop_type?: string;
  search?: string;
  sort_by?: string;
}) => {
  const res = await axios.get('/dashboard/fields-health', { params });
  return res.data;
};

// === VI Trend All ===
export const getVITrendAll = async (vi_type = 'NDVI', period = '6m') => {
  const res = await axios.get('/dashboard/vi-trend-all', {
    params: { vi_type, period },
  });
  return res.data;
};

// === Alerts ===
export const getDashboardAlerts = async (severity?: string) => {
  const res = await axios.get('/dashboard/alerts', {
    params: severity ? { severity } : {},
  });
  return res.data;
};

// === Activity Log ===
export const getActivityLog = async (limit = 20) => {
  const res = await axios.get('/dashboard/activity-log', {
    params: { limit },
  });
  return res.data;
};

export const createActivityLog = async (data: {
  action_type: string;
  field_id?: string;
  description?: string;
}) => {
  const res = await axios.post('/dashboard/activity-log', data);
  return res.data;
};

// === Users Management ===
export const getAllUsers = async (params?: {
  role?: string;
  status?: string;
  search?: string;
  limit?: number;
  offset?: number;
}) => {
  // The server pages this list (default limit 50, max 200). With an explicit limit/offset the caller
  // gets that one page; otherwise every page is fetched so the Users page can reach every account.
  if (params?.limit != null || params?.offset != null) {
    const res = await axios.get('/dashboard/users', { params });
    return res.data;
  }
  const PAGE = 200;
  const MAX_PAGES = 50;
  const all: any[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await axios.get('/dashboard/users', { params: { ...params, limit: PAGE, offset: page * PAGE } });
    const rows: any[] = Array.isArray(res.data) ? res.data : [];
    all.push(...rows);
    if (rows.length < PAGE) break;
  }
  // A user created between two page requests shifts the offsets: the same row can come twice.
  const seen = new Set<string>();
  return all.filter((u) => {
    const id = String(u?.id ?? "");
    if (!id || seen.has(id)) return !id;
    seen.add(id);
    return true;
  });
};
export const createUser = async (userData: any) => {
  const res = await axios.post('/dashboard/users', userData);
  return res.data;
};

export const updateUserRole = async (userId: string, role: string) => {
  const res = await axios.patch(`/dashboard/users/${userId}/role`, { role });
  return res.data;
};

export const updateUserStatus = async (userId: string, is_active: boolean) => {
  const res = await axios.patch(`/dashboard/users/${userId}/status`, { is_active });
  return res.data;
};

export interface AdminUserDetail {
  id: string;
  name: string;
  username: string;
  email: string;
  role: string;
  is_active: boolean;
  created_at: string;
  updated_at: string | null;
  last_login_at: string | null;
  date_of_birth: string | null;
  google_linked: boolean;
  has_password: boolean;
  fields_count: number;
  projects_owned: number;
  projects_member: number;
}
export type AdminUserPatch = Partial<{
  name: string;
  username: string;
  email: string;
  date_of_birth: string | null;
  role: string;
  is_active: boolean;
  new_password: string;
  unlink_google: boolean;
  sign_out_everywhere: boolean;
}>;
/** Role names that exist in the database (the only ones the backend accepts). */
export const getRoles = async (): Promise<string[]> => {
  const res = await axios.get('/dashboard/roles');
  return res.data;
};
export const ROLE_LABELS: Record<string, string> = { admin: "Admin", staff: "Staff", farmer: "Farmer", user: "Normal User" };
export const roleLabel = (r: string) => ROLE_LABELS[r] ?? r;

export const getUserDetail = async (userId: string): Promise<AdminUserDetail> => {
  const res = await axios.get(`/dashboard/users/${userId}`);
  return res.data;
};
export const updateUser = async (userId: string, patch: AdminUserPatch): Promise<AdminUserDetail> => {
  const res = await axios.patch(`/dashboard/users/${userId}`, patch);
  return res.data;
};

export const deleteUser = async (userId: string) => {
  const res = await axios.delete(`/dashboard/users/${userId}`);
  return res.data;
};

// === Project roles (SPEC-B addendum 2: roles are assigned only here, by a system admin) ===
export type ProjectMemberRole = 'admin' | 'editor' | 'viewer';
export type ProjectEffectiveRole = 'owner' | 'admin' | 'editor' | 'viewer' | 'contributor';
export type ProjectSharing = 'shared' | 'members';
export interface UserProjectMembership {
  project_id: string;
  name: string;
  code: string | null;
  sharing: ProjectSharing;
  is_owner: boolean;
  member_role: ProjectMemberRole | null;
  effective_role: ProjectEffectiveRole | null;
}
export interface UserMemberships {
  user: { id: string; name: string | null; email: string | null; role: string };
  projects: UserProjectMembership[];
}
export interface AdminProjectRow {
  project_id: string;
  name: string;
  code: string | null;
  sharing: ProjectSharing;
  owner_name: string | null;
  member_count: number;
  template: string | null;
}
/** Every (not deleted) project with this user's role in it. */
export const getUserMemberships = async (userId: string): Promise<UserMemberships> => {
  const res = await axios.get('/projects/admin/memberships', { params: { user_id: userId } });
  return res.data;
};
/**
 * Create, change or (role null) remove a membership. role "owner" transfers ownership to this user (the previous
 * owner becomes project admin); any other role for the current owner leaves the project without an owner.
 */
export const setUserMembership = async (userId: string, projectId: string, role: ProjectMemberRole | 'owner' | null): Promise<UserProjectMembership> => {
  const res = await axios.put('/projects/admin/memberships', { user_id: userId, project_id: projectId, role });
  return res.data;
};
export const getAdminProjects = async (): Promise<AdminProjectRow[]> => {
  const res = await axios.get('/projects/admin/projects');
  return res.data;
};
export interface ProjectMembershipEntry {
  user_id: string;
  is_owner: boolean;
  member_role: ProjectMemberRole | null;
  effective_role: ProjectEffectiveRole | null;
}
export interface ProjectMemberships {
  project: { project_id: string; name: string; code: string | null; sharing: ProjectSharing };
  users: ProjectMembershipEntry[];
}
/** Every live user's role in one project (one call; the Users page column). */
export const getProjectMemberships = async (projectId: string): Promise<ProjectMemberships> => {
  const res = await axios.get(`/projects/admin/projects/${encodeURIComponent(projectId)}/memberships`);
  return res.data;
};
/** Sharing mode (projects.visibility): system admin only. */
export const setProjectSharing = async (projectId: string, sharing: ProjectSharing) => {
  const res = await axios.patch(`/projects/${encodeURIComponent(projectId)}`, { visibility: sharing });
  return res.data;
};
/**
 * Thai text for an error of the project-role endpoints. A bare 404 "Not Found" means this server does not
 * have the endpoints yet (older backend).
 */
export const projectRoleErrorText = (err: any): string => {
  const status = err?.response?.status;
  const detail = err?.response?.data?.detail;
  if (status === 404 && (detail === 'Not Found' || detail == null)) return 'เซิร์ฟเวอร์นี้ยังไม่รองรับการตั้งสิทธิ์ในโปรเจกต์ (404) ต้องอัปเดตระบบหลังบ้านก่อน';
  if (status === 404) return 'ไม่พบผู้ใช้หรือโปรเจกต์นี้ (อาจถูกลบไปแล้ว)';
  if (status === 409) return typeof detail === 'string' ? detail : 'เปลี่ยนสิทธิ์ของเจ้าของโปรเจกต์ไม่ได้';
  if (status === 403) return 'เฉพาะผู้ดูแลระบบเท่านั้นที่ตั้งสิทธิ์ได้';
  if (status === 401) return 'หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่';
  if (!err?.response) return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้';
  return typeof detail === 'string' ? detail : 'บันทึกไม่สำเร็จ';
};

// === Security Audit Logs ===
export const getSecurityLogs = async (params?: {
  page?: number;
  limit?: number;
  severity?: string;
  event_type?: string;
}) => {
  const res = await axios.get('/dashboard/security-logs', { params });
  return res.data;
};

// === Field Snapshots for Admin Details ===
export const getFieldSnapshots = async (fieldId: string, viType: string = 'NDVI', limit: number = 4) => {
  const res = await axios.get(`/vi-analysis/snapshots/${fieldId}`, {
    params: { vi_type: viType, limit },
  });
  return res.data;
};

export const analyzeFieldHistorical = async (fieldId: string, viType: string = 'NDVI', count: number = 4) => {
  const res = await axios.post(`/vi-analysis/${fieldId}/analyze-historical`, null, {
    params: { vi_type: viType, count, clear_old: true },
  });
  return res.data;
};

// === GEE Asset Monitor ===
export const getGeeMonitorStatus = async () => {
  const res = await axios.get('/api/gee-monitor/status');
  return res.data;
};

export const getGeeViHistory = async (viType: string) => {
  const res = await axios.get(`/api/gee-monitor/history/${viType}`);
  return res.data;
};

export const triggerGeeExport = async (viType = 'ALL') => {
  const res = await axios.post('/api/gee-monitor/trigger-export', null, {
    params: { vi_type: viType },
  });
  return res.data;
};
