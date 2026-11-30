import crypto from 'node:crypto';
import express, {type NextFunction, type Request, type Response} from 'express';
import {inArray, or} from 'drizzle-orm';
import {db} from './db/index.ts';
import {
  DEFAULT_PLATFORM_SETTINGS,
  and,
  announcements,
  asc,
  attendance,
  auditLogs,
  checkDbRateLimit,
  classMaterials,
  classSessions,
  desc,
  emailTokens,
  ensureDefaultSettings,
  eq,
  examSubmissions,
  exams,
  findSessionUserByTokenHash,
  getSettingValue,
  getSetupFlags,
  groupMemberships,
  groups,
  invalidateUserSessions,
  isNull,
  passwordResetTokens,
  paymentSubmissions,
  platformSettings,
  recordDbAudit,
  recurringSchedules,
  registrationRequests,
  results,
  sessions,
  sql,
  users,
} from './db/repository.ts';
import type {StoredExamComparison, StoredExamQuestion} from './db/schema.ts';
import {getOrCreateFirebaseUser} from './db/users.ts';
import {verifyFirebaseIdToken} from './lib/firebase-token.ts';
import {
  buildObjectKey,
  deleteStoredObject,
  getDownloadTarget,
  uploadObject,
} from './lib/r2.ts';


type UserRole = 'student' | 'owner' | 'admin';
type UserStatus = 'pending' | 'active' | 'suspended';
type AttendanceState = 'present' | 'absent' | 'late' | 'excused';
type SessionStatus = 'scheduled' | 'cancelled' | 'skipped';
type ExamKind = 'assessment' | 'exam';
type ExamQuestionType = 'short_answer' | 'multiple_choice';

type UserRow = typeof users.$inferSelect;

const id = () => crypto.randomUUID();
const randomToken = () => crypto.randomBytes(32).toString('hex');
const makeTicketCode = () => `TKT-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
const hashText = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const nowIso = () => new Date().toISOString();

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function passwordHash(password: string, salt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(password, salt, 310000, 32, 'sha256', (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey.toString('hex'));
    });
  });
}

function makeCookie(req: Request, value: string, maxAge: number): string {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  const referer = String(req.headers.referer || '').toLowerCase();
  const isHttps =
    req.secure ||
    proto.includes('https') ||
    origin.startsWith('https://') ||
    referer.startsWith('https://');
  if (isHttps) {
    return `rt_session=${value}; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=${maxAge}`;
  }
  return `rt_session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') return forwarded.split(',')[0].trim();
  return req.ip || 'unknown';
}

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  const match = auth?.match(/^Bearer\s+([^\s]+)$/i);
  return match ? match[1] : null;
}

function extractCookieToken(req: Request): string | null {
  const rawCookie = req.headers.cookie;
  return rawCookie?.match(/(?:^|;\s*)rt_session=([a-f0-9]+)/)?.[1] ?? null;
}

async function getSessionUser(req: Request): Promise<UserRow | null> {
  const bearer = extractBearerToken(req);
  if (bearer) {
    if (/^[a-f0-9]{64}$/i.test(bearer)) {
      return findSessionUserByTokenHash(hashText(bearer));
    }
    try {
      const decoded = await verifyFirebaseIdToken(bearer);
      if (!decoded) return null;
      if (!decoded.email) return null;
      const synced = await getOrCreateFirebaseUser(decoded.uid, decoded.email, decoded.name);
      if (!synced || synced.status !== 'active') return null;
      return synced;
    } catch {
      return null;
    }
  }

  const cookieToken = extractCookieToken(req);
  if (!cookieToken) return null;
  return findSessionUserByTokenHash(hashText(cookieToken));
}

function sanitizeHttpUrl(raw: unknown): {ok: true; value: string | null} | {ok: false} {
  if (raw === null || raw === undefined || raw === '') return {ok: true, value: null};
  if (typeof raw !== 'string') return {ok: false};
  const trimmed = raw.trim();
  if (!trimmed) return {ok: true, value: null};
  if (trimmed.length > 500) return {ok: false};
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {ok: false};
    }
    return {ok: true, value: parsed.toString()};
  } catch {
    return {ok: false};
  }
}

function isValidEmail(email: string): boolean {
  return email.length > 0 && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  const d = new Date(value);
  return !Number.isNaN(d.getTime());
}

async function sendMail(to: string, subject: string, text: string) {
  const apiKey = process.env.MAILER_API_KEY;
  const emailFrom = process.env.EMAIL_FROM;
  if (!apiKey || !emailFrom) {
    throw new Error('Email delivery is not configured.');
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({from: emailFrom, to, subject, text}),
  });
  if (!response.ok) {
    throw new Error('Email delivery failed.');
  }
}

function sendJson(res: Response, body: unknown, status = 200) {
  res.status(status).setHeader('cache-control', 'no-store').json(body);
}

function verifySameOriginMutation(req: Request, res: Response, next: NextFunction) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    next();
    return;
  }
  const secFetchSite = req.headers['sec-fetch-site'];
  if (secFetchSite === 'cross-site') {
    sendJson(res, {error: 'Cross-site requests are not permitted.'}, 403);
    return;
  }
  const originHeader = req.headers.origin;
  if (originHeader) {
    try {
      const originHost = new URL(originHeader).host;
      const expectedHost =
        (typeof req.headers['x-forwarded-host'] === 'string'
          ? req.headers['x-forwarded-host'].split(',')[0].trim()
          : '') || req.headers.host;
      if (expectedHost && originHost !== expectedHost) {
        sendJson(res, {error: 'Origin verification failed.'}, 403);
        return;
      }
    } catch {
      sendJson(res, {error: 'Invalid origin header.'}, 403);
      return;
    }
  } else if (req.headers.cookie && req.headers['x-requested-with'] !== 'fetch') {
    sendJson(res, {error: 'Missing request header.'}, 403);
    return;
  }
  next();
}

async function requireAuth(req: Request, res: Response): Promise<UserRow | null> {
  const user = await getSessionUser(req);
  if (!user) {
    sendJson(res, {error: 'Sign in required.'}, 401);
    return null;
  }
  return user;
}

async function requireStaff(req: Request, res: Response): Promise<UserRow | null> {
  const user = await requireAuth(req, res);
  if (!user) return null;
  if (user.role !== 'owner' && user.role !== 'admin') {
    sendJson(res, {error: 'Forbidden.'}, 403);
    return null;
  }
  return user;
}

async function requireAdmin(req: Request, res: Response): Promise<UserRow | null> {
  const user = await requireAuth(req, res);
  if (!user) return null;
  if (user.role !== 'admin') {
    sendJson(res, {error: 'Forbidden.'}, 403);
    return null;
  }
  return user;
}

function asyncRoute(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

async function expandRecurringSchedule(
  schedule: typeof recurringSchedules.$inferSelect,
  weeks: number,
  actorId: string,
): Promise<number> {
  const [hoursStr, minsStr] = schedule.startTime.split(':');
  const hour = Number(hoursStr);
  const minute = Number(minsStr);
  const startDate = new Date(`${schedule.effectiveFrom}T00:00:00.000Z`);
  if (Number.isNaN(startDate.getTime())) return 0;

  const currentDay = startDate.getUTCDay();
  const offsetDays = (schedule.weekday - currentDay + 7) % 7;
  const firstOccurrence = new Date(startDate.getTime());
  firstOccurrence.setUTCDate(firstOccurrence.getUTCDate() + offsetDays);
  firstOccurrence.setUTCHours(hour, minute, 0, 0);

  const untilDate = schedule.effectiveUntil
    ? new Date(`${schedule.effectiveUntil}T23:59:59.999Z`)
    : null;

  const existingSessions = await db
    .select({startsAt: classSessions.startsAt})
    .from(classSessions)
    .where(eq(classSessions.groupId, schedule.groupId));
  const existingStarts = new Set(existingSessions.map((s) => s.startsAt));

  const toInsert: Array<typeof classSessions.$inferInsert> = [];
  const createdNow = nowIso();

  for (let w = 0; w < weeks; w++) {
    const starts = new Date(firstOccurrence.getTime() + w * 7 * 86400_000);
    if (untilDate && starts.getTime() > untilDate.getTime()) break;
    const startsIso = starts.toISOString();
    if (existingStarts.has(startsIso)) continue;
    existingStarts.add(startsIso);

    const endsIso = new Date(starts.getTime() + schedule.durationMinutes * 60_000).toISOString();
    toInsert.push({
      id: id(),
      groupId: schedule.groupId,
      scheduleId: schedule.id,
      ticketCode: makeTicketCode(),
      title: '',
      startsAt: startsIso,
      endsAt: endsIso,
      status: 'scheduled',
      meetUrl: schedule.meetUrl,
      sharedAt: schedule.meetUrl ? createdNow : null,
      createdBy: actorId,
      createdAt: createdNow,
    });
  }

  if (toInsert.length > 0) {
    await db.insert(classSessions).values(toInsert);
  }
  return toInsert.length;
}

function normalizeExamAnswer(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

function compareExamAnswers(
  questions: StoredExamQuestion[],
  rawAnswers: Record<string, string>,
): {
  comparison: StoredExamComparison[];
  autoScorePoints: number;
  maxPoints: number;
} {
  let autoScorePoints = 0;
  let maxPoints = 0;
  const comparison: StoredExamComparison[] = questions.map((q) => {
    const studentAnswer =
      typeof rawAnswers[q.id] === 'string' ? rawAnswers[q.id].trim().slice(0, 500) : '';
    const isCorrect =
      Boolean(studentAnswer) &&
      normalizeExamAnswer(studentAnswer) === normalizeExamAnswer(q.correct_answer);
    const pointsEarned = isCorrect ? q.points : 0;
    autoScorePoints += pointsEarned;
    maxPoints += q.points;
    return {
      question_id: q.id,
      prompt: q.prompt,
      question_type: q.question_type,
      student_answer: studentAnswer,
      correct_answer: q.correct_answer,
      is_correct: isCorrect,
      points_earned: pointsEarned,
      points_possible: q.points,
    };
  });
  return {comparison, autoScorePoints, maxPoints};
}

function toPublicSignedInUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    name: user.displayName,
    role: user.role as UserRole,
  };
}

function readRequestBody(limit: number, parseJson: boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > limit) {
        res.status(413).json({error: 'Request body is too large.'});
        req.destroy();
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      try {
        const body = Buffer.concat(chunks);
        (req as Request & {body: unknown}).body = parseJson
          ? body.length === 0 ? {} : JSON.parse(body.toString('utf8'))
          : body;
        next();
      } catch {
        res.status(400).json({error: 'Request body is not valid JSON.'});
      }
    });
    req.on('error', next);
  };
}

