import type { AuthObject, User } from '../types'
import { nowIso } from './schema'

function mapUser(row: Record<string, unknown>): User {
  return {
    id: Number(row.id),
    phoneNumber: String(row.phone_number),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    hapticsEnabled: Boolean(row.haptics_enabled),
    soundsEnabled: Boolean(row.sounds_enabled),
    name: row.name === null ? null : String(row.name),
    avatarUrl: row.avatar_url === null ? null : String(row.avatar_url),
    birthday: row.birthday === null ? null : String(row.birthday),
    achievementScore:
      row.achievement_score === null ? null : Number(row.achievement_score),
    activityScore:
      row.activity_score === null ? null : Number(row.activity_score),
    invited: row.invited === null ? null : Boolean(row.invited),
    streak: Number(row.streak ?? 0),
  }
}

export async function findOrCreateUserByPhone(
  db: D1Database,
  phoneNumber: string,
): Promise<User> {
  const existing = await db
    .prepare('SELECT * FROM users WHERE phone_number = ?')
    .bind(phoneNumber)
    .first()
  if (existing) return mapUser(existing)

  const now = nowIso()
  await db
    .prepare(
      'INSERT INTO users (phone_number, created_at, updated_at) VALUES (?, ?, ?)',
    )
    .bind(phoneNumber, now, now)
    .run()

  const created = await db
    .prepare('SELECT * FROM users WHERE phone_number = ?')
    .bind(phoneNumber)
    .first()
  if (!created) throw new Error('Failed to create user')
  return mapUser(created)
}

export async function getUserById(
  db: D1Database,
  userId: number,
): Promise<User | null> {
  const row = await db
    .prepare('SELECT * FROM users WHERE id = ?')
    .bind(userId)
    .first()
  return row ? mapUser(row) : null
}

export async function updateUser(
  db: D1Database,
  userId: number,
  patch: {
    name?: string | null
    avatarPath?: string | null
    hapticsEnabled?: boolean | null
    soundsEnabled?: boolean | null
    birthday?: string | null
  },
): Promise<User | null> {
  const current = await getUserById(db, userId)
  if (!current) return null

  await db
    .prepare(
      `UPDATE users
       SET name = ?, avatar_url = ?, haptics_enabled = ?, sounds_enabled = ?, birthday = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      patch.name !== undefined ? patch.name : current.name,
      patch.avatarPath !== undefined ? patch.avatarPath : current.avatarUrl,
      (patch.hapticsEnabled ?? current.hapticsEnabled) ? 1 : 0,
      (patch.soundsEnabled ?? current.soundsEnabled) ? 1 : 0,
      patch.birthday !== undefined ? patch.birthday : current.birthday,
      nowIso(),
      userId,
    )
    .run()

  return getUserById(db, userId)
}

export async function createSession(
  db: D1Database,
  userId: number,
): Promise<AuthObject> {
  const now = Date.now()
  const auth: AuthObject = {
    accessToken: crypto.randomUUID(),
    refreshToken: crypto.randomUUID(),
    expiresAt: now + 1000 * 60 * 60 * 24 * 7,
    invalidatesAt: now + 1000 * 60 * 60 * 24 * 30,
  }
  await db
    .prepare(
      `INSERT INTO sessions (access_token, refresh_token, user_id, expires_at, invalidates_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(
      auth.accessToken,
      auth.refreshToken,
      userId,
      auth.expiresAt,
      auth.invalidatesAt,
    )
    .run()
  return auth
}

export async function getUserIdFromBearer(
  db: D1Database,
  authHeader: string | undefined,
): Promise<number | null> {
  if (!authHeader) return null
  const token = authHeader.replace(/^Bearer\s+/i, '').trim()
  if (!token) return null
  const row = await db
    .prepare(
      'SELECT user_id FROM sessions WHERE access_token = ? AND expires_at > ?',
    )
    .bind(token, Date.now())
    .first()
  return row ? Number(row.user_id) : null
}

export async function getUserIdFromRefreshToken(
  db: D1Database,
  refreshToken: string | undefined,
): Promise<number | null> {
  if (!refreshToken) return null
  const token = refreshToken.trim()
  if (!token) return null
  const row = await db
    .prepare(
      'SELECT user_id FROM sessions WHERE refresh_token = ? AND invalidates_at > ?',
    )
    .bind(token, Date.now())
    .first()
  return row ? Number(row.user_id) : null
}

export async function getPublicUsersByPhones(
  db: D1Database,
  phoneNumbers: string[],
): Promise<
  Array<{
    id: number
    name: string
    avatarUrl: string | null
    phoneNumber: string | null
    abodes: number[]
  }>
> {
  if (phoneNumbers.length === 0) return []
  const placeholders = phoneNumbers.map(() => '?').join(', ')
  const rows = await db
    .prepare(`SELECT * FROM users WHERE phone_number IN (${placeholders})`)
    .bind(...phoneNumbers)
    .all()

  const out = []
  for (const r of rows.results) {
    const uid = Number(r.id)
    const memberships = await db
      .prepare('SELECT abode_id FROM abode_users WHERE user_id = ?')
      .bind(uid)
      .all()
    out.push({
      id: uid,
      name: r.name === null ? String(r.phone_number) : String(r.name),
      avatarUrl: r.avatar_url === null ? null : String(r.avatar_url),
      phoneNumber: String(r.phone_number),
      abodes: memberships.results.map((m) => Number(m.abode_id)),
    })
  }
  return out
}

export async function deleteUserAccount(
  db: D1Database,
  userId: number,
): Promise<void> {
  await db.batch([
    db
      .prepare('DELETE FROM notification_settings WHERE user_id = ?')
      .bind(userId),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM users WHERE id = ?').bind(userId),
  ])
}
