import {useEffect, useState} from 'react';
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Megaphone,
  Plus,
  Settings,
  Share2,
  Shield,
  Ticket,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  WEEKDAYS,
  apiFetch,
  downloadMaterialFile,
  formatDateTime,
  formatFileSize,
  formatShortDate,
  formatTimeRange,
  safeExternalUrl,
  uploadMaterialFile,
} from '../lib/api';
import type {
  AnalyticsSummary,
  AnnouncementItem,
  AttendanceRosterItem,
  AttendanceState,
  AuditLogItem,
  ClassMaterialItem,
  ClassSessionItem,
  ExamItem,
  ExamKind,
  ExamQuestionType,
  ExamResultRosterItem,
  GroupItem,
  ManagedUserItem,
  RecurringScheduleItem,
  RegistrationItem,
  SessionStatus,
  SignedInUser,
  StudentSummary,
  UserRole,
  UserStatus,
} from '../types/portal';

export type StaffTab =
  | 'overview'
  | 'groups'
  | 'schedules'
  | 'materials'
  | 'attendance'
  | 'announcements'
  | 'exams'
  | 'registrations'
  | 'users'
  | 'settings'
  | 'audit';

interface DaySlotDraft {
  weekday: number;
  start_time: string;
  duration_minutes: string;
}

interface ExamQuestionDraft {
  key: string;
  prompt: string;
  question_type: ExamQuestionType;
  options: string[];
  correct_answer: string;
  points: string;
}

function makeEmptyQuestionSlot(): ExamQuestionDraft {
  return {
    key: Math.random().toString(36).slice(2, 10),
    prompt: '',
    question_type: 'short_answer',
    options: ['', ''],
    correct_answer: '',
    points: '1',
  };
}

const ORDERED_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

interface StaffDashboardProps {
  user: SignedInUser;
  activeTab: StaffTab;
  setActiveTab: (tab: StaffTab) => void;
  onSessionExpired?: () => void;
}

