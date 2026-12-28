import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Layout, NavItem } from './components/Layout';
import { ToastContainer, ToastItem } from './components/Toast';
import { apiFetch } from './lib/api';
import { LoginPage } from './pages/LoginPage';
import { CourseOffering, UserProfile } from './types';

// Progressive Rendering (NFR-07): Code-splitting role dashboards via React.lazy
const StudentDashboard = lazy(() =>
  import('./pages/StudentDashboard').then((m) => ({ default: m.StudentDashboard })),
);
const CourseDetailPage = lazy(() =>
  import('./pages/CourseDetailPage').then((m) => ({ default: m.CourseDetailPage })),
);
const InstructorDashboard = lazy(() =>
  import('./pages/InstructorDashboard').then((m) => ({ default: m.InstructorDashboard })),
);
const AdminDashboard = lazy(() =>
  import('./pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard })),
);

function PageLoadingFallback() {
  return (
    <div className="rounded-lg border border-[#E2E8F0] bg-white p-8 text-center text-sm text-slate-500">
      Đang tải phân hệ giao diện...
    </div>
  );
}

function loadSavedSession(): { token: string | null; user: UserProfile | null } {
  try {
    const token = sessionStorage.getItem('unilms_token');
    const rawUser = sessionStorage.getItem('unilms_user');
    return {
      token,
      user: rawUser ? (JSON.parse(rawUser) as UserProfile) : null,
    };
  } catch {
    return { token: null, user: null };
  }
}

export default function App() {
  const saved = loadSavedSession();
  const [token, setToken] = useState<string | null>(saved.token);
  const [user, setUser] = useState<UserProfile | null>(saved.user);
  const [activeNav, setActiveNav] = useState<string>('dashboard');
  const [selectedCourse, setSelectedCourse] = useState<CourseOffering | null>(null);
  const [testMode, setTestMode] = useState<boolean>(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [maintenanceMode, setMaintenanceMode] = useState<boolean>(false);
  const [mfaRequiredForPrivileged, setMfaRequiredForPrivileged] = useState<boolean>(false);

  const refreshPublicConfig = useCallback(async () => {
    try {
      const res = await apiFetch<{
        maintenanceMode: boolean;
        mfaRequiredForPrivileged: boolean;
      }>('/api/v1/iam/auth/public-config');
      setMaintenanceMode(Boolean(res.data?.maintenanceMode));
      setMfaRequiredForPrivileged(Boolean(res.data?.mfaRequiredForPrivileged));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void refreshPublicConfig();
  }, [refreshPublicConfig, token]);

  const pushToast = useCallback(
    (type: ToastItem['type'], title: string, message?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, type, title, message }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleAuthenticated = (newToken: string, newUser: UserProfile) => {
    setToken(newToken);
    setUser(newUser);
    setSelectedCourse(null);
    setActiveNav('dashboard');
    sessionStorage.setItem('unilms_token', newToken);
    sessionStorage.setItem('unilms_user', JSON.stringify(newUser));
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setSelectedCourse(null);
    sessionStorage.removeItem('unilms_token');
    sessionStorage.removeItem('unilms_user');
    pushToast('info', 'Đã đăng xuất khỏi hệ thống');
  };

  const handleToggleMfa = async (enabled: boolean) => {
    if (!token || !user) return;
    try {
      await apiFetch('/api/v1/iam/auth/mfa/toggle', {
        method: 'PATCH',
        token,
        body: { enabled },
      });
      const updatedUser: UserProfile = { ...user, mfaEnabled: enabled };
      setUser(updatedUser);
      sessionStorage.setItem('unilms_user', JSON.stringify(updatedUser));
      pushToast(
        'success',
        enabled ? 'Đã bật xác thực MFA (OTP 6 số)' : 'Đã tắt xác thực MFA',
        'Áp dụng ngay cho lần đăng nhập tiếp theo.',
      );
    } catch (err) {
      pushToast('error', 'Cập nhật MFA thất bại', (err as Error).message);
    }
  };

  if (!token || !user) {
    return (
      <>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <LoginPage onAuthenticated={handleAuthenticated} onToast={pushToast} />
      </>
    );
  }

  const navItems: NavItem[] =
    user.globalRole === 'ADMIN'
      ? [
          { id: 'dashboard', label: 'Tổng quan & Quản lý', icon: 'dashboard' },
          { id: 'security', label: 'Giám sát An ninh & NFR', icon: 'security' },
          { id: 'configs', label: 'Cấu hình hệ thống', icon: 'settings' },
        ]
      : user.globalRole === 'INSTRUCTOR'
        ? [
            { id: 'dashboard', label: 'Quản lý Giảng dạy', icon: 'dashboard' },
            { id: 'student-preview', label: 'Xem góc nhìn Sinh viên', icon: 'courses' },
          ]
        : [{ id: 'dashboard', label: 'Lớp học phần của tôi', icon: 'courses' }];

  return (
    <>
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <Layout
        user={user}
        token={token}
        navItems={navItems}
        activeNav={activeNav}
        onSelectNav={(id) => {
          setActiveNav(id);
          setSelectedCourse(null);
        }}
        testMode={testMode}
        onToggleTestMode={() => setTestMode((v) => !v)}
        onToggleMfa={handleToggleMfa}
        maintenanceMode={maintenanceMode}
        mfaRequiredForPrivileged={mfaRequiredForPrivileged}
        onLogout={handleLogout}
      >
        <Suspense fallback={<PageLoadingFallback />}>
          {user.globalRole === 'ADMIN' && (
            <AdminDashboard
              token={token}
              activeSection={
                activeNav === 'security'
                  ? 'security'
                  : activeNav === 'configs'
                    ? 'configs'
                    : 'overview'
              }
              onToast={pushToast}
              onConfigsUpdated={() => void refreshPublicConfig()}
            />
          )}

          {user.globalRole === 'INSTRUCTOR' && activeNav === 'dashboard' && (
            <InstructorDashboard token={token} user={user} onToast={pushToast} />
          )}

          {(user.globalRole === 'STUDENT' ||
            (user.globalRole === 'INSTRUCTOR' && activeNav === 'student-preview')) &&
            (selectedCourse ? (
              <CourseDetailPage
                course={selectedCourse}
                token={token}
                userRole={user.globalRole}
                testMode={testMode}
                onBack={() => setSelectedCourse(null)}
                onToast={pushToast}
              />
            ) : (
              <StudentDashboard
                token={token}
                testMode={testMode}
                onSelectCourse={(c) => setSelectedCourse(c)}
                onToast={pushToast}
              />
            ))}
        </Suspense>
      </Layout>
    </>
  );
}
