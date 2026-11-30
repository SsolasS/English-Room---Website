export type UserRole = 'student' | 'owner' | 'admin';
export type UserStatus = 'pending' | 'active' | 'suspended';
export type AttendanceState = 'present' | 'absent' | 'late' | 'excused';
export type SessionStatus = 'scheduled' | 'cancelled' | 'skipped';
export type PaymentStatus = 'pending' | 'verified' | 'rejected';

export interface SignedInUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface SetupStatus {
  needsAdminSetup: boolean;
  needsFirstStudent?: boolean;
  requiresSetupKey: boolean;
  mailerConfigured: boolean;
}

export interface StudentSummary {
  id: string;
  display_name: string;
  email: string;
}

export interface GroupMember {
  membership_id: string;
  student_id: string;
  display_name: string;
  email: string;
  joined_at: string;
}

export interface GroupItem {
  id: string;
  name: string;
  description: string;
  status: 'active' | 'archived';
  created_by?: string;
  created_at?: string;
  student_count: number;
  members: GroupMember[];
}

export interface RecurringScheduleItem {
  id: string;
  group_id: string;
  group_name: string;
  weekday: number;
  start_time: string;
  duration_minutes: number;
  timezone: string;
  effective_from: string;
  effective_until: string | null;
  meet_url: string | null;
  created_at: string;
}

export interface ClassSessionItem {
  id: string;
  group_id: string;
  group_name: string;
  schedule_id?: string | null;
  ticket_code?: string;
  title?: string;
  starts_at: string;
  ends_at: string;
  status: SessionStatus;
  meet_url: string | null;
  shared_at?: string | null;
  enrolled_count?: number;
  attendance_marked_count?: number;
}

export interface AttendanceRosterItem {
  student_id: string;
  display_name: string;
  email: string;
  state: AttendanceState | null;
  recorded_at: string | null;
}

export interface StudentAttendanceItem {
  id: string;
  session_id: string;
  group_name: string;
  starts_at: string;
  state: AttendanceState;
  recorded_at: string;
}

export interface AnnouncementItem {
  id: string;
  group_id: string | null;
  group_name: string;
  title: string;
  body: string;
  published_at: string;
  author_name: string;
}

export type ExamKind = 'assessment' | 'exam';
export type ExamQuestionType = 'short_answer' | 'multiple_choice';

export interface ExamQuestionItem {
  id: string;
  prompt: string;
  question_type: ExamQuestionType;
  options: string[];
  correct_answer?: string;
  points: number;
}

export interface ExamAnswerComparisonItem {
  question_id: string;
  prompt: string;
  question_type: ExamQuestionType;
  student_answer: string;
  correct_answer: string;
  is_correct: boolean;
  points_earned: number;
  points_possible: number;
}

export interface ExamItem {
  id: string;
  group_id: string;
  group_name: string;
  title: string;
  kind: ExamKind;
  opens_at: string;
  closes_at: string;
  auto_publish: boolean;
  question_count: number;
  submission_count: number;
  graded_count: number;
  published_count: number;
  questions?: ExamQuestionItem[];
}

export interface ExamResultRosterItem {
  student_id: string;
  display_name: string;
  email: string;
  score: string;
  published: boolean;
  published_at: string | null;
  submitted_at: string | null;
  auto_score_points: number | null;
  max_points: number | null;
  comparison: ExamAnswerComparisonItem[];
}

export interface StudentExamItem {
  id: string;
  group_id: string;
  group_name: string;
  title: string;
  kind: ExamKind;
  opens_at: string;
  closes_at: string;
  auto_publish: boolean;
  question_count: number;
  total_points: number;
  questions: Array<{
    id: string;
    prompt: string;
    question_type: ExamQuestionType;
    options: string[];
    points: number;
  }>;
  submitted_at: string | null;
  published_at: string | null;
  score: string | null;
  comparison: ExamAnswerComparisonItem[] | null;
}

export interface StudentResultItem {
  id: string;
  exam_id: string;
  exam_title: string;
  kind: ExamKind;
  group_name: string;
  score: string;
  published_at: string | null;
  submitted_at: string | null;
  auto_score_points: number | null;
  max_points: number | null;
  comparison: ExamAnswerComparisonItem[];
}

export interface PaymentItem {
  id: string;
  student_id: string;
  student_name?: string;
  student_email?: string;
  amount_minor: number;
  currency: string;
  receipt_key: string;
  notes: string;
  status: PaymentStatus;
  review_note: string;
  reviewed_at: string | null;
  created_at: string;
}

export interface RegistrationItem {
  id: string;
  learning_goal: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  reviewed_at: string | null;
  user_id: string;
  display_name: string;
  email: string;
  email_verified_at: string | null;
}

export interface ManagedUserItem {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  status: UserStatus;
  email_verified_at: string | null;
  created_at: string;
}

export interface AuditLogItem {
  id: string;
  actor_id: string;
  actor_name: string;
  actor_email: string;
  action: string;
  entity_type: string;
  entity_id: string;
  detail: string;
  created_at: string;
}

export interface ClassMaterialItem {
  id: string;
  group_id: string | null;
  group_name: string;
  title: string;
  description: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  storage_provider: string;
  uploader_name: string;
  created_at: string;
}

export interface AnalyticsSummary {
  active_students: number;
  active_groups: number;
  upcoming_sessions_week: number;
  attendance_rate_percent: number | null;
  total_sessions: number;
  total_materials: number;
  pending_registrations: number | null;
  pending_payments: number | null;
  verified_revenue_minor: number | null;
  currency: string;
}

export interface StudentOverviewPayload {
  groups: Array<{id: string; name: string; description: string}>;
  sessions: ClassSessionItem[];
  attendance: StudentAttendanceItem[];
  exams: StudentExamItem[];
  results: StudentResultItem[];
  announcements: AnnouncementItem[];
  materials: ClassMaterialItem[];
  payments: PaymentItem[];
  currency: string;
}