export default function StaffDashboard({
  user,
  activeTab,
  setActiveTab,
  onSessionExpired,
}: StaffDashboardProps) {
  const isAdmin = user.role === 'admin';

  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [students, setStudents] = useState<StudentSummary[]>([]);
  const [schedules, setSchedules] = useState<RecurringScheduleItem[]>([]);
  const [sessions, setSessions] = useState<ClassSessionItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [materials, setMaterials] = useState<ClassMaterialItem[]>([]);

  // Admin state
  const [registrations, setRegistrations] = useState<RegistrationItem[]>([]);
  const [regFilter, setRegFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [managedUsers, setManagedUsers] = useState<ManagedUserItem[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | UserRole>('all');
  const [settings, setSettings] = useState<Record<string, string>>({
    school_name: 'The English Room',
    default_timezone: 'Europe/London',
    currency: 'GBP',
    support_email: '',
    enrollment_open: 'true',
    session_default_duration: '60',
  });
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditQuery, setAuditQuery] = useState('');

  // Shared feedback
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // Forms: Groups
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [enrollDraft, setEnrollDraft] = useState<Record<string, string>>({});

  // Forms: Schedules & Sessions
  const [schedGroupId, setSchedGroupId] = useState('');
  const [schedSlots, setSchedSlots] = useState<DaySlotDraft[]>([
    {weekday: 1, start_time: '18:00', duration_minutes: '60'},
  ]);
  const [schedFrom, setSchedFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [schedMeetUrl, setSchedMeetUrl] = useState('');
  const [schedWeeks, setSchedWeeks] = useState('4');

  const [sessGroupId, setSessGroupId] = useState('');
  const [sessTitle, setSessTitle] = useState('');
  const [sessStart, setSessStart] = useState('');
  const [sessDuration, setSessDuration] = useState('60');
  const [sessMeetUrl, setSessMeetUrl] = useState('');
  const [meetDrafts, setMeetDrafts] = useState<Record<string, string>>({});
  const [titleDrafts, setTitleDrafts] = useState<Record<string, string>>({});
  const [shareGroupId, setShareGroupId] = useState('');
  const [shareGroupMeetUrl, setShareGroupMeetUrl] = useState('');
  const [shareGroupTitle, setShareGroupTitle] = useState('');
  const [copiedTicketId, setCopiedTicketId] = useState<string | null>(null);
  const [scheduleWorkflow, setScheduleWorkflow] = useState<'weekly' | 'ticket' | 'broadcast'>('weekly');
  const [sessionGroupFilter, setSessionGroupFilter] = useState('all');
  const [sessionStatusFilter, setSessionStatusFilter] = useState<'all' | SessionStatus>('all');

  // Materials state
  const [matGroupId, setMatGroupId] = useState('');
  const [matTitle, setMatTitle] = useState('');
  const [matDesc, setMatDesc] = useState('');
  const [matFile, setMatFile] = useState<File | null>(null);
  const [matUploading, setMatUploading] = useState(false);
  const [matSearch, setMatSearch] = useState('');
  const [matGroupFilter, setMatGroupFilter] = useState('all');
  const [matDownloadingId, setMatDownloadingId] = useState<string | null>(null);

  // Attendance state
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [attendanceRoster, setAttendanceRoster] = useState<AttendanceRosterItem[]>([]);
  const [attendanceDraft, setAttendanceDraft] = useState<Record<string, AttendanceState>>({});

  // Announcements state
  const [annGroupId, setAnnGroupId] = useState('');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');

  // Exams state
  const [examGroupId, setExamGroupId] = useState('');
  const [examKind, setExamKind] = useState<ExamKind>('assessment');
  const [examTitle, setExamTitle] = useState('');
  const [examOpens, setExamOpens] = useState('');
  const [examCloses, setExamCloses] = useState('');
  const [examAutoPublish, setExamAutoPublish] = useState(true);
  const [examQuestions, setExamQuestions] = useState<ExamQuestionDraft[]>([makeEmptyQuestionSlot()]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [examRoster, setExamRoster] = useState<ExamResultRosterItem[]>([]);
  const [examDraft, setExamDraft] = useState<Record<string, {score: string; publish: boolean}>>({});
  const [compareStudentId, setCompareStudentId] = useState<string | null>(null);

  // Users create form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('student');
  const [newUserPass, setNewUserPass] = useState('');
  const [resetPassDraft, setResetPassDraft] = useState<Record<string, string>>({});

  function clearMessages() {
    setFeedback('');
    setError('');
  }

  async function loadCore() {
    try {
      const [anRes, grRes, stRes, scRes, seRes, annRes, exRes, matRes] = await Promise.all([
        apiFetch<{analytics: AnalyticsSummary}>('/api/manage/analytics'),
        apiFetch<{groups: GroupItem[]}>('/api/manage/groups'),
        apiFetch<{students: StudentSummary[]}>('/api/manage/students'),
        apiFetch<{schedules: RecurringScheduleItem[]}>('/api/manage/schedules'),
        apiFetch<{sessions: ClassSessionItem[]}>('/api/manage/sessions'),
        apiFetch<{announcements: AnnouncementItem[]}>('/api/announcements'),
        apiFetch<{exams: ExamItem[]}>('/api/manage/exams'),
        apiFetch<{materials: ClassMaterialItem[]}>('/api/manage/materials'),
      ]);
      setAnalytics(anRes.analytics);
      setGroups(grRes.groups);
      setStudents(stRes.students);
      setSchedules(scRes.schedules);
      setSessions(seRes.sessions);
      setAnnouncements(annRes.announcements);
      setExams(exRes.exams);
      setMaterials(matRes.materials);

      const drafts: Record<string, string> = {};
      const titles: Record<string, string> = {};
      for (const s of seRes.sessions) {
        drafts[s.id] = s.meet_url ?? '';
        titles[s.id] = s.title ?? '';
      }
      setMeetDrafts(drafts);
      setTitleDrafts(titles);

      if (!schedGroupId && grRes.groups[0]) setSchedGroupId(grRes.groups[0].id);
      if (!sessGroupId && grRes.groups[0]) setSessGroupId(grRes.groups[0].id);
      if (!shareGroupId && grRes.groups[0]) setShareGroupId(grRes.groups[0].id);
      if (!examGroupId && grRes.groups[0]) setExamGroupId(grRes.groups[0].id);
      if (!selectedSessionId && seRes.sessions[0]) setSelectedSessionId(seRes.sessions[0].id);
      if (!selectedExamId && exRes.exams[0]) setSelectedExamId(exRes.exams[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load workspace data.');
    }
  }

  async function loadAdminData() {
    if (!isAdmin) return;
    try {
      const [regRes, usrRes, setRes, logRes] = await Promise.all([
        apiFetch<{registrations: RegistrationItem[]}>(`/api/admin/registrations?status=${regFilter}`),
        apiFetch<{users: ManagedUserItem[]}>('/api/admin/users'),
        apiFetch<{settings: Record<string, string>}>('/api/admin/settings'),
        apiFetch<{logs: AuditLogItem[]}>('/api/admin/audit-logs'),
      ]);
      setRegistrations(regRes.registrations);
      setManagedUsers(usrRes.users);
      setSettings(setRes.settings);
      setAuditLogs(logRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load administration data.');
    }
  }

  useEffect(() => {
    void loadCore();
    if (isAdmin) void loadAdminData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (isAdmin) {
      void apiFetch<{registrations: RegistrationItem[]}>(`/api/admin/registrations?status=${regFilter}`)
        .then((r) => setRegistrations(r.registrations))
        .catch(() => undefined);
    }
  }, [regFilter, isAdmin]);

  useEffect(() => {
    if (!selectedSessionId) {
      setAttendanceRoster([]);
      return;
    }
    void apiFetch<{roster: AttendanceRosterItem[]}>(
      `/api/manage/sessions/${selectedSessionId}/attendance`,
    )
      .then((res) => {
        setAttendanceRoster(res.roster);
        const draft: Record<string, AttendanceState> = {};
        for (const r of res.roster) draft[r.student_id] = r.state ?? 'present';
        setAttendanceDraft(draft);
      })
      .catch(() => setAttendanceRoster([]));
  }, [selectedSessionId]);

  async function loadExamRoster(examId: string) {
    if (!examId) {
      setExamRoster([]);
      return;
    }
    try {
      const res = await apiFetch<{results: ExamResultRosterItem[]}>(`/api/manage/exams/${examId}/results`);
      setExamRoster(res.results);
      const draft: Record<string, {score: string; publish: boolean}> = {};
      for (const r of res.results) draft[r.student_id] = {score: r.score, publish: r.published};
      setExamDraft(draft);
    } catch {
      setExamRoster([]);
    }
  }

  useEffect(() => {
    setCompareStudentId(null);
    void loadExamRoster(selectedExamId);
  }, [selectedExamId]);

  // Handlers
  async function createGroup(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
    try {
      await apiFetch('/api/manage/groups', {
        method: 'POST',
        body: JSON.stringify({name: newGroupName, description: newGroupDesc}),
      });
      setNewGroupName('');
      setNewGroupDesc('');
      setFeedback('Group created.');
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group.');
    }
  }

  async function toggleGroupStatus(group: GroupItem) {
    clearMessages();
    try {
      await apiFetch(`/api/manage/groups/${group.id}`, {
        method: 'PATCH',
        body: JSON.stringify({status: group.status === 'active' ? 'archived' : 'active'}),
      });
      setFeedback(group.status === 'active' ? 'Group archived.' : 'Group restored.');
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update group.');
    }
  }

  async function addMember(groupId: string) {
    const studentId = enrollDraft[groupId];
    if (!studentId) return;
    clearMessages();
    try {
      await apiFetch(`/api/manage/groups/${groupId}/members`, {
        method: 'POST',
        body: JSON.stringify({student_id: studentId}),
      });
      setEnrollDraft((prev) => ({...prev, [groupId]: ''}));
      setFeedback('Student added to group.');
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not enroll student.');
    }
  }

  async function removeMember(groupId: string, studentId: string) {
    clearMessages();
    try {
      await apiFetch(`/api/manage/groups/${groupId}/members/${studentId}`, {method: 'DELETE'});
      setFeedback('Student removed from group.');
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove student.');
    }
  }

  function toggleScheduleDay(weekday: number) {
    setSchedSlots((prev) => {
      const exists = prev.some((s) => s.weekday === weekday);
      if (exists) {
        return prev.filter((s) => s.weekday !== weekday);
      }
      const template = prev[prev.length - 1];
      const next = [
        ...prev,
        {
          weekday,
          start_time: template?.start_time || '18:00',
          duration_minutes: template?.duration_minutes || '60',
        },
      ];
      return next.sort(
        (a, b) => ORDERED_WEEKDAYS.indexOf(a.weekday as (typeof ORDERED_WEEKDAYS)[number]) -
          ORDERED_WEEKDAYS.indexOf(b.weekday as (typeof ORDERED_WEEKDAYS)[number]),
      );
    });
  }

  function updateScheduleSlot(weekday: number, patch: Partial<DaySlotDraft>) {
    setSchedSlots((prev) => prev.map((s) => (s.weekday === weekday ? {...s, ...patch} : s)));
  }

  function applyFirstSlotToAll() {
    setSchedSlots((prev) => {
      if (prev.length < 2) return prev;
      const first = prev[0];
      return prev.map((s) => ({
        ...s,
        start_time: first.start_time,
        duration_minutes: first.duration_minutes,
      }));
    });
  }

  async function createSchedule(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
    if (schedSlots.length === 0) {
      setError('Select at least one day of the week.');
      return;
    }
    try {
      const res = await apiFetch<{generated_sessions: number}>('/api/manage/schedules', {
        method: 'POST',
        body: JSON.stringify({
          group_id: schedGroupId,
          slots: schedSlots.map((s) => ({
            weekday: s.weekday,
            start_time: s.start_time,
            duration_minutes: Number(s.duration_minutes),
          })),
          effective_from: schedFrom,
          meet_url: schedMeetUrl || null,
          generate_weeks: Number(schedWeeks),
        }),
      });
      setSchedMeetUrl('');
      setFeedback(
        `Weekly schedule saved (${schedSlots.length} ${schedSlots.length === 1 ? 'day' : 'days'}, ${res.generated_sessions} sessions generated).`,
      );
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create schedule.');
    }
  }

  async function expandSchedule(scheduleId: string) {
    clearMessages();
    try {
      const res = await apiFetch<{generated_sessions: number}>(
        `/api/manage/schedules/${scheduleId}/expand`,
        {
          method: 'POST',
          body: JSON.stringify({weeks: 4}),
        },
      );
      setFeedback(`Generated ${res.generated_sessions} additional sessions.`);
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not expand schedule.');
    }
  }

  async function deleteSchedule(scheduleId: string) {
    clearMessages();
    try {
      await apiFetch(`/api/manage/schedules/${scheduleId}`, {method: 'DELETE'});
      setFeedback('Recurring schedule removed.');
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove schedule.');
    }
  }

  async function createSession(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
    try {
      await apiFetch('/api/manage/sessions', {
        method: 'POST',
        body: JSON.stringify({
          group_id: sessGroupId,
          title: sessTitle,
          starts_at: new Date(sessStart).toISOString(),
          duration_minutes: Number(sessDuration),
          meet_url: sessMeetUrl || null,
        }),
      });
      setSessTitle('');
      setSessStart('');
      setSessMeetUrl('');
      setFeedback(
        sessMeetUrl.trim()
          ? 'Class ticket created and meeting link shared with enrolled students.'
          : 'Class session created.',
      );
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create session.');
    }
  }

  async function updateSession(
    sessionId: string,
    patch: {status?: SessionStatus; meet_url?: string; title?: string; shared?: boolean},
  ) {
    clearMessages();
    try {
      await apiFetch(`/api/manage/sessions/${sessionId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setFeedback(
        patch.meet_url !== undefined || patch.shared
          ? 'Class ticket updated and shared with students.'
          : 'Session updated.',
      );
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update session.');
    }
  }

  async function shareGroupTickets(e: React.FormEvent) {
    e.preventDefault();
    if (!shareGroupId) return;
    clearMessages();
    try {
      const res = await apiFetch<{updated_count: number}>(
        `/api/manage/groups/${shareGroupId}/share-tickets`,
        {
          method: 'POST',
          body: JSON.stringify({
            meet_url: shareGroupMeetUrl,
            title: shareGroupTitle,
          }),
        },
      );
      setShareGroupMeetUrl('');
      setShareGroupTitle('');
      setFeedback(
        `Shared meeting link across ${res.updated_count} upcoming class ${res.updated_count === 1 ? 'ticket' : 'tickets'}.`,
      );
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not share meeting link.');
    }
  }

  async function copyClassTicket(session: ClassSessionItem) {
    const safeUrl = safeExternalUrl(session.meet_url);
    const lines = [
      `The English Room — Class Ticket ${session.ticket_code || ''}`.trim(),
      `Group: ${session.group_name}`,
      ...(session.title ? [`Topic: ${session.title}`] : []),
      `When: ${formatShortDate(session.starts_at)} · ${formatTimeRange(session.starts_at, session.ends_at)}`,
      ...(safeUrl ? [`Join meeting: ${safeUrl}`] : []),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedTicketId(session.id);
      setTimeout(() => {
        setCopiedTicketId((curr) => (curr === session.id ? null : curr));
      }, 2200);
    } catch {
      setError('Could not copy ticket to clipboard.');
    }
  }

  async function uploadClassMaterial(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
    if (!matFile) {
      setError('Choose a file to upload.');
      return;
    }
    if (matFile.size > 15 * 1024 * 1024) {
      setError('File size must be 15 MB or smaller.');
      return;
    }
    setMatUploading(true);
    try {
      await uploadMaterialFile({
        file: matFile,
        groupId: matGroupId,
        title: matTitle || matFile.name,
        description: matDesc,
      });
      setMatTitle('');
      setMatDesc('');
      setMatFile(null);
      setFeedback('Class material uploaded and shared.');
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload class material.');
    } finally {
      setMatUploading(false);
    }
  }

  async function handleDownloadMaterial(mat: ClassMaterialItem) {
    clearMessages();
    setMatDownloadingId(mat.id);
    try {
      await downloadMaterialFile(mat.id, mat.file_name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not download file.');
    } finally {
      setMatDownloadingId((curr) => (curr === mat.id ? null : curr));
    }
  }

  async function deleteClassMaterial(materialId: string) {
    clearMessages();
    try {
      await apiFetch(`/api/manage/materials/${materialId}`, {method: 'DELETE'});
      setFeedback('Class material deleted.');
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete class material.');
    }
  }

  async function saveAttendance() {
    if (!selectedSessionId) return;
    clearMessages();
    try {
      const records = attendanceRoster.map((r) => ({
        student_id: r.student_id,
        state: attendanceDraft[r.student_id] ?? 'present',
      }));
      await apiFetch(`/api/manage/sessions/${selectedSessionId}/attendance`, {
        method: 'PUT',
        body: JSON.stringify({records}),
      });
      setFeedback('Attendance saved.');
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save attendance.');
    }
  }

  async function createAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
    try {
      await apiFetch('/api/announcements', {
        method: 'POST',
        body: JSON.stringify({
          group_id: annGroupId || null,
          title: annTitle,
          body: annBody,
        }),
      });
      setAnnTitle('');
      setAnnBody('');
      setFeedback('Announcement published.');
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish announcement.');
    }
  }

  async function deleteAnnouncement(id: string) {
    clearMessages();
    try {
      await apiFetch(`/api/announcements/${id}`, {method: 'DELETE'});
      setFeedback('Announcement deleted.');
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete announcement.');
    }
  }

  function addExamQuestionSlot() {
    setExamQuestions((prev) => [...prev, makeEmptyQuestionSlot()]);
  }

  function removeExamQuestionSlot(key: string) {
    setExamQuestions((prev) => prev.filter((q) => q.key !== key));
  }

  function updateExamQuestion(key: string, patch: Partial<ExamQuestionDraft>) {
    setExamQuestions((prev) => prev.map((q) => (q.key === key ? {...q, ...patch} : q)));
  }

  function updateExamOption(key: string, optIdx: number, value: string) {
    setExamQuestions((prev) =>
      prev.map((q) => {
        if (q.key !== key) return q;
        const previousOpt = q.options[optIdx] ?? '';
        const nextOptions = q.options.map((opt, idx) => (idx === optIdx ? value : opt));
        const nextCorrect = q.correct_answer === previousOpt ? value : q.correct_answer;
        return {...q, options: nextOptions, correct_answer: nextCorrect};
      }),
    );
  }

  function addExamOption(key: string) {
    setExamQuestions((prev) =>
      prev.map((q) => (q.key === key && q.options.length < 6 ? {...q, options: [...q.options, '']} : q)),
    );
  }

  function removeExamOption(key: string, optIdx: number) {
    setExamQuestions((prev) =>
      prev.map((q) => {
        if (q.key !== key || q.options.length <= 2) return q;
        const removed = q.options[optIdx];
        const nextOptions = q.options.filter((_, idx) => idx !== optIdx);
        return {
          ...q,
          options: nextOptions,
          correct_answer: q.correct_answer === removed ? '' : q.correct_answer,
        };
      }),
    );
  }

  async function createExam(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
    if (examQuestions.length === 0) {
      setError('Add at least one question slot and expected answer key.');
      return;
    }
    try {
      const res = await apiFetch<{exam: ExamItem}>('/api/manage/exams', {
        method: 'POST',
        body: JSON.stringify({
          group_id: examGroupId,
          kind: examKind,
          title: examTitle,
          opens_at: new Date(examOpens).toISOString(),
          closes_at: new Date(examCloses).toISOString(),
          auto_publish: examAutoPublish,
          questions: examQuestions.map((q) => ({
            prompt: q.prompt,
            question_type: q.question_type,
            options: q.question_type === 'multiple_choice' ? q.options : [],
            correct_answer: q.correct_answer,
            points: Number(q.points),
          })),
        }),
      });
      setExamTitle('');
      setExamOpens('');
      setExamCloses('');
      setExamQuestions([makeEmptyQuestionSlot()]);
      setSelectedExamId(res.exam.id);
      setFeedback(
        `${examKind === 'exam' ? 'Exam' : 'Assessment'} created with ${res.exam.question_count} answer-keyed question ${res.exam.question_count === 1 ? 'slot' : 'slots'}.`,
      );
      await loadCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create assessment.');
    }
  }

  async function saveExamResults() {
    if (!selectedExamId) return;
    clearMessages();
    try {
      const entries = examRoster.map((r) => ({
        student_id: r.student_id,
        score: examDraft[r.student_id]?.score ?? '',
        publish: examDraft[r.student_id]?.publish ?? false,
      }));
      await apiFetch(`/api/manage/exams/${selectedExamId}/results`, {
        method: 'PUT',
        body: JSON.stringify({entries}),
      });
      setFeedback('Exam scores saved.');
      await Promise.all([loadCore(), loadExamRoster(selectedExamId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save results.');
    }
  }

  async function reviewRegistration(id: string, action: 'approve' | 'reject') {
    clearMessages();
    try {
      await apiFetch(`/api/admin/registrations/${id}/${action}`, {method: 'POST'});
      setFeedback(`Registration ${action === 'approve' ? 'approved' : 'rejected'}.`);
      await Promise.all([loadCore(), loadAdminData()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not review registration.');
    }
  }

  async function createManagedUser(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newUserName,
          email: newUserEmail,
          role: newUserRole,
          password: newUserPass,
        }),
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPass('');
      setFeedback('Account created and ready for sign-in.');
      await Promise.all([loadCore(), loadAdminData()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create account.');
    }
  }

  async function updateManagedUser(
    userId: string,
    patch: {role?: UserRole; status?: UserStatus; verify_email?: boolean; password?: string},
  ) {
    clearMessages();
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setResetPassDraft((prev) => ({...prev, [userId]: ''}));
      setFeedback('Account updated.');
      await Promise.all([loadCore(), loadAdminData()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update account.');
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
    try {
      const res = await apiFetch<{settings: Record<string, string>}>('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(res.settings);
      setFeedback('Platform settings saved.');
      await Promise.all([loadCore(), loadAdminData()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings.');
    }
  }

  const filteredUsers = managedUsers
    .filter((u) => userRoleFilter === 'all' || u.role === userRoleFilter)
    .filter(
      (u) =>
        !userSearch.trim() ||
        u.display_name.toLowerCase().includes(userSearch.trim().toLowerCase()) ||
        u.email.toLowerCase().includes(userSearch.trim().toLowerCase()),
    );

  const filteredLogs = auditLogs.filter(
    (l) =>
      !auditQuery.trim() ||
      l.action.toLowerCase().includes(auditQuery.trim().toLowerCase()) ||
      l.actor_name.toLowerCase().includes(auditQuery.trim().toLowerCase()),
  );

  const alertBanner = (feedback || error) && (
    <div className={`dash-alert ${error ? 'is-error' : 'is-ok'}`} role="status">
      <span>{error || feedback}</span>
      <div className="dash-row-actions">
        {error === 'Sign in required.' && onSessionExpired && (
          <button type="button" onClick={onSessionExpired}>
            Sign in again
          </button>
        )}
        <button type="button" onClick={clearMessages}>
          Dismiss
        </button>
      </div>
    </div>
  );

  if (activeTab === 'overview') {
    const activeGroups = groups.filter((g) => g.status === 'active');
    const upcomingSessions = sessions.filter(
      (s) => s.status === 'scheduled' && s.starts_at >= new Date().toISOString(),
    );
    const activeStudentsCount = analytics?.active_students ?? students.length;
    const activeGroupsCount = analytics?.active_groups ?? activeGroups.length;
    const classesWeekCount = analytics?.upcoming_sessions_week ?? upcomingSessions.length;
    const attendanceRate =
      analytics?.attendance_rate_percent !== null && analytics?.attendance_rate_percent !== undefined
        ? `${analytics.attendance_rate_percent}%`
        : '—';
    const materialsCount = analytics?.total_materials ?? materials.length;
    const pendingRegsCount = analytics?.pending_registrations ?? 0;

    return (
      <div className="dash-stack">
        {alertBanner}

        <section className="dash-kpi-grid" aria-label="Workspace key metrics">
          <article className="dash-kpi">
            <span className="dash-kpi-label">Active learners</span>
            <strong className="dash-kpi-value tabular">{activeStudentsCount}</strong>
            <button
              type="button"
              className="dash-kpi-action"
              onClick={() => setActiveTab('groups')}
            >
              Manage roster
            </button>
          </article>

          <article className="dash-kpi">
            <span className="dash-kpi-label">Active cohorts</span>
            <strong className="dash-kpi-value tabular">{activeGroupsCount}</strong>
            <button
              type="button"
              className="dash-kpi-action"
              onClick={() => setActiveTab('groups')}
            >
              View groups
            </button>
          </article>

          <article className="dash-kpi">
            <span className="dash-kpi-label">Classes next 7 days</span>
            <strong className="dash-kpi-value tabular">{classesWeekCount}</strong>
            <button
              type="button"
              className="dash-kpi-action"
              onClick={() => setActiveTab('schedules')}
            >
              Open tickets
            </button>
          </article>

          <article className="dash-kpi">
            <span className="dash-kpi-label">Attendance rate</span>
            <strong className="dash-kpi-value tabular">{attendanceRate}</strong>
            <button
              type="button"
              className="dash-kpi-action"
              onClick={() => setActiveTab('attendance')}
            >
              Mark register
            </button>
          </article>

          <article className="dash-kpi">
            <span className="dash-kpi-label">Class materials</span>
            <strong className="dash-kpi-value tabular">{materialsCount}</strong>
            <button
              type="button"
              className="dash-kpi-action"
              onClick={() => setActiveTab('materials')}
            >
              Upload &amp; share
            </button>
          </article>
        </section>

        <section className="dash-action-bar" aria-label="Quick shortcuts">
          <div className="dash-action-copy">
            <strong>Quick actions</strong>
            <span>Jump straight into classroom setup and publishing</span>
          </div>
          <div className="dash-row-actions">
            <button
              type="button"
              className="dash-secondary-btn"
              onClick={() => setActiveTab('groups')}
            >
              <Plus size={14} /> New group
            </button>
            <button
              type="button"
              className="dash-secondary-btn"
              onClick={() => {
                setScheduleWorkflow('ticket');
                setActiveTab('schedules');
              }}
            >
              <Ticket size={14} /> Share class ticket
            </button>
            <button
              type="button"
              className="dash-secondary-btn"
              onClick={() => setActiveTab('materials')}
            >
              <Upload size={14} /> Upload material
            </button>
            <button
              type="button"
              className="dash-secondary-btn"
              onClick={() => setActiveTab('exams')}
            >
              <FileText size={14} /> New assessment
            </button>
            {isAdmin && pendingRegsCount > 0 && (
              <button
                type="button"
                className="dash-primary-btn"
                onClick={() => setActiveTab('registrations')}
              >
                <ClipboardList size={14} /> Review {pendingRegsCount} pending
              </button>
            )}
          </div>
        </section>

        <div className="dash-two-col">
          <section className="dash-surface">
            <div className="dash-surface-head">
              <div>
                <h3>Upcoming class tickets</h3>
                <p>Next sessions and meeting link readiness</p>
              </div>
              <button type="button" className="dash-text-btn" onClick={() => setActiveTab('schedules')}>
                Manage tickets
              </button>
            </div>
            {upcomingSessions.length === 0 ? (
              <div className="dash-empty-inline">
                <CalendarDays size={18} />
                <p>No upcoming classes yet. Create a group and generate a weekly schedule.</p>
              </div>
            ) : (
              <div className="dash-table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>Date &amp; time</th>
                      <th>Group</th>
                      <th>Link</th>
                      <th className="text-right">Enrolled</th>
                    </tr>
                  </thead>
                  <tbody>
                    {upcomingSessions.slice(0, 6).map((s) => {
                      const hasLink = Boolean(safeExternalUrl(s.meet_url));
                      return (
                        <tr key={s.id}>
                          <td className="tabular">
                            <div>{formatShortDate(s.starts_at)}</div>
                            <div className="dash-muted">{formatTimeRange(s.starts_at, s.ends_at)}</div>
                          </td>
                          <td>
                            <strong>{s.group_name}</strong>
                            {s.title && <div className="dash-muted">{s.title}</div>}
                          </td>
                          <td className={`status-text ${hasLink ? 'is-ok' : 'is-warn'}`}>
                            {hasLink ? 'Shared' : 'Missing'}
                          </td>
                          <td className="text-right tabular">{s.enrolled_count ?? 0}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="dash-surface">
            <div className="dash-surface-head">
              <div>
                <h3>Active cohorts &amp; materials</h3>
                <p>Current student groups and recently uploaded files</p>
              </div>
              <button type="button" className="dash-text-btn" onClick={() => setActiveTab('groups')}>
                All cohorts
              </button>
            </div>
            {activeGroups.length === 0 ? (
              <div className="dash-empty-inline">
                <Users size={18} />
                <p>No active groups created yet.</p>
              </div>
            ) : (
              <div className="dash-table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>Group</th>
                      <th>Description</th>
                      <th className="text-right">Students</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeGroups.slice(0, 6).map((g) => (
                      <tr key={g.id}>
                        <td>
                          <strong>{g.name}</strong>
                        </td>
                        <td className="dash-muted">{g.description || 'Small-group English cohort'}</td>
                        <td className="text-right tabular">{g.student_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  if (activeTab === 'groups') {
    return (
      <div className="dash-stack">
        {alertBanner}
        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Create a new group</h3>
              <p>Organize learners into small conversation or study cohorts</p>
            </div>
          </div>
          <form className="dash-form-grid" onSubmit={createGroup}>
            <label>
              Group name
              <input
                type="text"
                required
                maxLength={120}
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
              />
            </label>
            <label>
              Description
              <input
                type="text"
                maxLength={500}
                value={newGroupDesc}
                onChange={(e) => setNewGroupDesc(e.target.value)}
              />
            </label>
            <div className="dash-form-actions dash-col-span-full">
              <button type="submit" className="dash-primary-btn">
                <Plus size={14} /> Create group
              </button>
            </div>
          </form>
        </section>

        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Cohorts & student rosters</h3>
              <p>Enroll active students or remove completed memberships</p>
            </div>
          </div>
          {groups.length === 0 ? (
            <div className="dash-empty-inline">
              <Users size={18} />
              <p>No groups created yet.</p>
            </div>
          ) : (
            <div className="dash-list">
              {groups.map((g) => {
                const memberIds = new Set(g.members.map((m) => m.student_id));
                const availableStudents = students.filter((s) => !memberIds.has(s.id));
                return (
                  <article key={g.id} className="dash-group-block">
                    <div className="dash-group-top">
                      <div>
                        <span className="dash-meta-line tabular">
                          {g.status === 'active' ? 'Active' : 'Archived'} · {g.student_count} enrolled
                        </span>
                        <h4>{g.name}</h4>
                        {g.description && <p className="dash-muted">{g.description}</p>}
                      </div>
                      <button
                        type="button"
                        className="dash-secondary-btn"
                        onClick={() => void toggleGroupStatus(g)}
                      >
                        {g.status === 'active' ? 'Archive' : 'Restore'}
                      </button>
                    </div>

                    {g.status === 'active' && (
                      <div className="dash-inline-enroll">
                        <select
                          value={enrollDraft[g.id] ?? ''}
                          onChange={(e) =>
                            setEnrollDraft((prev) => ({...prev, [g.id]: e.target.value}))
                          }
                        >
                          <option value="">
                            {availableStudents.length > 0
                              ? 'Select an active student to enroll…'
                              : 'All active students already enrolled'}
                          </option>
                          {availableStudents.map((stu) => (
                            <option key={stu.id} value={stu.id}>
                              {stu.display_name} ({stu.email})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="dash-secondary-btn"
                          disabled={!enrollDraft[g.id]}
                          onClick={() => void addMember(g.id)}
                        >
                          <UserPlus size={14} /> Enroll
                        </button>
                      </div>
                    )}

                    {g.members.length > 0 && (
                      <div className="dash-table-wrap">
                        <table className="dash-table">
                          <thead>
                            <tr>
                              <th>Student</th>
                              <th>Email</th>
                              <th>Joined</th>
                              <th className="text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {g.members.map((m) => (
                              <tr key={m.membership_id}>
                                <td>
                                  <strong>{m.display_name}</strong>
                                </td>
                                <td className="dash-muted">{m.email}</td>
                                <td className="dash-muted tabular">{formatShortDate(m.joined_at)}</td>
                                <td className="text-right">
                                  <button
                                    type="button"
                                    className="dash-text-btn is-danger"
                                    onClick={() => void removeMember(g.id, m.student_id)}
                                  >
                                    Remove
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  if (activeTab === 'schedules') {
    const activeGroups = groups.filter((g) => g.status === 'active');
    const filteredSessions = sessions
      .filter((s) => sessionGroupFilter === 'all' || s.group_id === sessionGroupFilter)
      .filter((s) => sessionStatusFilter === 'all' || s.status === sessionStatusFilter);

    return (
      <div className="dash-stack">
        {alertBanner}

        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>
                {scheduleWorkflow === 'weekly'
                  ? 'Weekly recurring schedule builder'
                  : scheduleWorkflow === 'ticket'
                    ? 'Create & share a class ticket'
                    : 'Share meeting link with a group'}
              </h3>
              <p>
                {scheduleWorkflow === 'weekly'
                  ? 'Select one or more days and set start times to auto-generate class tickets'
                  : scheduleWorkflow === 'ticket'
                    ? 'Issue a one-off class, make-up lesson, or live meeting pass'
                    : 'Push one meeting link to all upcoming scheduled class tickets in a group'}
              </p>
            </div>
            <div className="dash-segmented" role="tablist" aria-label="Schedule builder modes">
              <button
                type="button"
                role="tab"
                aria-selected={scheduleWorkflow === 'weekly'}
                className={scheduleWorkflow === 'weekly' ? 'is-active' : ''}
                onClick={() => setScheduleWorkflow('weekly')}
              >
                Weekly builder
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scheduleWorkflow === 'ticket'}
                className={scheduleWorkflow === 'ticket' ? 'is-active' : ''}
                onClick={() => setScheduleWorkflow('ticket')}
              >
                One-off ticket
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scheduleWorkflow === 'broadcast'}
                className={scheduleWorkflow === 'broadcast' ? 'is-active' : ''}
                onClick={() => setScheduleWorkflow('broadcast')}
              >
                Broadcast link
              </button>
            </div>
          </div>

          {scheduleWorkflow === 'weekly' && (
            <form className="dash-form-grid" onSubmit={createSchedule}>
              <label className="dash-col-span-full">
                Group
                <select
                  required
                  value={schedGroupId}
                  onChange={(e) => setSchedGroupId(e.target.value)}
                >
                  <option value="">Select group…</option>
                  {activeGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="dash-schedule-days dash-col-span-full">
                <div className="dash-schedule-days-head">
                  <span className="dash-field-label">Days of the week</span>
                  {schedSlots.length > 1 && (
                    <button
                      type="button"
                      className="dash-text-btn"
                      onClick={applyFirstSlotToAll}
                    >
                      Match {SHORT_WEEKDAYS[schedSlots[0].weekday]} time across all
                    </button>
                  )}
                </div>

                <div className="dash-day-picker" role="group" aria-label="Select days of week">
                  {ORDERED_WEEKDAYS.map((dayIdx) => {
                    const selected = schedSlots.some((s) => s.weekday === dayIdx);
                    return (
                      <button
                        key={dayIdx}
                        type="button"
                        aria-pressed={selected}
                        className={`dash-day-pill ${selected ? 'is-selected' : ''}`}
                        onClick={() => toggleScheduleDay(dayIdx)}
                      >
                        {SHORT_WEEKDAYS[dayIdx]}
                      </button>
                    );
                  })}
                </div>

                {schedSlots.length === 0 ? (
                  <p className="dash-slot-empty">
                    Choose one or more days above to configure start times and durations.
                  </p>
                ) : (
                  <div className="dash-slot-list">
                    <div className="dash-slot-head" aria-hidden="true">
                      <span>Day</span>
                      <span>Start time (UTC)</span>
                      <span>Duration (min)</span>
                      <span />
                    </div>
                    {schedSlots.map((slot) => (
                      <div key={slot.weekday} className="dash-slot-row">
                        <span className="dash-slot-day">{WEEKDAYS[slot.weekday]}</span>
                        <input
                          type="time"
                          required
                          aria-label={`${WEEKDAYS[slot.weekday]} start time (UTC)`}
                          value={slot.start_time}
                          onChange={(e) =>
                            updateScheduleSlot(slot.weekday, {start_time: e.target.value})
                          }
                        />
                        <input
                          type="number"
                          min={15}
                          max={360}
                          required
                          aria-label={`${WEEKDAYS[slot.weekday]} duration in minutes`}
                          value={slot.duration_minutes}
                          onChange={(e) =>
                            updateScheduleSlot(slot.weekday, {duration_minutes: e.target.value})
                          }
                        />
                        <button
                          type="button"
                          className="dash-slot-remove"
                          aria-label={`Remove ${WEEKDAYS[slot.weekday]}`}
                          onClick={() => toggleScheduleDay(slot.weekday)}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <label>
                Effective from
                <input
                  type="date"
                  required
                  value={schedFrom}
                  onChange={(e) => setSchedFrom(e.target.value)}
                />
              </label>
              <label>
                Generate weeks ahead
                <input
                  type="number"
                  min={1}
                  max={24}
                  required
                  value={schedWeeks}
                  onChange={(e) => setSchedWeeks(e.target.value)}
                />
              </label>
              <label className="dash-col-span-full">
                Meeting URL (optional)
                <input
                  type="url"
                  value={schedMeetUrl}
                  onChange={(e) => setSchedMeetUrl(e.target.value)}
                  placeholder="https://meet.google.com/..."
                />
              </label>
              <div className="dash-form-actions dash-col-span-full">
                <button
                  type="submit"
                  className="dash-primary-btn"
                  disabled={activeGroups.length === 0 || schedSlots.length === 0}
                >
                  <Plus size={14} /> Create weekly schedule
                </button>
              </div>
            </form>
          )}

          {scheduleWorkflow === 'ticket' && (
            <form className="dash-form-grid" onSubmit={createSession}>
              <label>
                Group
                <select
                  required
                  value={sessGroupId}
                  onChange={(e) => setSessGroupId(e.target.value)}
                >
                  <option value="">Select group…</option>
                  {activeGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Class topic (optional)
                <input
                  type="text"
                  maxLength={120}
                  value={sessTitle}
                  onChange={(e) => setSessTitle(e.target.value)}
                  placeholder="Story Time & Speaking"
                />
              </label>
              <label>
                Starts at
                <input
                  type="datetime-local"
                  required
                  value={sessStart}
                  onChange={(e) => setSessStart(e.target.value)}
                />
              </label>
              <label>
                Duration (minutes)
                <input
                  type="number"
                  min={15}
                  max={360}
                  required
                  value={sessDuration}
                  onChange={(e) => setSessDuration(e.target.value)}
                />
              </label>
              <label className="dash-col-span-full">
                Meeting link to share
                <input
                  type="url"
                  value={sessMeetUrl}
                  onChange={(e) => setSessMeetUrl(e.target.value)}
                  placeholder="https://meet.google.com/..."
                />
              </label>
              <div className="dash-form-actions dash-col-span-full">
                <button
                  type="submit"
                  className="dash-primary-btn"
                  disabled={activeGroups.length === 0}
                >
                  <Ticket size={14} /> Create &amp; share ticket
                </button>
              </div>
            </form>
          )}

          {scheduleWorkflow === 'broadcast' && (
            <form className="dash-form-grid" onSubmit={shareGroupTickets}>
              <label>
                Group
                <select
                  required
                  value={shareGroupId}
                  onChange={(e) => setShareGroupId(e.target.value)}
                >
                  <option value="">Select group…</option>
                  {activeGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Topic label (optional)
                <input
                  type="text"
                  maxLength={120}
                  value={shareGroupTitle}
                  onChange={(e) => setShareGroupTitle(e.target.value)}
                  placeholder="Weekly Live Class"
                />
              </label>
              <label className="dash-col-span-full">
                Meeting URL
                <input
                  type="url"
                  required
                  value={shareGroupMeetUrl}
                  onChange={(e) => setShareGroupMeetUrl(e.target.value)}
                  placeholder="https://meet.google.com/..."
                />
              </label>
              <div className="dash-form-actions dash-col-span-full">
                <button
                  type="submit"
                  className="dash-primary-btn"
                  disabled={activeGroups.length === 0}
                >
                  <Share2 size={14} /> Share across upcoming tickets
                </button>
              </div>
            </form>
          )}
        </section>

        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Recurring schedules</h3>
              <p>Weekly templates for class expansion</p>
            </div>
          </div>
          {schedules.length === 0 ? (
            <div className="dash-empty-inline">
              <CalendarDays size={18} />
              <p>No recurring schedules defined yet.</p>
            </div>
          ) : (
            <div className="dash-table-wrap">
              <table className="dash-table">
                <thead>
                  <tr>
                    <th>Group</th>
                    <th>Day &amp; time</th>
                    <th>Duration</th>
                    <th>From</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {schedules.map((sc) => (
                    <tr key={sc.id}>
                      <td>
                        <strong>{sc.group_name}</strong>
                      </td>
                      <td className="tabular">
                        {WEEKDAYS[sc.weekday]} · {sc.start_time}
                      </td>
                      <td className="tabular">{sc.duration_minutes}m</td>
                      <td className="dash-muted tabular">{sc.effective_from}</td>
                      <td className="text-right">
                        <div className="dash-row-actions">
                          <button
                            type="button"
                            className="dash-secondary-btn"
                            onClick={() => void expandSchedule(sc.id)}
                          >
                            +4 weeks
                          </button>
                          <button
                            type="button"
                            className="dash-text-btn is-danger"
                            onClick={() => void deleteSchedule(sc.id)}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Class tickets &amp; sessions</h3>
              <p>Attach meeting links to share tickets with students or copy tickets to send outside</p>
            </div>
            <div className="dash-row-actions">
              <select
                className="dash-compact-select"
                aria-label="Filter tickets by group"
                value={sessionGroupFilter}
                onChange={(e) => setSessionGroupFilter(e.target.value)}
              >
                <option value="all">All groups</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <select
                className="dash-compact-select"
                aria-label="Filter tickets by status"
                value={sessionStatusFilter}
                onChange={(e) => setSessionStatusFilter(e.target.value as 'all' | SessionStatus)}
              >
                <option value="all">All statuses</option>
                <option value="scheduled">Scheduled</option>
                <option value="skipped">Skipped</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          </div>
          {filteredSessions.length === 0 ? (
            <div className="dash-empty-inline">
              <CalendarDays size={18} />
              <p>No class tickets match the selected filters.</p>
            </div>
          ) : (
            <div className="dash-table-wrap">
              <table className="dash-table">
                <thead>
                  <tr>
                    <th>Ticket</th>
                    <th>Date &amp; time</th>
                    <th>Group &amp; topic</th>
                    <th>Status</th>
                    <th>Meeting link</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSessions.map((s) => {
                    const safeUrl = safeExternalUrl(s.meet_url);
                    return (
                      <tr key={s.id}>
                        <td className="tabular">
                          <strong>{s.ticket_code || 'TICKET'}</strong>
                        </td>
                        <td className="tabular">
                          <div>{formatShortDate(s.starts_at)}</div>
                          <div className="dash-muted">{formatTimeRange(s.starts_at, s.ends_at)}</div>
                        </td>
                        <td>
                          <strong>{s.group_name}</strong>
                          <div className="dash-muted tabular">{s.enrolled_count ?? 0} students</div>
                          <input
                            type="text"
                            className="dash-compact-input"
                            aria-label={`Topic for ${s.group_name}`}
                            value={titleDrafts[s.id] ?? ''}
                            onChange={(e) =>
                              setTitleDrafts((prev) => ({...prev, [s.id]: e.target.value}))
                            }
                            placeholder="Optional topic"
                          />
                        </td>
                        <td
                          className={`status-text ${
                            s.status === 'scheduled' ? 'is-ok' : 'is-warn'
                          }`}
                        >
                          {s.status.charAt(0).toUpperCase() + s.status.slice(1)}
                          {s.status === 'scheduled' && safeUrl && (
                            <div className="dash-muted">Shared</div>
                          )}
                        </td>
                        <td>
                          <div className="dash-inline-input">
                            <input
                              type="url"
                              value={meetDrafts[s.id] ?? ''}
                              onChange={(e) =>
                                setMeetDrafts((prev) => ({...prev, [s.id]: e.target.value}))
                              }
                              placeholder="https://meet.google.com/..."
                            />
                            <button
                              type="button"
                              className="dash-secondary-btn"
                              onClick={() =>
                                void updateSession(s.id, {
                                  meet_url: meetDrafts[s.id] ?? '',
                                  title: titleDrafts[s.id] ?? '',
                                  shared: true,
                                })
                              }
                            >
                              <Share2 size={13} /> Share ticket
                            </button>
                            <button
                              type="button"
                              className="dash-secondary-btn"
                              onClick={() => void copyClassTicket(s)}
                            >
                              {copiedTicketId === s.id ? (
                                <>
                                  <Check size={13} /> Copied
                                </>
                              ) : (
                                <>
                                  <Copy size={13} /> Copy
                                </>
                              )}
                            </button>
                            {safeUrl && (
                              <a
                                className="dash-link"
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Open ↗
                              </a>
                            )}
                          </div>
                        </td>
                        <td className="text-right">
                          <div className="dash-row-actions">
                            {s.status !== 'scheduled' && (
                              <button
                                type="button"
                                className="dash-secondary-btn"
                                onClick={() => void updateSession(s.id, {status: 'scheduled'})}
                              >
                                Restore
                              </button>
                            )}
                            {s.status === 'scheduled' && (
                              <>
                                <button
                                  type="button"
                                  className="dash-secondary-btn"
                                  onClick={() => void updateSession(s.id, {status: 'skipped'})}
                                >
                                  Skip
                                </button>
                                <button
                                  type="button"
                                  className="dash-text-btn is-danger"
                                  onClick={() => void updateSession(s.id, {status: 'cancelled'})}
                                >
                                  Cancel
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  if (activeTab === 'materials') {
    const activeGroups = groups.filter((g) => g.status === 'active');
    const filteredMaterials = materials
      .filter((m) => matGroupFilter === 'all' || (matGroupFilter === 'global' ? !m.group_id : m.group_id === matGroupFilter))
      .filter(
        (m) =>
          !matSearch.trim() ||
          m.title.toLowerCase().includes(matSearch.trim().toLowerCase()) ||
          m.file_name.toLowerCase().includes(matSearch.trim().toLowerCase()) ||
          m.description.toLowerCase().includes(matSearch.trim().toLowerCase()),
      );

    return (
      <div className="dash-stack">
        {alertBanner}

        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Upload class material</h3>
              <p>Share worksheets, slides, reading PDFs, or audio clips with your students (up to 15 MB)</p>
            </div>
          </div>

          <form className="dash-form-grid" onSubmit={uploadClassMaterial}>
            <label>
              Audience
              <select value={matGroupId} onChange={(e) => setMatGroupId(e.target.value)}>
                <option value="">All students (school-wide)</option>
                {activeGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Material title
              <input
                type="text"
                maxLength={160}
                value={matTitle}
                onChange={(e) => setMatTitle(e.target.value)}
                placeholder="Week 3 Story Worksheet"
              />
            </label>

            <label className="dash-col-span-full">
              Notes for students (optional)
              <input
                type="text"
                maxLength={500}
                value={matDesc}
                onChange={(e) => setMatDesc(e.target.value)}
                placeholder="Read pages 1–3 before Thursday conversation club"
              />
            </label>

            <div className="dash-col-span-full">
              <label className="dash-file-drop">
                <input
                  type="file"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] ?? null;
                    setMatFile(picked);
                    if (picked && !matTitle.trim()) {
                      setMatTitle(picked.name.replace(/\.[^/.]+$/, ''));
                    }
                  }}
                />
                <FolderOpen size={20} />
                <div className="dash-file-drop-copy">
                  <strong>{matFile ? matFile.name : 'Choose a file to upload'}</strong>
                  <span className="tabular">
                    {matFile
                      ? `${formatFileSize(matFile.size)} · Ready to upload`
                      : 'PDF, DOCX, slides, images, or audio up to 15 MB'}
                  </span>
                </div>
              </label>
            </div>

            <div className="dash-form-actions dash-col-span-full">
              <button
                type="submit"
                className="dash-primary-btn"
                disabled={matUploading || !matFile}
              >
                <Upload size={14} /> {matUploading ? 'Uploading…' : 'Upload material'}
              </button>
              {matFile && (
                <button
                  type="button"
                  className="dash-secondary-btn"
                  onClick={() => setMatFile(null)}
                >
                  Clear file
                </button>
              )}
            </div>
          </form>
        </section>

        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Materials library</h3>
              <p>Files available for download in student spaces</p>
            </div>
            <div className="dash-row-actions">
              <input
                type="search"
                className="dash-compact-input"
                value={matSearch}
                onChange={(e) => setMatSearch(e.target.value)}
                placeholder="Search title or filename…"
              />
              <select
                className="dash-compact-select"
                aria-label="Filter materials by group"
                value={matGroupFilter}
                onChange={(e) => setMatGroupFilter(e.target.value)}
              >
                <option value="all">All audiences</option>
                <option value="global">All students</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredMaterials.length === 0 ? (
            <div className="dash-empty-inline">
              <FolderOpen size={18} />
              <p>No class materials match your filters yet.</p>
            </div>
          ) : (
            <div className="dash-table-wrap">
              <table className="dash-table">
                <thead>
                  <tr>
                    <th>Title &amp; notes</th>
                    <th>Audience</th>
                    <th>File</th>
                    <th className="text-right">Size</th>
                    <th>Uploaded</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMaterials.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <strong>{m.title}</strong>
                        {m.description && <div className="dash-muted">{m.description}</div>}
                      </td>
                      <td>{m.group_name}</td>
                      <td className="dash-muted">{m.file_name}</td>
                      <td className="text-right tabular">{formatFileSize(m.size_bytes)}</td>
                      <td className="dash-muted tabular">
                        {formatShortDate(m.created_at)} · {m.uploader_name}
                      </td>
                      <td className="text-right">
                        <div className="dash-row-actions">
                          <button
                            type="button"
                            className="dash-secondary-btn"
                            disabled={matDownloadingId === m.id}
                            onClick={() => void handleDownloadMaterial(m)}
                          >
                            <Download size={13} />{' '}
                            {matDownloadingId === m.id ? 'Opening…' : 'Download'}
                          </button>
                          <button
                            type="button"
                            className="dash-text-btn is-danger"
                            onClick={() => void deleteClassMaterial(m.id)}
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  if (activeTab === 'attendance') {
    return (
      <div className="dash-stack">
        {alertBanner}
        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Session attendance</h3>
              <p>Select a class session to mark present, late, excused, or absent learners</p>
            </div>
            {attendanceRoster.length > 0 && (
              <div className="dash-row-actions">
                <button
                  type="button"
                  className="dash-secondary-btn"
                  onClick={() => {
                    const next: Record<string, AttendanceState> = {};
                    for (const r of attendanceRoster) next[r.student_id] = 'present';
                    setAttendanceDraft(next);
                  }}
                >
                  Mark all present
                </button>
                <button type="button" className="dash-primary-btn" onClick={() => void saveAttendance()}>
                  Save attendance
                </button>
              </div>
            )}
          </div>

          <div className="dash-filter-bar">
            <label>
              Select session
              <select
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionId(e.target.value)}
              >
                <option value="">Choose a session…</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {formatShortDate(s.starts_at)} · {s.group_name} ({s.status})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {!selectedSessionId ? (
            <div className="dash-empty-inline">
              <CheckCircle2 size={18} />
              <p>Create a class session first to take attendance.</p>
            </div>
          ) : attendanceRoster.length === 0 ? (
            <div className="dash-empty-inline">
              <Users size={18} />
              <p>No active students are enrolled in this session&apos;s group yet.</p>
            </div>
          ) : (
            <div className="dash-table-wrap">
              <table className="dash-table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Email</th>
                    <th className="text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {attendanceRoster.map((r) => (
                    <tr key={r.student_id}>
                      <td>
                        <strong>{r.display_name}</strong>
                      </td>
                      <td className="dash-muted">{r.email}</td>
                      <td className="text-right">
                        <div className="dash-segmented">
                          {(['present', 'late', 'excused', 'absent'] as const).map((state) => (
                            <button
                              key={state}
                              type="button"
                              className={attendanceDraft[r.student_id] === state ? 'is-active' : ''}
                              onClick={() =>
                                setAttendanceDraft((prev) => ({...prev, [r.student_id]: state}))
                              }
                            >
                              {state.charAt(0).toUpperCase() + state.slice(1)}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  if (activeTab === 'announcements') {
    return (
      <div className="dash-stack">
        {alertBanner}
        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Publish an announcement</h3>
              <p>Share updates with a specific cohort or across all students</p>
            </div>
          </div>
          <form className="dash-form-grid" onSubmit={createAnnouncement}>
            <label>
              Audience
              <select value={annGroupId} onChange={(e) => setAnnGroupId(e.target.value)}>
                <option value="">All students (school-wide)</option>
                {groups
                  .filter((g) => g.status === 'active')
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Title
              <input
                type="text"
                required
                maxLength={160}
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Reading club topic for Thursday"
              />
            </label>
            <label className="dash-col-span-full">
              Message
              <textarea
                rows={3}
                required
                maxLength={2000}
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                placeholder="Write a clear message for your students…"
              />
            </label>
            <div className="dash-form-actions dash-col-span-full">
              <button type="submit" className="dash-primary-btn">
                <Megaphone size={14} /> Publish announcement
              </button>
            </div>
          </form>
        </section>

        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Published announcements</h3>
              <p>Visible immediately in student learning spaces</p>
            </div>
          </div>
          {announcements.length === 0 ? (
            <div className="dash-empty-inline">
              <Megaphone size={18} />
              <p>No announcements published yet.</p>
            </div>
          ) : (
            <div className="dash-list">
              {announcements.map((ann) => (
                <article key={ann.id} className="dash-list-item dash-list-item-row">
                  <div>
                    <span className="dash-meta-line tabular">
                      {ann.group_name} · {ann.author_name} · {formatDateTime(ann.published_at)}
                    </span>
                    <h4>{ann.title}</h4>
                    <p>{ann.body}</p>
                  </div>
                  <button
                    type="button"
                    className="dash-text-btn is-danger"
                    onClick={() => void deleteAnnouncement(ann.id)}
                  >
                    <Trash2 size={14} /> Delete
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  if (activeTab === 'exams') {
    const activeGroups = groups.filter((g) => g.status === 'active');
    const selectedExam = exams.find((ex) => ex.id === selectedExamId) ?? null;
    const comparedStudent = examRoster.find((r) => r.student_id === compareStudentId) ?? null;

    return (
      <div className="dash-stack">
        {alertBanner}
        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Create assessment or exam</h3>
              <p>Build question slots with answer keys to automatically compare student submissions</p>
            </div>
          </div>
          <form className="dash-form-grid" onSubmit={createExam}>
            <label>
              Group
              <select
                required
                value={examGroupId}
                onChange={(e) => setExamGroupId(e.target.value)}
              >
                <option value="">Select group…</option>
                {activeGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Slot type
              <select value={examKind} onChange={(e) => setExamKind(e.target.value as ExamKind)}>
                <option value="assessment">Assessment</option>
                <option value="exam">Exam</option>
              </select>
            </label>
            <label className="dash-col-span-full">
              {examKind === 'exam' ? 'Exam title' : 'Assessment title'}
              <input
                type="text"
                required
                maxLength={160}
                value={examTitle}
                onChange={(e) => setExamTitle(e.target.value)}
                placeholder="Mid-term Grammar & Vocabulary Check"
              />
            </label>
            <label>
              Opens at
              <input
                type="datetime-local"
                required
                value={examOpens}
                onChange={(e) => setExamOpens(e.target.value)}
              />
            </label>
            <label>
              Closes at
              <input
                type="datetime-local"
                required
                value={examCloses}
                onChange={(e) => setExamCloses(e.target.value)}
              />
            </label>

            <div className="dash-col-span-full">
              <label className="dash-checkbox">
                <input
                  type="checkbox"
                  checked={examAutoPublish}
                  onChange={(e) => setExamAutoPublish(e.target.checked)}
                />
                <span>Show comparison results to students immediately after they submit</span>
              </label>
            </div>

            <div className="dash-exam-builder dash-col-span-full">
              <div className="dash-schedule-days-head">
                <span className="dash-field-label">
                  Question & answer key slots ({examQuestions.length})
                </span>
                <button
                  type="button"
                  className="dash-secondary-btn"
                  onClick={addExamQuestionSlot}
                >
                  <Plus size={14} /> Add question slot
                </button>
              </div>

              <div className="dash-question-list">
                {examQuestions.map((q, idx) => (
                  <div key={q.key} className="dash-question-card">
                    <div className="dash-question-top">
                      <span className="dash-question-badge">Q{idx + 1}</span>
                      <select
                        aria-label={`Question ${idx + 1} type`}
                        className="dash-compact-select"
                        value={q.question_type}
                        onChange={(e) =>
                          updateExamQuestion(q.key, {
                            question_type: e.target.value as ExamQuestionType,
                            correct_answer: '',
                          })
                        }
                      >
                        <option value="short_answer">Short answer</option>
                        <option value="multiple_choice">Multiple choice</option>
                      </select>
                      <label className="dash-inline-points">
                        <span>Points</span>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          required
                          aria-label={`Question ${idx + 1} points`}
                          value={q.points}
                          onChange={(e) => updateExamQuestion(q.key, {points: e.target.value})}
                        />
                      </label>
                      {examQuestions.length > 1 && (
                        <button
                          type="button"
                          className="dash-slot-remove"
                          aria-label={`Remove question ${idx + 1}`}
                          onClick={() => removeExamQuestionSlot(q.key)}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>

                    <label>
                      Question prompt
                      <input
                        type="text"
                        required
                        maxLength={500}
                        value={q.prompt}
                        onChange={(e) => updateExamQuestion(q.key, {prompt: e.target.value})}
                        placeholder="Write the question students will answer…"
                      />
                    </label>

                    {q.question_type === 'multiple_choice' ? (
                      <div className="dash-mc-builder">
                        <div className="dash-schedule-days-head">
                          <span className="dash-field-label">Choices (select the correct answer key)</span>
                          {q.options.length < 6 && (
                            <button
                              type="button"
                              className="dash-text-btn"
                              onClick={() => addExamOption(q.key)}
                            >
                              + Add choice
                            </button>
                          )}
                        </div>
                        <div className="dash-mc-options">
                          {q.options.map((opt, optIdx) => {
                            const isCorrectOpt = Boolean(opt.trim()) && q.correct_answer === opt;
                            return (
                              <div key={optIdx} className="dash-mc-option-row">
                                <input
                                  type="radio"
                                  name={`correct-${q.key}`}
                                  aria-label={`Mark choice ${optIdx + 1} as answer key`}
                                  checked={isCorrectOpt}
                                  disabled={!opt.trim()}
                                  onChange={() => updateExamQuestion(q.key, {correct_answer: opt})}
                                />
                                <input
                                  type="text"
                                  required
                                  maxLength={200}
                                  value={opt}
                                  onChange={(e) => updateExamOption(q.key, optIdx, e.target.value)}
                                  placeholder={`Choice ${String.fromCharCode(65 + optIdx)}`}
                                />
                                {q.options.length > 2 && (
                                  <button
                                    type="button"
                                    className="dash-slot-remove"
                                    aria-label={`Remove choice ${optIdx + 1}`}
                                    onClick={() => removeExamOption(q.key, optIdx)}
                                  >
                                    <X size={13} />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <label>
                        Answer key (expected answer to compare against)
                        <input
                          type="text"
                          required
                          maxLength={500}
                          value={q.correct_answer}
                          onChange={(e) =>
                            updateExamQuestion(q.key, {correct_answer: e.target.value})
                          }
                          placeholder="Expected answer (comparison ignores case & extra spaces)"
                        />
                      </label>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="dash-form-actions dash-col-span-full">
              <button
                type="submit"
                className="dash-primary-btn"
                disabled={activeGroups.length === 0 || examQuestions.length === 0}
              >
                <Plus size={14} /> Create {examKind}
              </button>
            </div>
          </form>
        </section>

        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Grading, submissions &amp; answer comparison</h3>
              <p>Inspect student submissions against your answer key, adjust scores, and publish results</p>
            </div>
            {examRoster.length > 0 && (
              <button type="button" className="dash-primary-btn" onClick={() => void saveExamResults()}>
                Save grades
              </button>
            )}
          </div>

          <div className="dash-filter-bar">
            <label>
              Select assessment or exam
              <select value={selectedExamId} onChange={(e) => setSelectedExamId(e.target.value)}>
                <option value="">Choose an assessment or exam…</option>
                {exams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    [{ex.kind === 'exam' ? 'Exam' : 'Assessment'}] {ex.title} · {ex.group_name} (
                    {ex.question_count}q · {ex.submission_count} submitted · {ex.published_count}{' '}
                    published)
                  </option>
                ))}
              </select>
            </label>
          </div>

          {selectedExam && (
            <div className="dash-exam-summary">
              <span>
                <strong>{selectedExam.kind === 'exam' ? 'Exam' : 'Assessment'}</strong> ·{' '}
                {selectedExam.question_count} question{' '}
                {selectedExam.question_count === 1 ? 'slot' : 'slots'}
              </span>
              <span className="tabular">
                Window: {formatDateTime(selectedExam.opens_at)} – {formatDateTime(selectedExam.closes_at)}
              </span>
              <span>
                {selectedExam.auto_publish
                  ? 'Auto-publishes comparison results on submission'
                  : 'Manual publish before students see comparison'}
              </span>
            </div>
          )}

          {!selectedExamId ? (
            <div className="dash-empty-inline">
              <FileText size={18} />
              <p>Create an assessment or exam above to start collecting and comparing answers.</p>
            </div>
          ) : examRoster.length === 0 ? (
            <div className="dash-empty-inline">
              <Users size={18} />
              <p>No active students are enrolled in this group yet.</p>
            </div>
          ) : (
            <div className="dash-table-wrap">
              <table className="dash-table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Submission</th>
                    <th>Score / Grade</th>
                    <th className="text-right">Visibility</th>
                  </tr>
                </thead>
                <tbody>
                  {examRoster.map((r) => {
                    const isComparing = compareStudentId === r.student_id;
                    return (
                      <tr key={r.student_id}>
                        <td>
                          <strong>{r.display_name}</strong>
                          <div className="dash-muted">{r.email}</div>
                        </td>
                        <td>
                          {r.submitted_at ? (
                            <div className="dash-row-actions">
                              <span className="status-text is-ok tabular">
                                {r.auto_score_points}/{r.max_points} pts matched
                              </span>
                              <button
                                type="button"
                                className="dash-secondary-btn"
                                onClick={() =>
                                  setCompareStudentId(isComparing ? null : r.student_id)
                                }
                              >
                                {isComparing ? 'Hide comparison' : 'Compare answers'}
                              </button>
                            </div>
                          ) : (
                            <span className="dash-muted">Not submitted yet</span>
                          )}
                        </td>
                        <td>
                          <input
                            type="text"
                            className="dash-compact-input"
                            maxLength={40}
                            value={examDraft[r.student_id]?.score ?? ''}
                            onChange={(e) =>
                              setExamDraft((prev) => ({
                                ...prev,
                                [r.student_id]: {
                                  score: e.target.value,
                                  publish: prev[r.student_id]?.publish ?? false,
                                },
                              }))
                            }
                            placeholder="e.g. 88/100 or B2 Pass"
                          />
                        </td>
                        <td className="text-right">
                          <label className="dash-checkbox">
                            <input
                              type="checkbox"
                              checked={examDraft[r.student_id]?.publish ?? false}
                              onChange={(e) =>
                                setExamDraft((prev) => ({
                                  ...prev,
                                  [r.student_id]: {
                                    score: prev[r.student_id]?.score ?? '',
                                    publish: e.target.checked,
                                  },
                                }))
                              }
                            />
                            <span>Publish to student</span>
                          </label>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {comparedStudent && comparedStudent.comparison.length > 0 && (
            <div className="dash-compare-panel">
              <div className="dash-schedule-days-head">
                <div>
                  <h4>Answer comparison · {comparedStudent.display_name}</h4>
                  <p className="dash-muted tabular">
                    Submitted {formatDateTime(comparedStudent.submitted_at!)} ·{' '}
                    {comparedStudent.auto_score_points}/{comparedStudent.max_points} points matched
                  </p>
                </div>
                <button
                  type="button"
                  className="dash-text-btn"
                  onClick={() => setCompareStudentId(null)}
                >
                  Close comparison
                </button>
              </div>
              <div className="dash-table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>Question</th>
                      <th>Student answer</th>
                      <th>Answer key</th>
                      <th className="text-right">Match</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparedStudent.comparison.map((item, idx) => (
                      <tr key={item.question_id}>
                        <td>
                          <strong>Q{idx + 1}.</strong> {item.prompt}
                        </td>
                        <td>{item.student_answer || <span className="dash-muted">No answer</span>}</td>
                        <td>
                          <strong>{item.correct_answer}</strong>
                        </td>
                        <td
                          className={`text-right status-text tabular ${
                            item.is_correct ? 'is-ok' : 'is-danger'
                          }`}
                        >
                          {item.is_correct
                            ? `Match (+${item.points_earned})`
                            : `Mismatch (0/${item.points_possible})`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Admin-only Tabs
  // ---------------------------------------------------------------------------

  if (activeTab === 'registrations' && isAdmin) {
    return (
      <div className="dash-stack">
        {alertBanner}
        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Registration review</h3>
              <p>Approve verified applicants or decline requests</p>
            </div>
            <div className="dash-segmented">
              {(['pending', 'approved', 'rejected', 'all'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  className={regFilter === status ? 'is-active' : ''}
                  onClick={() => setRegFilter(status)}
                >
                  {status.charAt(0).toUpperCase() + status.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {registrations.length === 0 ? (
            <div className="dash-empty-inline">
              <ClipboardList size={18} />
              <p>No {regFilter === 'all' ? '' : regFilter} registrations right now.</p>
            </div>
          ) : (
            <div className="dash-table-wrap">
              <table className="dash-table">
                <thead>
                  <tr>
                    <th>Applicant</th>
                    <th>Learning goal</th>
                    <th>Email verified</th>
                    <th>Status</th>
                    <th className="text-right">Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {registrations.map((reg) => (
                    <tr key={reg.id}>
                      <td>
                        <strong>{reg.display_name}</strong>
                        <div className="dash-muted">{reg.email}</div>
                      </td>
                      <td className="dash-muted">{reg.learning_goal || 'No learning goal supplied'}</td>
                      <td className={`status-text ${reg.email_verified_at ? 'is-ok' : 'is-warn'}`}>
                        {reg.email_verified_at ? 'Verified' : 'Awaiting email'}
                      </td>
                      <td className="status-text">
                        {reg.status.charAt(0).toUpperCase() + reg.status.slice(1)}
                      </td>
                      <td className="text-right">
                        {reg.status === 'pending' ? (
                          <div className="dash-row-actions">
                            <button
                              type="button"
                              className="dash-primary-btn"
                              disabled={!reg.email_verified_at}
                              onClick={() => void reviewRegistration(reg.id, 'approve')}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="dash-secondary-btn"
                              onClick={() => void reviewRegistration(reg.id, 'reject')}
                            >
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="dash-muted tabular">
                            {reg.reviewed_at ? formatShortDate(reg.reviewed_at) : 'Reviewed'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  if (activeTab === 'users' && isAdmin) {
    return (
      <div className="dash-stack">
        {alertBanner}
        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Create student or staff account</h3>
              <p>Add pre-verified learners, teachers (owners), or administrators directly</p>
            </div>
          </div>
          <form className="dash-form-grid" onSubmit={createManagedUser}>
            <label>
              Full name
              <input
                type="text"
                required
                maxLength={100}
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
              />
            </label>
            <label>
              Email address
              <input
                type="email"
                required
                maxLength={254}
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
              />
            </label>
            <label>
              Role
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as UserRole)}
              >
                <option value="student">Student</option>
                <option value="owner">Teacher / Owner</option>
                <option value="admin">Administrator</option>
              </select>
            </label>
            <label>
              Initial password (12+ chars)
              <input
                type="password"
                required
                minLength={12}
                maxLength={128}
                value={newUserPass}
                onChange={(e) => setNewUserPass(e.target.value)}
                placeholder="At least 12 characters"
              />
            </label>
            <div className="dash-form-actions dash-col-span-full">
              <button type="submit" className="dash-primary-btn">
                <UserPlus size={14} /> Create account
              </button>
            </div>
          </form>
        </section>

        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>User & operator directory</h3>
              <p>Manage roles, account access, and password resets</p>
            </div>
            <div className="dash-row-actions">
              <input
                type="search"
                className="dash-compact-input"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search name or email…"
              />
              <select
                className="dash-compact-select"
                value={userRoleFilter}
                onChange={(e) => setUserRoleFilter(e.target.value as 'all' | UserRole)}
              >
                <option value="all">All roles</option>
                <option value="student">Students</option>
                <option value="owner">Teachers / Owners</option>
                <option value="admin">Admins</option>
              </select>
            </div>
          </div>

          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Reset password</th>
                  <th className="text-right">Access</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <strong>{u.display_name}</strong>
                      <div className="dash-muted">
                        {u.email} · {u.email_verified_at ? 'Email verified' : 'Unverified'}
                      </div>
                    </td>
                    <td>
                      <select
                        className="dash-compact-select"
                        disabled={u.id === user.id}
                        value={u.role}
                        onChange={(e) =>
                          void updateManagedUser(u.id, {role: e.target.value as UserRole})
                        }
                      >
                        <option value="student">Student</option>
                        <option value="owner">Teacher / Owner</option>
                        <option value="admin">Admin</option>
                      </select>
                    </td>
                    <td
                      className={`status-text ${
                        u.status === 'active'
                          ? 'is-ok'
                          : u.status === 'suspended'
                            ? 'is-danger'
                            : 'is-warn'
                      }`}
                    >
                      {u.status.charAt(0).toUpperCase() + u.status.slice(1)}
                    </td>
                    <td>
                      <div className="dash-inline-input">
                        <input
                          type="password"
                          minLength={12}
                          value={resetPassDraft[u.id] ?? ''}
                          onChange={(e) =>
                            setResetPassDraft((prev) => ({...prev, [u.id]: e.target.value}))
                          }
                          placeholder="New 12+ char password"
                        />
                        <button
                          type="button"
                          className="dash-secondary-btn"
                          disabled={(resetPassDraft[u.id] ?? '').length < 12}
                          onClick={() =>
                            void updateManagedUser(u.id, {password: resetPassDraft[u.id]})
                          }
                        >
                          Set
                        </button>
                      </div>
                    </td>
                    <td className="text-right">
                      <div className="dash-row-actions">
                        {!u.email_verified_at && (
                          <button
                            type="button"
                            className="dash-secondary-btn"
                            onClick={() => void updateManagedUser(u.id, {verify_email: true})}
                          >
                            Verify email
                          </button>
                        )}
                        {u.id !== user.id && (
                          <button
                            type="button"
                            className={
                              u.status === 'active'
                                ? 'dash-text-btn is-danger'
                                : 'dash-secondary-btn'
                            }
                            onClick={() =>
                              void updateManagedUser(u.id, {
                                status: u.status === 'active' ? 'suspended' : 'active',
                              })
                            }
                          >
                            {u.status === 'active' ? 'Suspend' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    );
  }

  if (activeTab === 'settings' && isAdmin) {
    return (
      <div className="dash-stack">
        {alertBanner}
        <section className="dash-surface">
          <div className="dash-surface-head">
            <div>
              <h3>Platform settings</h3>
              <p>School defaults for timezone, tuition currency, and registration intake</p>
            </div>
          </div>
          <form className="dash-form-grid" onSubmit={saveSettings}>
            <label>
              School display name
              <input
                type="text"
                value={settings.school_name ?? ''}
                onChange={(e) => setSettings((s) => ({...s, school_name: e.target.value}))}
              />
            </label>
            <label>
              Default timezone
              <input
                type="text"
                value={settings.default_timezone ?? ''}
                onChange={(e) => setSettings((s) => ({...s, default_timezone: e.target.value}))}
              />
            </label>
            <label>
              Default currency
              <select
                value={settings.currency ?? 'GBP'}
                onChange={(e) => setSettings((s) => ({...s, currency: e.target.value}))}
              >
                <option value="GBP">GBP (£)</option>
                <option value="USD">USD ($)</option>
                <option value="EUR">EUR (€)</option>
              </select>
            </label>
            <label>
              Default session duration (minutes)
              <input
                type="number"
                min={15}
                max={360}
                value={settings.session_default_duration ?? '60'}
                onChange={(e) =>
                  setSettings((s) => ({...s, session_default_duration: e.target.value}))
                }
              />
            </label>
            <label>
              Support email (optional)
              <input
                type="email"
                value={settings.support_email ?? ''}
                onChange={(e) => setSettings((s) => ({...s, support_email: e.target.value}))}
                placeholder="hello@theenglishroom.example"
              />
            </label>
            <label>
              Public enquiry intake
              <select
                value={settings.enrollment_open ?? 'true'}
                onChange={(e) => setSettings((s) => ({...s, enrollment_open: e.target.value}))}
              >
                <option value="true">Open for new student enquiries</option>
                <option value="false">Paused</option>
              </select>
            </label>
            <div className="dash-form-actions dash-col-span-full">
              <button type="submit" className="dash-primary-btn">
                <Settings size={14} /> Save settings
              </button>
            </div>
          </form>
        </section>
      </div>
    );
  }

  return (
    <div className="dash-stack">
      {alertBanner}
      <section className="dash-surface">
        <div className="dash-surface-head">
          <div>
            <h3>Audit log</h3>
            <p>Chronological record of account, classroom, and administrative changes</p>
          </div>
          <input
            type="search"
            className="dash-compact-input"
            value={auditQuery}
            onChange={(e) => setAuditQuery(e.target.value)}
            placeholder="Filter by action or actor…"
          />
        </div>
        {filteredLogs.length === 0 ? (
          <div className="dash-empty-inline">
            <Shield size={18} />
            <p>No matching audit events recorded yet.</p>
          </div>
        ) : (
          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="dash-muted tabular">{formatDateTime(l.created_at)}</td>
                    <td>
                      <strong>{l.actor_name}</strong>
                    </td>
                    <td>
                      <code>{l.action}</code>
                    </td>
                    <td className="dash-muted">{l.entity_type}</td>
                    <td className="dash-muted tabular">{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
