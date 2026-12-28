import React, { useEffect, useState } from 'react';
import {
  Activity,
  Database,
  Mail,
  Plus,
  RefreshCw,
  Save,
  Search,
  Server,
  Settings,
  ShieldAlert,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import {
  AdminDashboardData,
  AuthResponse,
  CourseOffering,
  SecurityAuditLog,
  Semester,
  UserProfile,
} from '../types';

interface HealthProbeItem {
  status: 'up' | 'down';
  latencyMs: number;
  details: string;
}

interface HealthSelfTestResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  services: {
    postgres: HealthProbeItem;
    redis: HealthProbeItem;
    rabbitmq: HealthProbeItem;
    s3: HealthProbeItem;
  };
}

interface SystemConfigItem {
  configKey: string;
  configValue: string;
  category: 'AUTH' | 'SUBMISSION' | 'NOTIFICATION' | 'OPERATIONS';
  description: string;
  updatedBy: string | null;
  updatedAt: string;
}

const CONFIG_CATEGORY_META: Record<
  SystemConfigItem['category'],
  { title: string; subtitle: string }
> = {
  AUTH: {
    title: 'Xác thực & Domain',
    subtitle: 'Tên miền email @ictu.edu.vn, Google OAuth 2.0 và chính sách MFA.',
  },
  SUBMISSION: {
    title: 'Nộp bài & Tệp',
    subtitle: 'Giới hạn dung lượng và danh sách định dạng tệp được phép nộp.',
  },
  NOTIFICATION: {
    title: 'Thông báo & Email',
    subtitle: 'Mốc giờ nhắc hạn nộp bài tự động và trạng thái gửi email SMTP.',
  },
  OPERATIONS: {
    title: 'Vận hành',
    subtitle: 'Chế độ bảo trì và các tham số vận hành toàn hệ thống.',
  },
};

const BOOLEAN_CONFIG_KEYS = new Set([
  'google_oauth_enabled',
  'mfa_required_for_privileged',
  'smtp_enabled',
  'maintenance_mode',
]);

