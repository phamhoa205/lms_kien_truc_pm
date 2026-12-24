import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CheckSquare,
  ExternalLink,
  Eye,
  FilePlus2,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, updateAssignmentApi, uploadFileToPresignedUrl } from '../lib/api';
import {
  Assignment,
  CourseOffering,
  CourseSectionNode,
  Gradebook,
  ParsedQuizFileResult,
  QuestionType,
  Quiz,
  QuizAttemptHistory,
  SubmissionDetail,
  UserProfile,
} from '../types';

type GraceOption = 'none' | '1d' | '2d' | 'custom';

function toDateTimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function getDefaultTomorrowEnd(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(23, 59, 0, 0);
  return toDateTimeLocalValue(d);
}

function addHoursToLocalInput(localValue: string, hours: number): string {
  const base = new Date(localValue);
  if (Number.isNaN(base.getTime())) return localValue;
  return toDateTimeLocalValue(new Date(base.getTime() + hours * 3600_000));
}

export function InstructorDashboard({
  token,
  user,
  onToast,
}: {
  token: string;
  user: UserProfile;
  onToast: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}) {
  const [courses, setCourses] = useState<CourseOffering[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('SE301-HK1-2026');
  const [tree, setTree] = useState<CourseSectionNode[]>([]);
  const [gradebook, setGradebook] = useState<Gradebook | null>(null);
  const [tab, setTab] = useState<'tree' | 'assignment' | 'grading' | 'quiz'>('tree');

  // Form states
  const [secTitle, setSecTitle] = useState('');
  const [lessonSectionId, setLessonSectionId] = useState('');
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonUrl, setLessonUrl] = useState('courses/SE301/slide-moi.pdf');
  const [lessonType, setLessonType] = useState<'PDF' | 'SLIDE' | 'VIDEO_LINK'>('PDF');
  const [uploadingLessonFile, setUploadingLessonFile] = useState(false);
  const [lessonUploadPct, setLessonUploadPct] = useState(0);

  // Right-column "Cấu trúc hiện tại" edit / view states
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionTitle, setEditingSectionTitle] = useState('');
  const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
  const [editingLessonTitle, setEditingLessonTitle] = useState('');
  const [editingLessonType, setEditingLessonType] = useState<'PDF' | 'SLIDE' | 'VIDEO_LINK'>('PDF');
  const [editingLessonUrl, setEditingLessonUrl] = useState('');
  const [uploadingEditLessonFile, setUploadingEditLessonFile] = useState(false);
  const [editLessonUploadPct, setEditLessonUploadPct] = useState(0);
  const [previewLesson, setPreviewLesson] = useState<{
    title: string;
    url: string;
    type: string;
    isExternal: boolean;
    existsOnS3: boolean;
  } | null>(null);

  const [editingAssignmentId, setEditingAssignmentId] = useState<string | null>(null);
  const [assignTitle, setAssignTitle] = useState('');
  const [assignInstr, setAssignInstr] = useState('');
  const [assignMode, setAssignMode] = useState<'RUBRIC' | 'SCALE_10'>('RUBRIC');
  const [assignWeightPct, setAssignWeightPct] = useState<number>(25);
  const [assignMaxFileSizeMb, setAssignMaxFileSizeMb] = useState<number>(20);
  const [assignExtensionsInput, setAssignExtensionsInput] = useState('.pdf, .zip, .docx, .txt');
  const [softDeadlineInput, setSoftDeadlineInput] = useState<string>(() => getDefaultTomorrowEnd());
  const [graceOption, setGraceOption] = useState<GraceOption>('1d');
  const [hardDeadlineInput, setHardDeadlineInput] = useState<string>(() =>
    addHoursToLocalInput(getDefaultTomorrowEnd(), 24),
  );
  const [deadlineError, setDeadlineError] = useState<string | null>(null);

  const [gradeSubId, setGradeSubId] = useState('sub-demo-001');
  const [gradingMode, setGradingMode] = useState<'RUBRIC' | 'SCALE_10'>('RUBRIC');
  const [scale10Score, setScale10Score] = useState(8.5);
  const [c1Score, setC1Score] = useState(9);
  const [c2Score, setC2Score] = useState(8.5);
  const [gradeFeedback, setGradeFeedback] = useState('Bài làm đạt yêu cầu kiến trúc.');
  const [syncingPortal, setSyncingPortal] = useState(false);

  const [quizTitle, setQuizTitle] = useState('');
  const [quizDuration, setQuizDuration] = useState(30);
  const [qPrompt, setQPrompt] = useState('');
  const [parsedQuizResult, setParsedQuizResult] = useState<ParsedQuizFileResult | null>(null);
  const [parsingQuizFile, setParsingQuizFile] = useState(false);
  const [uploadedQuizFileName, setUploadedQuizFileName] = useState('');
  const [courseQuizzes, setCourseQuizzes] = useState<Quiz[]>([]);
  const [courseAttempts, setCourseAttempts] = useState<QuizAttemptHistory[]>([]);
  const [attemptQuizFilter, setAttemptQuizFilter] = useState<string>('');
  const [courseAssignments, setCourseAssignments] = useState<Assignment[]>([]);
  const [courseSubmissions, setCourseSubmissions] = useState<SubmissionDetail[]>([]);
  const [expandedAssignmentId, setExpandedAssignmentId] = useState<string | null>(null);
  const [loadingAssignmentSubs, setLoadingAssignmentSubs] = useState<string | null>(null);

  const loadCourseData = async (cid: string) => {
    try {
      const [treeRes, gbRes, qzRes, attRes, assignRes, subRes] = await Promise.all([
        apiFetch<CourseSectionNode[]>(`/api/courses/${cid}/tree`, { token }),
        apiFetch<Gradebook>(`/api/assignments/${cid}/gradebook`, { token }),
        apiFetch<Quiz[]>(`/api/quizzes?courseOfferingId=${encodeURIComponent(cid)}`, { token }),
        apiFetch<QuizAttemptHistory[]>(`/api/quizzes/course/${encodeURIComponent(cid)}/attempts`, { token }),
        apiFetch<Assignment[]>(`/api/assignments?courseOfferingId=${encodeURIComponent(cid)}`, { token }),
        apiFetch<SubmissionDetail[]>(`/api/assignments/course/${encodeURIComponent(cid)}/submissions`, { token }),
      ]);
      setTree(treeRes.data);
      setGradebook(gbRes.data);
      setCourseQuizzes(qzRes.data);
      setCourseAttempts(attRes.data);
      setCourseAssignments(assignRes.data);
      setCourseSubmissions(subRes.data);
      setLessonSectionId((prev) => {
        if (treeRes.data.some((s) => s.id === prev)) return prev;
        return treeRes.data[0]?.id ?? '';
      });
    } catch {
      // ignore
    }
  };

  const handleToggleAssignmentSubmissions = async (assignmentId: string) => {
    if (expandedAssignmentId === assignmentId) {
      setExpandedAssignmentId(null);
      return;
    }
    setExpandedAssignmentId(assignmentId);
    setLoadingAssignmentSubs(assignmentId);
    try {
      const res = await apiFetch<SubmissionDetail[]>(
        `/api/assignments/${encodeURIComponent(assignmentId)}/submissions`,
        { token },
      );
      setCourseSubmissions((prev) => {
        const others = prev.filter((s) => s.assignmentId !== assignmentId);
        return [...res.data, ...others];
      });
    } catch {
      // keep existing loaded submissions
    } finally {
      setLoadingAssignmentSubs(null);
    }
  };

  const handleJumpToGrade = (sub: SubmissionDetail) => {
    setGradeSubId(sub.submissionId);
    if (sub.feedback) setGradeFeedback(sub.feedback);
    if (sub.score !== null) setScale10Score(sub.score);
    const parentAssign = courseAssignments.find((a) => a.id === sub.assignmentId);
    if (parentAssign) {
      setGradingMode(parentAssign.gradingMode);
    }
    setTab('grading');
    onToast(
      'info',
      'Đã chọn bài nộp để chấm điểm',
      `${sub.studentName} (${sub.studentCode}) — SubmissionId: ${sub.submissionId.slice(0, 12)}...`,
    );
  };

  const handleViewSubmissionFile = async (submissionId: string) => {
    try {
      const res = await apiFetch<{
        fileName: string;
        url: string;
        existsOnS3: boolean;
      }>(`/api/submissions/${encodeURIComponent(submissionId)}/view-url`, { token });
      if (!res.data.existsOnS3 || !res.data.url) {
        onToast(
          'info',
          'Tệp bài nộp mẫu',
          `Bài nộp "${res.data.fileName}" chưa có tệp vật lý trên SeaweedFS S3.`,
        );
        return;
      }
      window.open(res.data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      onToast('error', 'Không mở được tệp bài nộp', (err as Error).message);
    }
  };

  const handleDeleteAssignment = async (assignmentId: string, title: string) => {
    if (!window.confirm(`Xác nhận xóa bài tập "${title}"?`)) return;
    try {
      await apiFetch(`/api/assignments/${encodeURIComponent(assignmentId)}`, {
        method: 'DELETE',
        token,
      });
      if (expandedAssignmentId === assignmentId) setExpandedAssignmentId(null);
      onToast('success', 'Đã xóa bài tập', title);
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast('error', 'Xóa bài tập thất bại', (err as Error).message);
    }
  };

  useEffect(() => {
    void (async () => {
      const res = await apiFetch<CourseOffering[]>('/api/courses', { token });
      setCourses(res.data);
      const firstOwned =
        res.data.find((c) => c.instructorId === user.id)?.id ?? res.data[0]?.id ?? 'SE301-HK1-2026';
      setSelectedCourseId(firstOwned);
      await loadCourseData(firstOwned);
    })();
  }, [token, user.id]);

  const handleSelectCourse = (cid: string) => {
    setSelectedCourseId(cid);
    void loadCourseData(cid);
  };

  const handleAddSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secTitle.trim()) return;
    try {
      await apiFetch(`/api/courses/${selectedCourseId}/sections`, {
        method: 'POST',
        token,
        body: { title: secTitle.trim(), orderIndex: tree.length + 1 },
      });
      setSecTitle('');
      onToast('success', 'Đã thêm tuần/chương mới', 'Cache cây bài giảng đã được tự động làm mới.');
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast('error', 'Thêm chương thất bại', (err as Error).message);
    }
  };

  const handleLessonFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingLessonFile(true);
    setLessonUploadPct(10);
    try {
      const presignRes = await apiFetch<{
        uploadUrl: string;
        resourceUrl: string;
      }>(`/api/courses/${selectedCourseId}/lessons/presigned-url`, {
        method: 'POST',
        token,
        body: {
          fileName: file.name,
          contentType: file.type || 'application/octet-stream',
          fileSizeBytes: file.size,
        },
      });

      await uploadFileToPresignedUrl(
        presignRes.data.uploadUrl,
        file,
        (pct) => setLessonUploadPct(Math.max(15, pct)),
        (attempt, max) => {
          onToast('info', `Đang thử kết nối lại (lần ${attempt}/${max})...`, 'Tải tệp bài giảng lên S3');
        },
      );

      setLessonUrl(presignRes.data.resourceUrl);
      if (!lessonTitle.trim()) {
        setLessonTitle(file.name.replace(/\.[^.]+$/, ''));
      }
      setLessonUploadPct(100);
      onToast(
        'success',
        'Đã tải tệp bài giảng lên S3',
        `Đã tự động điền đường dẫn: ${presignRes.data.resourceUrl}`,
      );
    } catch (err) {
      setLessonUploadPct(0);
      onToast('error', 'Upload tệp bài giảng thất bại', (err as Error).message);
    } finally {
      setUploadingLessonFile(false);
      e.target.value = '';
    }
  };

  const handleSaveSectionEdit = async (sectionId: string) => {
    if (!editingSectionTitle.trim()) return;
    try {
      await apiFetch(`/api/courses/${selectedCourseId}/sections/${sectionId}`, {
        method: 'PATCH',
        token,
        body: { title: editingSectionTitle.trim() },
      });
      setEditingSectionId(null);
      onToast('success', 'Đã cập nhật tiêu đề chương', 'Redis Cache cây bài giảng đã được làm mới.');
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast('error', 'Cập nhật chương thất bại', (err as Error).message);
    }
  };

  const handleDeleteSection = async (sectionId: string, title: string) => {
    if (!window.confirm(`Xóa chương "${title}" và toàn bộ bài học bên trong?`)) return;
    try {
      await apiFetch(`/api/courses/${selectedCourseId}/sections/${sectionId}`, {
        method: 'DELETE',
        token,
      });
      onToast('success', 'Đã xóa chương', 'Cây bài giảng và danh sách chọn chương đã cập nhật.');
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast('error', 'Xóa chương thất bại', (err as Error).message);
    }
  };

  const handleViewLessonPreview = async (lessonId: string) => {
    try {
      const res = await apiFetch<{
        title: string;
        url: string;
        type: string;
        isExternal: boolean;
        existsOnS3: boolean;
      }>(`/api/courses/${selectedCourseId}/lessons/${lessonId}/view-url`, { token });
      setPreviewLesson(res.data);
    } catch (err) {
      onToast('error', 'Không mở được bài giảng', (err as Error).message);
    }
  };

  const handleEditLessonFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingEditLessonFile(true);
    setEditLessonUploadPct(10);
    try {
      const presignRes = await apiFetch<{
        uploadUrl: string;
        resourceUrl: string;
      }>(`/api/courses/${selectedCourseId}/lessons/presigned-url`, {
        method: 'POST',
        token,
        body: {
          fileName: file.name,
          contentType: file.type || 'application/octet-stream',
          fileSizeBytes: file.size,
        },
      });

      await uploadFileToPresignedUrl(
        presignRes.data.uploadUrl,
        file,
        (pct) => setEditLessonUploadPct(Math.max(15, pct)),
        (attempt, max) => {
          onToast('info', `Đang thử kết nối lại (lần ${attempt}/${max})...`, 'Tải tệp thay thế lên S3');
        },
      );

      setEditingLessonUrl(presignRes.data.resourceUrl);
      setEditLessonUploadPct(100);
      onToast(
        'success',
        'Đã tải tệp mới lên S3',
        `Đường dẫn mới đã điền tự động: ${presignRes.data.resourceUrl}`,
      );
    } catch (err) {
      setEditLessonUploadPct(0);
      onToast('error', 'Tải tệp thay thế thất bại', (err as Error).message);
    } finally {
      setUploadingEditLessonFile(false);
      e.target.value = '';
    }
  };

  const handleSaveLessonEdit = async (lessonId: string) => {
    if (!editingLessonTitle.trim() || !editingLessonUrl.trim()) return;
    try {
      await apiFetch(`/api/courses/${selectedCourseId}/lessons/${lessonId}`, {
        method: 'PATCH',
        token,
        body: {
          title: editingLessonTitle.trim(),
          resourceType: editingLessonType,
          resourceUrl: editingLessonUrl.trim(),
        },
      });
      setEditingLessonId(null);
      setEditLessonUploadPct(0);
      onToast('success', 'Đã cập nhật bài học', 'Redis Cache cây bài giảng đã được làm mới.');
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast('error', 'Cập nhật bài học thất bại', (err as Error).message);
    }
  };

  const handleDeleteLesson = async (lessonId: string, title: string) => {
    if (!window.confirm(`Xóa bài học "${title}"?`)) return;
    try {
      await apiFetch(`/api/courses/${selectedCourseId}/lessons/${lessonId}`, {
        method: 'DELETE',
        token,
      });
      onToast('success', 'Đã xóa bài học');
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast('error', 'Xóa bài học thất bại', (err as Error).message);
    }
  };

  const handleAddLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lessonSectionId || !lessonTitle.trim()) return;
    try {
      await apiFetch(`/api/courses/${selectedCourseId}/sections/${lessonSectionId}/lessons`, {
        method: 'POST',
        token,
        body: {
          title: lessonTitle.trim(),
          resourceType: lessonType,
          resourceUrl: lessonUrl.trim(),
          orderIndex: 10,
        },
      });
      setLessonTitle('');
      onToast('success', 'Đã thêm bài học mới');
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast('error', 'Thêm bài học thất bại', (err as Error).message);
    }
  };

  const handleSoftDeadlineChange = (val: string) => {
    setSoftDeadlineInput(val);
    setDeadlineError(null);
    if (graceOption === 'none') setHardDeadlineInput(val);
    else if (graceOption === '1d') setHardDeadlineInput(addHoursToLocalInput(val, 24));
    else if (graceOption === '2d') setHardDeadlineInput(addHoursToLocalInput(val, 48));
  };

  const handleGraceChange = (opt: GraceOption) => {
    setGraceOption(opt);
    setDeadlineError(null);
    if (opt === 'none') setHardDeadlineInput(softDeadlineInput);
    else if (opt === '1d') setHardDeadlineInput(addHoursToLocalInput(softDeadlineInput, 24));
    else if (opt === '2d') setHardDeadlineInput(addHoursToLocalInput(softDeadlineInput, 48));
  };

  const resetAssignmentForm = () => {
    setEditingAssignmentId(null);
    setAssignTitle('');
    setAssignInstr('');
    setAssignMode('RUBRIC');
    setAssignWeightPct(25);
    setAssignMaxFileSizeMb(20);
    setAssignExtensionsInput('.pdf, .zip, .docx, .txt');
    const defSoft = getDefaultTomorrowEnd();
    setSoftDeadlineInput(defSoft);
    setGraceOption('1d');
    setHardDeadlineInput(addHoursToLocalInput(defSoft, 24));
    setDeadlineError(null);
  };

  const handleStartEditAssignment = (a: Assignment) => {
    setEditingAssignmentId(a.id);
    setAssignTitle(a.title);
    setAssignInstr(a.instructions ?? '');
    setAssignMode(a.gradingMode);
    setAssignWeightPct(a.weightPercent ?? 25);
    const sizeMb = Math.max(1, Math.round((a.maxFileSizeBytes ?? 20 * 1024 * 1024) / (1024 * 1024)));
    setAssignMaxFileSizeMb(sizeMb);
    setAssignExtensionsInput((a.allowedExtensions ?? ['.pdf', '.zip', '.docx', '.txt']).join(', '));
    setSoftDeadlineInput(toDateTimeLocalValue(new Date(a.softDeadline)));
    setHardDeadlineInput(toDateTimeLocalValue(new Date(a.hardDeadline)));
    setGraceOption('custom');
    setDeadlineError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignTitle.trim()) {
      setDeadlineError('Tiêu đề bài tập không được để trống.');
      return;
    }

    const softDate = new Date(softDeadlineInput);
    const hardDate = new Date(hardDeadlineInput);
    if (Number.isNaN(softDate.getTime()) || Number.isNaN(hardDate.getTime())) {
      setDeadlineError('Vui lòng chọn đầy đủ Hạn nộp bài và Hạn đóng bài hợp lệ.');
      return;
    }
    if (hardDate.getTime() < softDate.getTime()) {
      setDeadlineError('Hạn đóng bài (Hard Deadline) phải lớn hơn hoặc bằng Hạn nộp bài (Soft Deadline).');
      return;
    }

    const parsedExtensions = assignExtensionsInput
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.startsWith('.') && s.length >= 2);
    if (parsedExtensions.length === 0) {
      setDeadlineError('Danh sách đuôi tệp cho phép phải có dạng .pdf, .docx, .zip.');
      return;
    }
    setDeadlineError(null);

    const course = courses.find((c) => c.id === selectedCourseId);
    try {
      if (editingAssignmentId) {
        await updateAssignmentApi(editingAssignmentId, token, {
          title: assignTitle.trim(),
          description: assignInstr.trim() || 'Nộp file PDF đúng hạn.',
          softDeadline: softDate.toISOString(),
          hardDeadline: hardDate.toISOString(),
          gradingMode: assignMode,
          weightPct: Number(assignWeightPct),
          allowedExtensions: parsedExtensions,
          maxFileSizeMb: Number(assignMaxFileSizeMb),
        });
        resetAssignmentForm();
        onToast('success', 'Đã cập nhật bài tập', 'Thông tin bài tập mới đã được lưu (giữ nguyên các bài nộp cũ).');
      } else {
        await apiFetch('/api/assignments', {
          method: 'POST',
          token,
          body: {
            courseOfferingId: selectedCourseId,
            semesterId: course?.semesterId ?? 'HK1-2026',
            title: assignTitle.trim(),
            instructions: assignInstr.trim() || 'Nộp file PDF đúng hạn.',
            softDeadline: softDate.toISOString(),
            hardDeadline: hardDate.toISOString(),
            allowedExtensions: parsedExtensions,
            maxFileSizeBytes: Math.round(Number(assignMaxFileSizeMb) * 1024 * 1024),
            weightPercent: Number(assignWeightPct),
            gradingMode: assignMode,
          },
        });
        resetAssignmentForm();
        onToast('success', 'Đã tạo bài tập mới', 'Đã lưu hạn nộp mềm và hạn đóng bài theo Server Clock.');
      }
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast(
        'error',
        editingAssignmentId ? 'Cập nhật bài tập thất bại' : 'Tạo bài tập thất bại',
        (err as Error).message,
      );
    }
  };

  const handleGradeRubric = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const body =
        gradingMode === 'SCALE_10'
          ? {
              gradingMode: 'SCALE_10',
              rawScore: Number(scale10Score),
              feedback: gradeFeedback,
            }
          : {
              gradingMode: 'RUBRIC',
              rubricCriteria: [
                { name: 'Kiến trúc & Thiết kế', weight: 0.6, maxPoints: 10, awardedPoints: Number(c1Score) },
                { name: 'Trình bày & Tài liệu', weight: 0.4, maxPoints: 10, awardedPoints: Number(c2Score) },
              ],
              feedback: gradeFeedback,
            };

      const res = await apiFetch<{ score: number }>(`/api/grades/${gradeSubId}`, {
        method: 'PUT',
        token,
        body,
      });
      onToast(
        'success',
        gradingMode === 'SCALE_10' ? 'Chấm Thang điểm 10 thành công' : 'Chấm điểm Rubric thành công',
        `Điểm tổng kết: ${res.data.score}/10`,
      );
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast('error', 'Chấm điểm bị từ chối', (err as Error).message);
    }
  };

  const handleSyncPortal = async () => {
    setSyncingPortal(true);
    try {
      const res = await apiFetch<{
        batchId: string;
        syncedCount: number;
        portalStatus: string;
      }>(`/api/assignments/${selectedCourseId}/sync-portal`, {
        method: 'POST',
        token,
      });
      onToast(
        'success',
        'Đã khóa & đồng bộ Cổng Đào tạo',
        `Batch ${res.data.batchId} (${res.data.syncedCount} bảng điểm) — Đã ghi SecurityAuditLogs.`,
      );
    } catch (err) {
      onToast('error', 'Đồng bộ Cổng Đào tạo thất bại', (err as Error).message);
    } finally {
      setSyncingPortal(false);
    }
  };

  const handleDownloadSampleQuizTemplate = () => {
    const sample = `[SINGLE] Trong kiến trúc Modular Monolith, hai module nghiệp vụ nên giao tiếp qua đâu?
A. Import trực tiếp Repository của module khác
B. Contracts công khai (contracts/) và Event Bus
C. JOIN bảng chéo giữa hai schema PostgreSQL
D. Biến toàn cục
Đáp án: B

[MULTI] Những công nghệ nào được sử dụng trong hạ tầng UniLMS?
A. PostgreSQL 16 (6 schemas)
B. Microsoft Access
C. Redis 7 (Cache-Aside & Write-Behind)
D. RabbitMQ 3.13 (Persistent & DLQ)
E. SeaweedFS S3
Đáp án: A, C, D, E

[TF] Đánh giá tính Đúng/Sai của các nhận định sau về UniLMS:
- Bảng SecurityAuditLogs được bảo vệ bằng PostgreSQL RULE chống UPDATE và DELETE | Đúng
- Sinh viên có quyền gọi PUT /api/grades/:id để tự sửa điểm | Sai
- Trình duyệt tải tệp bài nộp trực tiếp lên S3 bằng Presigned PUT URL | Đúng

[MATCH] Ghép mỗi thành phần hạ tầng với vai trò tương ứng trong UniLMS:
- PostgreSQL 16 | Lưu trữ bền vững 6 schema độc lập
- Redis 7 | Cache-Aside khóa học & Write-Behind bài thi
- RabbitMQ 3.13 | Hàng đợi sự kiện Persistent & Dead-Letter Queue
- SeaweedFS S3 | Lưu trữ tệp bài giảng & bài nộp qua Presigned URL

[ORDER] Sắp xếp đúng thứ tự 4 bước trong luồng nộp bài Presigned Direct Upload (QAS-2):
1. Trình duyệt tính mã băm SHA-256 của tệp bằng Web Crypto API
2. Xin Presigned PUT URL kèm Idempotency-Key từ Backend
3. Đẩy tệp trực tiếp bằng HTTP PUT lên SeaweedFS S3
4. Gọi /confirm nhận HTTP 202 Accepted và chờ Worker đối soát VERIFIED
`;
    const blob = new Blob([sample], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'unilms-mau-5-dang-cau-hoi.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleQuizFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setParsingQuizFile(true);
    setUploadedQuizFileName(file.name);
    try {
      const lower = file.name.toLowerCase();
      let payload: { fileName: string; fileBase64?: string; rawText?: string };

      if (lower.endsWith('.txt')) {
        const rawText = await file.text();
        payload = { fileName: file.name, rawText };
      } else {
        const arrayBuf = await file.arrayBuffer();
        const bytes = new Uint8Array(arrayBuf);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 1) {
          binary += String.fromCharCode(bytes[i]);
        }
        payload = { fileName: file.name, fileBase64: btoa(binary) };
      }

      const res = await apiFetch<ParsedQuizFileResult>('/api/quizzes/import-parse', {
        method: 'POST',
        token,
        body: payload,
      });
      setParsedQuizResult(res.data);
      if (!quizTitle.trim()) {
        setQuizTitle(`Đề kiểm tra: ${file.name.replace(/\.[^.]+$/, '')}`);
      }
      onToast(
        res.data.totalParsed > 0 ? 'success' : 'error',
        `Đã phân tích ${res.data.totalParsed} câu hỏi`,
        res.data.errors.length > 0
          ? `Phát hiện ${res.data.errors.length} dòng cảnh báo sai định dạng.`
          : 'Tất cả câu hỏi hợp lệ — kiểm tra xem trước rồi bấm Lưu.',
      );
    } catch (err) {
      setParsedQuizResult(null);
      onToast('error', 'Không đọc được tệp câu hỏi', (err as Error).message);
    } finally {
      setParsingQuizFile(false);
      e.target.value = '';
    }
  };

  const handleDeleteQuiz = async (quizId: string, title: string) => {
    if (!window.confirm(`Xóa đề thi "${title}" và toàn bộ lượt làm bài liên quan?`)) return;
    try {
      await apiFetch(`/api/quizzes/${quizId}`, { method: 'DELETE', token });
      if (attemptQuizFilter === quizId) setAttemptQuizFilter('');
      onToast('success', 'Đã xóa đề thi', `Đề thi "${title}" đã được gỡ khỏi lớp học phần.`);
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast('error', 'Xóa đề thi thất bại', (err as Error).message);
    }
  };

  const handleCreateQuizAndQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    const course = courses.find((c) => c.id === selectedCourseId);
    try {
      if (parsedQuizResult && parsedQuizResult.questions.length > 0) {
        if (!quizTitle.trim()) {
          onToast('error', 'Thiếu tên đề thi', 'Vui lòng nhập tên đề thi trước khi lưu.');
          return;
        }
        const res = await apiFetch<{ importedQuestionCount: number }>('/api/quizzes/create-from-file', {
          method: 'POST',
          token,
          body: {
            courseOfferingId: selectedCourseId,
            semesterId: course?.semesterId ?? 'HK1-2026',
            title: quizTitle.trim(),
            durationMinutes: Number(quizDuration),
            shuffleStrategy: 'RANDOM_SHUFFLED',
            questions: parsedQuizResult.questions,
          },
        });
        setParsedQuizResult(null);
        setUploadedQuizFileName('');
        setQuizTitle('');
        onToast(
          'success',
          'Đã lưu Ngân hàng & Tạo đề thi từ file',
          `Đã nhập ${res.data.importedQuestionCount} câu hỏi (đủ các dạng đã xem trước).`,
        );
        await loadCourseData(selectedCourseId);
        return;
      }

      if (qPrompt.trim()) {
        await apiFetch('/api/quizzes/question-bank', {
          method: 'POST',
          token,
          body: {
            courseOfferingId: selectedCourseId,
            prompt: qPrompt.trim(),
            options: [
              { id: 'A', text: 'Đáp án A (Đúng)' },
              { id: 'B', text: 'Đáp án B' },
            ],
            correctOptionId: 'A',
            points: 5,
          },
        });
      }
      if (quizTitle.trim()) {
        await apiFetch('/api/quizzes', {
          method: 'POST',
          token,
          body: {
            courseOfferingId: selectedCourseId,
            semesterId: course?.semesterId ?? 'HK1-2026',
            title: quizTitle.trim(),
            durationMinutes: Number(quizDuration),
            questionCount: 2,
            shuffleStrategy: 'RANDOM_SHUFFLED',
          },
        });
      }
      setQPrompt('');
      setQuizTitle('');
      onToast('success', 'Đã lưu ngân hàng câu hỏi & đề thi');
      await loadCourseData(selectedCourseId);
    } catch (err) {
      onToast('error', 'Tạo đề thi thất bại', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Không gian Giảng viên</h1>
          <p className="text-sm text-slate-600">
            Quản lý cây bài giảng, bài tập, chấm điểm Rubric, ngân hàng câu hỏi và phổ điểm lớp.
          </p>
        </div>
        <select
          value={selectedCourseId}
          onChange={(e) => handleSelectCourse(e.target.value)}
          className="rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium focus:border-[#1E62B5] focus:outline-none sm:w-72"
        >
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} — {c.title} ({c.semesterId})
            </option>
          ))}
        </select>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-[#E2E8F0]">
        {[
          { id: 'tree', label: 'Cây bài giảng', icon: BookOpen },
          { id: 'assignment', label: 'Tạo bài tập', icon: FilePlus2 },
          { id: 'grading', label: 'Chấm Rubric & Phổ điểm', icon: BarChart3 },
          { id: 'quiz', label: 'Ngân hàng đề thi', icon: CheckSquare },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-medium ${
              tab === t.id
                ? 'border-[#1E62B5] text-[#1E62B5]'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <t.icon className="h-4 w-4" />
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'tree' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-4">
            <form onSubmit={handleAddSection} className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Thêm Tuần / Chương</h3>
              <input
                type="text"
                value={secTitle}
                onChange={(e) => setSecTitle(e.target.value)}
                placeholder="VD: Tuần 3: Clean Architecture & Dependency Cruiser"
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-md bg-[#1E62B5] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#174E93]"
              >
                <Plus className="h-3.5 w-3.5" /> Thêm chương
              </button>
            </form>

            <form onSubmit={handleAddLesson} className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Thêm Bài học vào Chương</h3>
              <select
                value={lessonSectionId}
                onChange={(e) => setLessonSectionId(e.target.value)}
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm"
              >
                {tree.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={lessonTitle}
                onChange={(e) => setLessonTitle(e.target.value)}
                placeholder="Tên bài giảng..."
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={lessonType}
                  onChange={(e) => setLessonType(e.target.value as typeof lessonType)}
                  className="rounded-md border border-[#E2E8F0] px-3 py-2 text-sm"
                >
                  <option value="PDF">PDF</option>
                  <option value="SLIDE">Slide</option>
                  <option value="VIDEO_LINK">Link Video</option>
                </select>
                <input
                  type="text"
                  value={lessonUrl}
                  onChange={(e) => setLessonUrl(e.target.value)}
                  placeholder={
                    lessonType === 'VIDEO_LINK'
                      ? 'Dán link video (YouTube/ICTU)...'
                      : 'Đường dẫn S3 (tự điền khi chọn tệp)...'
                  }
                  className="rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
                />
              </div>

              {(lessonType === 'PDF' || lessonType === 'SLIDE') && (
                <div className="rounded-md border border-dashed border-[#1E62B5]/40 bg-[#EFF6FF]/60 p-3 space-y-2">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E62B5]">
                      <Upload className="h-3.5 w-3.5" />
                      Chọn tệp từ máy tính (.pdf, .pptx, .docx) để tải thẳng lên S3:
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.pptx,.ppt,.docx,.doc"
                      disabled={uploadingLessonFile}
                      onChange={handleLessonFileChange}
                      className="text-xs text-slate-600 file:mr-2 file:rounded file:border file:border-[#1E62B5] file:bg-white file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-[#1E62B5] hover:file:bg-[#1E62B5] hover:file:text-white disabled:opacity-50"
                    />
                  </div>
                  {(uploadingLessonFile || lessonUploadPct > 0) && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>{uploadingLessonFile ? 'Đang tải tệp bài giảng lên S3...' : 'Đã tải lên S3 thành công'}</span>
                        <span>{lessonUploadPct}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white">
                        <div className="h-full bg-[#1E62B5] transition-all" style={{ width: `${lessonUploadPct}%` }} />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={uploadingLessonFile}
                className="inline-flex items-center gap-1 rounded-md bg-[#1E62B5] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#174E93] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" /> Thêm bài học
              </button>
            </form>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Cấu trúc hiện tại ({tree.length} chương)</h3>
            {tree.length === 0 ? (
              <div className="text-xs text-slate-500">Chưa có chương/bài học nào.</div>
            ) : (
              tree.map((sec) => (
                <div key={sec.id} className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2">
                  {/* Section header with Edit / Delete */}
                  {editingSectionId === sec.id ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        value={editingSectionTitle}
                        onChange={(e) => setEditingSectionTitle(e.target.value)}
                        className="min-w-0 flex-1 rounded border border-[#1E62B5] bg-white px-2 py-1 text-xs focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveSectionEdit(sec.id)}
                        className="rounded bg-[#1E62B5] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#174E93]"
                      >
                        Lưu
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingSectionId(null)}
                        className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-slate-800">{sec.title}</div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSectionId(sec.id);
                            setEditingSectionTitle(sec.title);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-[#1E62B5] hover:text-[#1E62B5]"
                        >
                          <Pencil className="h-3 w-3" /> Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSection(sec.id, sec.title)}
                          className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-3 w-3" /> Xóa
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Lessons list with View / Edit / Delete */}
                  <ul className="space-y-1.5">
                    {sec.children.map((l) => (
                      <li
                        key={l.id}
                        className="rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
                      >
                        {editingLessonId === l.id ? (
                          <div className="space-y-1.5">
                            <input
                              type="text"
                              value={editingLessonTitle}
                              onChange={(e) => setEditingLessonTitle(e.target.value)}
                              className="w-full rounded border border-[#1E62B5] px-2 py-1 text-xs focus:outline-none"
                              placeholder="Tên bài học..."
                            />
                            <div className="grid grid-cols-3 gap-1.5">
                              <select
                                value={editingLessonType}
                                onChange={(e) =>
                                  setEditingLessonType(e.target.value as 'PDF' | 'SLIDE' | 'VIDEO_LINK')
                                }
                                className="rounded border border-[#E2E8F0] px-2 py-1 text-xs"
                              >
                                <option value="PDF">PDF</option>
                                <option value="SLIDE">Slide</option>
                                <option value="VIDEO_LINK">Link Video</option>
                              </select>
                              <input
                                type="text"
                                value={editingLessonUrl}
                                onChange={(e) => setEditingLessonUrl(e.target.value)}
                                className="col-span-2 rounded border border-[#E2E8F0] px-2 py-1 text-xs focus:border-[#1E62B5] focus:outline-none"
                                placeholder="Đường dẫn S3 hoặc link video..."
                              />
                            </div>

                            {(editingLessonType === 'PDF' || editingLessonType === 'SLIDE') && (
                              <div className="rounded border border-dashed border-[#1E62B5]/40 bg-[#EFF6FF]/60 p-2 space-y-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E62B5]">
                                    <Upload className="h-3 w-3" />
                                    Chọn tệp mới từ máy (.pdf, .pptx, .docx):
                                  </span>
                                  <input
                                    type="file"
                                    accept=".pdf,.pptx,.ppt,.docx,.doc"
                                    disabled={uploadingEditLessonFile}
                                    onChange={handleEditLessonFileChange}
                                    className="text-[11px] text-slate-600 file:mr-2 file:rounded file:border file:border-[#1E62B5] file:bg-white file:px-2 file:py-0.5 file:text-[11px] file:font-semibold file:text-[#1E62B5] hover:file:bg-[#1E62B5] hover:file:text-white disabled:opacity-50"
                                  />
                                </div>
                                {(uploadingEditLessonFile || editLessonUploadPct > 0) && (
                                  <div className="space-y-0.5">
                                    <div className="flex justify-between text-[10px] text-slate-600">
                                      <span>
                                        {uploadingEditLessonFile
                                          ? 'Đang tải tệp mới lên S3...'
                                          : 'Đã tải tệp mới lên S3'}
                                      </span>
                                      <span>{editLessonUploadPct}%</span>
                                    </div>
                                    <div className="h-1 w-full overflow-hidden rounded-full bg-white">
                                      <div
                                        className="h-full bg-[#1E62B5] transition-all"
                                        style={{ width: `${editLessonUploadPct}%` }}
                                      />
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingLessonId(null);
                                  setEditLessonUploadPct(0);
                                }}
                                className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100"
                              >
                                Hủy
                              </button>
                              <button
                                type="button"
                                disabled={uploadingEditLessonFile}
                                onClick={() => handleSaveLessonEdit(l.id)}
                                className="rounded bg-[#1E62B5] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#174E93] disabled:opacity-50"
                              >
                                {uploadingEditLessonFile ? 'Đang tải...' : 'Lưu'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                              <div className="font-medium text-slate-800">{l.title}</div>
                              <div className="truncate text-[11px] text-slate-500">
                                {l.resourceType} · {l.resourceUrl}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleViewLessonPreview(l.id)}
                                className="inline-flex items-center gap-1 rounded border border-[#1E62B5]/40 bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white"
                              >
                                <Eye className="h-3 w-3" /> Xem
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingLessonId(l.id);
                                  setEditingLessonTitle(l.title);
                                  setEditingLessonType(
                                    l.resourceType === 'VIDEO_LINK' || l.resourceType === 'SLIDE'
                                      ? l.resourceType
                                      : 'PDF',
                                  );
                                  setEditingLessonUrl(l.resourceUrl);
                                  setEditLessonUploadPct(0);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-[#1E62B5] hover:text-[#1E62B5]"
                              >
                                <Pencil className="h-3 w-3" /> Sửa
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteLesson(l.id, l.title)}
                                className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="h-3 w-3" /> Xóa
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}

            {/* Instructor Lesson Preview Modal */}
            {previewLesson && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-[#E2E8F0] bg-white shadow-xl">
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
                    <div className="min-w-0 pr-3">
                      <h4 className="truncate text-sm font-bold text-slate-900">{previewLesson.title}</h4>
                      <div className="text-[11px] text-slate-500">Định dạng: {previewLesson.type}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      {previewLesson.url && (
                        <a
                          href={previewLesson.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-[#1E62B5] bg-[#EFF6FF] px-2.5 py-1 text-xs font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> Mở tab mới / Tải về
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setPreviewLesson(null)}
                        className="rounded p-1 text-slate-500 hover:bg-slate-200"
                        aria-label="Đóng"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto p-4">
                    {!previewLesson.existsOnS3 ? (
                      <div className="rounded-md border border-amber-300 bg-amber-50 p-6 text-center text-sm text-amber-900">
                        Tài liệu mẫu chưa có tệp vật lý trên SeaweedFS S3 — hãy dùng nút chọn tệp ở cột bên trái để tải PDF/Slide thật lên.
                      </div>
                    ) : previewLesson.type === 'PDF' ? (
                      <iframe
                        src={previewLesson.url}
                        title={previewLesson.title}
                        className="h-[65vh] w-full rounded border border-[#E2E8F0]"
                      />
                    ) : (
                      <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center space-y-3">
                        <p className="text-sm text-slate-700">
                          {previewLesson.isExternal
                            ? 'Liên kết Video bên ngoài đã sẵn sàng.'
                            : 'Tệp Slide/Tài liệu đã sẵn sàng từ SeaweedFS S3 (Presigned GET URL).'}
                        </p>
                        <a
                          href={previewLesson.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md bg-[#1E62B5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174E93]"
                        >
                          <ExternalLink className="h-4 w-4" /> Mở tài liệu / Video trong tab mới
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'assignment' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCreateAssignment}
            className="max-w-xl rounded-lg border border-[#E2E8F0] bg-white p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                {editingAssignmentId
                  ? `Chỉnh sửa bài tập — ${selectedCourseId}`
                  : `Tạo bài tập mới cho ${selectedCourseId}`}
              </h3>
              {editingAssignmentId && (
                <span className="rounded bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#1E62B5]">
                  Đang sửa
                </span>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Tiêu đề bài tập</label>
              <input
                type="text"
                value={assignTitle}
                onChange={(e) => setAssignTitle(e.target.value)}
                placeholder="VD: Bài tập 2: Triển khai RabbitMQ Persistent Queue"
                className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Hướng dẫn chi tiết</label>
              <textarea
                rows={3}
                value={assignInstr}
                onChange={(e) => setAssignInstr(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Phương thức chấm điểm</label>
                <select
                  value={assignMode}
                  onChange={(e) => setAssignMode(e.target.value as typeof assignMode)}
                  className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                >
                  <option value="RUBRIC">Ma trận Rubric</option>
                  <option value="SCALE_10">Thang điểm 10</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Trọng số (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={assignWeightPct}
                  onChange={(e) => setAssignWeightPct(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Dung lượng tối đa (MB)</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={assignMaxFileSizeMb}
                  onChange={(e) => setAssignMaxFileSizeMb(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Định dạng tệp cho phép (phân cách bằng dấu phẩy)
              </label>
              <input
                type="text"
                value={assignExtensionsInput}
                onChange={(e) => setAssignExtensionsInput(e.target.value)}
                placeholder=".pdf, .zip, .docx, .txt"
                className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Hạn nộp bài (Soft Deadline)
                </label>
                <input
                  type="datetime-local"
                  value={softDeadlineInput}
                  onChange={(e) => handleSoftDeadlineChange(e.target.value)}
                  required
                  className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Thời gian cho phép nộp muộn (Gia hạn)
                </label>
                <select
                  value={graceOption}
                  onChange={(e) => handleGraceChange(e.target.value as GraceOption)}
                  className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
                >
                  <option value="none">Không gia hạn (khóa ngay khi hết hạn)</option>
                  <option value="1d">+1 ngày (24 giờ)</option>
                  <option value="2d">+2 ngày (48 giờ)</option>
                  <option value="custom">Tùy chỉnh hạn đóng bài</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Hạn đóng bài / Hạn nộp cứng (Hard Deadline)
              </label>
              <input
                type="datetime-local"
                value={hardDeadlineInput}
                onChange={(e) => {
                  setGraceOption('custom');
                  setHardDeadlineInput(e.target.value);
                  setDeadlineError(null);
                }}
                required
                className={`mt-1 w-full rounded-md border px-3 py-2 text-sm focus:outline-none ${
                  deadlineError
                    ? 'border-red-500 focus:border-red-600'
                    : 'border-[#E2E8F0] focus:border-[#1E62B5]'
                }`}
              />
              {deadlineError && <p className="mt-1 text-xs text-red-600">{deadlineError}</p>}
            </div>

            <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-slate-600">
              Nộp sau{' '}
              <strong className="text-slate-900">
                {softDeadlineInput ? new Date(softDeadlineInput).toLocaleString('vi-VN') : '—'}
              </strong>{' '}
              sẽ bị tính là <strong className="text-amber-700">Nộp muộn</strong>; sau{' '}
              <strong className="text-slate-900">
                {hardDeadlineInput ? new Date(hardDeadlineInput).toLocaleString('vi-VN') : '—'}
              </strong>{' '}
              hệ thống tự động khóa không cho nộp nữa.
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="rounded-md bg-[#1E62B5] px-4 py-2 text-sm font-semibold text-white hover:bg-[#174E93]"
              >
                {editingAssignmentId ? 'Cập nhật bài tập' : 'Lưu bài tập'}
              </button>
              {editingAssignmentId && (
                <button
                  type="button"
                  onClick={resetAssignmentForm}
                  className="rounded-md border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-[#F8FAFC]"
                >
                  Hủy sửa
                </button>
              )}
            </div>
          </form>

          {/* Quản lý bài tập & Danh sách bài nộp của Sinh viên */}
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 space-y-4">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Danh sách bài tập &amp; Quản lý bài nộp của Sinh viên ({courseAssignments.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Nhấn &quot;Xem bài nộp&quot; trên từng bài tập để kiểm tra thông tin sinh viên, mã SHA-256 và chuyển nhanh sang chấm điểm.
                </p>
              </div>
            </div>

            {courseAssignments.length === 0 ? (
              <p className="text-xs text-slate-500">Chưa có bài tập nào trong lớp học phần này.</p>
            ) : (
              <div className="space-y-3">
                {courseAssignments.map((a) => {
                  const subs = courseSubmissions.filter((s) => s.assignmentId === a.id);
                  const isExpanded = expandedAssignmentId === a.id;
                  return (
                    <div
                      key={a.id}
                      className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900">{a.title}</div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            Hạn nộp: <strong className="text-slate-700">{new Date(a.softDeadline).toLocaleString('vi-VN')}</strong> · Hạn đóng:{' '}
                            <strong className="text-slate-700">{new Date(a.hardDeadline).toLocaleString('vi-VN')}</strong> · {a.gradingMode} ({a.weightPercent}%)
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleToggleAssignmentSubmissions(a.id)}
                            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
                              isExpanded
                                ? 'border-[#1E62B5] bg-[#1E62B5] text-white'
                                : 'border-[#1E62B5] bg-[#EFF6FF] text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white'
                            }`}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            {isExpanded ? `Ẩn bài nộp (${subs.length})` : `Xem bài nộp (${subs.length})`}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEditAssignment(a)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#1E62B5] hover:text-[#1E62B5]"
                            title="Sửa bài tập"
                          >
                            <Pencil className="h-3.5 w-3.5" /> Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteAssignment(a.id, a.title)}
                            className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                            title="Xóa bài tập"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Xóa
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="rounded-md border border-[#E2E8F0] bg-white overflow-x-auto">
                          {loadingAssignmentSubs === a.id ? (
                            <div className="p-4 text-center text-xs text-slate-500">
                              Đang tải danh sách bài nộp...
                            </div>
                          ) : subs.length === 0 ? (
                            <div className="p-4 text-center text-xs text-slate-500">
                              Chưa có sinh viên nào nộp bài cho bài tập này.
                            </div>
                          ) : (
                            <table className="min-w-full divide-y divide-[#E2E8F0] text-left text-xs">
                              <thead className="bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                                <tr>
                                  <th className="px-3 py-2">Sinh viên</th>
                                  <th className="px-3 py-2">Thời gian nộp</th>
                                  <th className="px-3 py-2">Trạng thái</th>
                                  <th className="px-3 py-2">Mã SHA-256 / Tệp nộp</th>
                                  <th className="px-3 py-2">Điểm</th>
                                  <th className="px-3 py-2 text-right">Thao tác</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#E2E8F0]">
                                {subs.map((s) => {
                                  const fileName = s.fileKey.split('/').pop() ?? s.fileKey;
                                  return (
                                    <tr key={s.submissionId} className="hover:bg-[#F8FAFC]">
                                      <td className="px-3 py-2.5">
                                        <div className="font-semibold text-slate-900">{s.studentName}</div>
                                        <div className="text-[11px] text-slate-500">
                                          {s.studentCode}
                                          {s.email ? ` · ${s.email}` : ''}
                                        </div>
                                      </td>
                                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                                        {new Date(s.submittedAt).toLocaleString('vi-VN')}
                                      </td>
                                      <td className="px-3 py-2.5">
                                        <div className="flex flex-wrap items-center gap-1">
                                          <span
                                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                              s.isLate
                                                ? 'border border-amber-300 bg-amber-50 text-amber-800'
                                                : 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                                            }`}
                                          >
                                            {s.isLate ? 'Nộp muộn' : 'Đúng hạn'}
                                          </span>
                                          <span
                                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                              s.status === 'VERIFIED'
                                                ? 'bg-emerald-100 text-emerald-800'
                                                : s.status === 'QUARANTINED'
                                                  ? 'bg-red-100 text-red-800'
                                                  : 'bg-amber-100 text-amber-800'
                                            }`}
                                          >
                                            {s.status}
                                          </span>
                                        </div>
                                      </td>
                                      <td className="px-3 py-2.5">
                                        <div className="max-w-[200px] truncate font-medium text-slate-800" title={s.fileKey}>
                                          {fileName}
                                        </div>
                                        <div
                                          className="max-w-[200px] truncate font-mono text-[10px] text-slate-500"
                                          title={s.sha256Hash}
                                        >
                                          SHA-256: {s.sha256Hash || '—'}
                                        </div>
                                      </td>
                                      <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-900">
                                        {s.score !== null ? `${s.score}/10` : <span className="font-normal text-slate-400">Chưa chấm</span>}
                                      </td>
                                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                                        <div className="inline-flex items-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => handleViewSubmissionFile(s.submissionId)}
                                            className="inline-flex items-center gap-1 rounded-md border border-[#1E62B5] bg-[#EFF6FF] px-2 py-1 text-[11px] font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white"
                                            title="Mở tệp bài nộp từ S3"
                                          >
                                            <ExternalLink className="h-3 w-3" /> Xem tệp
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleJumpToGrade(s)}
                                            className="rounded-md bg-[#1E62B5] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#174E93]"
                                          >
                                            Chấm điểm
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'grading' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <form onSubmit={handleGradeRubric} className="rounded-lg border border-[#E2E8F0] bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Chấm điểm bài nộp (Strategy Pattern)
              </h3>
              <div className="inline-flex rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setGradingMode('RUBRIC')}
                  className={`rounded px-2.5 py-1 font-semibold transition-colors ${
                    gradingMode === 'RUBRIC'
                      ? 'bg-[#1E62B5] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Ma trận Rubric
                </button>
                <button
                  type="button"
                  onClick={() => setGradingMode('SCALE_10')}
                  className={`rounded px-2.5 py-1 font-semibold transition-colors ${
                    gradingMode === 'SCALE_10'
                      ? 'bg-[#1E62B5] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Thang điểm 10
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Mã bài nộp (SubmissionId)</label>
              <input
                type="text"
                value={gradeSubId}
                onChange={(e) => setGradeSubId(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-1.5 font-mono text-xs"
              />
            </div>
            {gradingMode === 'SCALE_10' ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Điểm số trực tiếp (Thang điểm 0 – 10)
                </label>
                <input
                  type="number"
                  step="0.25"
                  min={0}
                  max={10}
                  value={scale10Score}
                  onChange={(e) => setScale10Score(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-1.5 text-sm"
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Tiêu chí 1: Kiến trúc (60%)</label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    max={10}
                    value={c1Score}
                    onChange={(e) => setC1Score(Number(e.target.value))}
                    className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Tiêu chí 2: Trình bày (40%)</label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    max={10}
                    value={c2Score}
                    onChange={(e) => setC2Score(Number(e.target.value))}
                    className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-1.5 text-sm"
                  />
                </div>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700">Nhận xét</label>
              <input
                type="text"
                value={gradeFeedback}
                onChange={(e) => setGradeFeedback(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-1.5 text-sm"
              />
            </div>
            <button
              type="submit"
              className="rounded-md bg-[#1E62B5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174E93]"
            >
              Chấm &amp; Công bố điểm
            </button>
          </form>

          <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Thống kê Phổ điểm lớp ({gradebook?.averageScore ?? 0}/10)
              </h3>
              <button
                type="button"
                disabled={syncingPortal}
                onClick={handleSyncPortal}
                className="rounded-md border border-[#1E62B5] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white disabled:opacity-50"
              >
                {syncingPortal ? 'Đang đồng bộ...' : 'Khóa & Đồng bộ Cổng Đào tạo'}
              </button>
            </div>
            {gradebook && (
              <>
                <div className="space-y-2">
                  {Object.entries(gradebook.scoreDistribution).map(([range, count]) => {
                    const pct =
                      gradebook.gradedCount === 0
                        ? 0
                        : Math.round((count / gradebook.gradedCount) * 100);
                    return (
                      <div key={range} className="space-y-1 text-xs">
                        <div className="flex justify-between text-slate-600">
                          <span>Mức {range} điểm</span>
                          <span className="font-semibold text-slate-900">{count} SV ({pct}%)</span>
                        </div>
                        <div className="h-2 w-full rounded bg-slate-100">
                          <div className="h-2 rounded bg-[#1E62B5]" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="border-t border-[#E2E8F0] pt-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    Danh sách bài nộp ({gradebook.entries.length})
                  </div>
                  <div className="max-h-56 divide-y divide-[#E2E8F0] overflow-y-auto rounded border border-[#E2E8F0]">
                    {gradebook.entries.map((entry) => (
                      <button
                        key={entry.submissionId}
                        type="button"
                        onClick={() => setGradeSubId(entry.submissionId)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-[#EFF6FF]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono font-semibold text-slate-800">
                            {entry.submissionId}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Trạng thái: {entry.status} · Điểm:{' '}
                            {entry.score !== null ? `${entry.score}/10` : 'Chưa chấm'}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold ${
                            entry.isLate
                              ? 'bg-amber-100 text-amber-800 border border-amber-300'
                              : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          }`}
                        >
                          {entry.isLate ? 'Nộp muộn' : 'Đúng hạn'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'quiz' && (
        <form
          onSubmit={handleCreateQuizAndQuestion}
          className="space-y-5 rounded-lg border border-[#E2E8F0] bg-white p-5"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Ngân hàng câu hỏi &amp; Tạo đề thi ({selectedCourseId})
              </h3>
              <p className="text-xs text-slate-500">
                Hỗ trợ nhập nhanh 5 dạng chuẩn từ tệp .docx / .txt: [SINGLE], [MULTI], [TF], [MATCH], [ORDER].
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadSampleQuizTemplate}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#1E62B5] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white"
            >
              Tải file mẫu chuẩn (.txt)
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700">Tên đề thi mới</label>
              <input
                type="text"
                value={quizTitle}
                onChange={(e) => setQuizTitle(e.target.value)}
                placeholder="VD: Kiểm tra giữa kỳ tổng hợp 5 dạng"
                className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Thời gian (phút)</label>
              <input
                type="number"
                min={5}
                value={quizDuration}
                onChange={(e) => setQuizDuration(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
              />
            </div>
          </div>

          {/* Upload .docx / .txt Question Bank File */}
          <div className="rounded-md border border-dashed border-[#1E62B5]/40 bg-[#EFF6FF]/60 p-4 space-y-2.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs font-semibold text-[#1E62B5] inline-flex items-center gap-1.5">
                <Upload className="h-4 w-4" />
                Tải lên file câu hỏi (.docx / .txt) theo Form chuẩn 5 dạng:
              </div>
              <input
                type="file"
                accept=".docx,.txt"
                disabled={parsingQuizFile}
                onChange={handleQuizFileUpload}
                className="text-xs text-slate-600 file:mr-2 file:rounded file:border file:border-[#1E62B5] file:bg-white file:px-3 file:py-1 file:text-xs file:font-semibold file:text-[#1E62B5] hover:file:bg-[#1E62B5] hover:file:text-white disabled:opacity-50"
              />
            </div>
            {uploadedQuizFileName && (
              <div className="text-xs text-slate-600">
                Tệp đã chọn: <strong className="text-slate-900">{uploadedQuizFileName}</strong>
                {parsingQuizFile && <span className="ml-2 text-[#1E62B5]">Đang phân tích cú pháp...</span>}
              </div>
            )}
          </div>

          {/* Preview Parsed Questions Table */}
          {parsedQuizResult && (
            <div className="space-y-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-900">
                  Xem trước câu hỏi đã nhận diện ({parsedQuizResult.totalParsed} câu)
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                  {(
                    [
                      ['SINGLE', 'Chọn 1', 'bg-blue-100 text-blue-800'],
                      ['MULTI', 'Chọn nhiều', 'bg-indigo-100 text-indigo-800'],
                      ['TF', 'Đúng/Sai', 'bg-emerald-100 text-emerald-800'],
                      ['MATCH', 'Ghép cặp', 'bg-amber-100 text-amber-800'],
                      ['ORDER', 'Sắp xếp', 'bg-purple-100 text-purple-800'],
                    ] as Array<[QuestionType, string, string]>
                  ).map(([code, label, cls]) => (
                    <span key={code} className={`rounded px-2 py-0.5 ${cls}`}>
                      {label}: {parsedQuizResult.counts[code]}
                    </span>
                  ))}
                </div>
              </div>

              {parsedQuizResult.errors.length > 0 && (
                <div className="rounded border border-red-200 bg-red-50 p-2.5 text-xs text-red-700 space-y-1">
                  <div className="font-semibold">Cảnh báo lỗi cú pháp:</div>
                  {parsedQuizResult.errors.map((err, idx) => (
                    <div key={idx}>• {err}</div>
                  ))}
                </div>
              )}

              <div className="max-h-72 overflow-y-auto rounded border border-[#E2E8F0] bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-slate-600">
                    <tr>
                      <th className="px-3 py-2 w-10">#</th>
                      <th className="px-3 py-2 w-28">Dạng câu hỏi</th>
                      <th className="px-3 py-2">Nội dung câu hỏi</th>
                      <th className="px-3 py-2 w-20 text-right">Điểm</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {parsedQuizResult.questions.map((q, idx) => {
                      const badgeMap: Record<QuestionType, { label: string; cls: string }> = {
                        SINGLE: { label: 'Chọn 1', cls: 'bg-blue-100 text-blue-800' },
                        MULTI: { label: 'Chọn nhiều', cls: 'bg-indigo-100 text-indigo-800' },
                        TF: { label: 'Đúng/Sai', cls: 'bg-emerald-100 text-emerald-800' },
                        MATCH: { label: 'Ghép cặp', cls: 'bg-amber-100 text-amber-800' },
                        ORDER: { label: 'Sắp xếp', cls: 'bg-purple-100 text-purple-800' },
                      };
                      const badge = badgeMap[q.questionType];
                      return (
                        <tr key={idx} className="hover:bg-[#F8FAFC]">
                          <td className="px-3 py-2 font-mono text-slate-500">{idx + 1}</td>
                          <td className="px-3 py-2">
                            <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-slate-800">{q.prompt}</td>
                          <td className="px-3 py-2 text-right font-mono">{q.points}đ</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {!parsedQuizResult && (
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Hoặc thêm nhanh 1 câu hỏi đơn lẻ (tùy chọn)
              </label>
              <input
                type="text"
                value={qPrompt}
                onChange={(e) => setQPrompt(e.target.value)}
                placeholder="Nội dung câu hỏi trắc nghiệm..."
                className="mt-1 w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
              />
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={parsingQuizFile}
              className="rounded-md bg-[#1E62B5] px-4 py-2 text-sm font-semibold text-white hover:bg-[#174E93] disabled:opacity-50"
            >
              Lưu Ngân hàng &amp; Tạo đề thi
            </button>
            {parsedQuizResult && (
              <button
                type="button"
                onClick={() => {
                  setParsedQuizResult(null);
                  setUploadedQuizFileName('');
                }}
                className="rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Xóa bản xem trước
              </button>
            )}
          </div>
        </form>
      )}

      {tab === 'quiz' && (() => {
        const filteredAttempts = attemptQuizFilter
          ? courseAttempts.filter((a) => a.quizId === attemptQuizFilter)
          : courseAttempts;
        const gradedAttempts = filteredAttempts.filter((a) => a.score !== null);
        const avgScore =
          gradedAttempts.length > 0
            ? Math.round(
                (gradedAttempts.reduce((sum, a) => sum + (a.score ?? 0), 0) /
                  gradedAttempts.length) *
                  100,
              ) / 100
            : 0;

        return (
          <div className="space-y-5">
            {/* Panel 1: Danh sách đề thi đã tạo */}
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Danh sách đề thi đã tạo ({courseQuizzes.length} đề)
              </h3>
              {courseQuizzes.length === 0 ? (
                <div className="text-xs text-slate-500">Chưa có đề thi nào cho lớp học phần này.</div>
              ) : (
                <div className="divide-y divide-[#E2E8F0] rounded border border-[#E2E8F0]">
                  {courseQuizzes.map((qz) => (
                    <div
                      key={qz.id}
                      className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900">{qz.title}</div>
                        <div className="text-xs text-slate-500">
                          Thời gian: {qz.durationMinutes} phút · Số câu: {qz.questionCount} · Chế độ:{' '}
                          {qz.shuffleStrategy}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setAttemptQuizFilter((prev) => (prev === qz.id ? '' : qz.id))
                          }
                          className={`rounded border px-2.5 py-1 text-xs font-semibold ${
                            attemptQuizFilter === qz.id
                              ? 'border-[#1E62B5] bg-[#1E62B5] text-white'
                              : 'border-[#1E62B5]/40 bg-[#EFF6FF] text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white'
                          }`}
                        >
                          {attemptQuizFilter === qz.id ? 'Đang lọc kết quả' : 'Lọc kết quả'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteQuiz(qz.id, qz.title)}
                          className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Xóa
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Panel 2: Lịch sử làm bài & Điểm thi của Sinh viên */}
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Lịch sử làm bài &amp; Điểm thi của Sinh viên
                  </h3>
                  <div className="mt-0.5 text-xs text-slate-600">
                    Tổng lượt thi: <strong className="text-slate-900">{filteredAttempts.length}</strong> · Điểm trung bình:{' '}
                    <strong className="text-[#1E62B5]">{avgScore} / 10</strong>
                  </div>
                </div>
                <select
                  value={attemptQuizFilter}
                  onChange={(e) => setAttemptQuizFilter(e.target.value)}
                  className="rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs focus:border-[#1E62B5] focus:outline-none sm:w-64"
                >
                  <option value="">Tất cả đề thi ({courseQuizzes.length})</option>
                  {courseQuizzes.map((qz) => (
                    <option key={qz.id} value={qz.id}>
                      {qz.title}
                    </option>
                  ))}
                </select>
              </div>

              {filteredAttempts.length === 0 ? (
                <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-center text-xs text-slate-500">
                  Chưa có lượt làm bài thi nào được ghi nhận.
                </div>
              ) : (
                <div className="overflow-x-auto rounded border border-[#E2E8F0]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Sinh viên</th>
                        <th className="px-3 py-2">Đề thi</th>
                        <th className="px-3 py-2">Thời gian nộp</th>
                        <th className="px-3 py-2 text-right">Điểm (/10)</th>
                        <th className="px-3 py-2 text-center">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {filteredAttempts.map((att) => (
                        <tr key={att.attemptId} className="hover:bg-[#F8FAFC]">
                          <td className="px-3 py-2">
                            <div className="font-semibold text-slate-900">{att.studentName}</div>
                            {att.studentEmail && (
                              <div className="text-[11px] text-slate-500">{att.studentEmail}</div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-800">{att.quizTitle}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                            {att.submittedAt
                              ? new Date(att.submittedAt).toLocaleString('vi-VN')
                              : 'Đang làm bài'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-[#1E62B5]">
                            {att.score !== null ? `${att.score} / 10` : '—'}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <span
                              className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                                att.status === 'IN_PROGRESS'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {att.status === 'IN_PROGRESS'
                                ? 'Đang thi'
                                : att.status === 'AUTO_SUBMITTED'
                                  ? 'Tự thu bài'
                                  : 'Đã nộp'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
