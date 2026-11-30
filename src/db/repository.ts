import crypto from 'node:crypto';
import {and, asc, desc, eq, isNull, lte, or, sql} from 'drizzle-orm';
import {db} from './index.ts';
import {
  announcements,
  attendance,
  auditLogs,
  classMaterials,
  classSessions,
  emailTokens,
  examSubmissions,
  exams,
  groupMemberships,
  groups,
  passwordResetTokens,
  paymentSubmissions,
  platformSettings,
  rateLimits,
  recurringSchedules,
  registrationRequests,
  results,
  sessions,
  users,
} from './schema.ts';

export const DEFAULT_PLATFORM_SETTINGS: Record<string, string> = {
  school_name: 'The English Room',
  default_timezone: 'Europe/London',
  currency: 'GBP',
  support_email: '',
  enrollment_open: 'true',
  session_default_duration: '60',
};

function wrapDbError(message: string, error: unknown): Error {
  console.error(message, error);
  return new Error('Database operation failed. Please try again.', {cause: error});
}

export async function ensureDefaultSettings() {
  try {
    const existing = await db.select().from(platformSettings);
    const existingMap = new Map(existing.map((r) => [r.key, r.value]));
    const now = new Date().toISOString();
    const missing = Object.entries(DEFAULT_PLATFORM_SETTINGS).filter(
      ([k]) => !existingMap.has(k),
    );
    if (missing.length > 0) {
      await db
        .insert(platformSettings)
        .values(
          missing.map(([key, value]) => ({
            key,
            value,
            updatedBy: null,
            updatedAt: now,
          })),
        )
        .onConflictDoNothing();
    }
    const merged: Record<string, string> = {...DEFAULT_PLATFORM_SETTINGS};
    for (const row of existing) {
      merged[row.key] = row.value;
    }
    return merged;
  } catch (error) {
    throw wrapDbError('Failed to load platform settings:', error);
  }
}

export async function getSettingValue(key: string): Promise<string> {
  const all = await ensureDefaultSettings();
  return all[key] ?? '';
}

export async function checkDbRateLimit(
  key: string,
  limit: number,
  seconds: number,
): Promise<boolean> {
  try {
    const bucketStart = Math.floor(Date.now() / 1000 / seconds) * seconds;
    const bucketKey = `${key}:${bucketStart}`;
    const resetAt = new Date((bucketStart + seconds) * 1000).toISOString();

    const rows = await db
      .insert(rateLimits)
      .values({key: bucketKey, count: 1, resetAt})
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {count: sql`${rateLimits.count} + 1`},
      })
      .returning();

    const count = rows[0]?.count ?? 1;
    // Best-effort occasional cleanup of expired rate limit buckets
    if (count === 1) {
      void db
        .delete(rateLimits)
        .where(lte(rateLimits.resetAt, new Date().toISOString()))
        .catch(() => undefined);
    }
    return count <= limit;
  } catch (error) {
    console.error('Rate limit query failed:', error);
    return true;
  }
}

export async function recordDbAudit(
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  detail: Record<string, unknown> = {},
) {
  try {
    await db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      actorId,
      action,
      entityType,
      entityId,
      detail: JSON.stringify(detail),
      createdAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Audit log insert failed:', error);
  }
}

export async function getSetupFlags() {
  try {
    const [adminCountRows, studentCountRows] = await Promise.all([
      db
        .select({count: sql<number>`count(*)::int`})
        .from(users)
        .where(eq(users.role, 'admin')),
      db
        .select({count: sql<number>`count(*)::int`})
        .from(users)
        .where(eq(users.role, 'student')),
    ]);

    return {
      needsAdminSetup: (adminCountRows[0]?.count ?? 0) === 0,
      needsFirstStudent: (studentCountRows[0]?.count ?? 0) === 0,
    };
  } catch (error) {
    throw wrapDbError('Failed to check setup status:', error);
  }
}

export async function findSessionUserByTokenHash(idHash: string) {
  try {
    const now = new Date().toISOString();
    const rows = await db
      .select({
        session: sessions,
        user: users,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(eq(sessions.idHash, idHash))
      .limit(1);

    const match = rows[0];
    if (!match || match.session.expiresAt <= now) return null;
    if (match.user.status !== 'active' || !match.user.emailVerifiedAt) return null;
    return match.user;
  } catch (error) {
    throw wrapDbError('Session lookup failed:', error);
  }
}

export async function invalidateUserSessions(userId: string) {
  try {
    await db.delete(sessions).where(eq(sessions.userId, userId));
  } catch (error) {
    throw wrapDbError('Failed to clear user sessions:', error);
  }
}

export {
  announcements,
  attendance,
  auditLogs,
  classMaterials,
  classSessions,
  emailTokens,
  examSubmissions,
  exams,
  groupMemberships,
  groups,
  passwordResetTokens,
  paymentSubmissions,
  platformSettings,
  recurringSchedules,
  registrationRequests,
  results,
  sessions,
  users,
  and,
  asc,
  desc,
  eq,
  isNull,
  or,
  sql,
};