export async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
    res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    if (req.secure || proto.includes('https')) {
      res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Read binary uploads before the JSON body parser.
  app.post(
    '/api/manage/materials',
    verifySameOriginMutation,
    readRequestBody(15 * 1024 * 1024, false),
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const rawHeaderName = req.headers['x-file-name'];
      const decodedName =
        typeof rawHeaderName === 'string' ? decodeURIComponent(rawHeaderName).trim() : '';
      const fileName = decodedName.replace(/[/\\]/g, '_').slice(0, 180);
      if (!fileName) {
        return sendJson(res, {error: 'A valid file name is required.'}, 400);
      }

      const rawTitle = req.headers['x-title'];
      const title =
        (typeof rawTitle === 'string' ? decodeURIComponent(rawTitle).trim() : '') || fileName;
      const rawDesc = req.headers['x-description'];
      const description =
        typeof rawDesc === 'string' ? decodeURIComponent(rawDesc).trim().slice(0, 500) : '';
      const rawGroupId = req.headers['x-group-id'];
      const groupId =
        typeof rawGroupId === 'string' && rawGroupId.trim() ? rawGroupId.trim() : null;

      if (groupId) {
        const grp = await db.select().from(groups).where(eq(groups.id, groupId)).limit(1);
        if (!grp[0]) {
          return sendJson(res, {error: 'Selected group not found.'}, 400);
        }
      }

      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
      if (bodyBuffer.length === 0 || bodyBuffer.length > 15 * 1024 * 1024) {
        return sendJson(res, {error: 'File must be between 1 byte and 15 MB.'}, 400);
      }

      const rawContentType =
        typeof req.headers['content-type'] === 'string'
          ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
          : 'application/octet-stream';
      const contentType = rawContentType || 'application/octet-stream';

      const objectKey = buildObjectKey('materials', fileName);
      const uploaded = await uploadObject({
        objectKey,
        body: bodyBuffer,
        contentType,
        originalName: fileName,
      });

      const materialId = id();
      const createdAt = nowIso();
      await db.insert(classMaterials).values({
        id: materialId,
        groupId,
        title: title.slice(0, 160),
        description,
        fileName,
        contentType,
        sizeBytes: bodyBuffer.length,
        objectKey: uploaded.objectKey,
        storageProvider: uploaded.provider,
        uploadedBy: staff.id,
        createdAt,
      });

      await recordDbAudit(staff.id, 'material.upload', 'class_material', materialId, {
        file_name: fileName,
        size_bytes: bodyBuffer.length,
        provider: uploaded.provider,
        group_id: groupId,
      });

      return sendJson(
        res,
        {
          material: {
            id: materialId,
            group_id: groupId,
            group_name: groupId
              ? (await db.select({name: groups.name}).from(groups).where(eq(groups.id, groupId)).limit(1))[0]?.name ?? 'Group'
              : 'All students',
            title: title.slice(0, 160),
            description,
            file_name: fileName,
            content_type: contentType,
            size_bytes: bodyBuffer.length,
            storage_provider: uploaded.provider,
            uploader_name: staff.displayName,
            created_at: createdAt,
          },
        },
        201,
      );
    }),
  );

  app.use(readRequestBody(256 * 1024, true));
  app.use('/api', verifySameOriginMutation);

  app.get('/api/health', async (_req, res) => {
    try {
      await db.execute(sql`SELECT 1`);
      sendJson(res, {ok: true, service: 'the-english-room'});
    } catch {
      sendJson(res, {ok: false, service: 'the-english-room'}, 503);
    }
  });

  app.get(
    '/api/setup/status',
    asyncRoute(async (_req, res) => {
      const flags = await getSetupFlags();
      sendJson(res, {
        needsAdminSetup: flags.needsAdminSetup,
        needsFirstStudent: flags.needsFirstStudent,
        requiresSetupKey: Boolean(process.env.BOOTSTRAP_KEY),
        mailerConfigured: Boolean(process.env.MAILER_API_KEY && process.env.EMAIL_FROM),
      });
    }),
  );

  app.post(
    '/api/auth/firebase',
    asyncRoute(async (req, res) => {
      const bearer = extractBearerToken(req);
      const bodyToken =
        req.body && typeof (req.body as {idToken?: unknown}).idToken === 'string'
          ? (req.body as {idToken: string}).idToken
          : null;
      const token = bearer || bodyToken;
      if (!token) {
        return sendJson(res, {error: 'Sign in token is required.'}, 400);
      }

      let decoded;
      try {
        decoded = await verifyFirebaseIdToken(token);
      } catch {
        return sendJson(res, {error: 'Invalid or expired sign-in token.'}, 401);
      }

      if (!decoded?.email) {
        return sendJson(res, {error: 'Google account email is required.'}, 400);
      }

      const synced = await getOrCreateFirebaseUser(decoded.uid, decoded.email, decoded.name);
      if (!synced) {
        return sendJson(res, {error: 'Account could not be synchronized.'}, 500);
      }
      if (synced.status === 'suspended') {
        return sendJson(res, {error: 'This account is unavailable. Contact an administrator.'}, 403);
      }
      if (synced.status === 'pending') {
        return sendJson(res, {error: 'Your registration is awaiting review.'}, 403);
      }

      await recordDbAudit(synced.id, 'auth.google_login', 'user', synced.id, {
        email: synced.email,
      });

      return sendJson(res, {
        user: toPublicSignedInUser(synced),
      });
    }),
  );

  app.post(
    '/api/setup/administrator',
    asyncRoute(async (req, res) => {
      if (!(await checkDbRateLimit(`setup:${getClientIp(req)}`, 10, 3600))) {
        return sendJson(res, {error: 'Please try again later.'}, 429);
      }
      const flags = await getSetupFlags();
      if (!flags.needsAdminSetup) {
        return sendJson(res, {error: 'Setup is already complete.'}, 409);
      }
      const configuredKey = process.env.BOOTSTRAP_KEY;
      if (configuredKey) {
        const setupKey = typeof req.headers['x-setup-key'] === 'string' ? req.headers['x-setup-key'] : '';
        if (!setupKey || !timingSafeMatch(setupKey, configuredKey)) {
          return sendJson(res, {error: 'Invalid setup key.'}, 403);
        }
      }
      const body = req.body as {name?: unknown; email?: unknown; password?: unknown} | null;
      if (!body || typeof body !== 'object') {
        return sendJson(res, {error: 'Request could not be completed.'}, 400);
      }
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!name || name.length > 100 || !isValidEmail(email) || password.length < 16 || password.length > 128) {
        return sendJson(
          res,
          {error: 'Provide a valid name, email, and a password of at least 16 characters.'},
          400,
        );
      }

      const existing = await db.select({id: users.id}).from(users).where(eq(users.email, email)).limit(1);
      if (existing[0]) {
        return sendJson(res, {error: 'Email is already registered.'}, 409);
      }

      const salt = randomToken();
      const hash = await passwordHash(password, salt);
      const uid = id();
      const now = nowIso();
      const [adminUser] = await db
        .insert(users)
        .values({
          id: uid,
          uid: null,
          email,
          displayName: name,
          passwordHash: hash,
          passwordSalt: salt,
          role: 'admin',
          status: 'active',
          emailVerifiedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await recordDbAudit(uid, 'bootstrap.create', 'user', uid, {email});

      const raw = randomToken();
      await db.insert(sessions).values({
        idHash: hashText(raw),
        userId: uid,
        expiresAt: new Date(Date.now() + 7 * 864e5).toISOString(),
        createdAt: now,
      });
      res.setHeader('set-cookie', makeCookie(req, raw, 7 * 86400));

      return sendJson(
        res,
        {
          ok: true,
          token: raw,
          user: toPublicSignedInUser(adminUser),
        },
        201,
      );
    }),
  );

  app.post(
    '/api/setup/student',
    asyncRoute(async (req, res) => {
      if (!(await checkDbRateLimit(`setup-student:${getClientIp(req)}`, 10, 3600))) {
        return sendJson(res, {error: 'Please try again later.'}, 429);
      }
      const flags = await getSetupFlags();
      if (!flags.needsFirstStudent) {
        return sendJson(res, {error: 'The first student account has already been created.'}, 409);
      }
      const body = req.body as {name?: unknown; email?: unknown; password?: unknown} | null;
      if (!body || typeof body !== 'object') {
        return sendJson(res, {error: 'Request could not be completed.'}, 400);
      }
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!name || name.length > 100 || !isValidEmail(email) || password.length < 12 || password.length > 128) {
        return sendJson(
          res,
          {error: 'Provide a valid name, email, and a password of at least 12 characters.'},
          400,
        );
      }

      const existing = await db.select({id: users.id}).from(users).where(eq(users.email, email)).limit(1);
      if (existing[0]) {
        return sendJson(res, {error: 'Email is already registered.'}, 409);
      }

      const salt = randomToken();
      const hash = await passwordHash(password, salt);
      const uid = id();
      const now = nowIso();
      const [studentUser] = await db
        .insert(users)
        .values({
          id: uid,
          uid: null,
          email,
          displayName: name,
          passwordHash: hash,
          passwordSalt: salt,
          role: 'student',
          status: 'active',
          emailVerifiedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await recordDbAudit(uid, 'student_bootstrap.create', 'user', uid, {email});

      const raw = randomToken();
      await db.insert(sessions).values({
        idHash: hashText(raw),
        userId: uid,
        expiresAt: new Date(Date.now() + 7 * 864e5).toISOString(),
        createdAt: now,
      });
      res.setHeader('set-cookie', makeCookie(req, raw, 7 * 86400));

      return sendJson(
        res,
        {
          ok: true,
          token: raw,
          user: toPublicSignedInUser(studentUser),
        },
        201,
      );
    }),
  );

  app.post(
    '/api/auth/register',
    asyncRoute(async (req, res) => {
      if (!(await checkDbRateLimit(`register:${getClientIp(req)}`, 5, 3600))) {
        return sendJson(res, {error: 'Please try again later.'}, 429);
      }
      const flags = await getSetupFlags();
      const mailerReady = Boolean(process.env.MAILER_API_KEY && process.env.EMAIL_FROM);
      const firstStudentBypass = !mailerReady && flags.needsFirstStudent;
      if (!mailerReady && !firstStudentBypass) {
        return sendJson(
          res,
          {
            error:
              'Registration requires email verification to be configured. Ask an administrator to create your account or sign in with Google.',
          },
          503,
        );
      }
      if ((await getSettingValue('enrollment_open')) === 'false') {
        return sendJson(res, {error: 'New registrations are currently paused.'}, 403);
      }

      const body = req.body as {name?: unknown; email?: unknown; password?: unknown; goal?: unknown} | null;
      if (!body || typeof body !== 'object') {
        return sendJson(res, {error: 'Request could not be completed.'}, 400);
      }
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const goal = typeof body.goal === 'string' ? body.goal.trim() : '';

      if (
        !name ||
        name.length > 100 ||
        !isValidEmail(email) ||
        password.length < 12 ||
        password.length > 128 ||
        goal.length > 500
      ) {
        return sendJson(
          res,
          {error: 'Please complete all fields with a valid email and 12+ character password.'},
          400,
        );
      }

      const existing = await db.select({id: users.id}).from(users).where(eq(users.email, email)).limit(1);
      if (existing[0]) {
        return sendJson(res, {error: 'This email cannot be used to register.'}, 409);
      }

      const uid = id();
      const rid = id();
      const token = randomToken();
      const salt = randomToken();
      const digest = await passwordHash(password, salt);
      const expiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      const now = nowIso();

      if (firstStudentBypass) {
        const [studentUser] = await db
          .insert(users)
          .values({
            id: uid,
            uid: null,
            email,
            displayName: name,
            passwordHash: digest,
            passwordSalt: salt,
            role: 'student',
            status: 'active',
            emailVerifiedAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        await recordDbAudit(uid, 'student_bootstrap.create', 'user', uid, {email});

        const raw = randomToken();
        await db.insert(sessions).values({
          idHash: hashText(raw),
          userId: uid,
          expiresAt: new Date(Date.now() + 7 * 864e5).toISOString(),
          createdAt: now,
        });
        res.setHeader('set-cookie', makeCookie(req, raw, 7 * 86400));

        return sendJson(
          res,
          {
            ok: true,
            token: raw,
            user: toPublicSignedInUser(studentUser),
          },
          201,
        );
      }

      await db.insert(users).values({
        id: uid,
        uid: null,
        email,
        displayName: name,
        passwordHash: digest,
        passwordSalt: salt,
        role: 'student',
        status: 'pending',
        emailVerifiedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(registrationRequests).values({
        id: rid,
        userId: uid,
        learningGoal: goal,
        status: 'pending',
        reviewedBy: null,
        reviewedAt: null,
        createdAt: now,
      });
      await db.insert(emailTokens).values({
        tokenHash: hashText(token),
        userId: uid,
        expiresAt: expiry,
        usedAt: null,
        createdAt: now,
      });

      try {
        const origin = `${req.protocol}://${req.get('host')}`;
        const base = process.env.PUBLIC_URL || process.env.APP_URL || origin;
        await sendMail(
          email,
          'Verify your email for The English Room',
          `Please verify your email address: ${base}/api/auth/verify?token=${token}\n\nThe link expires in 30 minutes.`,
        );
        return sendJson(
          res,
          {
            ok: true,
            message:
              'Check your email to verify your address. We will review your registration after verification.',
          },
          201,
        );
      } catch {
        await db.delete(users).where(eq(users.id, uid));
        return sendJson(
          res,
          {error: 'Registration could not be completed. Please try again later.'},
          503,
        );
      }
    }),
  );

  app.get(
    '/api/auth/verify',
    asyncRoute(async (req, res) => {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      if (!token) {
        return sendJson(res, {error: 'Verification link is invalid or expired.'}, 400);
      }
      const tokenHash = hashText(token);
      const tokenRows = await db
        .select()
        .from(emailTokens)
        .where(eq(emailTokens.tokenHash, tokenHash))
        .limit(1);
      const tokenRecord = tokenRows[0];
      const now = nowIso();
      if (!tokenRecord || tokenRecord.usedAt !== null || tokenRecord.expiresAt <= now) {
        return sendJson(res, {error: 'Verification link is invalid or expired.'}, 400);
      }

      await db
        .update(users)
        .set({emailVerifiedAt: now, updatedAt: now})
        .where(eq(users.id, tokenRecord.userId));
      await db
        .update(emailTokens)
        .set({usedAt: now})
        .where(eq(emailTokens.tokenHash, tokenHash));

      res
        .status(200)
        .setHeader('content-type', 'text/html; charset=utf-8')
        .setHeader('cache-control', 'no-store')
        .send(
          '<!doctype html><meta charset="utf-8"><title>Email verified</title><main style="font:16px system-ui;max-width:520px;margin:15vh auto;padding:24px"><h1>Email verified</h1><p>Your registration is waiting for administrator review.</p><a href="/">Return to The English Room</a></main>',
        );
    }),
  );

  app.post(
    '/api/auth/login',
    asyncRoute(async (req, res) => {
      if (!(await checkDbRateLimit(`login:${getClientIp(req)}`, 10, 900))) {
        return sendJson(res, {error: 'Please try again later.'}, 429);
      }
      const body = req.body as {email?: unknown; password?: unknown} | null;
      if (!body || typeof body !== 'object') {
        return sendJson(res, {error: 'Request could not be completed.'}, 400);
      }
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!email || !password || password.length > 128) {
        return sendJson(res, {error: 'Email or password is incorrect.'}, 401);
      }

      const matched = await db.select().from(users).where(eq(users.email, email)).limit(1);
      const matchedUser = matched[0];

      if (
        !matchedUser ||
        !matchedUser.passwordHash ||
        !matchedUser.passwordSalt ||
        !timingSafeMatch(await passwordHash(password, matchedUser.passwordSalt), matchedUser.passwordHash)
      ) {
        return sendJson(res, {error: 'Email or password is incorrect.'}, 401);
      }
      if (!matchedUser.emailVerifiedAt) {
        return sendJson(res, {error: 'Please verify your email before signing in.'}, 403);
      }
      if (matchedUser.status === 'pending') {
        return sendJson(res, {error: 'Your registration is awaiting review.'}, 403);
      }
      if (matchedUser.status === 'suspended') {
        return sendJson(res, {error: 'This account is unavailable. Contact an administrator.'}, 403);
      }

      const raw = randomToken();
      const expires = new Date(Date.now() + 7 * 864e5).toISOString();
      await db.insert(sessions).values({
        idHash: hashText(raw),
        userId: matchedUser.id,
        expiresAt: expires,
        createdAt: nowIso(),
      });

      res.setHeader('set-cookie', makeCookie(req, raw, 7 * 86400));
      return sendJson(res, {
        token: raw,
        user: toPublicSignedInUser(matchedUser),
      });
    }),
  );

  app.post(
    '/api/auth/logout',
    asyncRoute(async (req, res) => {
      const raw = extractCookieToken(req) || extractBearerToken(req);
      if (raw && /^[a-f0-9]{64}$/i.test(raw)) {
        await db.delete(sessions).where(eq(sessions.idHash, hashText(raw)));
      }
      res
        .status(204)
        .setHeader('set-cookie', makeCookie(req, '', 0))
        .setHeader('cache-control', 'no-store')
        .end();
    }),
  );

  app.get(
    '/api/auth/me',
    asyncRoute(async (req, res) => {
      const user = await getSessionUser(req);
      if (!user) return sendJson(res, {user: null}, 401);
      return sendJson(res, {user: toPublicSignedInUser(user)});
    }),
  );

  app.post(
    '/api/auth/forgot-password',
    asyncRoute(async (req, res) => {
      if (!(await checkDbRateLimit(`forgot:${getClientIp(req)}`, 5, 900))) {
        return sendJson(res, {error: 'Please try again later.'}, 429);
      }
      if (!process.env.MAILER_API_KEY || !process.env.EMAIL_FROM) {
        return sendJson(
          res,
          {
            error:
              'Password reset emails require email delivery to be configured. Ask an administrator to reset your password.',
          },
          503,
        );
      }
      const body = req.body as {email?: unknown} | null;
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!isValidEmail(email)) {
        return sendJson(res, {error: 'Enter a valid email address.'}, 400);
      }

      const matched = await db.select().from(users).where(eq(users.email, email)).limit(1);
      const matchedUser = matched[0];
      if (matchedUser && matchedUser.status === 'active' && matchedUser.emailVerifiedAt) {
        const token = randomToken();
        const now = nowIso();
        await db.insert(passwordResetTokens).values({
          tokenHash: hashText(token),
          userId: matchedUser.id,
          expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          usedAt: null,
          createdAt: now,
        });
        try {
          const origin = `${req.protocol}://${req.get('host')}`;
          const base = process.env.PUBLIC_URL || process.env.APP_URL || origin;
          await sendMail(
            matchedUser.email,
            'Reset your password for The English Room',
            `Reset your password using this link (valid for 30 minutes): ${base}/?reset_token=${token}`,
          );
        } catch {
          // Do not leak delivery or account state
        }
      }

      return sendJson(res, {
        ok: true,
        message: 'If an eligible account matches that address, a password reset link has been sent.',
      });
    }),
  );

  app.post(
    '/api/auth/reset-password',
    asyncRoute(async (req, res) => {
      if (!(await checkDbRateLimit(`reset:${getClientIp(req)}`, 10, 900))) {
        return sendJson(res, {error: 'Please try again later.'}, 429);
      }
      const body = req.body as {token?: unknown; password?: unknown} | null;
      const token = typeof body?.token === 'string' ? body.token.trim() : '';
      const password = typeof body?.password === 'string' ? body.password : '';
      if (!token || password.length < 12 || password.length > 128) {
        return sendJson(res, {error: 'Invalid token or password (minimum 12 characters).'}, 400);
      }

      const tokenHash = hashText(token);
      const tokenRows = await db
        .select()
        .from(passwordResetTokens)
        .where(eq(passwordResetTokens.tokenHash, tokenHash))
        .limit(1);
      const tokenRecord = tokenRows[0];
      const now = nowIso();
      if (!tokenRecord || tokenRecord.usedAt !== null || tokenRecord.expiresAt <= now) {
        return sendJson(res, {error: 'Reset link is invalid or expired.'}, 400);
      }

      const userRows = await db.select().from(users).where(eq(users.id, tokenRecord.userId)).limit(1);
      const user = userRows[0];
      if (!user || user.status === 'suspended') {
        return sendJson(res, {error: 'Account is unavailable.'}, 403);
      }

      const salt = randomToken();
      const digest = await passwordHash(password, salt);
      await db
        .update(users)
        .set({passwordSalt: salt, passwordHash: digest, updatedAt: now})
        .where(eq(users.id, user.id));
      await db
        .update(passwordResetTokens)
        .set({usedAt: now})
        .where(eq(passwordResetTokens.tokenHash, tokenHash));
      await invalidateUserSessions(user.id);
      await recordDbAudit(user.id, 'auth.password_reset', 'user', user.id);

      return sendJson(res, {ok: true, message: 'Password updated. You can now sign in.'});
    }),
  );

  // ---------------------------------------------------------------------------
  // Admin Routes (admin only)
  // ---------------------------------------------------------------------------

  app.get(
    '/api/admin/registrations',
    asyncRoute(async (req, res) => {
      const admin = await requireAdmin(req, res);
      if (!admin) return;

      const filter = typeof req.query.status === 'string' ? req.query.status : 'pending';
      const rows = await db
        .select({
          reg: registrationRequests,
          user: users,
        })
        .from(registrationRequests)
        .innerJoin(users, eq(registrationRequests.userId, users.id))
        .where(filter === 'all' ? undefined : eq(registrationRequests.status, filter))
        .orderBy(desc(registrationRequests.createdAt))
        .limit(200);

      const list = rows.map(({reg, user: u}) => ({
        id: reg.id,
        learning_goal: reg.learningGoal,
        status: reg.status,
        created_at: reg.createdAt,
        reviewed_at: reg.reviewedAt,
        user_id: reg.userId,
        display_name: u.displayName,
        email: u.email,
        email_verified_at: u.emailVerifiedAt,
      }));

      return sendJson(res, {registrations: list});
    }),
  );

  app.post(
    '/api/admin/registrations/:id/:action',
    asyncRoute(async (req, res) => {
      const admin = await requireAdmin(req, res);
      if (!admin) return;

      const {id: regId, action} = req.params;
      if (action !== 'approve' && action !== 'reject') {
        return sendJson(res, {error: 'Not found.'}, 404);
      }

      const rows = await db
        .select()
        .from(registrationRequests)
        .where(eq(registrationRequests.id, regId))
        .limit(1);
      const row = rows[0];
      if (!row || row.status !== 'pending') {
        return sendJson(res, {error: 'Registration not found.'}, 404);
      }

      const approved = action === 'approve';
      const now = nowIso();
      await db
        .update(registrationRequests)
        .set({
          status: approved ? 'approved' : 'rejected',
          reviewedBy: admin.id,
          reviewedAt: now,
        })
        .where(eq(registrationRequests.id, regId));

      await db
        .update(users)
        .set({
          status: approved ? 'active' : 'suspended',
          role: 'student',
          updatedAt: now,
        })
        .where(eq(users.id, row.userId));

      await recordDbAudit(admin.id, `registration.${action}`, 'registration', row.id, {
        user_id: row.userId,
      });
      return sendJson(res, {ok: true});
    }),
  );

  app.get(
    '/api/admin/users',
    asyncRoute(async (req, res) => {
      const admin = await requireAdmin(req, res);
      if (!admin) return;

      const roleFilter = typeof req.query.role === 'string' ? req.query.role : 'all';
      const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

      const all = await db.select().from(users).orderBy(desc(users.createdAt));
      const list = all
        .filter((u) => roleFilter === 'all' || u.role === roleFilter)
        .filter((u) => statusFilter === 'all' || u.status === statusFilter)
        .filter(
          (u) => !q || u.displayName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q),
        )
        .map((u) => ({
          id: u.id,
          email: u.email,
          display_name: u.displayName,
          role: u.role,
          status: u.status,
          email_verified_at: u.emailVerifiedAt,
          created_at: u.createdAt,
        }));

      return sendJson(res, {users: list});
    }),
  );

  app.post(
    '/api/admin/users',
    asyncRoute(async (req, res) => {
      const admin = await requireAdmin(req, res);
      if (!admin) return;

      const body = req.body as {
        name?: unknown;
        email?: unknown;
        password?: unknown;
        role?: unknown;
      } | null;

      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body?.password === 'string' ? body.password : '';
      const role = body?.role;

      if (
        !name ||
        name.length > 100 ||
        !isValidEmail(email) ||
        password.length < 12 ||
        password.length > 128 ||
        (role !== 'student' && role !== 'owner' && role !== 'admin')
      ) {
        return sendJson(
          res,
          {error: 'Provide name, valid email, role, and password (minimum 12 characters).'},
          400,
        );
      }

      const existing = await db.select({id: users.id}).from(users).where(eq(users.email, email)).limit(1);
      if (existing[0]) {
        return sendJson(res, {error: 'An account with this email already exists.'}, 409);
      }

      const uid = id();
      const salt = randomToken();
      const digest = await passwordHash(password, salt);
      const now = nowIso();
      const [created] = await db
        .insert(users)
        .values({
          id: uid,
          uid: null,
          email,
          displayName: name,
          passwordHash: digest,
          passwordSalt: salt,
          role,
          status: 'active',
          emailVerifiedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await recordDbAudit(admin.id, 'user.create', 'user', uid, {email, role});

      return sendJson(
        res,
        {
          user: {
            id: created.id,
            email: created.email,
            display_name: created.displayName,
            role: created.role,
            status: created.status,
            email_verified_at: created.emailVerifiedAt,
            created_at: created.createdAt,
          },
        },
        201,
      );
    }),
  );

  app.patch(
    '/api/admin/users/:id',
    asyncRoute(async (req, res) => {
      const admin = await requireAdmin(req, res);
      if (!admin) return;

      const rows = await db.select().from(users).where(eq(users.id, req.params.id)).limit(1);
      const target = rows[0];
      if (!target) return sendJson(res, {error: 'User not found.'}, 404);

      const body = req.body as {
        display_name?: unknown;
        role?: unknown;
        status?: unknown;
        password?: unknown;
        verify_email?: unknown;
      } | null;
      if (!body || typeof body !== 'object') {
        return sendJson(res, {error: 'Invalid payload.'}, 400);
      }

      const patch: Partial<typeof users.$inferInsert> = {
        updatedAt: nowIso(),
      };

      if (typeof body.display_name === 'string') {
        const name = body.display_name.trim();
        if (!name || name.length > 100) return sendJson(res, {error: 'Invalid display name.'}, 400);
        patch.displayName = name;
      }
      if (body.role !== undefined) {
        if (body.role !== 'student' && body.role !== 'owner' && body.role !== 'admin') {
          return sendJson(res, {error: 'Invalid role.'}, 400);
        }
        if (target.id === admin.id && body.role !== 'admin') {
          return sendJson(res, {error: 'You cannot remove your own administrator role.'}, 400);
        }
        patch.role = body.role;
      }
      if (body.status !== undefined) {
        if (body.status !== 'pending' && body.status !== 'active' && body.status !== 'suspended') {
          return sendJson(res, {error: 'Invalid status.'}, 400);
        }
        if (target.id === admin.id && body.status !== 'active') {
          return sendJson(res, {error: 'You cannot suspend your own account.'}, 400);
        }
        patch.status = body.status;
        if (body.status === 'suspended') {
          await invalidateUserSessions(target.id);
        }
      }
      if (body.verify_email === true && !target.emailVerifiedAt) {
        patch.emailVerifiedAt = nowIso();
      }
      if (typeof body.password === 'string' && body.password.length > 0) {
        if (body.password.length < 12 || body.password.length > 128) {
          return sendJson(res, {error: 'Password must be 12–128 characters.'}, 400);
        }
        const salt = randomToken();
        patch.passwordSalt = salt;
        patch.passwordHash = await passwordHash(body.password, salt);
        await invalidateUserSessions(target.id);
      }

      const [updated] = await db
        .update(users)
        .set(patch)
        .where(eq(users.id, target.id))
        .returning();

      await recordDbAudit(admin.id, 'user.update', 'user', target.id, {
        role: updated.role,
        status: updated.status,
      });

      return sendJson(res, {
        user: {
          id: updated.id,
          email: updated.email,
          display_name: updated.displayName,
          role: updated.role,
          status: updated.status,
          email_verified_at: updated.emailVerifiedAt,
          created_at: updated.createdAt,
        },
      });
    }),
  );

  app.get(
    '/api/admin/payments',
    asyncRoute(async (req, res) => {
      const admin = await requireAdmin(req, res);
      if (!admin) return;

      const filter = typeof req.query.status === 'string' ? req.query.status : 'all';
      const rows = await db
        .select({
          payment: paymentSubmissions,
          student: users,
        })
        .from(paymentSubmissions)
        .leftJoin(users, eq(paymentSubmissions.studentId, users.id))
        .where(filter === 'all' ? undefined : eq(paymentSubmissions.status, filter))
        .orderBy(desc(paymentSubmissions.createdAt));

      const list = rows.map(({payment: p, student}) => ({
        id: p.id,
        student_id: p.studentId,
        amount_minor: p.amountMinor,
        currency: p.currency,
        receipt_key: p.receiptKey,
        notes: p.notes,
        status: p.status,
        review_note: p.reviewNote,
        reviewed_at: p.reviewedAt,
        created_at: p.createdAt,
        student_name: student?.displayName ?? 'Unknown',
        student_email: student?.email ?? '',
      }));

      return sendJson(res, {payments: list});
    }),
  );

  app.post(
    '/api/admin/payments/:id/:action',
    asyncRoute(async (req, res) => {
      const admin = await requireAdmin(req, res);
      if (!admin) return;

      const {id: payId, action} = req.params;
      if (action !== 'verify' && action !== 'reject') {
        return sendJson(res, {error: 'Not found.'}, 404);
      }

      const rows = await db
        .select()
        .from(paymentSubmissions)
        .where(eq(paymentSubmissions.id, payId))
        .limit(1);
      const row = rows[0];
      if (!row) return sendJson(res, {error: 'Payment submission not found.'}, 404);
      if (row.status !== 'pending') {
        return sendJson(res, {error: 'This payment has already been reviewed.'}, 409);
      }

      const body = req.body as {note?: unknown} | null;
      const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 300) : '';
      const nextStatus = action === 'verify' ? 'verified' : 'rejected';

      const [updated] = await db
        .update(paymentSubmissions)
        .set({
          status: nextStatus,
          reviewNote: note,
          reviewedBy: admin.id,
          reviewedAt: nowIso(),
        })
        .where(eq(paymentSubmissions.id, payId))
        .returning();

      await recordDbAudit(admin.id, `payment.${action}`, 'payment', row.id, {
        student_id: row.studentId,
        amount_minor: row.amountMinor,
        currency: row.currency,
      });

      return sendJson(res, {
        ok: true,
        payment: {
          id: updated.id,
          student_id: updated.studentId,
          amount_minor: updated.amountMinor,
          currency: updated.currency,
          receipt_key: updated.receiptKey,
          notes: updated.notes,
          status: updated.status,
          review_note: updated.reviewNote,
          reviewed_at: updated.reviewedAt,
          created_at: updated.createdAt,
        },
      });
    }),
  );

  app.get(
    '/api/admin/settings',
    asyncRoute(async (req, res) => {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const values = await ensureDefaultSettings();
      return sendJson(res, {settings: values});
    }),
  );

  app.put(
    '/api/admin/settings',
    asyncRoute(async (req, res) => {
      const admin = await requireAdmin(req, res);
      if (!admin) return;

      const body = req.body as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        return sendJson(res, {error: 'Invalid settings payload.'}, 400);
      }

      await ensureDefaultSettings();
      const allowedKeys = new Set(Object.keys(DEFAULT_PLATFORM_SETTINGS));
      const now = nowIso();
      for (const [key, rawVal] of Object.entries(body)) {
        if (!allowedKeys.has(key) || typeof rawVal !== 'string') continue;
        const value = rawVal.trim().slice(0, 200);
        if (key === 'support_email' && value && !isValidEmail(value)) {
          return sendJson(res, {error: 'Invalid support email address.'}, 400);
        }
        if (key === 'enrollment_open' && value !== 'true' && value !== 'false') {
          return sendJson(res, {error: 'Invalid enrollment toggle.'}, 400);
        }
        if (key === 'session_default_duration') {
          const mins = Number(value);
          if (!Number.isInteger(mins) || mins < 15 || mins > 360) {
            return sendJson(res, {error: 'Session duration must be between 15 and 360 minutes.'}, 400);
          }
        }
        await db
          .insert(platformSettings)
          .values({key, value, updatedBy: admin.id, updatedAt: now})
          .onConflictDoUpdate({
            target: platformSettings.key,
            set: {value, updatedBy: admin.id, updatedAt: now},
          });
      }

      await recordDbAudit(admin.id, 'settings.update', 'platform_settings', 'global');
      const values = await ensureDefaultSettings();
      return sendJson(res, {settings: values});
    }),
  );

  app.get(
    '/api/admin/audit-logs',
    asyncRoute(async (req, res) => {
      const admin = await requireAdmin(req, res);
      if (!admin) return;

      const actionFilter =
        typeof req.query.action === 'string' ? req.query.action.trim().toLowerCase() : '';
      const rows = await db
        .select({
          log: auditLogs,
          actor: users,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorId, users.id))
        .orderBy(desc(auditLogs.createdAt))
        .limit(200);

      const list = rows
        .filter(({log}) => !actionFilter || log.action.toLowerCase().includes(actionFilter))
        .map(({log, actor}) => ({
          id: log.id,
          actor_id: log.actorId,
          actor_name: actor?.displayName ?? log.actorId,
          actor_email: actor?.email ?? '',
          action: log.action,
          entity_type: log.entityType,
          entity_id: log.entityId,
          detail: log.detail,
          created_at: log.createdAt,
        }));

      return sendJson(res, {logs: list});
    }),
  );

  // ---------------------------------------------------------------------------
  // Teacher / Owner + Admin Classroom Management Routes
  // ---------------------------------------------------------------------------

  app.get(
    '/api/manage/analytics',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const now = nowIso();
      const weekLater = new Date(Date.now() + 7 * 86400_000).toISOString();

      const [
        allUsers,
        allGroups,
        allSessions,
        allAttendance,
        allRegs,
        allPayments,
        allMaterials,
        currencyVal,
      ] = await Promise.all([
        db.select({role: users.role, status: users.status}).from(users),
        db.select({status: groups.status}).from(groups),
        db.select({status: classSessions.status, startsAt: classSessions.startsAt}).from(classSessions),
        db.select({state: attendance.state}).from(attendance),
        db.select({status: registrationRequests.status}).from(registrationRequests),
        db
          .select({status: paymentSubmissions.status, amountMinor: paymentSubmissions.amountMinor})
          .from(paymentSubmissions),
        db.select({id: classMaterials.id}).from(classMaterials),
        getSettingValue('currency'),
      ]);

      const activeStudents = allUsers.filter((u) => u.role === 'student' && u.status === 'active').length;
      const activeGroups = allGroups.filter((g) => g.status === 'active').length;
      const upcomingSessionsWeek = allSessions.filter(
        (s) => s.status === 'scheduled' && s.startsAt >= now && s.startsAt <= weekLater,
      ).length;
      const totalAttendance = allAttendance.length;
      const presentOrLate = allAttendance.filter((a) => a.state === 'present' || a.state === 'late').length;
      const attendanceRate = totalAttendance > 0 ? Math.round((presentOrLate / totalAttendance) * 100) : null;

      const pendingRegistrations = allRegs.filter((r) => r.status === 'pending').length;
      const pendingPayments = allPayments.filter((p) => p.status === 'pending').length;
      const verifiedMinor = allPayments
        .filter((p) => p.status === 'verified')
        .reduce((acc, p) => acc + p.amountMinor, 0);

      return sendJson(res, {
        analytics: {
          active_students: activeStudents,
          active_groups: activeGroups,
          upcoming_sessions_week: upcomingSessionsWeek,
          attendance_rate_percent: attendanceRate,
          total_sessions: allSessions.length,
          total_materials: allMaterials.length,
          pending_registrations: staff.role === 'admin' ? pendingRegistrations : null,
          pending_payments: staff.role === 'admin' ? pendingPayments : null,
          verified_revenue_minor: staff.role === 'admin' ? verifiedMinor : null,
          currency: currencyVal || 'GBP',
        },
      });
    }),
  );

  app.get(
    '/api/manage/students',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const list = await db
        .select({
          id: users.id,
          display_name: users.displayName,
          email: users.email,
        })
        .from(users)
        .where(and(eq(users.role, 'student'), eq(users.status, 'active')))
        .orderBy(asc(users.displayName));

      return sendJson(res, {students: list});
    }),
  );

  app.get(
    '/api/owner/groups',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const [activeGroups, activeMemberships] = await Promise.all([
        db.select().from(groups).where(eq(groups.status, 'active')).orderBy(asc(groups.name)),
        db
          .select({
            groupId: groupMemberships.groupId,
            studentStatus: users.status,
          })
          .from(groupMemberships)
          .innerJoin(users, eq(groupMemberships.studentId, users.id))
          .where(isNull(groupMemberships.endedAt)),
      ]);

      const counts = new Map<string, number>();
      for (const m of activeMemberships) {
        if (m.studentStatus === 'active') {
          counts.set(m.groupId, (counts.get(m.groupId) ?? 0) + 1);
        }
      }

      return sendJson(res, {
        groups: activeGroups.map((g) => ({
          id: g.id,
          name: g.name,
          description: g.description,
          status: g.status,
          student_count: counts.get(g.id) ?? 0,
        })),
      });
    }),
  );

  app.get(
    '/api/manage/groups',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const [allGroups, activeMemberships] = await Promise.all([
        db.select().from(groups).orderBy(asc(groups.name)),
        db
          .select({
            membership: groupMemberships,
            student: users,
          })
          .from(groupMemberships)
          .innerJoin(users, eq(groupMemberships.studentId, users.id))
          .where(isNull(groupMemberships.endedAt)),
      ]);

      const membersByGroup = new Map<
        string,
        Array<{
          membership_id: string;
          student_id: string;
          display_name: string;
          email: string;
          joined_at: string;
        }>
      >();

      for (const {membership, student} of activeMemberships) {
        if (student.status !== 'active') continue;
        const arr = membersByGroup.get(membership.groupId) ?? [];
        arr.push({
          membership_id: membership.id,
          student_id: student.id,
          display_name: student.displayName,
          email: student.email,
          joined_at: membership.joinedAt,
        });
        membersByGroup.set(membership.groupId, arr);
      }

      const list = allGroups.map((g) => {
        const members = membersByGroup.get(g.id) ?? [];
        return {
          id: g.id,
          name: g.name,
          description: g.description,
          status: g.status,
          created_by: g.createdBy,
          created_at: g.createdAt,
          student_count: members.length,
          members,
        };
      });

      return sendJson(res, {groups: list});
    }),
  );

  app.post(
    '/api/manage/groups',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const body = req.body as {name?: unknown; description?: unknown} | null;
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const description = typeof body?.description === 'string' ? body.description.trim() : '';
      if (!name || name.length > 120 || description.length > 500) {
        return sendJson(res, {error: 'Provide a valid group name (max 120 characters).'}, 400);
      }

      const gid = id();
      const createdAt = nowIso();
      const [record] = await db
        .insert(groups)
        .values({
          id: gid,
          name,
          description,
          status: 'active',
          createdBy: staff.id,
          createdAt,
        })
        .returning();

      await recordDbAudit(staff.id, 'group.create', 'group', gid, {name});
      return sendJson(
        res,
        {
          group: {
            id: record.id,
            name: record.name,
            description: record.description,
            status: record.status,
            created_by: record.createdBy,
            created_at: record.createdAt,
            student_count: 0,
            members: [],
          },
        },
        201,
      );
    }),
  );

  app.patch(
    '/api/manage/groups/:id',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const existing = await db.select().from(groups).where(eq(groups.id, req.params.id)).limit(1);
      if (!existing[0]) return sendJson(res, {error: 'Group not found.'}, 404);

      const body = req.body as {name?: unknown; description?: unknown; status?: unknown} | null;
      const patch: Partial<typeof groups.$inferInsert> = {};
      if (typeof body?.name === 'string') {
        const name = body.name.trim();
        if (!name || name.length > 120) return sendJson(res, {error: 'Invalid group name.'}, 400);
        patch.name = name;
      }
      if (typeof body?.description === 'string') {
        patch.description = body.description.trim().slice(0, 500);
      }
      if (body?.status !== undefined) {
        if (body.status !== 'active' && body.status !== 'archived') {
          return sendJson(res, {error: 'Invalid status.'}, 400);
        }
        patch.status = body.status;
      }

      const [updated] =
        Object.keys(patch).length > 0
          ? await db.update(groups).set(patch).where(eq(groups.id, existing[0].id)).returning()
          : existing;

      await recordDbAudit(staff.id, 'group.update', 'group', updated.id, {status: updated.status});
      return sendJson(res, {
        group: {
          id: updated.id,
          name: updated.name,
          description: updated.description,
          status: updated.status,
          created_by: updated.createdBy,
          created_at: updated.createdAt,
        },
      });
    }),
  );

  app.post(
    '/api/manage/groups/:id/members',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const grpRows = await db.select().from(groups).where(eq(groups.id, req.params.id)).limit(1);
      const group = grpRows[0];
      if (!group) return sendJson(res, {error: 'Group not found.'}, 404);

      const body = req.body as {student_id?: unknown} | null;
      const studentId = typeof body?.student_id === 'string' ? body.student_id : '';
      const stuRows = await db.select().from(users).where(eq(users.id, studentId)).limit(1);
      const student = stuRows[0];
      if (!student || student.role !== 'student' || student.status !== 'active') {
        return sendJson(res, {error: 'Active student not found.'}, 400);
      }

      const already = await db
        .select()
        .from(groupMemberships)
        .where(
          and(
            eq(groupMemberships.groupId, group.id),
            eq(groupMemberships.studentId, studentId),
            isNull(groupMemberships.endedAt),
          ),
        )
        .limit(1);
      if (already[0]) {
        return sendJson(res, {error: 'Student is already enrolled in this group.'}, 409);
      }

      const [membership] = await db
        .insert(groupMemberships)
        .values({
          id: id(),
          groupId: group.id,
          studentId,
          joinedAt: nowIso(),
          endedAt: null,
        })
        .returning();

      await recordDbAudit(staff.id, 'group.member_add', 'group', group.id, {student_id: studentId});
      return sendJson(
        res,
        {
          ok: true,
          membership: {
            id: membership.id,
            group_id: membership.groupId,
            student_id: membership.studentId,
            joined_at: membership.joinedAt,
            ended_at: membership.endedAt,
          },
        },
        201,
      );
    }),
  );

  app.delete(
    '/api/manage/groups/:id/members/:studentId',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const {id: groupId, studentId} = req.params;
      const rows = await db
        .select()
        .from(groupMemberships)
        .where(
          and(
            eq(groupMemberships.groupId, groupId),
            eq(groupMemberships.studentId, studentId),
            isNull(groupMemberships.endedAt),
          ),
        )
        .limit(1);
      if (!rows[0]) return sendJson(res, {error: 'Membership not found.'}, 404);

      await db
        .update(groupMemberships)
        .set({endedAt: nowIso()})
        .where(eq(groupMemberships.id, rows[0].id));

      await recordDbAudit(staff.id, 'group.member_remove', 'group', groupId, {
        student_id: studentId,
      });
      return sendJson(res, {ok: true});
    }),
  );

  // Schedules & Sessions
  app.get(
    '/api/manage/schedules',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const rows = await db
        .select({
          sc: recurringSchedules,
          groupName: groups.name,
        })
        .from(recurringSchedules)
        .leftJoin(groups, eq(recurringSchedules.groupId, groups.id))
        .orderBy(asc(recurringSchedules.weekday), asc(recurringSchedules.startTime));

      const list = rows.map(({sc, groupName}) => ({
        id: sc.id,
        group_id: sc.groupId,
        group_name: groupName ?? 'Unknown group',
        weekday: sc.weekday,
        start_time: sc.startTime,
        duration_minutes: sc.durationMinutes,
        timezone: sc.timezone,
        effective_from: sc.effectiveFrom,
        effective_until: sc.effectiveUntil,
        meet_url: sc.meetUrl,
        created_at: sc.createdAt,
      }));

      return sendJson(res, {schedules: list});
    }),
  );

  app.post(
    '/api/manage/schedules',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const body = req.body as {
        group_id?: unknown;
        weekday?: unknown;
        start_time?: unknown;
        duration_minutes?: unknown;
        slots?: unknown;
        timezone?: unknown;
        effective_from?: unknown;
        effective_until?: unknown;
        meet_url?: unknown;
        generate_weeks?: unknown;
      } | null;

      const groupId = typeof body?.group_id === 'string' ? body.group_id : '';
      const grpRows = await db.select().from(groups).where(eq(groups.id, groupId)).limit(1);
      const group = grpRows[0];
      if (!group) return sendJson(res, {error: 'Select a valid group.'}, 400);

      const defaultTz = (await getSettingValue('default_timezone')) || 'UTC';
      const timezone =
        typeof body?.timezone === 'string' && body.timezone.trim()
          ? body.timezone.trim().slice(0, 64)
          : defaultTz;
      const effectiveFrom =
        typeof body?.effective_from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_from)
          ? body.effective_from
          : nowIso().slice(0, 10);
      const effectiveUntil =
        typeof body?.effective_until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_until)
          ? body.effective_until
          : null;
      const generateWeeks = Math.min(24, Math.max(0, Number(body?.generate_weeks ?? 4)));
      const safeUrl = sanitizeHttpUrl(body?.meet_url);
      if (!safeUrl.ok) {
        return sendJson(res, {error: 'Provide a valid http(s) meeting URL.'}, 400);
      }

      const rawSlots = Array.isArray(body?.slots)
        ? body.slots
        : [
            {
              weekday: body?.weekday,
              start_time: body?.start_time,
              duration_minutes: body?.duration_minutes ?? 60,
            },
          ];

      if (rawSlots.length === 0 || rawSlots.length > 14) {
        return sendJson(res, {error: 'Select between 1 and 14 weekly day slots.'}, 400);
      }

      const existingGroupSchedules = await db
        .select()
        .from(recurringSchedules)
        .where(eq(recurringSchedules.groupId, groupId));

      const validatedSlots: Array<{weekday: number; start_time: string; duration_minutes: number}> =
        [];
      const seenKeys = new Set<string>();
      for (const rawSlot of rawSlots) {
        if (!rawSlot || typeof rawSlot !== 'object') {
          return sendJson(res, {error: 'Invalid schedule slot format.'}, 400);
        }
        const s = rawSlot as {weekday?: unknown; start_time?: unknown; duration_minutes?: unknown};
        const weekday = Number(s.weekday);
        const startTime = typeof s.start_time === 'string' ? s.start_time.trim() : '';
        const durationMinutes = Number(s.duration_minutes ?? body?.duration_minutes ?? 60);

        if (
          !Number.isInteger(weekday) ||
          weekday < 0 ||
          weekday > 6 ||
          !/^([01]\d|2[0-3]):([0-5]\d)$/.test(startTime) ||
          !Number.isInteger(durationMinutes) ||
          durationMinutes < 15 ||
          durationMinutes > 360
        ) {
          return sendJson(
            res,
            {error: 'Each day slot needs a valid weekday, HH:MM start time, and duration (15–360m).'},
            400,
          );
        }

        const key = `${weekday}:${startTime}`;
        if (seenKeys.has(key)) {
          return sendJson(res, {error: 'Duplicate day and start time in schedule submission.'}, 400);
        }
        seenKeys.add(key);

        const exists = existingGroupSchedules.some(
          (existing) => existing.weekday === weekday && existing.startTime === startTime,
        );
        if (exists) {
          const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
          return sendJson(
            res,
            {error: `${group.name} already has a ${dayNames[weekday]} ${startTime} schedule.`},
            409,
          );
        }

        validatedSlots.push({weekday, start_time: startTime, duration_minutes: durationMinutes});
      }

      const createdSchedules = [];
      let totalGenerated = 0;

      for (const slot of validatedSlots) {
        const scheduleId = id();
        const [record] = await db
          .insert(recurringSchedules)
          .values({
            id: scheduleId,
            groupId,
            weekday: slot.weekday,
            startTime: slot.start_time,
            durationMinutes: slot.duration_minutes,
            timezone,
            effectiveFrom,
            effectiveUntil,
            meetUrl: safeUrl.value,
            createdBy: staff.id,
            createdAt: nowIso(),
          })
          .returning();

        const generated =
          generateWeeks > 0 ? await expandRecurringSchedule(record, generateWeeks, staff.id) : 0;
        totalGenerated += generated;
        createdSchedules.push({
          id: record.id,
          group_id: record.groupId,
          group_name: group.name,
          weekday: record.weekday,
          start_time: record.startTime,
          duration_minutes: record.durationMinutes,
          timezone: record.timezone,
          effective_from: record.effectiveFrom,
          effective_until: record.effectiveUntil,
          meet_url: record.meetUrl,
          created_at: record.createdAt,
        });
        await recordDbAudit(staff.id, 'schedule.create', 'recurring_schedule', scheduleId, {
          group_id: groupId,
          weekday: slot.weekday,
          start_time: slot.start_time,
          generated_sessions: generated,
        });
      }

      return sendJson(
        res,
        {
          schedule: createdSchedules[0],
          schedules: createdSchedules,
          generated_sessions: totalGenerated,
        },
        201,
      );
    }),
  );

  app.post(
    '/api/manage/schedules/:id/expand',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const rows = await db
        .select()
        .from(recurringSchedules)
        .where(eq(recurringSchedules.id, req.params.id))
        .limit(1);
      const schedule = rows[0];
      if (!schedule) return sendJson(res, {error: 'Schedule not found.'}, 404);

      const body = req.body as {weeks?: unknown} | null;
      const weeks = Math.min(24, Math.max(1, Number(body?.weeks ?? 4)));
      const createdCount = await expandRecurringSchedule(schedule, weeks, staff.id);
      await recordDbAudit(staff.id, 'schedule.expand', 'recurring_schedule', schedule.id, {
        weeks,
        createdCount,
      });
      return sendJson(res, {ok: true, generated_sessions: createdCount});
    }),
  );

  app.delete(
    '/api/manage/schedules/:id',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const deleted = await db
        .delete(recurringSchedules)
        .where(eq(recurringSchedules.id, req.params.id))
        .returning({id: recurringSchedules.id});
      if (!deleted[0]) {
        return sendJson(res, {error: 'Schedule not found.'}, 404);
      }
      await recordDbAudit(staff.id, 'schedule.delete', 'recurring_schedule', req.params.id);
      return sendJson(res, {ok: true});
    }),
  );

  app.get(
    '/api/manage/sessions',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const groupIdFilter = typeof req.query.group_id === 'string' ? req.query.group_id : 'all';
      const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';

      const [sessionRows, activeMemberships, allAttendance] = await Promise.all([
        db
          .select({
            s: classSessions,
            groupName: groups.name,
          })
          .from(classSessions)
          .leftJoin(groups, eq(classSessions.groupId, groups.id))
          .orderBy(asc(classSessions.startsAt)),
        db
          .select({groupId: groupMemberships.groupId})
          .from(groupMemberships)
          .where(isNull(groupMemberships.endedAt)),
        db.select({sessionId: attendance.sessionId}).from(attendance),
      ]);

      const enrolledByGroup = new Map<string, number>();
      for (const m of activeMemberships) {
        enrolledByGroup.set(m.groupId, (enrolledByGroup.get(m.groupId) ?? 0) + 1);
      }
      const markedBySession = new Map<string, number>();
      for (const a of allAttendance) {
        markedBySession.set(a.sessionId, (markedBySession.get(a.sessionId) ?? 0) + 1);
      }

      const list = sessionRows
        .filter(({s}) => groupIdFilter === 'all' || s.groupId === groupIdFilter)
        .filter(({s}) => statusFilter === 'all' || s.status === statusFilter)
        .map(({s, groupName}) => ({
          id: s.id,
          group_id: s.groupId,
          group_name: groupName ?? 'Unknown group',
          schedule_id: s.scheduleId,
          ticket_code: s.ticketCode,
          title: s.title,
          starts_at: s.startsAt,
          ends_at: s.endsAt,
          status: s.status,
          meet_url: s.meetUrl,
          shared_at: s.sharedAt,
          enrolled_count: enrolledByGroup.get(s.groupId) ?? 0,
          attendance_marked_count: markedBySession.get(s.id) ?? 0,
        }));

      return sendJson(res, {sessions: list});
    }),
  );

  app.post(
    '/api/manage/sessions',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const body = req.body as {
        group_id?: unknown;
        title?: unknown;
        starts_at?: unknown;
        duration_minutes?: unknown;
        ends_at?: unknown;
        meet_url?: unknown;
      } | null;

      const groupId = typeof body?.group_id === 'string' ? body.group_id : '';
      const grpRows = await db.select().from(groups).where(eq(groups.id, groupId)).limit(1);
      const group = grpRows[0];
      if (!group) return sendJson(res, {error: 'Select a valid group.'}, 400);

      const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 120) : '';

      if (!isValidIsoDate(body?.starts_at)) {
        return sendJson(res, {error: 'Provide a valid start date and time.'}, 400);
      }
      const startDate = new Date(body.starts_at);
      let endDate: Date;
      if (isValidIsoDate(body?.ends_at)) {
        endDate = new Date(body.ends_at);
      } else {
        const duration = Number(body?.duration_minutes ?? 60);
        if (!Number.isInteger(duration) || duration < 15 || duration > 360) {
          return sendJson(res, {error: 'Duration must be 15–360 minutes.'}, 400);
        }
        endDate = new Date(startDate.getTime() + duration * 60_000);
      }
      if (endDate.getTime() <= startDate.getTime()) {
        return sendJson(res, {error: 'End time must be after start time.'}, 400);
      }

      const safeUrl = sanitizeHttpUrl(body?.meet_url);
      if (!safeUrl.ok) {
        return sendJson(res, {error: 'Meeting URL must start with https:// or http://.'}, 400);
      }

      const sessionId = id();
      const createdNow = nowIso();
      const ticketCode = makeTicketCode();
      const [record] = await db
        .insert(classSessions)
        .values({
          id: sessionId,
          groupId,
          scheduleId: null,
          ticketCode,
          title,
          startsAt: startDate.toISOString(),
          endsAt: endDate.toISOString(),
          status: 'scheduled',
          meetUrl: safeUrl.value,
          sharedAt: safeUrl.value ? createdNow : null,
          createdBy: staff.id,
          createdAt: createdNow,
        })
        .returning();

      await recordDbAudit(staff.id, 'session.create', 'class_session', sessionId, {
        group_id: groupId,
        ticket_code: ticketCode,
        has_meet_url: Boolean(safeUrl.value),
      });

      return sendJson(
        res,
        {
          session: {
            id: record.id,
            group_id: record.groupId,
            group_name: group.name,
            schedule_id: record.scheduleId,
            ticket_code: record.ticketCode,
            title: record.title,
            starts_at: record.startsAt,
            ends_at: record.endsAt,
            status: record.status,
            meet_url: record.meetUrl,
            shared_at: record.sharedAt,
          },
        },
        201,
      );
    }),
  );

  app.patch(
    '/api/manage/sessions/:id',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const rows = await db
        .select()
        .from(classSessions)
        .where(eq(classSessions.id, req.params.id))
        .limit(1);
      const session = rows[0];
      if (!session) return sendJson(res, {error: 'Session not found.'}, 404);

      const body = req.body as {
        status?: unknown;
        meet_url?: unknown;
        title?: unknown;
        shared?: unknown;
        starts_at?: unknown;
        ends_at?: unknown;
      } | null;

      const patch: Partial<typeof classSessions.$inferInsert> = {};
      let nextStarts = session.startsAt;
      let nextEnds = session.endsAt;

      if (body?.status !== undefined) {
        if (body.status !== 'scheduled' && body.status !== 'cancelled' && body.status !== 'skipped') {
          return sendJson(res, {error: 'Invalid session status.'}, 400);
        }
        patch.status = body.status;
      }
      if (typeof body?.title === 'string') {
        patch.title = body.title.trim().slice(0, 120);
      }
      if (body?.meet_url !== undefined) {
        const safeUrl = sanitizeHttpUrl(body.meet_url);
        if (!safeUrl.ok) {
          return sendJson(res, {error: 'Meeting URL must start with https:// or http://.'}, 400);
        }
        patch.meetUrl = safeUrl.value;
        patch.sharedAt = safeUrl.value ? nowIso() : null;
      } else if (body?.shared === true && session.meetUrl) {
        patch.sharedAt = nowIso();
      }
      if (body?.starts_at !== undefined) {
        if (!isValidIsoDate(body.starts_at)) return sendJson(res, {error: 'Invalid start time.'}, 400);
        nextStarts = new Date(body.starts_at).toISOString();
        patch.startsAt = nextStarts;
      }
      if (body?.ends_at !== undefined) {
        if (!isValidIsoDate(body.ends_at)) return sendJson(res, {error: 'Invalid end time.'}, 400);
        nextEnds = new Date(body.ends_at).toISOString();
        patch.endsAt = nextEnds;
      }
      if (new Date(nextEnds).getTime() <= new Date(nextStarts).getTime()) {
        return sendJson(res, {error: 'End time must be after start time.'}, 400);
      }

      const [updated] =
        Object.keys(patch).length > 0
          ? await db
              .update(classSessions)
              .set(patch)
              .where(eq(classSessions.id, session.id))
              .returning()
          : [session];

      await recordDbAudit(staff.id, 'session.update', 'class_session', session.id, {
        status: updated.status,
        shared: Boolean(updated.sharedAt),
      });

      return sendJson(res, {
        session: {
          id: updated.id,
          group_id: updated.groupId,
          schedule_id: updated.scheduleId,
          ticket_code: updated.ticketCode,
          title: updated.title,
          starts_at: updated.startsAt,
          ends_at: updated.endsAt,
          status: updated.status,
          meet_url: updated.meetUrl,
          shared_at: updated.sharedAt,
        },
      });
    }),
  );

  app.post(
    '/api/manage/groups/:id/share-tickets',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const grpRows = await db.select().from(groups).where(eq(groups.id, req.params.id)).limit(1);
      const group = grpRows[0];
      if (!group) return sendJson(res, {error: 'Group not found.'}, 404);

      const body = req.body as {meet_url?: unknown; title?: unknown} | null;
      const safeUrl = sanitizeHttpUrl(body?.meet_url);
      if (!safeUrl.ok || !safeUrl.value) {
        return sendJson(res, {error: 'Provide a valid meeting URL (https:// or http://) to share.'}, 400);
      }
      const topic = typeof body?.title === 'string' ? body.title.trim().slice(0, 120) : undefined;
      const now = nowIso();

      const upcoming = await db
        .select()
        .from(classSessions)
        .where(
          and(
            eq(classSessions.groupId, group.id),
            eq(classSessions.status, 'scheduled'),
          ),
        );
      const targetIds = upcoming.filter((s) => s.endsAt >= now).map((s) => s.id);

      if (targetIds.length === 0) {
        return sendJson(
          res,
          {error: `No upcoming scheduled sessions found for ${group.name}. Add a session or weekly schedule first.`},
          404,
        );
      }

      const patch: Partial<typeof classSessions.$inferInsert> = {
        meetUrl: safeUrl.value,
        sharedAt: now,
      };
      if (topic !== undefined && topic.length > 0) {
        patch.title = topic;
      }

      await db
        .update(classSessions)
        .set(patch)
        .where(inArray(classSessions.id, targetIds));

      await recordDbAudit(staff.id, 'group.share_tickets', 'group', group.id, {
        updated_count: targetIds.length,
      });
      return sendJson(res, {ok: true, updated_count: targetIds.length});
    }),
  );

  // Attendance
  app.get(
    '/api/manage/sessions/:id/attendance',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const sessRows = await db
        .select({
          s: classSessions,
          groupName: groups.name,
        })
        .from(classSessions)
        .leftJoin(groups, eq(classSessions.groupId, groups.id))
        .where(eq(classSessions.id, req.params.id))
        .limit(1);
      const match = sessRows[0];
      if (!match) return sendJson(res, {error: 'Session not found.'}, 404);

      const [memberRows, attRows] = await Promise.all([
        db
          .select({student: users})
          .from(groupMemberships)
          .innerJoin(users, eq(groupMemberships.studentId, users.id))
          .where(
            and(
              eq(groupMemberships.groupId, match.s.groupId),
              isNull(groupMemberships.endedAt),
              eq(users.status, 'active'),
            ),
          )
          .orderBy(asc(users.displayName)),
        db.select().from(attendance).where(eq(attendance.sessionId, match.s.id)),
      ]);

      const attMap = new Map(attRows.map((a) => [a.studentId, a]));
      const roster = memberRows.map(({student}) => {
        const rec = attMap.get(student.id);
        return {
          student_id: student.id,
          display_name: student.displayName,
          email: student.email,
          state: rec?.state ?? null,
          recorded_at: rec?.recordedAt ?? null,
        };
      });

      return sendJson(res, {
        session: {
          id: match.s.id,
          group_id: match.s.groupId,
          group_name: match.groupName ?? '',
          ticket_code: match.s.ticketCode,
          title: match.s.title,
          starts_at: match.s.startsAt,
          ends_at: match.s.endsAt,
          status: match.s.status,
          meet_url: match.s.meetUrl,
        },
        roster,
      });
    }),
  );

  app.put(
    '/api/manage/sessions/:id/attendance',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const sessRows = await db
        .select()
        .from(classSessions)
        .where(eq(classSessions.id, req.params.id))
        .limit(1);
      const session = sessRows[0];
      if (!session) return sendJson(res, {error: 'Session not found.'}, 404);

      const body = req.body as {records?: unknown} | null;
      if (!Array.isArray(body?.records)) {
        return sendJson(res, {error: 'Attendance records array is required.'}, 400);
      }

      const activeMembers = await db
        .select({studentId: groupMemberships.studentId})
        .from(groupMemberships)
        .where(
          and(
            eq(groupMemberships.groupId, session.groupId),
            isNull(groupMemberships.endedAt),
          ),
        );
      const activeMemberIds = new Set(activeMembers.map((m) => m.studentId));
      const now = nowIso();
      let updated = 0;

      for (const item of body.records) {
        if (!item || typeof item !== 'object') continue;
        const {student_id: stuId, state} = item as {student_id?: unknown; state?: unknown};
        if (typeof stuId !== 'string' || !activeMemberIds.has(stuId)) continue;
        if (state !== 'present' && state !== 'absent' && state !== 'late' && state !== 'excused') {
          continue;
        }

        await db
          .insert(attendance)
          .values({
            id: id(),
            sessionId: session.id,
            studentId: stuId,
            state,
            recordedBy: staff.id,
            recordedAt: now,
          })
          .onConflictDoUpdate({
            target: [attendance.sessionId, attendance.studentId],
            set: {
              state,
              recordedBy: staff.id,
              recordedAt: now,
            },
          });
        updated++;
      }

      await recordDbAudit(staff.id, 'attendance.record', 'class_session', session.id, {updated});
      return sendJson(res, {ok: true, updated});
    }),
  );

  // Announcements
  app.get(
    '/api/announcements',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;

      const [myMemberships, rows] = await Promise.all([
        user.role === 'student'
          ? db
              .select({groupId: groupMemberships.groupId})
              .from(groupMemberships)
              .where(
                and(eq(groupMemberships.studentId, user.id), isNull(groupMemberships.endedAt)),
              )
          : Promise.resolve([]),
        db
          .select({
            ann: announcements,
            groupName: groups.name,
            authorName: users.displayName,
          })
          .from(announcements)
          .leftJoin(groups, eq(announcements.groupId, groups.id))
          .leftJoin(users, eq(announcements.createdBy, users.id))
          .orderBy(desc(announcements.publishedAt)),
      ]);

      const myGroupIds = new Set(myMemberships.map((m) => m.groupId));
      const list = rows
        .filter(({ann}) => user.role !== 'student' || ann.groupId === null || myGroupIds.has(ann.groupId))
        .map(({ann, groupName, authorName}) => ({
          id: ann.id,
          group_id: ann.groupId,
          group_name: ann.groupId ? groupName ?? 'Group' : 'All students',
          title: ann.title,
          body: ann.body,
          published_at: ann.publishedAt,
          author_name: authorName ?? 'Staff',
        }));

      return sendJson(res, {announcements: list});
    }),
  );

  app.post(
    '/api/announcements',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const body = req.body as {group_id?: unknown; title?: unknown; body?: unknown} | null;
      const groupId =
        typeof body?.group_id === 'string' && body.group_id.trim() ? body.group_id.trim() : null;
      let groupName = 'All students';
      if (groupId) {
        const grp = await db.select().from(groups).where(eq(groups.id, groupId)).limit(1);
        if (!grp[0]) return sendJson(res, {error: 'Selected group not found.'}, 400);
        groupName = grp[0].name;
      }

      const title = typeof body?.title === 'string' ? body.title.trim() : '';
      const content = typeof body?.body === 'string' ? body.body.trim() : '';
      if (!title || title.length > 160 || !content || content.length > 2000) {
        return sendJson(res, {error: 'Provide a title (max 160 chars) and message body.'}, 400);
      }

      const annId = id();
      const publishedAt = nowIso();
      await db.insert(announcements).values({
        id: annId,
        groupId,
        title,
        body: content,
        publishedAt,
        createdBy: staff.id,
      });
      await recordDbAudit(staff.id, 'announcement.create', 'announcement', annId, {
        group_id: groupId,
      });

      return sendJson(
        res,
        {
          announcement: {
            id: annId,
            group_id: groupId,
            group_name: groupName,
            title,
            body: content,
            published_at: publishedAt,
            author_name: staff.displayName,
          },
        },
        201,
      );
    }),
  );

  app.delete(
    '/api/announcements/:id',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const deleted = await db
        .delete(announcements)
        .where(eq(announcements.id, req.params.id))
        .returning({id: announcements.id});
      if (!deleted[0]) {
        return sendJson(res, {error: 'Announcement not found.'}, 404);
      }
      await recordDbAudit(staff.id, 'announcement.delete', 'announcement', req.params.id);
      return sendJson(res, {ok: true});
    }),
  );

  // Class Materials (Cloudflare R2 Object Storage)
  app.get(
    '/api/manage/materials',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const rows = await db
        .select({
          mat: classMaterials,
          groupName: groups.name,
          uploaderName: users.displayName,
        })
        .from(classMaterials)
        .leftJoin(groups, eq(classMaterials.groupId, groups.id))
        .leftJoin(users, eq(classMaterials.uploadedBy, users.id))
        .orderBy(desc(classMaterials.createdAt));

      const list = rows.map(({mat, groupName, uploaderName}) => ({
        id: mat.id,
        group_id: mat.groupId,
        group_name: mat.groupId ? groupName ?? 'Group' : 'All students',
        title: mat.title,
        description: mat.description,
        file_name: mat.fileName,
        content_type: mat.contentType,
        size_bytes: mat.sizeBytes,
        storage_provider: mat.storageProvider,
        uploader_name: uploaderName ?? 'Staff',
        created_at: mat.createdAt,
      }));

      return sendJson(res, {materials: list});
    }),
  );

  app.delete(
    '/api/manage/materials/:id',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const rows = await db
        .select()
        .from(classMaterials)
        .where(eq(classMaterials.id, req.params.id))
        .limit(1);
      const mat = rows[0];
      if (!mat) return sendJson(res, {error: 'Material not found.'}, 404);

      await deleteStoredObject(mat.objectKey, mat.storageProvider);
      await db.delete(classMaterials).where(eq(classMaterials.id, mat.id));
      await recordDbAudit(staff.id, 'material.delete', 'class_material', mat.id, {
        file_name: mat.fileName,
      });
      return sendJson(res, {ok: true});
    }),
  );

  app.get(
    '/api/materials/:id/download',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;

      const rows = await db
        .select()
        .from(classMaterials)
        .where(eq(classMaterials.id, req.params.id))
        .limit(1);
      const mat = rows[0];
      if (!mat) return sendJson(res, {error: 'Material not found.'}, 404);

      if (user.role === 'student' && mat.groupId !== null) {
        const enrolled = await db
          .select({id: groupMemberships.id})
          .from(groupMemberships)
          .where(
            and(
              eq(groupMemberships.groupId, mat.groupId),
              eq(groupMemberships.studentId, user.id),
              isNull(groupMemberships.endedAt),
            ),
          )
          .limit(1);
        if (!enrolled[0]) {
          return sendJson(res, {error: 'Forbidden.'}, 403);
        }
      }

      const target = await getDownloadTarget({
        objectKey: mat.objectKey,
        provider: mat.storageProvider,
        originalName: mat.fileName,
        contentType: mat.contentType,
      });

      if (req.query.mode === 'json') {
        if (target.mode === 'redirect') {
          return sendJson(res, {downloadUrl: target.url, fileName: mat.fileName});
        }
        return sendJson(res, {downloadUrl: null, fileName: mat.fileName});
      }

      if (target.mode === 'redirect') {
        return res.redirect(302, target.url);
      }

      res
        .status(200)
        .setHeader('content-type', target.contentType)
        .setHeader('x-content-type-options', 'nosniff')
        .setHeader(
          'content-disposition',
          `attachment; filename="${target.fileName.replace(/[^a-zA-Z0-9._ -]/g, '_')}"`,
        )
        .send(target.buffer);
    }),
  );

  // Exams & Results
  app.get(
    '/api/manage/exams',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const [examRows, allSubmissions, allResults] = await Promise.all([
        db
          .select({
            ex: exams,
            groupName: groups.name,
          })
          .from(exams)
          .leftJoin(groups, eq(exams.groupId, groups.id))
          .orderBy(desc(exams.opensAt)),
        db.select({examId: examSubmissions.examId}).from(examSubmissions),
        db.select({examId: results.examId, publishedAt: results.publishedAt}).from(results),
      ]);

      const subCounts = new Map<string, number>();
      for (const s of allSubmissions) {
        subCounts.set(s.examId, (subCounts.get(s.examId) ?? 0) + 1);
      }
      const resCounts = new Map<string, {graded: number; published: number}>();
      for (const r of allResults) {
        const curr = resCounts.get(r.examId) ?? {graded: 0, published: 0};
        curr.graded += 1;
        if (r.publishedAt !== null) curr.published += 1;
        resCounts.set(r.examId, curr);
      }

      const list = examRows.map(({ex, groupName}) => {
        const counts = resCounts.get(ex.id) ?? {graded: 0, published: 0};
        return {
          id: ex.id,
          group_id: ex.groupId,
          group_name: groupName ?? 'Unknown group',
          title: ex.title,
          kind: ex.kind as ExamKind,
          opens_at: ex.opensAt,
          closes_at: ex.closesAt,
          auto_publish: ex.autoPublish,
          questions: ex.questionsJson,
          question_count: ex.questionsJson.length,
          submission_count: subCounts.get(ex.id) ?? 0,
          graded_count: counts.graded,
          published_count: counts.published,
        };
      });

      return sendJson(res, {exams: list});
    }),
  );

  app.post(
    '/api/manage/exams',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const body = req.body as {
        group_id?: unknown;
        title?: unknown;
        kind?: unknown;
        opens_at?: unknown;
        closes_at?: unknown;
        auto_publish?: unknown;
        questions?: unknown;
      } | null;

      const groupId = typeof body?.group_id === 'string' ? body.group_id : '';
      const grpRows = await db.select().from(groups).where(eq(groups.id, groupId)).limit(1);
      const group = grpRows[0];
      if (!group) return sendJson(res, {error: 'Select a valid group.'}, 400);

      const kind: ExamKind = body?.kind === 'exam' ? 'exam' : 'assessment';
      const title = typeof body?.title === 'string' ? body.title.trim() : '';
      if (!title || title.length > 160) {
        return sendJson(res, {error: 'Provide an assessment or exam title.'}, 400);
      }
      if (!isValidIsoDate(body?.opens_at) || !isValidIsoDate(body?.closes_at)) {
        return sendJson(res, {error: 'Provide valid opening and closing dates.'}, 400);
      }

      const opensAt = new Date(body.opens_at).toISOString();
      const closesAt = new Date(body.closes_at).toISOString();
      if (closesAt <= opensAt) {
        return sendJson(res, {error: 'Closing date must be after opening date.'}, 400);
      }

      const autoPublish = body?.auto_publish === true;
      const rawQuestions = Array.isArray(body?.questions) ? body.questions : [];
      if (rawQuestions.length > 50) {
        return sendJson(res, {error: 'Maximum 50 question slots per assessment or exam.'}, 400);
      }

      const parsedQuestions: StoredExamQuestion[] = [];
      for (let i = 0; i < rawQuestions.length; i++) {
        const rawQ = rawQuestions[i];
        if (!rawQ || typeof rawQ !== 'object') {
          return sendJson(res, {error: `Question slot ${i + 1} is invalid.`}, 400);
        }
        const qObj = rawQ as {
          prompt?: unknown;
          question_type?: unknown;
          options?: unknown;
          correct_answer?: unknown;
          points?: unknown;
        };
        const prompt = typeof qObj.prompt === 'string' ? qObj.prompt.trim() : '';
        const qType: ExamQuestionType =
          qObj.question_type === 'multiple_choice' ? 'multiple_choice' : 'short_answer';
        const points = Number(qObj.points ?? 1);
        const correctAnswer =
          typeof qObj.correct_answer === 'string' ? qObj.correct_answer.trim() : '';

        if (!prompt || prompt.length > 500) {
          return sendJson(res, {error: `Question ${i + 1} needs a clear prompt (max 500 chars).`}, 400);
        }
        if (!correctAnswer || correctAnswer.length > 500) {
          return sendJson(
            res,
            {error: `Question ${i + 1} needs an expected answer key for comparison.`},
            400,
          );
        }
        if (!Number.isInteger(points) || points < 1 || points > 100) {
          return sendJson(res, {error: `Question ${i + 1} points must be 1–100.`}, 400);
        }

        let options: string[] = [];
        if (qType === 'multiple_choice') {
          const rawOpts = Array.isArray(qObj.options) ? qObj.options : [];
          options = rawOpts
            .filter((o): o is string => typeof o === 'string')
            .map((o) => o.trim().slice(0, 200))
            .filter(Boolean);
          if (options.length < 2 || options.length > 6) {
            return sendJson(
              res,
              {error: `Multiple-choice question ${i + 1} needs 2–6 non-empty options.`},
              400,
            );
          }
          const matchesOption = options.some(
            (opt) => normalizeExamAnswer(opt) === normalizeExamAnswer(correctAnswer),
          );
          if (!matchesOption) {
            return sendJson(
              res,
              {error: `Question ${i + 1} answer key must match one of its choices.`},
              400,
            );
          }
        }

        parsedQuestions.push({
          id: id(),
          prompt,
          question_type: qType,
          options,
          correct_answer: correctAnswer,
          points,
        });
      }

      const examId = id();
      const createdAt = nowIso();
      await db.insert(exams).values({
        id: examId,
        groupId,
        title,
        kind,
        opensAt,
        closesAt,
        autoPublish,
        questionsJson: parsedQuestions,
        createdBy: staff.id,
        createdAt,
      });

      await recordDbAudit(staff.id, 'exam.create', 'exam', examId, {
        group_id: groupId,
        title,
        kind,
        question_count: parsedQuestions.length,
      });

      return sendJson(
        res,
        {
          exam: {
            id: examId,
            group_id: groupId,
            group_name: group.name,
            title,
            kind,
            opens_at: opensAt,
            closes_at: closesAt,
            auto_publish: autoPublish,
            questions: parsedQuestions,
            question_count: parsedQuestions.length,
            submission_count: 0,
            graded_count: 0,
            published_count: 0,
          },
        },
        201,
      );
    }),
  );

  app.get(
    '/api/manage/exams/:id/results',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const exRows = await db
        .select({
          ex: exams,
          groupName: groups.name,
        })
        .from(exams)
        .leftJoin(groups, eq(exams.groupId, groups.id))
        .where(eq(exams.id, req.params.id))
        .limit(1);
      const match = exRows[0];
      if (!match) return sendJson(res, {error: 'Exam not found.'}, 404);

      const [memberRows, resRows, subRows] = await Promise.all([
        db
          .select({student: users})
          .from(groupMemberships)
          .innerJoin(users, eq(groupMemberships.studentId, users.id))
          .where(
            and(
              eq(groupMemberships.groupId, match.ex.groupId),
              isNull(groupMemberships.endedAt),
              eq(users.status, 'active'),
            ),
          )
          .orderBy(asc(users.displayName)),
        db.select().from(results).where(eq(results.examId, match.ex.id)),
        db.select().from(examSubmissions).where(eq(examSubmissions.examId, match.ex.id)),
      ]);

      const resMap = new Map(resRows.map((r) => [r.studentId, r]));
      const subMap = new Map(subRows.map((s) => [s.studentId, s]));

      const roster = memberRows.map(({student}) => {
        const resRec = resMap.get(student.id);
        const subRec = subMap.get(student.id);
        return {
          student_id: student.id,
          display_name: student.displayName,
          email: student.email,
          score: resRec?.score ?? '',
          published: Boolean(resRec?.publishedAt),
          published_at: resRec?.publishedAt ?? null,
          submitted_at: subRec?.submittedAt ?? null,
          auto_score_points: subRec?.autoScorePoints ?? null,
          max_points: subRec?.maxPoints ?? null,
          comparison: subRec?.comparisonJson ?? [],
        };
      });

      return sendJson(res, {
        exam: {
          id: match.ex.id,
          group_id: match.ex.groupId,
          group_name: match.groupName ?? '',
          title: match.ex.title,
          kind: match.ex.kind,
          opens_at: match.ex.opensAt,
          closes_at: match.ex.closesAt,
          auto_publish: match.ex.autoPublish,
          questions: match.ex.questionsJson,
        },
        results: roster,
      });
    }),
  );

  app.put(
    '/api/manage/exams/:id/results',
    asyncRoute(async (req, res) => {
      const staff = await requireStaff(req, res);
      if (!staff) return;

      const exRows = await db.select().from(exams).where(eq(exams.id, req.params.id)).limit(1);
      const exam = exRows[0];
      if (!exam) return sendJson(res, {error: 'Exam not found.'}, 404);

      const body = req.body as {entries?: unknown} | null;
      if (!Array.isArray(body?.entries)) {
        return sendJson(res, {error: 'Results entries array is required.'}, 400);
      }

      const activeMembers = await db
        .select({studentId: groupMemberships.studentId})
        .from(groupMemberships)
        .where(
          and(
            eq(groupMemberships.groupId, exam.groupId),
            isNull(groupMemberships.endedAt),
          ),
        );
      const activeMemberIds = new Set(activeMembers.map((m) => m.studentId));
      const existingResults = await db.select().from(results).where(eq(results.examId, exam.id));
      const existingMap = new Map(existingResults.map((r) => [r.studentId, r]));

      const now = nowIso();
      let saved = 0;
      for (const item of body.entries) {
        if (!item || typeof item !== 'object') continue;
        const {student_id: stuId, score, publish} = item as {
          student_id?: unknown;
          score?: unknown;
          publish?: unknown;
        };
        if (typeof stuId !== 'string' || !activeMemberIds.has(stuId)) continue;
        if (typeof score !== 'string') continue;
        const cleanScore = score.trim().slice(0, 40);
        if (!cleanScore) continue;

        const existing = existingMap.get(stuId);
        const publishedAt = publish === true ? existing?.publishedAt ?? now : null;
        await db
          .insert(results)
          .values({
            id: existing?.id ?? id(),
            examId: exam.id,
            studentId: stuId,
            score: cleanScore,
            publishedAt,
            createdBy: staff.id,
            createdAt: existing?.createdAt ?? now,
          })
          .onConflictDoUpdate({
            target: [results.examId, results.studentId],
            set: {
              score: cleanScore,
              publishedAt,
              createdBy: staff.id,
            },
          });
        saved++;
      }

      await recordDbAudit(staff.id, 'exam.results_save', 'exam', exam.id, {saved});
      return sendJson(res, {ok: true, saved});
    }),
  );

  // ---------------------------------------------------------------------------
  // Student Routes
  // ---------------------------------------------------------------------------

  app.get(
    '/api/student/sessions',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      if (user.role !== 'student') return sendJson(res, {error: 'Forbidden.'}, 403);

      const now = nowIso();
      const myMemberships = await db
        .select({groupId: groupMemberships.groupId})
        .from(groupMemberships)
        .where(and(eq(groupMemberships.studentId, user.id), isNull(groupMemberships.endedAt)));
      const myGroupIds = myMemberships.map((m) => m.groupId);
      if (myGroupIds.length === 0) return sendJson(res, {sessions: []});

      const rows = await db
        .select({
          s: classSessions,
          groupName: groups.name,
        })
        .from(classSessions)
        .leftJoin(groups, eq(classSessions.groupId, groups.id))
        .where(
          and(
            inArray(classSessions.groupId, myGroupIds),
            eq(classSessions.status, 'scheduled'),
          ),
        )
        .orderBy(asc(classSessions.startsAt));

      const upcoming = rows
        .filter(({s}) => s.startsAt >= now)
        .slice(0, 100)
        .map(({s, groupName}) => ({
          id: s.id,
          starts_at: s.startsAt,
          ends_at: s.endsAt,
          status: s.status,
          meet_url: s.meetUrl,
          group_name: groupName ?? '',
        }));

      return sendJson(res, {sessions: upcoming});
    }),
  );

  app.get(
    '/api/student/overview',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      if (user.role !== 'student') return sendJson(res, {error: 'Forbidden.'}, 403);

      const myMemberships = await db
        .select({groupId: groupMemberships.groupId})
        .from(groupMemberships)
        .where(and(eq(groupMemberships.studentId, user.id), isNull(groupMemberships.endedAt)));
      const myGroupIds = myMemberships.map((m) => m.groupId);
      const myGroupIdSet = new Set(myGroupIds);

      const [
        enrolledGroupsRows,
        sessionRows,
        myAttendanceRows,
        myResultRows,
        examRows,
        mySubmissionsRows,
        annRows,
        matRows,
        myPaymentRows,
        currencyVal,
      ] = await Promise.all([
        myGroupIds.length > 0
          ? db
              .select()
              .from(groups)
              .where(and(inArray(groups.id, myGroupIds), eq(groups.status, 'active')))
              .orderBy(asc(groups.name))
          : Promise.resolve([]),
        myGroupIds.length > 0
          ? db
              .select({s: classSessions, groupName: groups.name})
              .from(classSessions)
              .leftJoin(groups, eq(classSessions.groupId, groups.id))
              .where(inArray(classSessions.groupId, myGroupIds))
              .orderBy(asc(classSessions.startsAt))
          : Promise.resolve([]),
        db
          .select({
            att: attendance,
            sessStarts: classSessions.startsAt,
            groupName: groups.name,
          })
          .from(attendance)
          .leftJoin(classSessions, eq(attendance.sessionId, classSessions.id))
          .leftJoin(groups, eq(classSessions.groupId, groups.id))
          .where(eq(attendance.studentId, user.id)),
        db
          .select({
            resRec: results,
            ex: exams,
            groupName: groups.name,
          })
          .from(results)
          .leftJoin(exams, eq(results.examId, exams.id))
          .leftJoin(groups, eq(exams.groupId, groups.id))
          .where(eq(results.studentId, user.id)),
        myGroupIds.length > 0
          ? db
              .select({ex: exams, groupName: groups.name})
              .from(exams)
              .leftJoin(groups, eq(exams.groupId, groups.id))
              .where(inArray(exams.groupId, myGroupIds))
              .orderBy(desc(exams.opensAt))
          : Promise.resolve([]),
        db.select().from(examSubmissions).where(eq(examSubmissions.studentId, user.id)),
        db
          .select({
            ann: announcements,
            groupName: groups.name,
            authorName: users.displayName,
          })
          .from(announcements)
          .leftJoin(groups, eq(announcements.groupId, groups.id))
          .leftJoin(users, eq(announcements.createdBy, users.id))
          .orderBy(desc(announcements.publishedAt)),
        db
          .select({
            mat: classMaterials,
            groupName: groups.name,
            uploaderName: users.displayName,
          })
          .from(classMaterials)
          .leftJoin(groups, eq(classMaterials.groupId, groups.id))
          .leftJoin(users, eq(classMaterials.uploadedBy, users.id))
          .where(
            myGroupIds.length > 0
              ? or(isNull(classMaterials.groupId), inArray(classMaterials.groupId, myGroupIds))
              : isNull(classMaterials.groupId),
          )
          .orderBy(desc(classMaterials.createdAt)),
        db
          .select()
          .from(paymentSubmissions)
          .where(eq(paymentSubmissions.studentId, user.id))
          .orderBy(desc(paymentSubmissions.createdAt)),
        getSettingValue('currency'),
      ]);

      const subMap = new Map(mySubmissionsRows.map((s) => [s.examId, s]));
      const resMap = new Map(myResultRows.map(({resRec}) => [resRec.examId, resRec]));

      const studentSessions = sessionRows.map(({s, groupName}) => ({
        id: s.id,
        group_id: s.groupId,
        group_name: groupName ?? '',
        ticket_code: s.ticketCode,
        title: s.title,
        starts_at: s.startsAt,
        ends_at: s.endsAt,
        status: s.status,
        meet_url: s.status === 'scheduled' ? s.meetUrl : null,
        shared_at: s.status === 'scheduled' ? s.sharedAt : null,
      }));

      const myAttendance = myAttendanceRows
        .map(({att, sessStarts, groupName}) => ({
          id: att.id,
          session_id: att.sessionId,
          group_name: groupName ?? '',
          starts_at: sessStarts ?? att.recordedAt,
          state: att.state,
          recorded_at: att.recordedAt,
        }))
        .sort((a, b) => b.starts_at.localeCompare(a.starts_at));

      const myResults = myResultRows
        .filter(({resRec}) => resRec.publishedAt !== null)
        .map(({resRec, ex, groupName}) => {
          const sub = subMap.get(resRec.examId);
          return {
            id: resRec.id,
            exam_id: resRec.examId,
            exam_title: ex?.title ?? 'Assessment',
            kind: (ex?.kind ?? 'assessment') as ExamKind,
            group_name: groupName ?? '',
            score: resRec.score,
            published_at: resRec.publishedAt,
            submitted_at: sub?.submittedAt ?? null,
            auto_score_points: sub?.autoScorePoints ?? null,
            max_points: sub?.maxPoints ?? null,
            comparison: sub?.comparisonJson ?? [],
          };
        })
        .sort((a, b) => (b.published_at ?? '').localeCompare(a.published_at ?? ''));

      const myExams = examRows.map(({ex, groupName}) => {
        const sub = subMap.get(ex.id);
        const resRec = resMap.get(ex.id);
        const isPublished = Boolean(resRec?.publishedAt);
        const totalPoints = ex.questionsJson.reduce((acc, q) => acc + q.points, 0);
        return {
          id: ex.id,
          group_id: ex.groupId,
          group_name: groupName ?? '',
          title: ex.title,
          kind: ex.kind as ExamKind,
          opens_at: ex.opensAt,
          closes_at: ex.closesAt,
          auto_publish: ex.autoPublish,
          question_count: ex.questionsJson.length,
          total_points: totalPoints,
          questions: ex.questionsJson.map((q) => ({
            id: q.id,
            prompt: q.prompt,
            question_type: q.question_type,
            options: q.options,
            points: q.points,
          })),
          submitted_at: sub?.submittedAt ?? null,
          published_at: resRec?.publishedAt ?? null,
          score: isPublished ? resRec?.score ?? null : null,
          comparison: sub && isPublished ? sub.comparisonJson : null,
        };
      });

      const myAnnouncements = annRows
        .filter(({ann}) => ann.groupId === null || myGroupIdSet.has(ann.groupId))
        .map(({ann, groupName, authorName}) => ({
          id: ann.id,
          group_id: ann.groupId,
          group_name: ann.groupId ? groupName ?? 'Group' : 'All students',
          title: ann.title,
          body: ann.body,
          published_at: ann.publishedAt,
          author_name: authorName ?? 'Teacher',
        }));

      const myMaterials = matRows.map(({mat, groupName, uploaderName}) => ({
        id: mat.id,
        group_id: mat.groupId,
        group_name: mat.groupId ? groupName ?? 'Group' : 'All students',
        title: mat.title,
        description: mat.description,
        file_name: mat.fileName,
        content_type: mat.contentType,
        size_bytes: mat.sizeBytes,
        storage_provider: mat.storageProvider,
        uploader_name: uploaderName ?? 'Teacher',
        created_at: mat.createdAt,
      }));

      const myPayments = myPaymentRows.map((p) => ({
        id: p.id,
        student_id: p.studentId,
        amount_minor: p.amountMinor,
        currency: p.currency,
        receipt_key: p.receiptKey,
        notes: p.notes,
        status: p.status,
        review_note: p.reviewNote,
        reviewed_at: p.reviewedAt,
        created_at: p.createdAt,
      }));

      return sendJson(res, {
        groups: enrolledGroupsRows.map((g) => ({
          id: g.id,
          name: g.name,
          description: g.description,
        })),
        sessions: studentSessions,
        attendance: myAttendance,
        exams: myExams,
        results: myResults,
        announcements: myAnnouncements,
        materials: myMaterials,
        payments: myPayments,
        currency: currencyVal || 'GBP',
      });
    }),
  );

  app.post(
    '/api/student/exams/:id/submit',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      if (user.role !== 'student') return sendJson(res, {error: 'Forbidden.'}, 403);

      const exRows = await db.select().from(exams).where(eq(exams.id, req.params.id)).limit(1);
      const exam = exRows[0];
      if (!exam) return sendJson(res, {error: 'Assessment or exam not found.'}, 404);

      const enrolled = await db
        .select({id: groupMemberships.id})
        .from(groupMemberships)
        .where(
          and(
            eq(groupMemberships.groupId, exam.groupId),
            eq(groupMemberships.studentId, user.id),
            isNull(groupMemberships.endedAt),
          ),
        )
        .limit(1);
      if (!enrolled[0]) {
        return sendJson(res, {error: 'You are not enrolled in this assessment group.'}, 403);
      }
      if (exam.questionsJson.length === 0) {
        return sendJson(res, {error: 'This assessment does not have online questions.'}, 400);
      }

      const existingSub = await db
        .select({id: examSubmissions.id})
        .from(examSubmissions)
        .where(and(eq(examSubmissions.examId, exam.id), eq(examSubmissions.studentId, user.id)))
        .limit(1);
      if (existingSub[0]) {
        return sendJson(res, {error: 'You have already submitted answers for this assessment.'}, 409);
      }

      const now = nowIso();
      if (now < exam.opensAt || now > exam.closesAt) {
        return sendJson(res, {error: 'This assessment is not currently open for submission.'}, 403);
      }

      const body = req.body as {answers?: unknown} | null;
      if (!body || typeof body !== 'object' || !body.answers || typeof body.answers !== 'object') {
        return sendJson(res, {error: 'Provide your answers before submitting.'}, 400);
      }

      const sanitizedAnswers: Record<string, string> = {};
      for (const q of exam.questionsJson) {
        const val = (body.answers as Record<string, unknown>)[q.id];
        sanitizedAnswers[q.id] = typeof val === 'string' ? val.trim().slice(0, 500) : '';
      }

      const {comparison, autoScorePoints, maxPoints} = compareExamAnswers(
        exam.questionsJson,
        sanitizedAnswers,
      );
      const pct = maxPoints > 0 ? Math.round((autoScorePoints / maxPoints) * 100) : 0;
      const computedScore = `${autoScorePoints}/${maxPoints} (${pct}%)`;

      await db.insert(examSubmissions).values({
        id: id(),
        examId: exam.id,
        studentId: user.id,
        answersJson: sanitizedAnswers,
        comparisonJson: comparison,
        autoScorePoints,
        maxPoints,
        submittedAt: now,
      });

      const existingResRows = await db
        .select()
        .from(results)
        .where(and(eq(results.examId, exam.id), eq(results.studentId, user.id)))
        .limit(1);
      const existingResult = existingResRows[0];
      const publishedAt = exam.autoPublish
        ? existingResult?.publishedAt ?? now
        : existingResult?.publishedAt ?? null;

      await db
        .insert(results)
        .values({
          id: existingResult?.id ?? id(),
          examId: exam.id,
          studentId: user.id,
          score: computedScore,
          publishedAt,
          createdBy: exam.createdBy,
          createdAt: existingResult?.createdAt ?? now,
        })
        .onConflictDoUpdate({
          target: [results.examId, results.studentId],
          set: {
            score: computedScore,
            publishedAt,
          },
        });

      await recordDbAudit(user.id, 'exam.submit', 'exam', exam.id, {
        auto_score_points: autoScorePoints,
        max_points: maxPoints,
      });

      return sendJson(
        res,
        {
          ok: true,
          submitted_at: now,
          published: Boolean(publishedAt),
          score: publishedAt ? computedScore : null,
          comparison: publishedAt ? comparison : null,
        },
        201,
      );
    }),
  );

  app.get(
    '/api/student/payments',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      if (user.role !== 'student') return sendJson(res, {error: 'Forbidden.'}, 403);

      const rows = await db
        .select()
        .from(paymentSubmissions)
        .where(eq(paymentSubmissions.studentId, user.id))
        .orderBy(desc(paymentSubmissions.createdAt));

      return sendJson(res, {
        payments: rows.map((p) => ({
          id: p.id,
          student_id: p.studentId,
          amount_minor: p.amountMinor,
          currency: p.currency,
          receipt_key: p.receiptKey,
          notes: p.notes,
          status: p.status,
          review_note: p.reviewNote,
          reviewed_at: p.reviewedAt,
          created_at: p.createdAt,
        })),
      });
    }),
  );

  app.post(
    '/api/student/payments',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      if (user.role !== 'student') return sendJson(res, {error: 'Forbidden.'}, 403);

      const body = req.body as {
        amount?: unknown;
        currency?: unknown;
        receipt_key?: unknown;
        notes?: unknown;
      } | null;

      const amountMajor = Number(body?.amount);
      const amountMinor = Math.round(amountMajor * 100);
      const defaultCurrency = (await getSettingValue('currency')) || 'GBP';
      const currency =
        typeof body?.currency === 'string' && /^[A-Z]{3}$/.test(body.currency.trim().toUpperCase())
          ? body.currency.trim().toUpperCase()
          : defaultCurrency;
      const receiptKey = typeof body?.receipt_key === 'string' ? body.receipt_key.trim() : '';
      const notes = typeof body?.notes === 'string' ? body.notes.trim().slice(0, 400) : '';

      if (!Number.isFinite(amountMajor) || amountMinor <= 0 || amountMinor > 100_000_000) {
        return sendJson(res, {error: 'Enter a valid positive payment amount.'}, 400);
      }
      if (!receiptKey || receiptKey.length > 160) {
        return sendJson(res, {error: 'Provide a transfer reference or receipt code.'}, 400);
      }

      const payId = id();
      const createdAt = nowIso();
      await db.insert(paymentSubmissions).values({
        id: payId,
        studentId: user.id,
        amountMinor,
        currency,
        receiptKey,
        notes,
        status: 'pending',
        reviewNote: '',
        reviewedBy: null,
        reviewedAt: null,
        createdAt,
      });

      await recordDbAudit(user.id, 'payment.submit', 'payment', payId, {
        amount_minor: amountMinor,
        currency,
      });

      return sendJson(
        res,
        {
          payment: {
            id: payId,
            student_id: user.id,
            amount_minor: amountMinor,
            currency,
            receipt_key: receiptKey,
            notes,
            status: 'pending',
            review_note: '',
            reviewed_at: null,
            created_at: createdAt,
          },
        },
        201,
      );
    }),
  );

  app.all('/api/*', (_req, res) => {
    sendJson(res, {error: 'Not found.'}, 404);
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    if (res.headersSent) return;
    sendJson(res, {error: 'The request could not be completed.'}, 500);
  });

  return app;
}


