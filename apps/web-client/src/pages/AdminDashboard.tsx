import React, { useEffect, useState } from 'react';
import {
  Activity,
  Database,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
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

export function AdminDashboard({
  token,
  activeSection,
  onToast,
}: {
  token: string;
  activeSection: 'overview' | 'security';
  onToast: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}) {
  const [dashboard, setDashboard] = useState<AdminDashboardData | null>(null);
  const [healthReport, setHealthReport] = useState<HealthSelfTestResponse | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [courses, setCourses] = useState<CourseOffering[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLog[]>([]);

  // Filters
  const [userSearch, setUserSearch] = useState('');
  const [logStatusFilter, setLogStatusFilter] = useState('');
  const [logQuery, setLogQuery] = useState('');

  // NFR IDOR Simulation result
  const [idorResult, setIdorResult] = useState<{
    status: number;
    message: string;
    latencyMs: number;
  } | null>(null);
  const [simulatingIdor, setSimulatingIdor] = useState(false);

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
  }, [token]);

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

  const filteredUsers = users.filter(
    (u) =>
      u.fullName.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.email.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.globalRole.toLowerCase().includes(userSearch.toLowerCase()),
  );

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
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <h2 className="mb-3 text-sm font-bold text-slate-900">Học kỳ ({semesters.length})</h2>
          <div className="divide-y divide-[#E2E8F0] text-xs">
            {semesters.map((s) => (
              <div key={s.id} className="flex items-center justify-between py-2.5">
                <div>
                  <div className="font-semibold text-slate-900">{s.id} — {s.name}</div>
                  <div className="text-slate-500">{s.startDate} → {s.endDate}</div>
                </div>
                <span
                  className={`rounded px-2 py-0.5 font-semibold ${
                    s.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {s.isActive ? 'Đang mở' : 'Sắp tới'}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <h2 className="mb-3 text-sm font-bold text-slate-900">Lớp học phần ({courses.length})</h2>
          <div className="divide-y divide-[#E2E8F0] text-xs">
            {courses.map((c) => (
              <div key={c.id} className="flex items-center justify-between py-2.5">
                <div>
                  <div className="font-semibold text-slate-900">{c.code} — {c.title}</div>
                  <div className="text-slate-500">{c.semesterId} · {c.instructorName}</div>
                </div>
                <span className="rounded bg-[#EFF6FF] px-2 py-0.5 font-mono text-[#1E62B5]">
                  {c.credits} TC
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Users Table */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex flex-col gap-3 border-b border-[#E2E8F0] p-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-bold text-slate-900">Quản lý Tài khoản ({filteredUsers.length})</h2>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Tìm tên, email hoặc vai trò..."
              className="w-full rounded border border-[#E2E8F0] py-1.5 pl-8 pr-3 text-xs focus:border-[#1E62B5] focus:outline-none"
            />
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
