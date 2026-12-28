import React, { useEffect, useState } from 'react';
import {
  Bell,
  BookOpen,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { NotificationItem, UserProfile } from '../types';

export interface NavItem {
  id: string;
  label: string;
  icon: 'dashboard' | 'courses' | 'security' | 'settings';
}

export function Layout({
  user,
  token,
  navItems,
  activeNav,
  onSelectNav,
  testMode,
  onToggleTestMode,
  onToggleMfa,
  maintenanceMode = false,
  mfaRequiredForPrivileged = false,
  onLogout,
  children,
}: {
  user: UserProfile;
  token: string;
  navItems: NavItem[];
  activeNav: string;
  onSelectNav: (id: string) => void;
  testMode: boolean;
  onToggleTestMode: () => void;
  onToggleMfa?: (enabled: boolean) => Promise<void> | void;
  maintenanceMode?: boolean;
  mfaRequiredForPrivileged?: boolean;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [togglingMfa, setTogglingMfa] = useState(false);

  useEffect(() => {
    let active = true;
    const loadNotifs = async () => {
      try {
        const res = await apiFetch<NotificationItem[]>('/api/notifications/me', { token });
        if (active) setNotifications(res.data);
      } catch {
        // ignore polling error
      }
    };
    void loadNotifs();
    const timer = window.setInterval(loadNotifs, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [token]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const markRead = async (id: string) => {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH', token });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch {
      // ignore
    }
  };

  const renderIcon = (icon: NavItem['icon']) => {
    if (icon === 'courses') return <BookOpen className="h-4 w-4" />;
    if (icon === 'security') return <ShieldAlert className="h-4 w-4" />;
    if (icon === 'settings') return <Settings className="h-4 w-4" />;
    return <LayoutDashboard className="h-4 w-4" />;
  };

  const roleLabel =
    user.globalRole === 'ADMIN'
      ? 'Quản trị viên'
      : user.globalRole === 'INSTRUCTOR'
        ? 'Giảng viên'
        : 'Sinh viên';

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-[#E2E8F0]">
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-[#E2E8F0] px-4">
        <div className="flex h-8 w-8 items-center justify-center rounded bg-[#1E62B5] text-white">
          <GraduationCap className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-bold tracking-tight text-slate-900">UniLMS</div>
          <div className="truncate text-[11px] text-slate-500">Cổng Đào tạo ICTU</div>
        </div>
      </div>

      <div className="shrink-0 border-b border-[#E2E8F0] p-3">
        <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
          <div className="truncate text-xs font-semibold text-slate-900">{user.fullName}</div>
          <div className="truncate text-[11px] text-slate-500">{user.email}</div>
          <div className="mt-1 inline-block rounded bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-semibold text-[#1E62B5]">
            {roleLabel} · {user.studentOrStaffCode}
          </div>
          {(user.globalRole === 'INSTRUCTOR' || user.globalRole === 'ADMIN') && onToggleMfa && (
            <div className="mt-2 space-y-1">
              <button
                type="button"
                disabled={togglingMfa || (mfaRequiredForPrivileged && user.mfaEnabled)}
                onClick={async () => {
                  if (mfaRequiredForPrivileged) return;
                  setTogglingMfa(true);
                  try {
                    await onToggleMfa(!user.mfaEnabled);
                  } finally {
                    setTogglingMfa(false);
                  }
                }}
                className={`flex w-full items-center justify-between rounded border px-2 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-75 ${
                  user.mfaEnabled || mfaRequiredForPrivileged
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : 'border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  MFA: {mfaRequiredForPrivileged ? 'Bắt buộc' : user.mfaEnabled ? 'Đang bật' : 'Đang tắt'}
                </span>
                {!mfaRequiredForPrivileged && (
                  <span className="text-[10px] underline">
                    {togglingMfa ? '...' : user.mfaEnabled ? 'Tắt' : 'Bật'}
                  </span>
                )}
              </button>
              {mfaRequiredForPrivileged && (
                <div className="text-[10px] text-emerald-700">
                  (Bắt buộc theo cấu hình hệ thống)
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto space-y-1 p-3">
        {navItems.map((item) => {
          const isActive = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectNav(item.id);
                setDrawerOpen(false);
              }}
              className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-[#EFF6FF] text-[#1E62B5] border border-[#1E62B5]/20'
                  : 'text-slate-700 hover:bg-[#F8FAFC] hover:text-slate-900'
              }`}
            >
              {renderIcon(item.icon)}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="shrink-0 border-t border-[#E2E8F0] p-3">
        <label className="flex cursor-pointer items-center justify-between rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-slate-700">
          <span className="flex items-center gap-1.5 font-medium">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#1E62B5]" />
            Chế độ kiểm thử NFR
          </span>
          <input
            type="checkbox"
            checked={testMode}
            onChange={onToggleTestMode}
            className="h-4 w-4 accent-[#1E62B5]"
          />
        </label>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:sticky lg:top-0 lg:block lg:h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="relative z-10 h-full w-64 max-w-[80vw]">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="absolute right-2 top-3 rounded p-1 text-slate-500 hover:bg-slate-100"
              aria-label="Đóng menu"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {maintenanceMode && (
          <div className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900">
            <strong>Chế độ bảo trì đang bật:</strong> Hệ thống tạm dừng thao tác ghi (chỉ Quản trị viên được phép chỉnh sửa).
          </div>
        )}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-[#E2E8F0] bg-white px-4 lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="rounded-md border border-[#E2E8F0] p-1.5 text-slate-600 hover:bg-[#F8FAFC] lg:hidden"
              aria-label="Mở menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="text-sm font-semibold text-slate-800">
              Hệ thống Quản lý Học tập Trực tuyến — Đại học CNTT &amp; TT (ICTU)
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative rounded-md border border-[#E2E8F0] bg-white p-2 text-slate-600 hover:bg-[#F8FAFC]"
                aria-label="Thông báo"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-md border border-[#E2E8F0] bg-white shadow-lg z-30">
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] px-3 py-2">
                    <span className="text-xs font-semibold text-slate-900">
                      Thông báo ({notifications.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-xs text-slate-500 hover:text-slate-700"
                    >
                      Đóng
                    </button>
                  </div>
                  <div className="max-h-80 divide-y divide-[#E2E8F0] overflow-y-auto">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500">
                        Chưa có thông báo mới.
                      </div>
                    ) : (
                      notifications.slice(0, 10).map((n) => (
                        <div
                          key={n.id}
                          onClick={() => markRead(n.id)}
                          className={`cursor-pointer p-3 text-xs hover:bg-[#F8FAFC] ${
                            n.isRead ? 'bg-white' : 'bg-[#EFF6FF]/60'
                          }`}
                        >
                          <div className="font-semibold text-slate-900">{n.title}</div>
                          <div className="mt-0.5 text-slate-600">{n.message}</div>
                          <div className="mt-1 text-[10px] text-slate-400">
                            {new Date(n.createdAt).toLocaleString('vi-VN')}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F8FAFC]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Đăng xuất</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
