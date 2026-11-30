import {eq} from 'drizzle-orm';
import {db} from './index.ts';
import {users} from './schema.ts';

export async function getOrCreateFirebaseUser(
  uid: string,
  email: string,
  displayName?: string,
) {
  const normalizedEmail = email.trim().toLowerCase();
  const safeName =
    displayName?.trim().slice(0, 100) || normalizedEmail.split('@')[0] || 'Member';
  const now = new Date().toISOString();

  try {
    const existingByUid = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    if (existingByUid[0]) {
      const updated = await db
        .update(users)
        .set({
          email: normalizedEmail,
          displayName: existingByUid[0].displayName || safeName,
          emailVerifiedAt: existingByUid[0].emailVerifiedAt ?? now,
          updatedAt: now,
        })
        .where(eq(users.id, existingByUid[0].id))
        .returning();
      return updated[0];
    }

    const existingByEmail = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existingByEmail[0]) {
      const linked = await db
        .update(users)
        .set({
          uid,
          emailVerifiedAt: existingByEmail[0].emailVerifiedAt ?? now,
          updatedAt: now,
        })
        .where(eq(users.id, existingByEmail[0].id))
        .returning();
      return linked[0];
    }

    const inserted = await db
      .insert(users)
      .values({
        id: uid,
        uid,
        email: normalizedEmail,
        displayName: safeName,
        passwordHash: '',
        passwordSalt: '',
        role: 'student',
        status: 'pending',
        emailVerifiedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          updatedAt: now,
        },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Failed to sync Firebase user to PostgreSQL:', error);
    throw new Error('Could not synchronize account record.', {cause: error});
  }
}
