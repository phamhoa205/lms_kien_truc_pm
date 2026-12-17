import React, { useEffect, useState } from 'react';
import { BookOpen, CalendarClock, ChevronRight, PlayCircle, Search } from 'lucide-react';
import { apiFetch, apiFetchWithRetry } from '../lib/api';
import { Assignment, CourseOffering, CourseProgress, Semester } from '../types';

export function StudentDashboard({
  token,
  testMode,
  onSelectCourse,
  onToast,
}: {
  token: string;
  testMode: boolean;
  onSelectCourse: (course: CourseOffering) => void;
  onToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}) {
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [selectedSemester, setSelectedSemester] = useState<string>('');
  const [search, setSearch] = useState('');
  const [courses, setCourses] = useState<CourseOffering[]>([]);
  const [cacheHeader, setCacheHeader] = useState<'HIT' | 'MISS' | null>(null);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [featuredProgress, setFeaturedProgress] = useState<CourseProgress | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const [semRes, assignRes, progRes] = await Promise.all([
          apiFetch<Semester[]>('/api/courses/semesters', { token }),
          apiFetch<Assignment[]>('/api/assignments', { token }),
          apiFetch<CourseProgress>('/api/courses/SE301-HK1-2026/progress', { token }).catch(() => null),
        ]);
        setSemesters(semRes.data);
        setAssignments(assignRes.data);
        if (progRes) setFeaturedProgress(progRes.data);
      } catch {
        // handled quietly
      }
    })();
  }, [token]);

  useEffect(() => {
    let active = true;
    const loadCourses = async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (selectedSemester) params.set('semesterId', selectedSemester);
        if (search.trim()) params.set('q', search.trim());
        const qs = params.toString() ? `?${params.toString()}` : '';
        const res = await apiFetchWithRetry<CourseOffering[]>(`/api/courses${qs}`, {
          token,
          onRetry: (attempt, max) => {
            onToast?.('info', `Đang thử kết nối lại (lần ${attempt}/${max})...`, 'Tải danh sách lớp học phần');
          },
        });
        if (active) {
          setCourses(res.data);
          setCacheHeader(res.xCache);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadCourses();
    return () => {
      active = false;
    };
  }, [token, selectedSemester, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Bảng điều khiển Sinh viên</h1>
          <p className="text-sm text-slate-600">
            Danh sách lớp học phần, tiến độ học tập và lịch hạn nộp bài tập sắp tới.
          </p>
        </div>
        {testMode && cacheHeader && (
          <span
            className={`inline-flex items-center rounded border px-2.5 py-1 font-mono text-xs font-semibold ${
              cacheHeader === 'HIT'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                : 'border-amber-300 bg-amber-50 text-amber-700'
            }`}
          >
            Redis Cache: {cacheHeader}
          </span>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#E2E8F0] bg-white p-4 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên môn học, mã học phần hoặc giảng viên..."
            className="w-full rounded-md border border-[#E2E8F0] py-2 pl-9 pr-3 text-sm focus:border-[#1E62B5] focus:outline-none"
          />
        </div>
        <select
          value={selectedSemester}
          onChange={(e) => setSelectedSemester(e.target.value)}
          className="rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none sm:w-56"
        >
          <option value="">Tất cả học kỳ</option>
          {semesters.map((s) => (
            <option key={s.id} value={s.id}>
              {s.id} — {s.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Course Offerings */}
        <div className="space-y-3 lg:col-span-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600">
            Lớp học phần của tôi ({courses.length})
          </h2>
          {loading ? (
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-8 text-center text-sm text-slate-500">
              Đang tải danh sách lớp học phần...
            </div>
          ) : courses.length === 0 ? (
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-8 text-center text-sm text-slate-500">
              Không tìm thấy lớp học phần phù hợp.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {courses.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectCourse(c)}
                  className="group flex flex-col justify-between rounded-lg border border-[#E2E8F0] bg-white p-4 text-left transition-colors hover:border-[#1E62B5] hover:bg-[#EFF6FF]/40"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="rounded bg-[#EFF6FF] px-2 py-0.5 font-mono text-xs font-semibold text-[#1E62B5]">
                        {c.code} · {c.semesterId}
                      </span>
                      <span className="text-xs text-slate-500">{c.credits} tín chỉ</span>
                    </div>
                    <h3 className="mt-2 font-semibold text-slate-900 group-hover:text-[#1E62B5]">
                      {c.title}
                    </h3>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-600">{c.description}</p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[#E2E8F0] pt-3 text-xs text-slate-600">
                    <span className="flex items-center gap-1.5">
                      <BookOpen className="h-3.5 w-3.5 text-[#1E62B5]" />
                      {c.instructorName}
                    </span>
                    <span className="inline-flex items-center font-semibold text-[#1E62B5]">
                      Vào lớp <ChevronRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Continue Learning + Upcoming Deadlines */}
        <div className="space-y-4">
          {/* Maintain User Model: Continue Unfinished Lesson Widget */}
          {courses.length > 0 && (
            <div className="rounded-lg border border-[#1E62B5]/30 bg-[#EFF6FF] p-4 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#1E62B5]">
                <PlayCircle className="h-4 w-4" />
                Tiếp tục bài học đang dở
              </div>
              <div className="text-sm font-semibold text-slate-900">
                {courses[0].code} — {courses[0].title}
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>Tiến độ hiện tại</span>
                  <span className="font-semibold text-[#1E62B5]">
                    {featuredProgress?.completionPercent ?? 0}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white">
                  <div
                    className="h-full bg-[#1E62B5]"
                    style={{ width: `${featuredProgress?.completionPercent ?? 0}%` }}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectCourse(courses[0])}
                className="w-full rounded-md bg-[#1E62B5] py-1.5 text-xs font-semibold text-white hover:bg-[#174E93]"
              >
                Học tiếp ngay
              </button>
            </div>
          )}

          <div className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600">
              Cảnh báo hạn nộp sắp tới (24h / 2h)
            </h2>
            <div className="divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] bg-white">
              {assignments.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">Không có bài tập sắp hết hạn.</div>
              ) : (
                assignments.map((a) => {
                  const nowMs = Date.now();
                  const softMs = new Date(a.softDeadline).getTime();
                  const hardMs = new Date(a.hardDeadline).getTime();
                  const isClosed = nowMs > hardMs;
                  const isSoonOrLate = !isClosed && softMs - nowMs <= 24 * 3600_000;
                  const matchedCourse = courses.find((c) => c.id === a.courseOfferingId);

                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        if (matchedCourse) onSelectCourse(matchedCourse);
                      }}
                      className="block w-full p-3.5 text-left transition-colors hover:bg-[#EFF6FF]/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1E62B5]">
                          <CalendarClock className="h-3.5 w-3.5" />
                          {a.courseOfferingId}
                        </span>
                        {isClosed ? (
                          <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                            Đã đóng
                          </span>
                        ) : isSoonOrLate ? (
                          <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Sắp hết hạn (&lt; 24h)
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1 text-sm font-medium text-slate-900">{a.title}</div>
                      <div className="mt-1 text-xs text-slate-500">
                        Hạn nộp: {new Date(a.softDeadline).toLocaleString('vi-VN')} · Đóng:{' '}
                        {new Date(a.hardDeadline).toLocaleString('vi-VN')}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
