import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface StoredExamQuestion {
  id: string;
  prompt: string;
  question_type: 'short_answer' | 'multiple_choice';
  options: string[];
  correct_answer: string;
  points: number;
}

export interface StoredExamComparison {
  question_id: string;
  prompt: string;
  question_type: 'short_answer' | 'multiple_choice';
  student_answer: string;
  correct_answer: string;
  is_correct: boolean;
  points_earned: number;
  points_possible: number;
}

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  uid: text('uid').unique(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull().default(''),
  passwordSalt: text('password_salt').notNull().default(''),
  role: text('role').notNull().default('student'),
  status: text('status').notNull().default('active'),
  emailVerifiedAt: text('email_verified_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const registrationRequests = pgTable('registration_requests', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .unique()
    .references(() => users.id, {onDelete: 'cascade'}),
  learningGoal: text('learning_goal').notNull().default(''),
  status: text('status').notNull().default('pending'),
  reviewedBy: text('reviewed_by').references(() => users.id, {onDelete: 'set null'}),
  reviewedAt: text('reviewed_at'),
  createdAt: text('created_at').notNull(),
});

export const emailTokens = pgTable('email_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  createdAt: text('created_at').notNull(),
});

export const passwordResetTokens = pgTable('password_reset_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  createdAt: text('created_at').notNull(),
});

export const sessions = pgTable('sessions', {
  idHash: text('id_hash').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull(),
});

export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  resetAt: text('reset_at').notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  actorId: text('actor_id')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  detail: text('detail').notNull().default('{}'),
  createdAt: text('created_at').notNull(),
});

export const groups = pgTable('groups', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  status: text('status').notNull().default('active'),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  createdAt: text('created_at').notNull(),
});

export const groupMemberships = pgTable('group_memberships', {
  id: text('id').primaryKey(),
  groupId: text('group_id')
    .notNull()
    .references(() => groups.id, {onDelete: 'cascade'}),
  studentId: text('student_id')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  joinedAt: text('joined_at').notNull(),
  endedAt: text('ended_at'),
});

export const recurringSchedules = pgTable('recurring_schedules', {
  id: text('id').primaryKey(),
  groupId: text('group_id')
    .notNull()
    .references(() => groups.id, {onDelete: 'cascade'}),
  weekday: integer('weekday').notNull(),
  startTime: text('start_time').notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  timezone: text('timezone').notNull().default('UTC'),
  effectiveFrom: text('effective_from').notNull(),
  effectiveUntil: text('effective_until'),
  meetUrl: text('meet_url'),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  createdAt: text('created_at').notNull(),
});

export const classSessions = pgTable('class_sessions', {
  id: text('id').primaryKey(),
  groupId: text('group_id')
    .notNull()
    .references(() => groups.id, {onDelete: 'cascade'}),
  scheduleId: text('schedule_id').references(() => recurringSchedules.id, {onDelete: 'set null'}),
  ticketCode: text('ticket_code').notNull().default(''),
  title: text('title').notNull().default(''),
  startsAt: text('starts_at').notNull(),
  endsAt: text('ends_at').notNull(),
  status: text('status').notNull().default('scheduled'),
  meetUrl: text('meet_url'),
  sharedAt: text('shared_at'),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  createdAt: text('created_at').notNull(),
});

export const attendance = pgTable(
  'attendance',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => classSessions.id, {onDelete: 'cascade'}),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    state: text('state').notNull(),
    recordedBy: text('recorded_by')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    recordedAt: text('recorded_at').notNull(),
  },
  (table) => [uniqueIndex('attendance_session_student_idx').on(table.sessionId, table.studentId)],
);

export const announcements = pgTable('announcements', {
  id: text('id').primaryKey(),
  groupId: text('group_id').references(() => groups.id, {onDelete: 'cascade'}),
  title: text('title').notNull(),
  body: text('body').notNull(),
  publishedAt: text('published_at').notNull(),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
});

export const exams = pgTable('exams', {
  id: text('id').primaryKey(),
  groupId: text('group_id')
    .notNull()
    .references(() => groups.id, {onDelete: 'cascade'}),
  title: text('title').notNull(),
  kind: text('kind').notNull().default('assessment'),
  opensAt: text('opens_at').notNull(),
  closesAt: text('closes_at').notNull(),
  autoPublish: boolean('auto_publish').notNull().default(true),
  questionsJson: jsonb('questions_json').$type<StoredExamQuestion[]>().notNull().default([]),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  createdAt: text('created_at').notNull(),
});

export const examSubmissions = pgTable(
  'exam_submissions',
  {
    id: text('id').primaryKey(),
    examId: text('exam_id')
      .notNull()
      .references(() => exams.id, {onDelete: 'cascade'}),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    answersJson: jsonb('answers_json').$type<Record<string, string>>().notNull().default({}),
    comparisonJson: jsonb('comparison_json').$type<StoredExamComparison[]>().notNull().default([]),
    autoScorePoints: integer('auto_score_points').notNull().default(0),
    maxPoints: integer('max_points').notNull().default(0),
    submittedAt: text('submitted_at').notNull(),
  },
  (table) => [uniqueIndex('exam_submissions_exam_student_idx').on(table.examId, table.studentId)],
);

export const results = pgTable(
  'results',
  {
    id: text('id').primaryKey(),
    examId: text('exam_id')
      .notNull()
      .references(() => exams.id, {onDelete: 'cascade'}),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    score: text('score').notNull(),
    publishedAt: text('published_at'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('results_exam_student_idx').on(table.examId, table.studentId)],
);

export const paymentSubmissions = pgTable('payment_submissions', {
  id: text('id').primaryKey(),
  studentId: text('student_id')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  amountMinor: integer('amount_minor').notNull(),
  currency: text('currency').notNull().default('GBP'),
  receiptKey: text('receipt_key').notNull(),
  notes: text('notes').notNull().default(''),
  status: text('status').notNull().default('pending'),
  reviewNote: text('review_note').notNull().default(''),
  reviewedBy: text('reviewed_by').references(() => users.id, {onDelete: 'set null'}),
  reviewedAt: text('reviewed_at'),
  createdAt: text('created_at').notNull(),
});

export const classMaterials = pgTable('class_materials', {
  id: text('id').primaryKey(),
  groupId: text('group_id').references(() => groups.id, {onDelete: 'cascade'}),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  fileName: text('file_name').notNull(),
  contentType: text('content_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  objectKey: text('object_key').notNull().unique(),
  storageProvider: text('storage_provider').notNull().default('local'),
  uploadedBy: text('uploaded_by')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'}),
  createdAt: text('created_at').notNull(),
});

export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedBy: text('updated_by').references(() => users.id, {onDelete: 'set null'}),
  updatedAt: text('updated_at').notNull(),
});