export function AdminDashboard({
  token,
  activeSection,
  onToast,
  onConfigsUpdated,
}: {
  token: string;
  activeSection: 'overview' | 'security' | 'configs';
  onToast: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
  onConfigsUpdated?: () => void;
}) {
  const [dashboard, setDashboard] = useState<AdminDashboardData | null>(null);
  const [healthReport, setHealthReport] = useState<HealthSelfTestResponse | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [courses, setCourses] = useState<CourseOffering[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLog[]>([]);

  // Filters
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('');
  const [logStatusFilter, setLogStatusFilter] = useState('');
  const [logQuery, setLogQuery] = useState('');

  // Admin CRUD forms: Semester, Course Offering, RBAC Scope Assignment
  const [showSemesterForm, setShowSemesterForm] = useState(false);
  const [semId, setSemId] = useState('');
  const [semName, setSemName] = useState('');
  const [semStart, setSemStart] = useState('2027-02-01');
  const [semEnd, setSemEnd] = useState('2027-06-15');
  const [semActive, setSemActive] = useState(false);

  const [showCourseForm, setShowCourseForm] = useState(false);
  const [cCode, setCCode] = useState('');
  const [cTitle, setCTitle] = useState('');
  const [cSemesterId, setCSemesterId] = useState('HK1-2026');
  const [cInstructorId, setCInstructorId] = useState('');
  const [cCredits, setCCredits] = useState(3);
  const [cDesc, setCDesc] = useState('');

  const [rbacUserId, setRbacUserId] = useState('');
  const [rbacRole, setRbacRole] = useState<'STUDENT' | 'INSTRUCTOR' | 'ADMIN'>('STUDENT');
  const [rbacCourseId, setRbacCourseId] = useState('');

  // NFR IDOR Simulation result
  const [idorResult, setIdorResult] = useState<{
    status: number;
    message: string;
    latencyMs: number;
  } | null>(null);
  const [simulatingIdor, setSimulatingIdor] = useState(false);

  // System Configs & Test Email states
  const [systemConfigs, setSystemConfigs] = useState<SystemConfigItem[]>([]);
  const [configDrafts, setConfigDrafts] = useState<Record<string, string>>({});
  const [configErrors, setConfigErrors] = useState<Record<string, string>>({});
  const [savingConfigs, setSavingConfigs] = useState(false);
  const [testEmailTarget, setTestEmailTarget] = useState('sv01@ictu.edu.vn');
  const [testEmailError, setTestEmailError] = useState<string | null>(null);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [testEmailResult, setTestEmailResult] = useState<{
    sent: boolean;
    skipped?: boolean;
    messageId?: string;
    reason?: string;
  } | null>(null);

  const loadSystemConfigs = async () => {
    try {
      const res = await apiFetch<SystemConfigItem[]>('/api/admin/configs', { token });
      setSystemConfigs(res.data);
      const drafts: Record<string, string> = {};
      for (const item of res.data) {
        drafts[item.configKey] = item.configValue;
      }
      setConfigDrafts(drafts);
      setConfigErrors({});
    } catch {
      // ignore on overview load
    }
  };

  const loadAll = async () => {
    try {
      const [dashRes, usersRes, semRes, courseRes, healthRes] = await Promise.all([
        apiFetch<AdminDashboardData>('/api/admin/dashboard', { token }),
        apiFetch<UserProfile[]>('/api/v1/iam/users', { token }),
        apiFetch<Semester[]>('/api/courses/semesters', { token }),
        apiFetch<CourseOffering[]>('/api/courses', { token }),
        apiFetch<HealthSelfTestResponse>('/api/health'),
      ]);
      setDashboard(dashRes.data);
      setUsers(usersRes.data);
      setSemesters(semRes.data);
      setCourses(courseRes.data);
      setHealthReport(healthRes.data);
    } catch (err) {
      onToast('error', 'Không tải được dữ liệu quản trị', (err as Error).message);
    }
  };

  const loadAuditLogs = async (status = logStatusFilter, q = logQuery) => {
    try {
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (q.trim()) params.set('q', q.trim());
      params.set('limit', '50');
      const res = await apiFetch<{ total: number; items: SecurityAuditLog[] }>(
        `/api/admin/audit-logs?${params.toString()}`,
        { token },
      );
      setAuditLogs(res.data.items);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadAll();
    void loadAuditLogs();
    void loadSystemConfigs();
  }, [token]);

  const validateSingleConfig = (key: string, value: string): string | null => {
    const trimmed = value.trim();
    if (!trimmed) return 'Giá trị không được để trống.';
    if (BOOLEAN_CONFIG_KEYS.has(key) && trimmed !== 'true' && trimmed !== 'false') {
      return "Chỉ chấp nhận 'true' hoặc 'false'.";
    }
    if (key === 'max_upload_size_mb') {
      const n = Number(trimmed);
      if (!Number.isInteger(n) || n < 1 || n > 100) {
        return 'Phải là số nguyên từ 1 đến 100 (MB).';
      }
    }
    if (key === 'reminder_hours_before') {
      const parts = trimmed.split(',').map((s) => Number(s.trim()));
      if (parts.length === 0 || parts.some((n) => !Number.isFinite(n) || n <= 0 || n > 168)) {
        return 'Nhập các số dương (1–168) cách nhau dấu phẩy, VD: 24,2.';
      }
    }
    if (key === 'allowed_file_extensions') {
      const exts = trimmed.split(',').map((s) => s.trim());
      if (exts.some((e) => !e.startsWith('.') || e.length < 2)) {
        return 'Định dạng hợp lệ bắt đầu bằng dấu chấm, VD: .pdf,.docx,.zip.';
      }
    }
    return null;
  };

  const handleSaveSystemConfigs = async () => {
    const nextErrors: Record<string, string> = {};
    const payloadItems: Array<{ configKey: string; configValue: string }> = [];

    for (const cfg of systemConfigs) {
      const val = configDrafts[cfg.configKey] ?? cfg.configValue;
      const err = validateSingleConfig(cfg.configKey, val);
      if (err) {
        nextErrors[cfg.configKey] = err;
      } else {
        payloadItems.push({ configKey: cfg.configKey, configValue: val.trim() });
      }
    }

    setConfigErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      onToast('error', 'Dữ liệu cấu hình chưa hợp lệ', 'Vui lòng kiểm tra các ô đang báo lỗi.');
      return;
    }

    setSavingConfigs(true);
    try {
      const res = await apiFetch<{ updatedCount: number; items: SystemConfigItem[] }>(
        '/api/admin/configs',
        {
          method: 'PUT',
          token,
          body: { items: payloadItems },
        },
      );
      setSystemConfigs(res.data.items);
      const nextDrafts: Record<string, string> = {};
      for (const item of res.data.items) {
        nextDrafts[item.configKey] = item.configValue;
      }
      setConfigDrafts(nextDrafts);
      onToast(
        'success',
        'Đã lưu cấu hình hệ thống',
        res.data.updatedCount > 0
          ? `Cập nhật ${res.data.updatedCount} mục và đã ghi SecurityAuditLogs.`
          : 'Không có mục nào thay đổi.',
      );
      await loadAuditLogs();
      onConfigsUpdated?.();
    } catch (err) {
      onToast('error', 'Lưu cấu hình thất bại', (err as Error).message);
    } finally {
      setSavingConfigs(false);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = testEmailTarget.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
      setTestEmailError('Vui lòng nhập địa chỉ email hợp lệ.');
      return;
    }
    setTestEmailError(null);
    setSendingTestEmail(true);
    setTestEmailResult(null);
    try {
      const res = await apiFetch<{
        sent: boolean;
        skipped?: boolean;
        messageId?: string;
        reason?: string;
      }>('/api/admin/configs/test-email', {
        method: 'POST',
        token,
        body: { toEmail: target },
      });
      setTestEmailResult(res.data);
      if (res.data.sent) {
        onToast('success', 'Đã gửi email thử nghiệm', `Kiểm tra hộp thư đến tại ${target} (hoặc Mailpit :8025).`);
      } else {
        onToast('info', 'Email fallback an toàn', res.data.reason ?? 'Đã bỏ qua gửi SMTP.');
      }
      await loadAuditLogs();
      onConfigsUpdated?.();
    } catch (err) {
      onToast('error', 'Gửi email thử nghiệm thất bại', (err as Error).message);
    } finally {
      setSendingTestEmail(false);
    }
  };

  // Real IDOR Simulation: obtain Student JWT -> call PUT /api/grades/sub-demo-001 -> expect 403 + AuditLog < 500ms
  const handleSimulateIdorAttack = async () => {
    setSimulatingIdor(true);
    setIdorResult(null);
    try {
      const ssoRes = await apiFetch<AuthResponse>('/api/v1/iam/auth/sso-mock', {
        method: 'POST',
        body: { email: 'sv01@ictu.edu.vn' },
      });
      const studentJwt = ssoRes.data.accessToken;
      if (!studentJwt) throw new Error('Không lấy được JWT của tài khoản Sinh viên mẫu.');

      const t0 = performance.now();
      try {
        await apiFetch('/api/grades/sub-demo-001', {
          method: 'PUT',
          token: studentJwt,
          body: { rawScore: 10, feedback: 'IDOR Tampering Attempt' },
        });
      } catch (err) {
        const latencyMs = Math.round(performance.now() - t0);
        if (err instanceof ApiError) {
          setIdorResult({
            status: err.status,
            message: err.message,
            latencyMs,
          });
          onToast(
            'info',
            `Chặn IDOR thành công (HTTP ${err.status})`,
            `Ghi nhận SecurityAuditLog trong ${latencyMs}ms.`,
          );
        } else {
          throw err;
        }
      }

      // Immediately reload audit logs to show the new 403 row
      await loadAuditLogs(logStatusFilter, logQuery);
    } catch (err) {
      onToast('error', 'Lỗi giả lập IDOR', (err as Error).message);
    } finally {
      setSimulatingIdor(false);
    }
  };

  const handleCreateSemester = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!semId.trim() || !semName.trim()) {
      onToast('error', 'Thiếu thông tin', 'Vui lòng nhập Mã học kỳ và Tên học kỳ.');
      return;
    }
    try {
      await apiFetch('/api/courses/semesters', {
        method: 'POST',
        token,
        body: {
          id: semId.trim(),
          name: semName.trim(),
          startDate: semStart,
          endDate: semEnd,
          isActive: semActive,
        },
      });
      setSemId('');
      setSemName('');
      setShowSemesterForm(false);
      onToast('success', 'Đã lưu học kỳ mới');
      await loadAll();
    } catch (err) {
      onToast('error', 'Tạo học kỳ thất bại', (err as Error).message);
    }
  };

  const handleDeleteSemester = async (id: string, name: string) => {
    if (!window.confirm(`Xác nhận xóa học kỳ "${id} — ${name}"?`)) return;
    try {
      await apiFetch(`/api/courses/semesters/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        token,
      });
      onToast('success', 'Đã xóa học kỳ', id);
      await loadAll();
    } catch (err) {
      onToast('error', 'Xóa học kỳ thất bại', (err as Error).message);
    }
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cCode.trim() || !cTitle.trim()) {
      onToast('error', 'Thiếu thông tin', 'Vui lòng nhập Mã học phần và Tên môn học.');
      return;
    }
    const instructors = users.filter((u) => u.globalRole === 'INSTRUCTOR');
    const chosenInstructor =
      instructors.find((u) => u.id === cInstructorId) ?? instructors[0];
    if (!chosenInstructor) {
      onToast('error', 'Chưa có Giảng viên', 'Không tìm thấy tài khoản Giảng viên để phân công.');
      return;
    }
    try {
      await apiFetch('/api/courses', {
        method: 'POST',
        token,
        body: {
          code: cCode.trim().toUpperCase(),
          title: cTitle.trim(),
          semesterId: cSemesterId || semesters[0]?.id || 'HK1-2026',
          instructorId: chosenInstructor.id,
          instructorName: chosenInstructor.fullName,
          credits: Number(cCredits) || 3,
          description: cDesc.trim() || `Lớp học phần ${cTitle.trim()}`,
        },
      });
      setCCode('');
      setCTitle('');
      setCDesc('');
      setShowCourseForm(false);
      onToast('success', 'Đã tạo lớp học phần mới');
      await loadAll();
    } catch (err) {
      onToast('error', 'Tạo lớp học phần thất bại', (err as Error).message);
    }
  };

  const handleDeleteCourse = async (id: string, title: string) => {
    if (!window.confirm(`Xác nhận xóa lớp học phần "${id} — ${title}"?`)) return;
    try {
      await apiFetch(`/api/courses/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        token,
      });
      onToast('success', 'Đã xóa lớp học phần', id);
      await loadAll();
    } catch (err) {
      onToast('error', 'Xóa lớp học phần thất bại', (err as Error).message);
    }
  };

  const handleAssignRbac = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetUserId = rbacUserId || users[0]?.id;
    const targetCourse = courses.find((c) => c.id === rbacCourseId) ?? courses[0];
    if (!targetUserId || !targetCourse) {
      onToast('error', 'Thiếu thông tin', 'Vui lòng chọn Tài khoản và Lớp học phần.');
      return;
    }
    try {
      await apiFetch('/api/v1/iam/rbac/assign', {
        method: 'POST',
        token,
        body: {
          userId: targetUserId,
          role: rbacRole,
          semesterId: targetCourse.semesterId,
          courseOfferingId: targetCourse.id,
        },
      });
      const u = users.find((x) => x.id === targetUserId);
      onToast(
        'success',
        'Đã gán quyền RBAC theo lớp',
        `${u?.fullName ?? targetUserId} -> ${rbacRole} tại ${targetCourse.id}`,
      );
      await loadAll();
    } catch (err) {
      onToast('error', 'Gán quyền RBAC thất bại', (err as Error).message);
    }
  };

  const instructorUsers = users.filter((u) => u.globalRole === 'INSTRUCTOR');

  const filteredUsers = users.filter((u) => {
    const matchesRole = !userRoleFilter || u.globalRole === userRoleFilter;
    const q = userSearch.toLowerCase();
    const matchesQuery =
      u.fullName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.studentOrStaffCode.toLowerCase().includes(q) ||
      u.globalRole.toLowerCase().includes(q);
    return matchesRole && matchesQuery;
  });

  if (activeSection === 'configs') {
    const categories: SystemConfigItem['category'][] = [
      'AUTH',
      'SUBMISSION',
      'NOTIFICATION',
      'OPERATIONS',
    ];

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
              <Settings className="h-5 w-5 text-[#1E62B5]" />
              Cấu hình hệ thống
            </h1>
            <p className="text-sm text-slate-600">
              Quản trị tham số vận hành (<code className="font-mono">iam_schema.system_configs</code>) — mọi thay đổi đều ghi nhận vào SecurityAuditLogs.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadSystemConfigs()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Tải lại
            </button>
            <button
              type="button"
              disabled={savingConfigs}
              onClick={() => void handleSaveSystemConfigs()}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#1E62B5] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#174E93] disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              {savingConfigs ? 'Đang lưu...' : 'Lưu cấu hình'}
            </button>
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          {categories.map((cat) => {
            const items = systemConfigs.filter((c) => c.category === cat);
            const meta = CONFIG_CATEGORY_META[cat];
            return (
              <div
                key={cat}
                className="rounded-lg border border-[#E2E8F0] bg-white shadow-sm"
              >
                <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
                  <h2 className="text-sm font-bold text-slate-900">{meta.title}</h2>
                  <p className="text-xs text-slate-500">{meta.subtitle}</p>
                </div>
                <div className="divide-y divide-[#E2E8F0] p-4 space-y-3">
                  {items.map((cfg) => {
                    const currentVal = configDrafts[cfg.configKey] ?? cfg.configValue;
                    const err = configErrors[cfg.configKey];
                    const isBool = BOOLEAN_CONFIG_KEYS.has(cfg.configKey);

                    return (
                      <div key={cfg.configKey} className="pt-3 first:pt-0">
                        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                          <label className="font-mono text-xs font-semibold text-slate-800">
                            {cfg.configKey}
                          </label>
                          {cfg.updatedBy && (
                            <span className="text-[11px] text-slate-400">
                              Cập nhật bởi {cfg.updatedBy}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">{cfg.description}</p>

                        {isBool ? (
                          <div className="mt-2 inline-flex rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-0.5">
                            {(['true', 'false'] as const).map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => {
                                  setConfigDrafts((prev) => ({
                                    ...prev,
                                    [cfg.configKey]: opt,
                                  }));
                                  setConfigErrors((prev) => {
                                    const copy = { ...prev };
                                    delete copy[cfg.configKey];
                                    return copy;
                                  });
                                }}
                                className={`rounded px-3 py-1 text-xs font-semibold transition-colors ${
                                  currentVal === opt
                                    ? 'bg-[#1E62B5] text-white'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                {opt === 'true' ? 'Bật (true)' : 'Tắt (false)'}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <input
                            type="text"
                            value={currentVal}
                            onChange={(e) => {
                              const next = e.target.value;
                              setConfigDrafts((prev) => ({
                                ...prev,
                                [cfg.configKey]: next,
                              }));
                              const validationMsg = validateSingleConfig(cfg.configKey, next);
                              setConfigErrors((prev) => {
                                const copy = { ...prev };
                                if (validationMsg) copy[cfg.configKey] = validationMsg;
                                else delete copy[cfg.configKey];
                                return copy;
                              });
                            }}
                            className={`mt-1.5 w-full rounded-md border px-3 py-1.5 text-xs focus:outline-none ${
                              err
                                ? 'border-red-500 focus:border-red-600'
                                : 'border-[#E2E8F0] focus:border-[#1E62B5]'
                            }`}
                          />
                        )}
                        {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Test Email Adapter (SMTP / Mailpit) */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4 shadow-sm">
          <div className="flex items-start gap-2.5">
            <Mail className="mt-0.5 h-5 w-5 text-[#1E62B5]" />
            <div className="flex-1">
              <h2 className="text-sm font-bold text-slate-900">
                Gửi email thử nghiệm (SMTP / Mailpit Adapter)
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Kiểm tra kết nối <code className="font-mono">IEmailAdapter</code> tới Mailpit cục bộ (<code className="font-mono">http://localhost:8025</code>) hoặc máy chủ SMTP Cloud. Nếu chưa cấu hình <code className="font-mono">SMTP_HOST</code>, hệ thống tự fallback an toàn không làm gián đoạn request.
              </p>

              <form
                onSubmit={handleSendTestEmail}
                className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start"
              >
                <div className="flex-1">
                  <input
                    type="email"
                    value={testEmailTarget}
                    onChange={(e) => setTestEmailTarget(e.target.value)}
                    placeholder="sv01@ictu.edu.vn"
                    className={`w-full rounded-md border px-3 py-2 text-xs focus:outline-none ${
                      testEmailError
                        ? 'border-red-500 focus:border-red-600'
                        : 'border-[#E2E8F0] focus:border-[#1E62B5]'
                    }`}
                  />
                  {testEmailError && (
                    <p className="mt-1 text-xs text-red-600">{testEmailError}</p>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={sendingTestEmail}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#1E62B5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174E93] disabled:opacity-60"
                >
                  <Mail className="h-3.5 w-3.5" />
                  {sendingTestEmail ? 'Đang gửi...' : 'Gửi email thử nghiệm'}
                </button>
              </form>

              {testEmailResult && (
                <div
                  className={`mt-3 rounded-md border px-3 py-2 text-xs ${
                    testEmailResult.sent
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  {testEmailResult.sent ? (
                    <>
                      <strong>Gửi thành công!</strong> Message-ID:{' '}
                      <code className="font-mono">{testEmailResult.messageId}</code>
                    </>
                  ) : (
                    <>
                      <strong>Fallback an toàn:</strong> {testEmailResult.reason}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (activeSection === 'security') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Giám sát An ninh &amp; Kiểm chứng NFR (NFR Demo Console)
            </h1>
            <p className="text-sm text-slate-600">
              Kiểm chứng trực tiếp chống IDOR (QAS-5), nhật ký bất biến SecurityAuditLogs và sức khỏe hạ tầng.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/metrics"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#1E62B5]/30 bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white"
            >
              Prometheus Metrics (/api/metrics)
            </a>
            <a
              href={(import.meta.env.VITE_PROMETHEUS_URL as string | undefined) || 'http://localhost:9090'}
              target="_blank"
              rel="noreferrer"
              title="Mở Prometheus UI cục bộ (Docker :9090)"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC]"
            >
              Prometheus (:9090)
            </a>
            <a
              href={(import.meta.env.VITE_GRAFANA_URL as string | undefined) || 'http://localhost:3001'}
              target="_blank"
              rel="noreferrer"
              title="Mở Grafana Dashboard cục bộ (Docker :3001 — admin/admin)"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC]"
            >
              Grafana (:3001)
            </a>
            <a
              href="/api/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC]"
            >
              Swagger OpenAPI (/api/docs)
            </a>
            <button
              type="button"
              onClick={() => {
                void loadAll();
                void loadAuditLogs();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC]"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Làm mới
            </button>
          </div>
        </div>

        {/* NFR Tools Grid */}
        <div className="grid gap-5 lg:grid-cols-2">
          {/* (a) IDOR Attack Simulation */}
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ShieldAlert className="h-4 w-4 text-red-600" />
              (a) Kiểm chứng Bảo vệ Chống IDOR sửa điểm (QAS-5)
            </div>
            <p className="text-xs text-slate-600">
              Thực hiện gọi thật <code className="rounded bg-slate-100 px-1">PUT /api/grades/sub-demo-001</code>{' '}
              bằng JWT của tài khoản Sinh viên (<code className="rounded bg-slate-100 px-1">sv01@ictu.edu.vn</code>).
              Hệ thống phải trả <code className="font-semibold text-red-700">403 Forbidden</code> và ghi ngay vào{' '}
              <code>SecurityAuditLogs</code> (&lt; 500ms).
            </p>
            <button
              type="button"
              disabled={simulatingIdor}
              onClick={handleSimulateIdorAttack}
              className="rounded-md bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              {simulatingIdor
                ? 'Đang gửi yêu cầu giả lập...'
                : 'Giả lập tấn công IDOR sửa điểm bằng tài khoản SV'}
            </button>

            {idorResult && (
              <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs space-y-1">
                <div className="flex items-center justify-between font-bold text-red-800">
                  <span>Phản hồi máy chủ: HTTP {idorResult.status} Forbidden</span>
                  <span className="font-mono">{idorResult.latencyMs} ms</span>
                </div>
                <div className="text-red-700">{idorResult.message}</div>
              </div>
            )}
          </div>

          {/* (b) Infrastructure Health Self-Test (/api/health) */}
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Server className="h-4 w-4 text-[#1E62B5]" />
                (b) Self-Test Hạ tầng (<code className="text-xs font-mono">GET /api/health</code>)
              </div>
              {healthReport && (
                <span
                  className={`rounded px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
                    healthReport.status === 'ok'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {healthReport.status}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              {[
                { key: 'postgres', label: 'PostgreSQL 16 (6 Schemas)' },
                { key: 'redis', label: 'Redis 7 (Cache & Write-Behind)' },
                { key: 'rabbitmq', label: 'RabbitMQ 3.13 (Event Bus)' },
                { key: 's3', label: 'SeaweedFS S3 (:9000)' },
              ].map((svc) => {
                const probe = healthReport?.services?.[svc.key as keyof HealthSelfTestResponse['services']];
                const isUp = probe?.status === 'up';
                return (
                  <div key={svc.key} className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                    <div className="font-semibold text-slate-800">{svc.label}</div>
                    <div className="mt-1 flex items-center justify-between font-mono">
                      <span className={`font-bold ${isUp ? 'text-emerald-700' : 'text-red-700'}`}>
                        {probe ? (isUp ? 'UP' : 'DOWN') : 'CHECKING...'}
                      </span>
                      {probe && (
                        <span className="text-[11px] text-slate-600">{probe.latencyMs} ms</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* SecurityAuditLogs Table */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white">
          <div className="flex flex-col gap-3 border-b border-[#E2E8F0] p-4 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              Nhật ký Bảo mật Bất biến (SecurityAuditLogs — {auditLogs.length} bản ghi)
            </h2>
            <div className="flex flex-wrap gap-2">
              <select
                value={logStatusFilter}
                onChange={(e) => {
                  setLogStatusFilter(e.target.value);
                  void loadAuditLogs(e.target.value, logQuery);
                }}
                className="rounded border border-[#E2E8F0] px-2.5 py-1 text-xs"
              >
                <option value="">Tất cả HTTP Status</option>
                <option value="403">403 Forbidden (IDOR/RBAC)</option>
                <option value="200">200 OK</option>
                <option value="201">201 Created</option>
              </select>
              <input
                type="text"
                value={logQuery}
                onChange={(e) => {
                  setLogQuery(e.target.value);
                  void loadAuditLogs(logStatusFilter, e.target.value);
                }}
                placeholder="Tìm theo endpoint / IP / hành vi..."
                className="rounded border border-[#E2E8F0] px-2.5 py-1 text-xs focus:border-[#1E62B5] focus:outline-none"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Thời gian</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Method &amp; Endpoint</th>
                  <th className="px-4 py-2.5">IP</th>
                  <th className="px-4 py-2.5">UserId</th>
                  <th className="px-4 py-2.5">Chi tiết Payload</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {auditLogs.map((log) => (
                  <tr key={log.id} className={log.status === 403 ? 'bg-red-50/50' : 'hover:bg-[#F8FAFC]'}>
                    <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] text-slate-600">
                      {new Date(log.timestamp).toLocaleTimeString('vi-VN')}
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono font-bold ${
                          log.status >= 400
                            ? 'bg-red-100 text-red-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="px-4 py-2 font-mono text-slate-800">
                      {log.method} {log.endpoint}
                    </td>
                    <td className="px-4 py-2 font-mono text-slate-600">{log.ip}</td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-600">
                      {log.userId ? log.userId.slice(0, 12) : 'anonymous'}
                    </td>
                    <td className="max-w-xs truncate px-4 py-2 font-mono text-[11px] text-slate-500">
                      {log.payload ? JSON.stringify(log.payload) : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Bảng điều khiển Quản trị Hệ thống</h1>
        <p className="text-sm text-slate-600">
          Thống kê tổng quan đào tạo, quản lý học kỳ, lớp học phần và tài khoản người dùng.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Tổng người dùng</span>
            <Users className="h-4 w-4 text-[#1E62B5]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {dashboard?.users.total ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {dashboard?.users.students ?? 0} SV · {dashboard?.users.instructors ?? 0} GV
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Lớp học phần</span>
            <Database className="h-4 w-4 text-[#1E62B5]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {dashboard?.academics.courseOfferings ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {dashboard?.academics.semesters ?? 0} học kỳ đang quản lý
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Tỷ lệ bài nộp Verified</span>
            <Activity className="h-4 w-4 text-[#1E62B5]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[#1E62B5]">
            {dashboard?.academics.submissionVerificationRatePercent ?? 0}%
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {dashboard?.academics.verifiedSubmissions ?? 0}/{dashboard?.academics.submissions ?? 0} bài nộp
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Trạng thái Cache/Queue</span>
            <Server className="h-4 w-4 text-[#1E62B5]" />
          </div>
          <div className="mt-2 text-sm font-bold text-emerald-700">
            {dashboard?.infrastructure.redisCache.connected ? 'Redis 7 Online' : 'Fallback'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            EventBus: {dashboard?.infrastructure.eventBusDriver ?? 'memory'}
          </div>
        </div>
      </div>

      {/* Semesters & Course Offerings */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Học kỳ ({semesters.length})</h2>
            <button
              type="button"
              onClick={() => setShowSemesterForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-[#1E62B5] bg-[#EFF6FF] px-2.5 py-1 text-xs font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" /> {showSemesterForm ? 'Đóng' : 'Thêm học kỳ'}
            </button>
          </div>

          {showSemesterForm && (
            <form
              onSubmit={handleCreateSemester}
              className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 text-xs"
            >
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={semId}
                  onChange={(e) => setSemId(e.target.value)}
                  placeholder="Mã HK (VD: HK1-2027)"
                  className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 focus:border-[#1E62B5] focus:outline-none"
                />
                <input
                  type="text"
                  value={semName}
                  onChange={(e) => setSemName(e.target.value)}
                  placeholder="Tên học kỳ..."
                  className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 focus:border-[#1E62B5] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={semStart}
                  onChange={(e) => setSemStart(e.target.value)}
                  className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5"
                />
                <input
                  type="date"
                  value={semEnd}
                  onChange={(e) => setSemEnd(e.target.value)}
                  className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5"
                />
              </div>
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={semActive}
                    onChange={(e) => setSemActive(e.target.checked)}
                    className="accent-[#1E62B5]"
                  />
                  Đang mở học kỳ
                </label>
                <button
                  type="submit"
                  className="rounded bg-[#1E62B5] px-3 py-1 font-semibold text-white hover:bg-[#174E93]"
                >
                  Lưu học kỳ
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-[#E2E8F0] text-xs">
            {semesters.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 py-2.5">
                <div>
                  <div className="font-semibold text-slate-900">{s.id} — {s.name}</div>
                  <div className="text-slate-500">{s.startDate} → {s.endDate}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-2 py-0.5 font-semibold ${
                      s.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {s.isActive ? 'Đang mở' : 'Sắp tới'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteSemester(s.id, s.name)}
                    className="rounded border border-red-200 bg-white p-1 text-red-600 hover:bg-red-50"
                    title="Xóa học kỳ"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Lớp học phần ({courses.length})</h2>
            <button
              type="button"
              onClick={() => setShowCourseForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-[#1E62B5] bg-[#EFF6FF] px-2.5 py-1 text-xs font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" /> {showCourseForm ? 'Đóng' : 'Thêm lớp'}
            </button>
          </div>

          {showCourseForm && (
            <form
              onSubmit={handleCreateCourse}
              className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 text-xs"
            >
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={cCode}
                  onChange={(e) => setCCode(e.target.value)}
                  placeholder="Mã HP (VD: SE405)"
                  className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 focus:border-[#1E62B5] focus:outline-none"
                />
                <input
                  type="text"
                  value={cTitle}
                  onChange={(e) => setCTitle(e.target.value)}
                  placeholder="Tên môn học..."
                  className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 focus:border-[#1E62B5] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={cSemesterId}
                  onChange={(e) => setCSemesterId(e.target.value)}
                  className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5"
                >
                  {semesters.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id}
                    </option>
                  ))}
                </select>
                <select
                  value={cInstructorId || instructorUsers[0]?.id || ''}
                  onChange={(e) => setCInstructorId(e.target.value)}
                  className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5"
                >
                  {instructorUsers.map((ins) => (
                    <option key={ins.id} value={ins.id}>
                      {ins.fullName}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={cCredits}
                  onChange={(e) => setCCredits(Number(e.target.value))}
                  placeholder="Số TC"
                  className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={cDesc}
                  onChange={(e) => setCDesc(e.target.value)}
                  placeholder="Mô tả ngắn học phần..."
                  className="flex-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 focus:border-[#1E62B5] focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded bg-[#1E62B5] px-3 py-1 font-semibold text-white hover:bg-[#174E93]"
                >
                  Lưu lớp
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-[#E2E8F0] text-xs">
            {courses.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-2 py-2.5">
                <div>
                  <div className="font-semibold text-slate-900">{c.code} — {c.title}</div>
                  <div className="text-slate-500">{c.semesterId} · {c.instructorName}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-[#EFF6FF] px-2 py-0.5 font-mono text-[#1E62B5]">
                    {c.credits} TC
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteCourse(c.id, c.title)}
                    className="rounded border border-red-200 bg-white p-1 text-red-600 hover:bg-red-50"
                    title="Xóa lớp học phần"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* RBAC Scope Assignment Box */}
      <form
        onSubmit={handleAssignRbac}
        className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-3"
      >
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <UserCheck className="h-4 w-4 text-[#1E62B5]" />
          Gán quyền RBAC theo Lớp học phần (FR-02)
        </div>
        <div className="grid gap-2.5 sm:grid-cols-4">
          <select
            value={rbacUserId || users[0]?.id || ''}
            onChange={(e) => setRbacUserId(e.target.value)}
            className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName} ({u.studentOrStaffCode})
              </option>
            ))}
          </select>
          <select
            value={rbacRole}
            onChange={(e) => setRbacRole(e.target.value as typeof rbacRole)}
            className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="STUDENT">Vai trò: STUDENT</option>
            <option value="INSTRUCTOR">Vai trò: INSTRUCTOR</option>
            <option value="ADMIN">Vai trò: ADMIN</option>
          </select>
          <select
            value={rbacCourseId || courses[0]?.id || ''}
            onChange={(e) => setRbacCourseId(e.target.value)}
            className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.semesterId}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="rounded-md bg-[#1E62B5] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#174E93]"
          >
            Gán quyền vào lớp
          </button>
        </div>
      </form>

      {/* Users Table */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex flex-col gap-3 border-b border-[#E2E8F0] p-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-bold text-slate-900">Quản lý Tài khoản ({filteredUsers.length})</h2>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              value={userRoleFilter}
              onChange={(e) => setUserRoleFilter(e.target.value)}
              className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs focus:border-[#1E62B5] focus:outline-none"
            >
              <option value="">Tất cả vai trò</option>
              <option value="ADMIN">ADMIN</option>
              <option value="INSTRUCTOR">INSTRUCTOR</option>
              <option value="STUDENT">STUDENT</option>
            </select>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Tìm tên, mã SV/CB, email..."
                className="w-full rounded border border-[#E2E8F0] py-1.5 pl-8 pr-3 text-xs focus:border-[#1E62B5] focus:outline-none"
              />
            </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Mã SV/CB</th>
                <th className="px-4 py-2.5">Họ và tên</th>
                <th className="px-4 py-2.5">Email</th>
                <th className="px-4 py-2.5">Vai trò</th>
                <th className="px-4 py-2.5">MFA (OTP)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {filteredUsers.map((u) => (
                <tr key={u.id} className="hover:bg-[#F8FAFC]">
                  <td className="px-4 py-2 font-mono">{u.studentOrStaffCode}</td>
                  <td className="px-4 py-2 font-medium text-slate-900">{u.fullName}</td>
                  <td className="px-4 py-2 text-slate-600">{u.email}</td>
                  <td className="px-4 py-2">
                    <span className="rounded bg-[#EFF6FF] px-2 py-0.5 font-semibold text-[#1E62B5]">
                      {u.globalRole}
                    </span>
                  </td>
                  <td className="px-4 py-2">{u.mfaEnabled ? 'Đang bật' : 'Tắt'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
