import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  MessageSquare,
  Pin,
  PlayCircle,
  Send,
  Sparkles,
  ThumbsUp,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiFetch,
  apiFetchWithRetry,
  askLessonAi,
  computeFileSha256,
  getLessonAiStatus,
  LessonAiCitation,
  LessonAiStatusResponse,
  uploadFileToPresignedUrl,
} from '../lib/api';
import {
  deleteExamSnapshotLocal,
  getExamSnapshotLocal,
  saveExamSnapshotLocal,
} from '../lib/examIndexedDb';
import {
  Assignment,
  CourseOffering,
  CourseProgress,
  CourseSectionNode,
  ExamQuestion,
  ForumTopic,
  Gradebook,
  Quiz,
  QuizAttemptHistory,
  SubmissionDetail,
  SubmissionReceipt,
} from '../types';

type TabId = 'lessons' | 'assignments' | 'quizzes' | 'forum';

export function CourseDetailPage({
  course,
  token,
  userRole = 'STUDENT',
  testMode,
  onBack,
  onToast,
}: {
  course: CourseOffering;
  token: string;
  userRole?: 'ADMIN' | 'INSTRUCTOR' | 'STUDENT';
  testMode: boolean;
  onBack: () => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}) {
  const canModerateForum = userRole === 'INSTRUCTOR' || userRole === 'ADMIN';
  const [activeTab, setActiveTab] = useState<TabId>('lessons');

  // --- Tab 1: Lessons ---
  const [tree, setTree] = useState<CourseSectionNode[]>([]);
  const [treeCache, setTreeCache] = useState<'HIT' | 'MISS' | null>(null);
  const [progress, setProgress] = useState<CourseProgress | null>(null);
  const [viewingLesson, setViewingLesson] = useState<{
    lessonId: string;
    title: string;
    url: string;
    type: string;
    isExternal: boolean;
    existsOnS3: boolean;
  } | null>(null);
  const [loadingLessonId, setLoadingLessonId] = useState<string | null>(null);

  // --- AI Tutor (RAG mini) state ---
  const [aiOpen, setAiOpen] = useState(false);
  const [aiMobileTab, setAiMobileTab] = useState<'doc' | 'ai'>('doc');
  const [aiStatusByModule, setAiStatusByModule] = useState<Record<string, LessonAiStatusResponse>>({});
  const [aiMessagesByModule, setAiMessagesByModule] = useState<
    Record<
      string,
      Array<{
        id: string;
        role: 'user' | 'assistant';
        text: string;
        citations?: LessonAiCitation[];
        provider?: string;
        model?: string;
        fallbackUsed?: boolean;
        durationMs?: number;
      }>
    >
  >({});
  const [aiInput, setAiInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [expandedCitationKeys, setExpandedCitationKeys] = useState<Record<string, boolean>>({});

  const AI_QUICK_PROMPTS = [
    'Tóm tắt nội dung chính bài này',
    'Giải thích dễ hiểu các khái niệm quan trọng',
    'Cho ví dụ thực tế minh họa',
  ];

  // --- Tab 2: Assignments ---
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<Record<string, File | null>>({});
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [uploadErrorId, setUploadErrorId] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<Record<string, SubmissionReceipt>>({});
  const uploadAbortRef = useRef<AbortController | null>(null);

  // --- Tab 3: Quizzes (Redis Write-Behind + IndexedDB 10s autosave) ---
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [myAttempts, setMyAttempts] = useState<QuizAttemptHistory[]>([]);
  const [activeAttemptId, setActiveAttemptId] = useState<string | null>(null);
  const [examQuestions, setExamQuestions] = useState<ExamQuestion[]>([]);
  const [examAnswers, setExamAnswers] = useState<Record<string, any>>({});
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [lastSavedText, setLastSavedText] = useState<string>('');
  const [examResult, setExamResult] = useState<{ score: number; maxScore: number } | null>(null);
  const [draggedMatch, setDraggedMatch] = useState<{ questionId: string; itemId: string } | null>(null);
  const [dragOverZone, setDragOverZone] = useState<string | null>(null);
  const examAnswersRef = useRef<Record<string, any>>({});
  examAnswersRef.current = examAnswers;

  // --- Tab 4: Forum & Gradebook ---
  const [topics, setTopics] = useState<ForumTopic[]>([]);
  const [tagFilter, setTagFilter] = useState('');
  const [newTopicTitle, setNewTopicTitle] = useState('');
  const [newTopicBody, setNewTopicBody] = useState('');
  const [newTopicTags, setNewTopicTags] = useState('');
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [gradebook, setGradebook] = useState<Gradebook | null>(null);

  const loadLessonsAndProgress = async () => {
    try {
      const [treeRes, progRes] = await Promise.all([
        apiFetchWithRetry<CourseSectionNode[]>(`/api/courses/${course.id}/tree`, {
          token,
          onRetry: (attempt, max) => {
            onToast('info', `Đang thử kết nối lại (lần ${attempt}/${max})...`, 'Tải cây bài giảng');
          },
        }),
        apiFetch<CourseProgress>(`/api/courses/${course.id}/progress`, { token }),
      ]);
      setTree(treeRes.data);
      setTreeCache(treeRes.xCache);
      setProgress(progRes.data);
    } catch (err) {
      onToast('error', 'Không tải được cây bài giảng', (err as Error).message);
    }
  };

  const loadAssignments = async () => {
    try {
      const [assignRes, mySubsRes] = await Promise.all([
        apiFetch<Assignment[]>(
          `/api/assignments?courseOfferingId=${encodeURIComponent(course.id)}`,
          { token },
        ),
        apiFetch<SubmissionDetail[]>(
          `/api/assignments/course/${encodeURIComponent(course.id)}/my-submissions`,
          { token },
        ).catch(() => ({ data: [] as SubmissionDetail[] })),
      ]);
      setAssignments(assignRes.data);

      // Hydrate latest submission receipt per assignmentId (persists across F5 reload / re-login)
      const latestMap: Record<string, SubmissionReceipt> = {};
      for (const s of mySubsRes.data) {
        if (!latestMap[s.assignmentId]) {
          latestMap[s.assignmentId] = {
            submissionId: s.submissionId,
            assignmentId: s.assignmentId,
            sha256: s.sha256Hash,
            serverTimestamp: s.submittedAt,
            status: s.status,
            isLate: s.isLate,
          };
        }
      }
      setReceipts((prev) => ({ ...prev, ...latestMap }));
    } catch {
      // ignore
    }
  };

  const loadMyAttempts = async () => {
    try {
      const res = await apiFetch<QuizAttemptHistory[]>(
        `/api/quizzes/course/${encodeURIComponent(course.id)}/my-attempts`,
        { token },
      );
      setMyAttempts(res.data);
    } catch {
      // ignore
    }
  };

  const loadQuizzes = async () => {
    try {
      const [res] = await Promise.all([
        apiFetch<Quiz[]>(
          `/api/quizzes?courseOfferingId=${encodeURIComponent(course.id)}`,
          { token },
        ),
        loadMyAttempts(),
      ]);
      setQuizzes(res.data);

      // Auto-resume active attempt on F5 reload!
      const savedAttemptKey = `unilms_active_attempt_${course.id}`;
      const existingAttemptId = localStorage.getItem(savedAttemptKey);
      if (existingAttemptId) {
        await resumeExam(existingAttemptId);
      }
    } catch {
      // ignore
    }
  };

  const loadForumAndGradebook = async (tag?: string) => {
    try {
      const tagParam = tag?.trim() ? `&tag=${encodeURIComponent(tag.trim())}` : '';
      const [forumRes, gbRes] = await Promise.all([
        apiFetch<ForumTopic[]>(
          `/api/forum/topics?courseOfferingId=${encodeURIComponent(course.id)}${tagParam}`,
          { token },
        ),
        apiFetch<Gradebook>(`/api/assignments/${course.id}/gradebook`, { token }),
      ]);
      setTopics(forumRes.data);
      setGradebook(gbRes.data);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadLessonsAndProgress();
    void loadAssignments();
    void loadQuizzes();
    void loadForumAndGradebook();
  }, [course.id]);

  useEffect(() => {
    if (activeTab === 'assignments') {
      void loadAssignments();
    }
  }, [activeTab]);

  // --- Lesson View & Completion ---
  const loadLessonAiStatus = async (lessonId: string) => {
    try {
      const statusRes = await getLessonAiStatus(course.id, lessonId, token);
      setAiStatusByModule((prev) => ({ ...prev, [lessonId]: statusRes.data }));
    } catch {
      // Status is advisory; actual ask call will surface explicit errors
    }
  };

  const handleViewLesson = async (lessonId: string, openAiDirectly = false) => {
    setLoadingLessonId(lessonId);
    try {
      const res = await apiFetch<{
        lessonId: string;
        title: string;
        url: string;
        type: string;
        isExternal: boolean;
        existsOnS3: boolean;
      }>(`/api/courses/${course.id}/lessons/${lessonId}/view-url`, { token });
      setViewingLesson(res.data);
      setAiOpen(openAiDirectly);
      setAiMobileTab(openAiDirectly ? 'ai' : 'doc');
      setAiError(null);
      if (openAiDirectly) {
        void loadLessonAiStatus(lessonId);
      }
    } catch (err) {
      onToast('error', 'Không thể mở bài giảng', (err as Error).message);
    } finally {
      setLoadingLessonId(null);
    }
  };

  const handleAskLessonAi = async (rawQuestion?: string) => {
    if (!viewingLesson) return;
    const question = (rawQuestion ?? aiInput).trim();
    if (question.length < 3) {
      setAiError('Vui lòng nhập câu hỏi có ít nhất 3 ký tự.');
      return;
    }

    const moduleId = viewingLesson.lessonId;
    setAiError(null);
    setAiLoading(true);
    if (!rawQuestion) setAiInput('');

    const userMsgId = `u-${Date.now()}`;
    setAiMessagesByModule((prev) => ({
      ...prev,
      [moduleId]: [...(prev[moduleId] ?? []), { id: userMsgId, role: 'user', text: question }],
    }));

    try {
      const res = await askLessonAi(course.id, moduleId, question, token);
      const data = res.data;
      setAiMessagesByModule((prev) => ({
        ...prev,
        [moduleId]: [
          ...(prev[moduleId] ?? []),
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: data.answer,
            citations: data.citations,
            provider: data.provider,
            model: data.model,
            fallbackUsed: data.fallbackUsed,
            durationMs: data.durationMs,
          },
        ],
      }));
      setAiStatusByModule((prev) => ({
        ...prev,
        [moduleId]: {
          indexed: true,
          chunkCount: data.indexedChunks,
          fileType: prev[moduleId]?.fileType ?? viewingLesson.type.toLowerCase(),
          aiEnabled: true,
          provider: data.fallbackUsed ? 'extractive-fallback' : data.provider,
        },
      }));
    } catch (err) {
      const msg = (err as Error).message || 'Không thể gửi câu hỏi tới Trợ lý AI.';
      setAiError(msg);
    } finally {
      setAiLoading(false);
    }
  };

  const handleCompleteLesson = async (lessonId: string) => {
    try {
      const res = await apiFetch<CourseProgress>(
        `/api/courses/${course.id}/lessons/${lessonId}/complete`,
        { method: 'POST', token },
      );
      setProgress(res.data);
      onToast('success', 'Đã ghi nhận tiến độ', `Hoàn thành ${res.data.completionPercent}% khóa học.`);
    } catch (err) {
      onToast('error', 'Chưa đủ điều kiện tiên quyết', (err as Error).message);
    }
  };

  // --- Assignment 16-Step Presigned PUT + Web Crypto SHA-256 + Confirm + Polling ---
  const handleSubmitAssignment = async (assignment: Assignment) => {
    const file = selectedFiles[assignment.id];
    if (!file) {
      onToast('error', 'Chưa chọn tệp', 'Vui lòng chọn tệp bài làm trước khi nộp.');
      return;
    }

    setUploadingId(assignment.id);
    setUploadErrorId(null);
    setUploadProgress((p) => ({ ...p, [assignment.id]: 5 }));
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    try {
      // Step 1: Compute SHA-256 directly in browser via Web Crypto API
      const clientSha256 = await computeFileSha256(file);
      setUploadProgress((p) => ({ ...p, [assignment.id]: 15 }));

      // Step 2: Request Presigned PUT URL with Idempotency-Key
      const idempotencyKey = `${assignment.id}-${clientSha256.slice(0, 16)}`;
      const presignRes = await apiFetch<{
        submissionId: string;
        presignedUrl: string;
        objectKey: string;
      }>(`/api/assignments/${assignment.id}/presigned-url`, {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': idempotencyKey },
        body: {
          fileName: file.name,
          contentType: file.type || 'application/octet-stream',
          fileSizeBytes: file.size,
        },
      });

      // Step 3: Direct PUT to SeaweedFS S3 (NO Authorization header!) with 3x Exponential Backoff & Cancel
      await uploadFileToPresignedUrl(
        presignRes.data.presignedUrl,
        file,
        (pct) => {
          setUploadProgress((p) => ({ ...p, [assignment.id]: Math.max(20, Math.round(pct * 0.9)) }));
        },
        (attempt, max) => {
          onToast(
            'info',
            `Đang thử kết nối lại (lần ${attempt}/${max})...`,
            'Tải tệp bài nộp lên SeaweedFS S3',
          );
        },
        controller.signal,
      );

      // Step 4: Confirm upload -> HTTP 202 Accepted + Receipt
      const confirmRes = await apiFetch<SubmissionReceipt>(
        `/api/submissions/${presignRes.data.submissionId}/confirm`,
        {
          method: 'POST',
          token,
          body: { clientSha256 },
        },
      );

      setUploadProgress((p) => ({ ...p, [assignment.id]: 100 }));
      setReceipts((prev) => ({ ...prev, [assignment.id]: confirmRes.data }));
      onToast(
        'success',
        'Đã tiếp nhận bài nộp (HTTP 202)',
        `Mã biên nhận: ${confirmRes.data.submissionId.slice(0, 8)}... — Đang đối soát SHA-256.`,
      );

      // Step 5: Poll status RECEIVED -> VERIFIED / QUARANTINED
      let polls = 0;
      const pollTimer = window.setInterval(async () => {
        polls += 1;
        try {
          const check = await apiFetch<{ status: SubmissionReceipt['status'] }>(
            `/api/submissions/${confirmRes.data.submissionId}`,
            { token },
          );
          if (check.data.status === 'VERIFIED' || check.data.status === 'QUARANTINED' || polls >= 15) {
            window.clearInterval(pollTimer);
            setReceipts((prev) => ({
              ...prev,
              [assignment.id]: { ...confirmRes.data, status: check.data.status },
            }));
            if (check.data.status === 'VERIFIED') {
              onToast('success', 'Đối soát SHA-256 hoàn tất', 'Trạng thái bài nộp: VERIFIED.');
            }
          }
        } catch {
          window.clearInterval(pollTimer);
        }
      }, 1000);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setUploadProgress((p) => ({ ...p, [assignment.id]: 0 }));
        setUploadErrorId(assignment.id);
        onToast('info', 'Đã hủy tải tệp lên S3', 'Bạn có thể bấm "Thử lại" bất cứ lúc nào.');
      } else {
        setUploadErrorId(assignment.id);
        onToast('error', 'Nộp bài thất bại', (err as Error).message);
      }
    } finally {
      uploadAbortRef.current = null;
      setUploadingId(null);
    }
  };

  const handleCancelUpload = () => {
    uploadAbortRef.current?.abort();
  };

  // --- Quiz Start, 10s Autosave (IndexedDB + Redis), Resume on F5, Submit ---
  const startExam = async (quizId: string) => {
    try {
      const res = await apiFetch<{
        attemptId: string;
        remainingSeconds: number;
        questions: ExamQuestion[];
      }>(`/api/quizzes/${quizId}/start`, { method: 'POST', token });

      // Initialize default shuffled order answers for ORDER questions so students can reorder with ↑ / ↓
      const initialAnswers: Record<string, any> = {};
      for (const q of res.data.questions) {
        if (q.questionType === 'ORDER' && Array.isArray(q.orderItems)) {
          initialAnswers[q.questionId] = [...q.orderItems];
        }
      }

      setActiveAttemptId(res.data.attemptId);
      setExamQuestions(res.data.questions);
      setExamAnswers(initialAnswers);
      setRemainingSeconds(res.data.remainingSeconds);
      setExamResult(null);
      localStorage.setItem(`unilms_active_attempt_${course.id}`, res.data.attemptId);
      await saveExamSnapshotLocal({
        attemptId: res.data.attemptId,
        quizId,
        courseOfferingId: course.id,
        answers: initialAnswers,
        updatedAt: new Date().toISOString(),
      });
      onToast('info', 'Bắt đầu làm bài thi', 'Hệ thống tự động lưu mỗi 10 giây vào IndexedDB & Redis.');
    } catch (err) {
      onToast('error', 'Không thể bắt đầu bài thi', (err as Error).message);
    }
  };

  const resumeExam = async (attemptId: string) => {
    try {
      const [serverRes, localSnap] = await Promise.all([
        apiFetch<{
          attemptId: string;
          status: string;
          answers: Record<string, any>;
          remainingSeconds: number;
          lastSavedAt?: string | null;
          questions: ExamQuestion[];
        }>(`/api/quizzes/${attemptId}/resume`, { token }),
        getExamSnapshotLocal(attemptId).catch(() => null),
      ]);

      if (serverRes.data.status !== 'IN_PROGRESS') {
        localStorage.removeItem(`unilms_active_attempt_${course.id}`);
        return;
      }

      const localMs = localSnap?.updatedAt ? new Date(localSnap.updatedAt).getTime() : 0;
      const serverMs = serverRes.data.lastSavedAt
        ? new Date(serverRes.data.lastSavedAt).getTime()
        : 0;
      const preferLocal = Boolean(localSnap && (serverMs === 0 || localMs >= serverMs));

      const mergedAnswers = preferLocal
        ? {
            ...(serverRes.data.answers ?? {}),
            ...(localSnap?.answers ?? {}),
          }
        : {
            ...(localSnap?.answers ?? {}),
            ...(serverRes.data.answers ?? {}),
          };

      setActiveAttemptId(serverRes.data.attemptId);
      setExamQuestions(serverRes.data.questions);
      setExamAnswers(mergedAnswers);
      setRemainingSeconds(serverRes.data.remainingSeconds);

      if (preferLocal && Object.keys(mergedAnswers).length > 0) {
        // Push newer offline local edits back to Redis immediately upon reconnect
        void apiFetch(`/api/quizzes/${attemptId}/autosave`, {
          method: 'POST',
          token,
          body: { answers: mergedAnswers },
        }).catch(() => undefined);
      }

      setLastSavedText(
        `Đã khôi phục phiên thi từ ${preferLocal ? 'IndexedDB (ưu tiên bản mới hơn) & Redis' : 'Redis & IndexedDB'} lúc ${new Date().toLocaleTimeString('vi-VN')}`,
      );
    } catch {
      localStorage.removeItem(`unilms_active_attempt_${course.id}`);
    }
  };

  // Immediate IndexedDB persistence whenever student selects or edits any answer (QAS-3 / NFR-07)
  useEffect(() => {
    if (!activeAttemptId) return;
    void saveExamSnapshotLocal({
      attemptId: activeAttemptId,
      quizId: '',
      courseOfferingId: course.id,
      answers: examAnswers,
      updatedAt: new Date().toISOString(),
    }).catch(() => undefined);
  }, [activeAttemptId, examAnswers, course.id]);

  // Server-synced 1s countdown timer
  useEffect(() => {
    if (!activeAttemptId || remainingSeconds <= 0) return;
    const t = window.setInterval(() => {
      setRemainingSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [activeAttemptId, remainingSeconds > 0]);

  // 10-second parallel autosave to IndexedDB + Redis API
  useEffect(() => {
    if (!activeAttemptId) return;
    const t = window.setInterval(async () => {
      const nowTime = new Date().toLocaleTimeString('vi-VN');
      const currentAnswers = examAnswersRef.current;
      try {
        await saveExamSnapshotLocal({
          attemptId: activeAttemptId,
          quizId: '',
          courseOfferingId: course.id,
          answers: currentAnswers,
          updatedAt: new Date().toISOString(),
        });
        await apiFetch(`/api/quizzes/${activeAttemptId}/autosave`, {
          method: 'POST',
          token,
          body: { answers: currentAnswers },
        });
        setLastSavedText(`Đã tự động lưu vào máy & máy chủ (IndexedDB + Redis) lúc ${nowTime}`);
      } catch {
        setLastSavedText(`Mất kết nối — Đã lưu cục bộ (IndexedDB) lúc ${nowTime}`);
      }
    }, 10000);
    return () => window.clearInterval(t);
  }, [activeAttemptId, course.id, token]);

  const submitExam = async () => {
    if (!activeAttemptId) return;
    try {
      // Flush latest answers first
      await apiFetch(`/api/quizzes/${activeAttemptId}/autosave`, {
        method: 'POST',
        token,
        body: { answers: examAnswers },
      }).catch(() => undefined);

      const res = await apiFetch<{ score: number; maxScore: number }>(
        `/api/quizzes/${activeAttemptId}/submit`,
        { method: 'POST', token },
      );
      setExamResult(res.data);
      localStorage.removeItem(`unilms_active_attempt_${course.id}`);
      await deleteExamSnapshotLocal(activeAttemptId).catch(() => undefined);
      setActiveAttemptId(null);
      await loadMyAttempts();
      onToast('success', 'Đã nộp bài thi', `Kết quả: ${res.data.score} / 10 điểm.`);
    } catch (err) {
      onToast('error', 'Nộp bài thi thất bại', (err as Error).message);
    }
  };

  // --- Forum Actions ---
  const handleCreateTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTopicTitle.trim() || !newTopicBody.trim()) {
      onToast('error', 'Thiếu thông tin', 'Vui lòng nhập tiêu đề và nội dung chủ đề.');
      return;
    }
    try {
      await apiFetch('/api/forum/topics', {
        method: 'POST',
        token,
        body: {
          courseOfferingId: course.id,
          semesterId: course.semesterId,
          title: newTopicTitle.trim(),
          body: newTopicBody.trim(),
          tags: newTopicTags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
      });
      setNewTopicTitle('');
      setNewTopicBody('');
      setNewTopicTags('');
      onToast('success', 'Đã đăng chủ đề thảo luận');
      await loadForumAndGradebook(tagFilter);
    } catch (err) {
      onToast('error', 'Đăng bài thất bại', (err as Error).message);
    }
  };

  const handleReply = async (topicId: string) => {
    const body = (replyText[topicId] ?? '').trim();
    if (!body) return;
    try {
      await apiFetch(`/api/forum/topics/${topicId}/replies`, {
        method: 'POST',
        token,
        body: { body },
      });
      setReplyText((prev) => ({ ...prev, [topicId]: '' }));
      await loadForumAndGradebook(tagFilter);
    } catch (err) {
      onToast('error', 'Gửi phản hồi thất bại', (err as Error).message);
    }
  };

  const handleUpvote = async (topicId: string) => {
    await apiFetch(`/api/forum/topics/${topicId}/upvote`, { method: 'POST', token });
    await loadForumAndGradebook(tagFilter);
  };

  const handleTogglePinTopic = async (topicId: string, nextPinned: boolean) => {
    try {
      await apiFetch(`/api/forum/topics/${topicId}/pin`, {
        method: 'PATCH',
        token,
        body: { isPinned: nextPinned },
      });
      onToast('success', nextPinned ? 'Đã ghim chủ đề lên đầu' : 'Đã bỏ ghim chủ đề');
      await loadForumAndGradebook(tagFilter);
    } catch (err) {
      onToast('error', 'Thao tác ghim thất bại', (err as Error).message);
    }
  };

  const handleDeleteTopic = async (topicId: string, title: string) => {
    if (!window.confirm(`Xác nhận xóa chủ đề thảo luận "${title}"?`)) return;
    try {
      await apiFetch(`/api/forum/topics/${topicId}`, {
        method: 'DELETE',
        token,
      });
      onToast('success', 'Đã xóa chủ đề thảo luận');
      await loadForumAndGradebook(tagFilter);
    } catch (err) {
      onToast('error', 'Xóa chủ đề thất bại', (err as Error).message);
    }
  };

  const formatTimer = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#E2E8F0] bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="mb-1.5 inline-flex items-center gap-1 text-xs font-semibold text-[#1E62B5] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Quay lại danh sách lớp
          </button>
          <h1 className="text-lg font-bold text-slate-900">
            {course.code} — {course.title}
          </h1>
          <p className="text-xs text-slate-600">
            Học kỳ: {course.semesterId} · Giảng viên: {course.instructorName}
          </p>
        </div>

        {progress && (
          <div className="w-full sm:w-56">
            <div className="flex justify-between text-xs font-medium text-slate-700">
              <span>Tiến độ học tập</span>
              <span className="font-semibold text-[#1E62B5]">{progress.completionPercent}%</span>
            </div>
            <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full bg-[#1E62B5] transition-all"
                style={{ width: `${progress.completionPercent}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-[#E2E8F0]">
        {[
          { id: 'lessons', label: 'Bài giảng' },
          { id: 'assignments', label: 'Bài tập' },
          { id: 'quizzes', label: 'Thi trực tuyến' },
          { id: 'forum', label: 'Diễn đàn & Sổ điểm' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as TabId)}
            className={`border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? 'border-[#1E62B5] text-[#1E62B5]'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: BÀI GIẢNG */}
      {activeTab === 'lessons' && (
        <div className="space-y-4">
          {testMode && treeCache && (
            <div className="flex items-center justify-between rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs">
              <span className="text-slate-600">Kiểm chứng Redis Cache-Aside (Cây bài giảng):</span>
              <span
                className={`rounded px-2 py-0.5 font-mono font-semibold ${
                  treeCache === 'HIT'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                Cache: {treeCache}
              </span>
            </div>
          )}

          {tree.length === 0 ? (
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 text-center text-sm text-slate-500">
              Chưa có bài giảng cho lớp học phần này.
            </div>
          ) : (
            tree.map((section) => (
              <div
                key={section.id}
                className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-white"
              >
                <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-sm font-semibold text-slate-900">
                  {section.title}
                </div>
                <div className="divide-y divide-[#E2E8F0]">
                  {section.children.map((lesson) => {
                    const done = progress?.completedLessonIds.includes(lesson.id) ?? false;
                    return (
                      <div
                        key={lesson.id}
                        className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex items-start gap-3">
                          {lesson.resourceType === 'VIDEO_LINK' ? (
                            <PlayCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#1E62B5]" />
                          ) : (
                            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#1E62B5]" />
                          )}
                          <div>
                            <button
                              type="button"
                              onClick={() => handleViewLesson(lesson.id)}
                              className="text-left text-sm font-medium text-slate-900 hover:text-[#1E62B5] hover:underline"
                            >
                              {lesson.title}
                            </button>
                            <div className="mt-0.5 text-xs text-slate-500">
                              Loại: {lesson.resourceType} · Nguồn: {lesson.resourceUrl}
                              {lesson.prerequisiteLessonId && (
                                <span className="ml-2 text-amber-700">
                                  (Yêu cầu hoàn thành trước: {lesson.prerequisiteLessonId})
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={loadingLessonId === lesson.id}
                            onClick={() => handleViewLesson(lesson.id, false)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-[#1E62B5] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white disabled:opacity-50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            {loadingLessonId === lesson.id ? 'Đang mở...' : 'Xem bài giảng'}
                          </button>

                          {lesson.resourceType !== 'VIDEO_LINK' && (
                            <button
                              type="button"
                              disabled={loadingLessonId === lesson.id}
                              onClick={() => handleViewLesson(lesson.id, true)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-semibold text-[#1E62B5] hover:border-[#1E62B5] hover:bg-[#EFF6FF] disabled:opacity-50"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              Hỏi AI
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={done}
                            onClick={() => handleCompleteLesson(lesson.id)}
                            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                              done
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-[#1E62B5] text-white hover:bg-[#174E93]'
                            }`}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {done ? 'Đã hoàn thành' : 'Đánh dấu hoàn thành'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
          {/* Lesson Viewer Modal + AI Tutor (RAG mini) */}
          {viewingLesson && (() => {
            const currentAiStatus = aiStatusByModule[viewingLesson.lessonId];
            const currentAiMessages = aiMessagesByModule[viewingLesson.lessonId] ?? [];
            const isGemini = currentAiStatus?.provider === 'gemini';
            return (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4">
                <div
                  className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-lg border border-[#E2E8F0] bg-white shadow-xl transition-all ${
                    aiOpen ? 'max-w-6xl' : 'max-w-4xl'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
                    <div className="min-w-0 flex-1 pr-2">
                      <h3 className="truncate text-sm font-bold text-slate-900">
                        {viewingLesson.title}
                      </h3>
                      <div className="text-[11px] text-slate-500">
                        Định dạng: {viewingLesson.type}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const next = !aiOpen;
                          setAiOpen(next);
                          if (next) {
                            setAiMobileTab('ai');
                            void loadLessonAiStatus(viewingLesson.lessonId);
                          } else {
                            setAiMobileTab('doc');
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                          aiOpen
                            ? 'bg-[#1E62B5] text-white hover:bg-[#174E93]'
                            : 'border border-[#1E62B5] bg-[#EFF6FF] text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white'
                        }`}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Hỏi AI về bài học
                      </button>

                      {viewingLesson.url && (
                        <a
                          href={viewingLesson.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">Mở tab mới</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setViewingLesson(null);
                          setAiOpen(false);
                          setAiError(null);
                          setExpandedCitationKeys({});
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-slate-200"
                        aria-label="Đóng cửa sổ xem bài giảng"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Mobile tab switcher (< lg) when AI Tutor is open */}
                  {aiOpen && (
                    <div className="flex border-b border-[#E2E8F0] bg-[#F8FAFC] lg:hidden">
                      <button
                        type="button"
                        onClick={() => setAiMobileTab('doc')}
                        className={`flex-1 py-2 text-xs font-semibold ${
                          aiMobileTab === 'doc'
                            ? 'border-b-2 border-[#1E62B5] bg-white text-[#1E62B5]'
                            : 'text-slate-600'
                        }`}
                      >
                        Tài liệu bài giảng
                      </button>
                      <button
                        type="button"
                        onClick={() => setAiMobileTab('ai')}
                        className={`flex-1 py-2 text-xs font-semibold ${
                          aiMobileTab === 'ai'
                            ? 'border-b-2 border-[#1E62B5] bg-white text-[#1E62B5]'
                            : 'text-slate-600'
                        }`}
                      >
                        Trợ lý AI Tutor
                      </button>
                    </div>
                  )}

                  <div
                    className={`flex-1 overflow-hidden ${
                      aiOpen ? 'grid grid-cols-1 lg:grid-cols-2' : 'flex flex-col'
                    }`}
                  >
                    {/* Left: Document Viewer */}
                    <div
                      className={`overflow-y-auto p-4 ${
                        aiOpen && aiMobileTab !== 'doc' ? 'hidden lg:block' : 'block'
                      } ${aiOpen ? 'lg:border-r lg:border-[#E2E8F0]' : ''}`}
                    >
                      {!viewingLesson.existsOnS3 ? (
                        <div className="rounded-md border border-amber-300 bg-amber-50 p-6 text-center text-sm text-amber-900">
                          <p className="font-semibold">
                            Tài liệu mẫu — hãy tải tệp PDF thật ở trang Giảng viên để xem nội dung trực tiếp.
                          </p>
                          <p className="mt-1 text-xs text-amber-800">
                            Vào Không gian Giảng viên → Cây bài giảng → Thêm bài học và chọn tệp PDF/Slide từ máy tính để upload lên SeaweedFS S3.
                          </p>
                        </div>
                      ) : viewingLesson.type === 'PDF' ? (
                        <iframe
                          src={viewingLesson.url}
                          title={viewingLesson.title}
                          className="h-[62vh] w-full rounded border border-[#E2E8F0]"
                        />
                      ) : (
                        <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center space-y-3">
                          <p className="text-sm text-slate-700">
                            {viewingLesson.isExternal
                              ? 'Đây là liên kết bài giảng Video bên ngoài.'
                              : 'Tệp Slide/Tài liệu đã sẵn sàng từ SeaweedFS S3 (Presigned GET URL).'}
                          </p>
                          <a
                            href={viewingLesson.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E62B5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174E93]"
                          >
                            <ExternalLink className="h-4 w-4" />
                            Mở tài liệu / Video trong tab mới
                          </a>
                        </div>
                      )}
                    </div>

                    {/* Right: AI Tutor Panel */}
                    {aiOpen && (
                      <div
                        className={`flex h-[68vh] lg:h-[66vh] flex-col bg-white ${
                          aiMobileTab !== 'ai' ? 'hidden lg:flex' : 'flex'
                        }`}
                      >
                        {/* AI Status Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                            <Sparkles className="h-3.5 w-3.5 text-[#1E62B5]" />
                            <span>AI Tutor (RAG học liệu)</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="rounded-full border border-[#E2E8F0] bg-white px-2 py-0.5 font-medium text-slate-600">
                              {currentAiStatus?.indexed
                                ? `Đã lập chỉ mục ${currentAiStatus.chunkCount} đoạn`
                                : 'Tự động lập chỉ mục khi hỏi'}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 font-semibold ${
                                isGemini
                                  ? 'bg-[#EFF6FF] text-[#1E62B5] border border-[#1E62B5]/30'
                                  : 'bg-slate-100 text-slate-700 border border-[#E2E8F0]'
                              }`}
                            >
                              {isGemini ? 'AI: Gemini' : 'Chế độ trích xuất cục bộ'}
                            </span>
                          </div>
                        </div>

                        {/* Quick Prompt Suggestions */}
                        <div className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] bg-white px-4 py-2">
                          {AI_QUICK_PROMPTS.map((prompt) => (
                            <button
                              key={prompt}
                              type="button"
                              disabled={aiLoading}
                              onClick={() => void handleAskLessonAi(prompt)}
                              className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-[#1E62B5] hover:bg-[#EFF6FF] hover:text-[#1E62B5] disabled:opacity-50"
                            >
                              {prompt}
                            </button>
                          ))}
                        </div>

                        {/* Chat History */}
                        <div className="flex-1 space-y-3 overflow-y-auto p-4">
                          {currentAiMessages.length === 0 ? (
                            <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-4 text-center text-xs text-slate-600">
                              <p className="font-semibold text-slate-800">
                                Đặt câu hỏi về nội dung bài giảng này
                              </p>
                              <p className="mt-1">
                                Trợ lý AI sẽ trích xuất các đoạn liên quan trực tiếp từ học liệu và trả lời kèm nguồn trích dẫn để bạn dễ đối chiếu.
                              </p>
                            </div>
                          ) : (
                            currentAiMessages.map((msg) => (
                              <div
                                key={msg.id}
                                className={`flex flex-col ${
                                  msg.role === 'user' ? 'items-end' : 'items-start'
                                }`}
                              >
                                <div
                                  className={`max-w-[92%] rounded-lg px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                                    msg.role === 'user'
                                      ? 'bg-[#1E62B5] text-white'
                                      : 'border border-[#E2E8F0] bg-[#F8FAFC] text-slate-800'
                                  }`}
                                >
                                  {msg.text}
                                </div>

                                {msg.role === 'assistant' && msg.citations && msg.citations.length > 0 && (
                                  <div className="mt-1.5 w-full max-w-[92%] space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-1">
                                      {msg.citations.map((cit, idx) => {
                                        const cKey = `${msg.id}-${idx}`;
                                        const isExpanded = Boolean(expandedCitationKeys[cKey]);
                                        return (
                                          <button
                                            key={cKey}
                                            type="button"
                                            title="Bấm để xem đoạn trích nguyên văn đối chiếu"
                                            onClick={() =>
                                              setExpandedCitationKeys((prev) => ({
                                                ...prev,
                                                [cKey]: !prev[cKey],
                                              }))
                                            }
                                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                              isExpanded
                                                ? 'border-[#1E62B5] bg-[#1E62B5] text-white'
                                                : 'border-[#E2E8F0] bg-white text-slate-600 hover:border-[#1E62B5] hover:bg-[#EFF6FF] hover:text-[#1E62B5]'
                                            }`}
                                          >
                                            <span>{cit.sourceLabel}</span>
                                            {isExpanded ? (
                                              <ChevronUp className="h-2.5 w-2.5" />
                                            ) : (
                                              <ChevronDown className="h-2.5 w-2.5" />
                                            )}
                                          </button>
                                        );
                                      })}
                                    </div>

                                    {msg.citations.map((cit, idx) => {
                                      const cKey = `${msg.id}-${idx}`;
                                      if (!expandedCitationKeys[cKey]) return null;
                                      return (
                                        <div
                                          key={`${cKey}-snippet`}
                                          className="rounded-md border border-[#E2E8F0] bg-white p-2.5 text-[11px] text-slate-700"
                                        >
                                          <div className="mb-1 flex items-center justify-between">
                                            <span className="font-semibold text-[#1E62B5]">
                                              Trích nguyên văn — {cit.sourceLabel}
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setExpandedCitationKeys((prev) => ({
                                                  ...prev,
                                                  [cKey]: false,
                                                }))
                                              }
                                              className="text-[10px] text-slate-400 hover:text-slate-600"
                                            >
                                              Thu gọn
                                            </button>
                                          </div>
                                          <p className="whitespace-pre-wrap break-words leading-relaxed">
                                            {cit.snippet}
                                          </p>
                                        </div>
                                      );
                                    })}

                                    <div className="text-[10px] text-slate-400">
                                      {msg.fallbackUsed
                                        ? 'Chế độ trích xuất cục bộ'
                                        : `AI: ${msg.provider} (${msg.model})`}
                                      {typeof msg.durationMs === 'number' ? ` · ${msg.durationMs}ms` : ''}
                                    </div>
                                  </div>
                                )}
                              </div>
                            ))
                          )}

                          {aiLoading && (
                            <div className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-slate-600">
                              <Sparkles className="h-3.5 w-3.5 animate-pulse text-[#1E62B5]" />
                              <span>Đang phân tích học liệu và tổng hợp câu trả lời...</span>
                            </div>
                          )}

                          {aiError && (
                            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                              <span className="break-words">{aiError}</span>
                            </div>
                          )}
                        </div>

                        {/* Input Form & Disclaimer */}
                        <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2">
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleAskLessonAi();
                            }}
                            className="flex items-center gap-2"
                          >
                            <input
                              type="text"
                              value={aiInput}
                              onChange={(e) => setAiInput(e.target.value)}
                              disabled={aiLoading}
                              maxLength={500}
                              placeholder="Nhập câu hỏi về nội dung bài học..."
                              className="flex-1 rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1E62B5] focus:outline-none disabled:bg-slate-100"
                            />
                            <button
                              type="submit"
                              disabled={aiLoading || aiInput.trim().length < 3}
                              className="inline-flex items-center gap-1 rounded-md bg-[#1E62B5] px-3 py-2 text-xs font-semibold text-white hover:bg-[#174E93] disabled:opacity-50"
                            >
                              <Send className="h-3.5 w-3.5" />
                              <span>Gửi</span>
                            </button>
                          </form>
                          <p className="text-[10px] text-slate-500">
                            Câu trả lời AI được tạo dựa trên học liệu của bài học — sinh viên cần đối chiếu lại tài liệu gốc.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
                    <button
                      type="button"
                      onClick={() => {
                        setViewingLesson(null);
                        setAiOpen(false);
                        setAiError(null);
                      }}
                      className="rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Đóng
                    </button>
                    <button
                      type="button"
                      disabled={progress?.completedLessonIds.includes(viewingLesson.lessonId) ?? false}
                      onClick={async () => {
                        await handleCompleteLesson(viewingLesson.lessonId);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold ${
                        progress?.completedLessonIds.includes(viewingLesson.lessonId)
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-[#1E62B5] text-white hover:bg-[#174E93]'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {progress?.completedLessonIds.includes(viewingLesson.lessonId)
                        ? 'Đã hoàn thành bài học'
                        : 'Hoàn thành bài học'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* TAB 2: BÀI TẬP (WEB CRYPTO SHA-256 + DIRECT S3 PRESIGNED PUT) */}
      {activeTab === 'assignments' && (
        <div className="space-y-4">
          {assignments.length === 0 ? (
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 text-center text-sm text-slate-500">
              Chưa có bài tập cho lớp học phần này.
            </div>
          ) : (
            assignments.map((a) => {
              const pct = uploadProgress[a.id] ?? 0;
              const receipt = receipts[a.id];
              const nowMs = Date.now();
              const softMs = new Date(a.softDeadline).getTime();
              const hardMs = new Date(a.hardDeadline).getTime();
              const isClosed = nowMs > hardMs;
              const isLateWindow = !isClosed && nowMs > softMs;

              return (
                <div
                  key={a.id}
                  className="rounded-lg border border-[#E2E8F0] bg-white p-5 space-y-3"
                >
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <h3 className="text-base font-semibold text-slate-900">{a.title}</h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {receipt && (
                        <>
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Đã nộp · {receipt.status}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 text-xs font-semibold ${
                              receipt.isLate
                                ? 'border border-amber-300 bg-amber-50 text-amber-800'
                                : 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {receipt.isLate ? 'Nộp muộn' : 'Đúng hạn'}
                          </span>
                        </>
                      )}
                      {isClosed && (
                        <span className="rounded border border-red-300 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
                          Đã đóng (Quá hạn nộp)
                        </span>
                      )}
                      {isLateWindow && (
                        <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                          Đang trong thời gian nộp muộn
                        </span>
                      )}
                      <span className="rounded bg-[#EFF6FF] px-2 py-0.5 text-xs font-semibold text-[#1E62B5]">
                        Trọng số {a.weightPercent}% · {a.gradingMode}
                      </span>
                    </div>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-sm text-slate-600">{a.instructions}</p>
                  <div className="text-xs text-slate-500">
                    Hạn nộp: <strong className="text-slate-700">{new Date(a.softDeadline).toLocaleString('vi-VN')}</strong> · Hạn đóng:{' '}
                    <strong className="text-slate-700">{new Date(a.hardDeadline).toLocaleString('vi-VN')}</strong> · Định dạng:{' '}
                    {a.allowedExtensions.join(', ')}
                  </div>

                  {isLateWindow && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      Đã quá hạn nộp — bài nộp lúc này sẽ bị tính là <strong>Nộp muộn</strong> (đóng vào{' '}
                      <strong>{new Date(a.hardDeadline).toLocaleString('vi-VN')}</strong>).
                    </div>
                  )}

                  <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center">
                    <input
                      type="file"
                      disabled={isClosed || uploadingId === a.id}
                      onChange={(e) =>
                        setSelectedFiles((prev) => ({
                          ...prev,
                          [a.id]: e.target.files?.[0] ?? null,
                        }))
                      }
                      className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-[#E2E8F0] file:bg-[#F8FAFC] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-[#EFF6FF] disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={isClosed || uploadingId === a.id}
                      onClick={() => handleSubmitAssignment(a)}
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-[#1E62B5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174E93] disabled:cursor-not-allowed disabled:bg-slate-400"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {isClosed
                        ? 'Đã đóng nộp bài'
                        : uploadingId === a.id
                          ? 'Đang tính SHA-256 & Tải lên...'
                          : receipt
                            ? 'Nộp lại / Cập nhật bài'
                            : 'Nộp bài (Presigned PUT)'}
                    </button>
                  </div>

                  {(pct > 0 || uploadErrorId === a.id) && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-600">
                        <span>Tiến độ tải trực tiếp lên SeaweedFS S3</span>
                        <div className="flex items-center gap-2">
                          <span>{pct}%</span>
                          {uploadingId === a.id && (
                            <button
                              type="button"
                              onClick={handleCancelUpload}
                              className="rounded border border-red-300 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                            >
                              Hủy tải
                            </button>
                          )}
                          {uploadErrorId === a.id && uploadingId !== a.id && (
                            <button
                              type="button"
                              onClick={() => handleSubmitAssignment(a)}
                              className="rounded border border-[#1E62B5] bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#1E62B5] hover:bg-[#1E62B5] hover:text-white"
                            >
                              Thử lại
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                        <div className="h-full bg-[#1E62B5]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  )}

                  {receipt && (
                    <div className="rounded-md border border-[#1E62B5]/30 bg-[#EFF6FF] p-3 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[#1E62B5]">
                        <span>Biên nhận nộp bài điện tử</span>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                              receipt.isLate
                                ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            }`}
                          >
                            {receipt.isLate ? 'Nộp muộn' : 'Đúng hạn'}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                              receipt.status === 'VERIFIED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : receipt.status === 'QUARANTINED'
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {receipt.status}
                          </span>
                        </div>
                      </div>
                      <div className="font-mono text-[11px] text-slate-700">
                        SubmissionId: {receipt.submissionId}
                      </div>
                      <div className="break-all font-mono text-[11px] text-slate-700">
                        SHA-256: {receipt.sha256}
                      </div>
                      <div className="text-[11px] text-slate-600">
                        Server Timestamp: {new Date(receipt.serverTimestamp).toLocaleString('vi-VN')}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: THI TRỰC TUYẾN (REDIS WRITE-BEHIND + INDEXEDDB) */}
      {activeTab === 'quizzes' && (
        <div className="space-y-4">
          {activeAttemptId ? (
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-5 space-y-4">
              <div className="flex flex-col gap-2 border-b border-[#E2E8F0] pb-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Đang làm bài thi trực tuyến</h3>
                  <p className="text-xs text-slate-500">
                    {lastSavedText || 'Tự động lưu mỗi 10 giây vào IndexedDB & Redis'}
                  </p>
                </div>
                <div className="inline-flex items-center gap-1.5 rounded-md border border-[#1E62B5]/30 bg-[#EFF6FF] px-3 py-1.5 font-mono text-sm font-bold text-[#1E62B5]">
                  <Clock className="h-4 w-4" />
                  {formatTimer(remainingSeconds)}
                </div>
              </div>

              {/* Question Navigator Grid */}
              <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="mb-2 flex items-center justify-between text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">Danh sách câu hỏi (Chuyển nhanh)</span>
                  <span>
                    Đã trả lời: <strong>{Object.keys(examAnswers).length}</strong> / {examQuestions.length}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {examQuestions.map((q, idx) => {
                    const answered = Boolean(examAnswers[q.questionId]);
                    return (
                      <a
                        key={q.questionId}
                        href={`#exam-q-${idx + 1}`}
                        className={`flex h-8 w-8 items-center justify-center rounded border text-xs font-semibold transition-colors ${
                          answered
                            ? 'border-[#1E62B5] bg-[#1E62B5] text-white'
                            : 'border-[#E2E8F0] bg-white text-slate-700 hover:border-[#1E62B5]'
                        }`}
                      >
                        {idx + 1}
                      </a>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-4">
                {examQuestions.map((q, idx) => {
                  const qType = q.questionType ?? 'SINGLE';
                  const typeLabelMap: Record<string, string> = {
                    SINGLE: 'Chọn 1 đáp án',
                    MULTI: 'Chọn nhiều đáp án',
                    TF: 'Đúng / Sai',
                    MATCH: 'Ghép cặp',
                    ORDER: 'Sắp xếp thứ tự',
                  };

                    const normalizedPoints =
                      examQuestions.length > 0
                        ? Math.round((10 / examQuestions.length) * 100) / 100
                        : 0;

                    return (
                    <div
                      id={`exam-q-${idx + 1}`}
                      key={q.questionId}
                      className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-semibold text-slate-900">
                          Câu {idx + 1} ({normalizedPoints}đ): {q.prompt}
                        </div>
                        <span className="rounded bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#1E62B5]">
                          {typeLabelMap[qType] ?? qType}
                        </span>
                      </div>

                      {/* SINGLE: Radio buttons */}
                      {qType === 'SINGLE' && (
                        <div className="mt-2.5 space-y-1.5">
                          {q.options.map((opt) => (
                            <label
                              key={opt.id}
                              className="flex cursor-pointer items-center gap-2 rounded border border-[#E2E8F0] bg-white px-3 py-2 text-sm hover:border-[#1E62B5]"
                            >
                              <input
                                type="radio"
                                name={q.questionId}
                                checked={examAnswers[q.questionId] === opt.id}
                                onChange={() =>
                                  setExamAnswers((prev) => ({ ...prev, [q.questionId]: opt.id }))
                                }
                                className="accent-[#1E62B5]"
                              />
                              <span>
                                <strong>{opt.id}.</strong> {opt.text}
                              </span>
                            </label>
                          ))}
                        </div>
                      )}

                      {/* MULTI: Checkboxes */}
                      {qType === 'MULTI' && (
                        <div className="mt-2.5 space-y-1.5">
                          {q.options.map((opt) => {
                            const selectedList: string[] = Array.isArray(examAnswers[q.questionId])
                              ? examAnswers[q.questionId]
                              : [];
                            const checked = selectedList.includes(opt.id);
                            return (
                              <label
                                key={opt.id}
                                className="flex cursor-pointer items-center gap-2 rounded border border-[#E2E8F0] bg-white px-3 py-2 text-sm hover:border-[#1E62B5]"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const next = checked
                                      ? selectedList.filter((id) => id !== opt.id)
                                      : [...selectedList, opt.id];
                                    setExamAnswers((prev) => ({ ...prev, [q.questionId]: next }));
                                  }}
                                  className="accent-[#1E62B5]"
                                />
                                <span>
                                  <strong>{opt.id}.</strong> {opt.text}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}

                      {/* TF: Statement table with Đúng / Sai buttons */}
                      {qType === 'TF' && (
                        <div className="mt-2.5 overflow-x-auto rounded border border-[#E2E8F0] bg-white">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-slate-600">
                              <tr>
                                <th className="px-3 py-2">Nhận định</th>
                                <th className="w-36 px-3 py-2 text-center">Lựa chọn</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {(q.statements ?? []).map((st) => {
                                const currentMap: Record<string, string> =
                                  (examAnswers[q.questionId] as Record<string, string>) ?? {};
                                const val = currentMap[st.id];
                                return (
                                  <tr key={st.id}>
                                    <td className="px-3 py-2 text-sm text-slate-800">{st.text}</td>
                                    <td className="px-3 py-2 text-center">
                                      <div className="inline-flex gap-1.5">
                                        {(['Đúng', 'Sai'] as const).map((choice) => (
                                          <button
                                            key={choice}
                                            type="button"
                                            onClick={() =>
                                              setExamAnswers((prev) => ({
                                                ...prev,
                                                [q.questionId]: {
                                                  ...((prev[q.questionId] as Record<string, string>) ?? {}),
                                                  [st.id]: choice,
                                                },
                                              }))
                                            }
                                            className={`rounded border px-2.5 py-1 text-xs font-semibold ${
                                              val === choice
                                                ? 'border-[#1E62B5] bg-[#1E62B5] text-white'
                                                : 'border-[#E2E8F0] bg-white text-slate-700 hover:border-[#1E62B5]'
                                            }`}
                                          >
                                            {choice}
                                          </button>
                                        ))}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* MATCH: HTML5 Drag & Drop (Pool -> 2-column Target Group Boxes) */}
                      {qType === 'MATCH' && (() => {
                        const currentMap: Record<string, string> =
                          (examAnswers[q.questionId] as Record<string, string>) ?? {};
                        const leftItems = q.leftItems ?? [];
                        const targetGroups = Array.from(new Set(q.rightOptions ?? []));
                        const unassignedItems = leftItems.filter((item) => !currentMap[item.id]);
                        const poolZoneKey = `${q.questionId}::POOL`;

                        const assignItemToGroup = (itemId: string, groupName: string | null) => {
                          setExamAnswers((prev) => {
                            const nextMap = {
                              ...((prev[q.questionId] as Record<string, string>) ?? {}),
                            };
                            if (groupName === null) {
                              delete nextMap[itemId];
                            } else {
                              nextMap[itemId] = groupName;
                            }
                            return { ...prev, [q.questionId]: nextMap };
                          });
                        };

                        return (
                          <div className="mt-3 space-y-3">
                            {/* Top Zone: Unassigned Items Pool */}
                            <div
                              onDragOver={(e) => {
                                e.preventDefault();
                                if (draggedMatch?.questionId === q.questionId) {
                                  setDragOverZone(poolZoneKey);
                                }
                              }}
                              onDragLeave={() => {
                                if (dragOverZone === poolZoneKey) setDragOverZone(null);
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                setDragOverZone(null);
                                const droppedId =
                                  e.dataTransfer.getData('text/plain') || draggedMatch?.itemId;
                                if (droppedId && draggedMatch?.questionId === q.questionId) {
                                  assignItemToGroup(droppedId, null);
                                }
                                setDraggedMatch(null);
                              }}
                              className={`rounded-md border-2 border-dashed p-3 transition-colors ${
                                dragOverZone === poolZoneKey
                                  ? 'border-[#1E62B5] bg-[#EFF6FF]'
                                  : 'border-[#CBD5E1] bg-white'
                              }`}
                            >
                              <div className="mb-2 flex items-center justify-between text-xs">
                                <span className="font-semibold text-slate-700">
                                  Kho thành phần chưa phân loại (Kéo thả xuống các nhóm bên dưới)
                                </span>
                                <span className="font-mono text-[11px] text-slate-500">
                                  Còn lại: {unassignedItems.length}/{leftItems.length}
                                </span>
                              </div>
                              {unassignedItems.length === 0 ? (
                                <div className="py-2 text-center text-xs text-emerald-700">
                                  Tất cả thành phần đã được phân loại vào các nhóm bên dưới.
                                </div>
                              ) : (
                                <div className="flex flex-wrap gap-2">
                                  {unassignedItems.map((item) => (
                                    <div
                                      key={item.id}
                                      draggable
                                      onDragStart={(e) => {
                                        e.dataTransfer.setData('text/plain', item.id);
                                        setDraggedMatch({ questionId: q.questionId, itemId: item.id });
                                      }}
                                      onDragEnd={() => {
                                        setDraggedMatch(null);
                                        setDragOverZone(null);
                                      }}
                                      className="cursor-grab select-none rounded-md border border-[#1E62B5]/40 bg-[#EFF6FF] px-3 py-1.5 text-xs font-medium text-slate-800 shadow-sm hover:border-[#1E62B5] active:cursor-grabbing"
                                    >
                                      ⋮⋮ {item.text}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Bottom Zone: 2-Column Target Group Drop Boxes */}
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                              {targetGroups.map((group) => {
                                const zoneKey = `${q.questionId}::${group}`;
                                const assignedHere = leftItems.filter(
                                  (item) => currentMap[item.id] === group,
                                );
                                const isOver = dragOverZone === zoneKey;

                                return (
                                  <div
                                    key={group}
                                    onDragOver={(e) => {
                                      e.preventDefault();
                                      if (draggedMatch?.questionId === q.questionId) {
                                        setDragOverZone(zoneKey);
                                      }
                                    }}
                                    onDragLeave={() => {
                                      if (dragOverZone === zoneKey) setDragOverZone(null);
                                    }}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      setDragOverZone(null);
                                      const droppedId =
                                        e.dataTransfer.getData('text/plain') || draggedMatch?.itemId;
                                      if (droppedId && draggedMatch?.questionId === q.questionId) {
                                        assignItemToGroup(droppedId, group);
                                      }
                                      setDraggedMatch(null);
                                    }}
                                    className={`flex min-h-[140px] flex-col rounded-md border-2 border-dashed p-3 transition-colors ${
                                      isOver
                                        ? 'border-[#1E62B5] bg-[#EFF6FF]'
                                        : 'border-[#CBD5E1] bg-white'
                                    }`}
                                  >
                                    <div className="mb-2.5 flex items-center justify-between border-b border-[#E2E8F0] pb-1.5">
                                      <span className="text-xs font-bold text-[#1E62B5]">{group}</span>
                                      <span className="rounded bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                        {assignedHere.length} mục
                                      </span>
                                    </div>

                                    {assignedHere.length === 0 ? (
                                      <div className="flex flex-1 items-center justify-center text-center text-xs text-slate-400">
                                        Kéo thả thẻ thành phần vào đây
                                      </div>
                                    ) : (
                                      <div className="flex flex-wrap gap-2">
                                        {assignedHere.map((item) => (
                                          <div
                                            key={item.id}
                                            draggable
                                            onDragStart={(e) => {
                                              e.dataTransfer.setData('text/plain', item.id);
                                              setDraggedMatch({
                                                questionId: q.questionId,
                                                itemId: item.id,
                                              });
                                            }}
                                            onDragEnd={() => {
                                              setDraggedMatch(null);
                                              setDragOverZone(null);
                                            }}
                                            className="inline-flex cursor-grab items-center gap-1.5 rounded-md border border-[#1E62B5] bg-white px-2.5 py-1 text-xs font-medium text-slate-800 shadow-sm active:cursor-grabbing"
                                          >
                                            <span>{item.text}</span>
                                            <button
                                              type="button"
                                              onClick={() => assignItemToGroup(item.id, null)}
                                              className="ml-0.5 rounded px-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                              title="Trả về kho chưa phân loại"
                                              aria-label="Trả về kho chưa phân loại"
                                            >
                                              ×
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}

                      {/* ORDER: Shuffled steps with ↑ / ↓ buttons */}
                      {qType === 'ORDER' && (
                        <div className="mt-2.5 space-y-1.5">
                          {(
                            (Array.isArray(examAnswers[q.questionId])
                              ? examAnswers[q.questionId]
                              : q.orderItems ?? []) as string[]
                          ).map((step, sIdx, arr) => (
                            <div
                              key={`${step}-${sIdx}`}
                              className="flex items-center justify-between gap-2 rounded border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                            >
                              <div className="flex items-center gap-2">
                                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#EFF6FF] font-mono text-xs font-bold text-[#1E62B5]">
                                  {sIdx + 1}
                                </span>
                                <span className="text-slate-800">{step}</span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  disabled={sIdx === 0}
                                  onClick={() => {
                                    const copy = [...arr];
                                    [copy[sIdx - 1], copy[sIdx]] = [copy[sIdx], copy[sIdx - 1]];
                                    setExamAnswers((prev) => ({ ...prev, [q.questionId]: copy }));
                                  }}
                                  className="rounded border border-[#E2E8F0] px-2 py-0.5 text-xs font-bold text-slate-700 hover:border-[#1E62B5] hover:text-[#1E62B5] disabled:opacity-30"
                                  aria-label="Di chuyển lên"
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  disabled={sIdx === arr.length - 1}
                                  onClick={() => {
                                    const copy = [...arr];
                                    [copy[sIdx], copy[sIdx + 1]] = [copy[sIdx + 1], copy[sIdx]];
                                    setExamAnswers((prev) => ({ ...prev, [q.questionId]: copy }));
                                  }}
                                  className="rounded border border-[#E2E8F0] px-2 py-0.5 text-xs font-bold text-slate-700 hover:border-[#1E62B5] hover:text-[#1E62B5] disabled:opacity-30"
                                  aria-label="Di chuyển xuống"
                                >
                                  ↓
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={submitExam}
                  className="rounded-md bg-[#1E62B5] px-5 py-2 text-sm font-semibold text-white hover:bg-[#174E93]"
                >
                  Nộp bài thi
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {examResult && (
                <div className="rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
                  Kết quả bài thi vừa nộp:{' '}
                  <strong>{examResult.score} / 10 điểm</strong>
                </div>
              )}

              {quizzes.map((qz) => {
                const latestAttempt = myAttempts.find(
                  (a) => a.quizId === qz.id && a.score !== null,
                );
                return (
                  <div
                    key={qz.id}
                    className="flex flex-col gap-3 rounded-lg border border-[#E2E8F0] bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">{qz.title}</h3>
                        {latestAttempt && (
                          <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-700">
                            Điểm gần nhất: {latestAttempt.score} / 10
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Thời gian: {qz.durationMinutes} phút · Số câu: {qz.questionCount} · Chế độ:{' '}
                        {qz.shuffleStrategy}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => startExam(qz.id)}
                      className="rounded-md bg-[#1E62B5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174E93]"
                    >
                      {latestAttempt ? 'Làm lại bài thi' : 'Bắt đầu làm bài'}
                    </button>
                  </div>
                );
              })}

              {/* Student Attempt History Table */}
              <div className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Lịch sử làm bài của tôi ({myAttempts.length})
                </h3>
                {myAttempts.length === 0 ? (
                  <div className="text-xs text-slate-500">
                    Bạn chưa có lượt nộp bài thi nào trong lớp học phần này.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded border border-[#E2E8F0]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-slate-600">
                        <tr>
                          <th className="px-3 py-2">Tên đề thi</th>
                          <th className="px-3 py-2">Thời gian nộp</th>
                          <th className="px-3 py-2 text-right">Điểm (/10)</th>
                          <th className="px-3 py-2 text-center">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {myAttempts.map((att) => (
                          <tr key={att.attemptId} className="hover:bg-[#F8FAFC]">
                            <td className="px-3 py-2 font-medium text-slate-900">{att.quizTitle}</td>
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
          )}
        </div>
      )}

      {/* TAB 4: DIỄN ĐÀN & SỔ ĐIỂM */}
      {activeTab === 'forum' && (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Forum */}
          <div className="space-y-4 lg:col-span-2">
            <form
              onSubmit={handleCreateTopic}
              className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-3"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <MessageSquare className="h-4 w-4 text-[#1E62B5]" />
                Tạo chủ đề thảo luận mới
              </h3>
              <input
                type="text"
                value={newTopicTitle}
                onChange={(e) => setNewTopicTitle(e.target.value)}
                placeholder="Tiêu đề câu hỏi / thảo luận..."
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
              />
              <textarea
                rows={2}
                value={newTopicBody}
                onChange={(e) => setNewTopicBody(e.target.value)}
                placeholder="Nội dung chi tiết..."
                className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#1E62B5] focus:outline-none"
              />
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={newTopicTags}
                  onChange={(e) => setNewTopicTags(e.target.value)}
                  placeholder="Tags (cách nhau dấu phẩy, vd: architecture, s3)"
                  className="flex-1 rounded-md border border-[#E2E8F0] px-3 py-1.5 text-xs focus:border-[#1E62B5] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setNewTopicTitle('');
                    setNewTopicBody('');
                    setNewTopicTags('');
                  }}
                  className="rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-[#F8FAFC]"
                >
                  Hủy / Hoàn tác
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#1E62B5] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#174E93]"
                >
                  Đăng chủ đề
                </button>
              </div>
            </form>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={tagFilter}
                onChange={(e) => {
                  setTagFilter(e.target.value);
                  void loadForumAndGradebook(e.target.value);
                }}
                placeholder="Lọc diễn đàn theo tag..."
                className="w-60 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs focus:border-[#1E62B5] focus:outline-none"
              />
            </div>

            {[...topics]
              .sort((a, b) => Number(b.isPinned) - Number(a.isPinned))
              .map((t) => (
              <div
                key={t.id}
                className={`rounded-lg border bg-white p-4 space-y-3 ${
                  t.isPinned ? 'border-[#1E62B5]/40 bg-[#EFF6FF]/20' : 'border-[#E2E8F0]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {t.isPinned && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#1E62B5]">
                          <Pin className="h-3 w-3" /> Đã ghim
                        </span>
                      )}
                      <h4 className="text-sm font-semibold text-slate-900">{t.title}</h4>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {t.authorName} · {new Date(t.createdAt).toLocaleString('vi-VN')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {canModerateForum && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleTogglePinTopic(t.id, !t.isPinned)}
                          className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium ${
                            t.isPinned
                              ? 'border-[#1E62B5] bg-[#EFF6FF] text-[#1E62B5]'
                              : 'border-[#E2E8F0] text-slate-600 hover:border-[#1E62B5] hover:text-[#1E62B5]'
                          }`}
                        >
                          <Pin className="h-3 w-3" /> {t.isPinned ? 'Bỏ ghim' : 'Ghim'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTopic(t.id, t.title)}
                          className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                          title="Xóa chủ đề"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => handleUpvote(t.id)}
                      className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] px-2 py-1 text-xs text-slate-600 hover:border-[#1E62B5] hover:text-[#1E62B5]"
                    >
                      <ThumbsUp className="h-3 w-3" /> {t.helpfulVotes}
                    </button>
                  </div>
                </div>
                <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{t.body}</p>
                {t.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {t.tags.map((tg) => (
                      <span
                        key={tg}
                        className="rounded bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-medium text-[#1E62B5]"
                      >
                        #{tg}
                      </span>
                    ))}
                  </div>
                )}

                <div className="space-y-2 border-t border-[#E2E8F0] pt-2">
                  {t.replies.map((r) => (
                    <div key={r.id} className="rounded bg-[#F8FAFC] p-2.5 text-xs">
                      <span className="font-semibold text-slate-900">{r.authorName}: </span>
                      <span className="whitespace-pre-wrap break-words text-slate-700">{r.body}</span>
                    </div>
                  ))}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={replyText[t.id] ?? ''}
                      onChange={(e) => setReplyText((p) => ({ ...p, [t.id]: e.target.value }))}
                      placeholder="Viết câu trả lời..."
                      className="flex-1 rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs focus:border-[#1E62B5] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleReply(t.id)}
                      className="rounded bg-[#1E62B5] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#174E93]"
                    >
                      Trả lời
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Gradebook */}
          <div className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <BookOpen className="h-4 w-4 text-[#1E62B5]" />
              Sổ điểm thành phần
            </h3>
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-3">
              {gradebook ? (
                <>
                  <div className="text-xs text-slate-600">
                    Điểm trung bình lớp:{' '}
                    <strong className="text-[#1E62B5]">{gradebook.averageScore} / 10</strong>
                  </div>
                  <div className="divide-y divide-[#E2E8F0]">
                    {gradebook.entries.map((entry) => (
                      <div key={entry.submissionId} className="py-2 text-xs">
                        <div className="flex justify-between font-medium text-slate-900">
                          <span className="font-mono">{entry.submissionId.slice(0, 12)}</span>
                          <span className="font-semibold text-[#1E62B5]">
                            {entry.score !== null ? `${entry.score}/10` : 'Chưa chấm'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500">Trạng thái: {entry.status}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-500">Chưa có dữ liệu điểm.</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
