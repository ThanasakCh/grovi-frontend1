import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ADMIN_SIGN_IN_NOTICE_KEY } from './signInNotice';
import { clearSignOutMark, useAuth } from '../../contexts/AuthContext';
import './AdminLoginPage.css';
import {
  Satellite,
  Sprout,
  Activity,
  AlertTriangle,
  Tractor,
  User,
  Lock,
  Eye,
  EyeOff,
  ShieldAlert,
  ArrowRight,
  ShieldCheck
} from "lucide-react";

const AdminLoginPage: React.FC = () => {
  const [usernameOrEmail, setUsernameOrEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // The server said its password check was busy: the sign-in is sent once more after the stated wait.
  const [retrying, setRetrying] = useState(false);
  const { login, isAuthenticated, hasPermission } = useAuth();
  // Signed in, but not a system admin (the admin routes send such an account here): say so, and offer the way
  // back to the projects. The form stays (someone may want to switch account).
  const signedInNotAdmin = isAuthenticated && !hasPermission('dashboard:view');
  const navigate = useNavigate();
  // Why the admin is here (their own password change ended every session): left by the page that sent them, shown once.
  const [notice] = useState(() => {
    try {
      const v = sessionStorage.getItem(ADMIN_SIGN_IN_NOTICE_KEY) ?? '';
      sessionStorage.removeItem(ADMIN_SIGN_IN_NOTICE_KEY);
      return v;
    } catch {
      return '';
    }
  });

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && e.currentTarget.contains(focused)) focused.blur();

    setError('');
    setLoading(true);
    try {
      await login(usernameOrEmail, password, () => setRetrying(true));
      clearSignOutMark(); // this page picks its own landing page: the mark must not outlive this sign-in
      navigate('/admin/dashboard');
    } catch (err: any) {
      // 429: the sign-in limiter (its answer has no `detail`). 503: the password check is busy for a moment (the
      // server's own detail says so in both languages; this text is the fallback).
      if (err?.status === 429) {
        setError('ลองหลายครั้งเกินไป กรุณารอประมาณ 1 นาทีแล้วลองใหม่ / Too many attempts. Please wait about a minute and try again.');
      } else if (err?.status === 503 && !err?.detail) {
        setError('ระบบกำลังยุ่ง กรุณาลองใหม่ในอีกไม่กี่วินาที / The system is busy. Please try again in a few seconds.');
      } else {
        setError(err.message || 'เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจสอบข้อมูลอีกครั้ง');
      }
    } finally {
      setRetrying(false);
      setLoading(false);
    }
  };

  return (
    <div className="admin-login-container">
      {/* Background ambient orbs */}
      <div className="ambient-glow orb-1"></div>
      <div className="ambient-glow orb-2"></div>
      <div className="ambient-glow orb-3"></div>

      <div className="login-split-layout">
        
        {/* Left Side: AgTech Visual Showcase (Hidden on Mobile) */}
        <div className="login-showcase-panel">
          <div className="showcase-content">
            <div className="showcase-badge">
              <Satellite className="w-4 h-4 icon-spin" />
              <span>Grovi Satellite Systems v2.4</span>
            </div>
            
            <h1 className="showcase-title">
              ระบบวิเคราะห์ข้อมูล <br />
              <span className="gradient-text">การเกษตรอัจฉริยะ</span>
            </h1>
            
            <p className="showcase-description">
              แพลตฟอร์มบริหารจัดการและติดตามสุขภาพพืชผลผ่านภาพถ่ายดาวเทียมความละเอียดสูง (NDVI Telemetry) และการตรวจจับความผิดปกติแบบเรียลไทม์
            </p>

            {/* Simulated Live AgTech Widgets */}
            <div className="telemetry-widgets">
              <div className="telemetry-card">
                <div className="telemetry-icon green">
                  <Sprout className="w-5 h-5" />
                </div>
                <div className="telemetry-info">
                  <span className="telemetry-label">ความสมบูรณ์เฉลี่ย</span>
                  <span className="telemetry-value">0.78 NDVI</span>
                </div>
              </div>

              <div className="telemetry-card">
                <div className="telemetry-icon cyan">
                  <Activity className="w-5 h-5" />
                </div>
                <div className="telemetry-info">
                  <span className="telemetry-label">พื้นที่วิเคราะห์ผล</span>
                  <span className="telemetry-value">1,420 ไร่</span>
                </div>
              </div>

              <div className="telemetry-card">
                <div className="telemetry-icon orange">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="telemetry-info">
                  <span className="telemetry-label">ตรวจพบความแห้งแล้ง</span>
                  <span className="telemetry-value">3 จุดวิกฤต</span>
                </div>
              </div>
            </div>

            {/* Tech Scan Line Overlay / Radar Simulation */}
            <div className="radar-simulation">
              <div className="radar-grid"></div>
              <div className="radar-sweep"></div>
              <div className="radar-ping ping-1"></div>
              <div className="radar-ping ping-2"></div>
            </div>
          </div>
        </div>

        {/* Right Side: Auth Form Panel */}
        <div className="login-form-panel">
          <div className="login-glass-card">
            
            <div className="login-card-header">
              <div className="logo-glow-wrapper">
                <div className="logo-badge">
                  <Tractor className="w-6 h-6" />
                </div>
              </div>
              <h2 className="login-title">แผงควบคุมระบบ</h2>
              <p className="login-subtitle">ลงชื่อเข้าใช้สำหรับผู้ดูแลระบบ Grovi</p>
            </div>

            {signedInNotAdmin && (
              <div className="login-error-alert" role="alert" data-testid="admin-not-allowed" style={{ flexWrap: 'wrap', marginBottom: 16 }}>
                <ShieldAlert className="error-icon" />
                <div className="error-text" style={{ flex: '1 1 12rem', minWidth: 0 }}>บัญชีนี้ไม่มีสิทธิ์เข้าหน้าผู้ดูแลระบบ</div>
                <Link
                  to="/Grovi-cropmonitoring/projects"
                  className="inline-flex items-center justify-center min-h-11 px-4 ml-auto rounded-lg bg-white/10 border border-white/20 text-white text-sm font-semibold hover:bg-white/20"
                  data-testid="admin-back-to-projects"
                >
                  กลับไปหน้าโปรเจกต์
                </Link>
              </div>
            )}

            <form onSubmit={handleLogin} className="login-form">
              {/* Username Input */}
              <div className="input-group">
                <label className="input-label" htmlFor="username">ชื่อผู้ใช้งาน หรือ อีเมล</label>
                <div className="input-field-wrapper">
                  <User className="input-icon" />
                  <input
                    className="login-input"
                    id="username"
                    name="username"
                    type="text"
                    placeholder="admin@grovi.co.th"
                    required
                    value={usernameOrEmail}
                    onChange={(e) => setUsernameOrEmail(e.target.value)}
                  />
                  <span className="input-border-glow"></span>
                </div>
              </div>

              {/* Password Input */}
              <div className="input-group">
                <label className="input-label" htmlFor="password">รหัสผ่าน</label>
                <div className="input-field-wrapper">
                  <Lock className="input-icon" />
                  <input
                    className="login-input"
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    placeholder="••••••••"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    className="password-toggle-icon-btn"
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? (
                      <EyeOff className="w-5 h-5" />
                    ) : (
                      <Eye className="w-5 h-5" />
                    )}
                  </button>
                  <span className="input-border-glow"></span>
                </div>
              </div>

              {/* Error Alert Block */}
              {notice && !error && (
                <div className="login-error-alert login-notice-alert" role="status">
                  <ShieldAlert className="error-icon" />
                  <div className="error-text">{notice}</div>
                </div>
              )}
              {error && (
                <div className="login-error-alert">
                  <ShieldAlert className="error-icon" />
                  <div className="error-text">{error}</div>
                </div>
              )}

              {/* Glowing Login Button */}
              <button
                className="btn-submit-premium"
                type="submit"
                disabled={loading}
              >
                {loading ? (
                  <>
                    <span className="spinner-loader"></span>
                    <span>{retrying ? "กำลังลองใหม่…" : "กำลังตรวจสอบข้อมูล..."}</span>
                  </>
                ) : (
                  <>
                    <span>เข้าสู่ระบบแดชบอร์ด</span>
                    <ArrowRight className="btn-arrow" />
                  </>
                )}
              </button>
            </form>

            <footer className="login-card-footer">
              <span className="material-symbols-outlined shield-icon">verified_user</span>
              <span>การเชื่อมต่อปลอดภัยระดับ SSL 256-bit</span>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminLoginPage;
