import type { AbodeUser, AbodeWithUsers, User } from '../types'
import { nowIso } from './schema'
import { findOrCreateUserByPhone } from './users'

function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  let out = ''
  for (let i = 0; i < 8; i++) {
    if (i === 4) out += '-'
    out += chars[bytes[i] % chars.length]
  }
  return out
}

export async function isAbodeMember(
  db: D1Database,
  abodeId: number,
  userId: number,
): Promise<boolean> {
  if (!Number.isFinite(abodeId) || abodeId <= 0) return false
  const row = await db
    .prepare('SELECT 1 AS ok FROM abode_users WHERE abode_id = ? AND user_id = ?')
    .bind(abodeId, userId)
    .first()
  return Boolean(row)
}

export async function getAbodeMemberUserIds(
  db: D1Database,
  abodeId: number,
): Promise<number[]> {
  if (!Number.isFinite(abodeId) || abodeId <= 0) return []
  const rows = await db
    .prepare(
      'SELECT user_id FROM abode_users WHERE abode_id = ? AND user_id IS NOT NULL',
    )
    .bind(abodeId)
    .all()
  return rows.results
    .map((r) => Number(r.user_id))
    .filter((id) => Number.isFinite(id) && id > 0)
}

export async function getAbodeMembers(
  db: D1Database,
  abodeId: number,
): Promise<AbodeUser[]> {
  const rows = await db
    .prepare(
      `SELECT au.id AS au_id, au.abode_id, au.number_hash, au.role, au.nickname,
              au.score AS au_score, au.created_at AS au_created_at, au.updated_at AS au_updated_at,
              u.id AS u_id, u.name, u.avatar_url, u.phone_number, u.birthday
       FROM abode_users au
       INNER JOIN users u ON u.id = au.user_id
       WHERE au.abode_id = ?`,
    )
    .bind(abodeId)
    .all()

  return rows.results.map((m) => ({
    id: Number(m.au_id),
    abodeId: Number(m.abode_id),
    numberHash: String(m.number_hash),
    role: String(m.role),
    nickname: m.nickname === null ? null : String(m.nickname),
    birthday: m.birthday === null ? null : String(m.birthday),
    userId: Number(m.u_id),
    name: m.name === null ? null : String(m.name),
    avatarUrl: m.avatar_url === null ? null : String(m.avatar_url),
    phoneNumber: m.phone_number === null ? null : String(m.phone_number),
    createdAt: m.au_created_at === null ? null : String(m.au_created_at),
    updatedAt: m.au_updated_at === null ? null : String(m.au_updated_at),
    score: m.au_score === null ? null : Number(m.au_score),
  }))
}

export async function getAbodesForUser(
  db: D1Database,
  userId: number,
): Promise<AbodeWithUsers[]> {
  const abodeRows = await db
    .prepare(
      `SELECT a.* FROM abodes a
       INNER JOIN abode_users au ON au.abode_id = a.id
       WHERE au.user_id = ?
       ORDER BY a.id ASC`,
    )
    .bind(userId)
    .all()

  const result: AbodeWithUsers[] = []
  for (const row of abodeRows.results) {
    const abodeId = Number(row.id)
    const users = await getAbodeMembers(db, abodeId)
    result.push({
      id: abodeId,
      name: String(row.name),
      theme: String(row.theme),
      inviteCode: row.invite_code === null ? null : String(row.invite_code),
      icon: row.icon === null ? null : String(row.icon),
      widgetCount: Number(row.widget_count ?? 0),
      timezone: row.timezone === null ? null : String(row.timezone),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      users,
      description: row.description === null ? null : String(row.description),
      score: row.score === null ? null : Number(row.score),
      createdBy: row.created_by === null ? null : Number(row.created_by),
      activityCount:
        row.activity_count === null ? null : Number(row.activity_count),
      rankPercentile: null,
      rank: null,
    })
  }
  return result
}

export async function createAbodeForUser(
  db: D1Database,
  user: User,
  name: string,
  theme: string,
): Promise<AbodeWithUsers> {
  const now = nowIso()
  const inviteCode = generateInviteCode()
  const res = await db
    .prepare(
      `INSERT INTO abodes (name, theme, invite_code, timezone, created_at, updated_at, created_by)
       VALUES (?, ?, ?, 'UTC', ?, ?, ?)`,
    )
    .bind(name, theme, inviteCode, now, now, user.id)
    .run()

  const abodeId = Number(res.meta.last_row_id)
  await db
    .prepare(
      `INSERT INTO abode_users (abode_id, user_id, number_hash, role, nickname, score, created_at, updated_at)
       VALUES (?, ?, ?, 'owner', ?, 0, ?, ?)`,
    )
    .bind(abodeId, user.id, `hash-${user.id}`, user.name, now, now)
    .run()

  const abodes = await getAbodesForUser(db, user.id)
  const created = abodes.find((a) => a.id === abodeId)
  if (!created) throw new Error('Failed to load created abode')
  return created
}

export async function updateAbode(
  db: D1Database,
  abodeId: number,
  userId: number,
  patch: { name?: string | null; theme?: string | null; iconPath?: string | null },
): Promise<AbodeWithUsers | null> {
  const existing = await db
    .prepare('SELECT * FROM abodes WHERE id = ?')
    .bind(abodeId)
    .first()
  if (!existing) return null

  const nextName = patch.name ? patch.name : String(existing.name)
  const nextTheme = patch.theme ? patch.theme : String(existing.theme)
  const nextIcon =
    patch.iconPath !== undefined
      ? patch.iconPath
      : existing.icon === null
        ? null
        : String(existing.icon)

  await db
    .prepare(
      'UPDATE abodes SET name = ?, theme = ?, icon = ?, updated_at = ? WHERE id = ?',
    )
    .bind(nextName, nextTheme, nextIcon, nowIso(), abodeId)
    .run()

  const abodes = await getAbodesForUser(db, userId)
  return abodes.find((a) => a.id === abodeId) ?? null
}

export async function getSimplifiedAbodeByInviteCode(
  db: D1Database,
  code: string,
): Promise<{
  id: number
  name: string
  icon: string
  userCount: number
  canJoin: boolean
} | null> {
  const row = await db
    .prepare(
      "SELECT id, name, icon FROM abodes WHERE REPLACE(UPPER(invite_code), '-', '') = REPLACE(UPPER(?), '-', '')",
    )
    .bind(code)
    .first()
  if (!row) return null
  const abodeId = Number(row.id)
  const countRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM abode_users WHERE abode_id = ?')
    .bind(abodeId)
    .first()
  return {
    id: abodeId,
    name: String(row.name),
    icon: row.icon === null ? '' : String(row.icon),
    userCount: Number(countRow?.cnt ?? 0),
    canJoin: true,
  }
}

export async function joinAbodeByInviteCode(
  db: D1Database,
  user: User,
  code: string,
): Promise<AbodeWithUsers | null> {
  const row = await db
    .prepare(
      "SELECT id FROM abodes WHERE REPLACE(UPPER(invite_code), '-', '') = REPLACE(UPPER(?), '-', '')",
    )
    .bind(code)
    .first()
  if (!row) return null
  const abodeId = Number(row.id)
  const now = nowIso()

  await db
    .prepare(
      `INSERT OR IGNORE INTO abode_users
       (abode_id, user_id, number_hash, role, nickname, score, created_at, updated_at)
       VALUES (?, ?, ?, 'member', ?, 0, ?, ?)`,
    )
    .bind(abodeId, user.id, `hash-${user.id}`, user.name, now, now)
    .run()

  const abodes = await getAbodesForUser(db, user.id)
  return abodes.find((a) => a.id === abodeId) ?? null
}

export async function inviteUserToAbode(
  db: D1Database,
  abodeId: number,
  phoneNumber: string,
  nickname: string,
): Promise<AbodeUser[]> {
  const invitedUser = await findOrCreateUserByPhone(db, phoneNumber)
  const now = nowIso()
  await db
    .prepare(
      `INSERT INTO abode_users
       (abode_id, user_id, number_hash, role, nickname, score, created_at, updated_at)
       VALUES (?, ?, ?, 'member', ?, 0, ?, ?)
       ON CONFLICT(abode_id, user_id) DO UPDATE SET nickname = excluded.nickname, updated_at = excluded.updated_at`,
    )
    .bind(abodeId, invitedUser.id, `hash-${invitedUser.id}`, nickname, now, now)
    .run()
  return getAbodeMembers(db, abodeId)
}

function extractR2Key(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  if (value.startsWith('http://') || value.startsWith('https://')) {
    try {
      const url = new URL(value)
      if (!url.pathname.startsWith('/media/')) return null
      return decodeURIComponent(url.pathname.slice('/media/'.length))
    } catch {
      return null
    }
  }
  return value.startsWith('abodes/') ||
    value.startsWith('files/') ||
    value.startsWith('widgets/')
    ? value
    : null
}

export async function kickAbodeUser(
  db: D1Database,
  abodeId: number,
  numberHash: string,
): Promise<{
  users: AbodeUser[]
  reaped: boolean
  mediaKeys: string[]
  widgetIds: number[]
}> {
  await db
    .prepare('DELETE FROM abode_users WHERE abode_id = ? AND number_hash = ?')
    .bind(abodeId, numberHash)
    .run()
  const remaining = await getAbodeMembers(db, abodeId)
  if (remaining.length > 0) {
    return { users: remaining, reaped: false, mediaKeys: [], widgetIds: [] }
  }

  const [abodeRow, msgRows, widgetRows, widgetDataRows] = await db.batch([
    db.prepare('SELECT icon FROM abodes WHERE id = ?').bind(abodeId),
    db
      .prepare(
        'SELECT attachment, thumbnail FROM chat_messages WHERE abode_id = ?',
      )
      .bind(abodeId),
    db.prepare('SELECT id FROM widgets WHERE abode_id = ?').bind(abodeId),
    db
      .prepare(
        'SELECT data FROM widget_data WHERE widget_id IN (SELECT id FROM widgets WHERE abode_id = ?)',
      )
      .bind(abodeId),
  ])

  const keySet = new Set<string>()
  for (const r of abodeRow.results) {
    const k = extractR2Key(r.icon)
    if (k) keySet.add(k)
  }
  for (const r of msgRows.results) {
    for (const col of [r.attachment, r.thumbnail]) {
      const k = extractR2Key(col)
      if (k) keySet.add(k)
    }
  }
  for (const r of widgetDataRows.results) {
    const k = extractR2Key(r.data)
    if (k) keySet.add(k)
  }
  const widgetIds = widgetRows.results
    .map((r) => Number(r.id))
    .filter((id) => Number.isFinite(id) && id > 0)

  await db.batch([
    db
      .prepare(
        'DELETE FROM widget_data WHERE widget_id IN (SELECT id FROM widgets WHERE abode_id = ?)',
      )
      .bind(abodeId),
    db.prepare('DELETE FROM widget_layout WHERE abode_id = ?').bind(abodeId),
    db.prepare('DELETE FROM widgets WHERE abode_id = ?').bind(abodeId),
    db.prepare('DELETE FROM chat_messages WHERE abode_id = ?').bind(abodeId),
    db.prepare('DELETE FROM abodes WHERE id = ?').bind(abodeId),
  ])

  return {
    users: remaining,
    reaped: true,
    mediaKeys: Array.from(keySet),
    widgetIds,
  }
}

export async function updateAbodeUserNickname(
  db: D1Database,
  abodeId: number,
  numberHash: string,
  nickname: string,
): Promise<AbodeUser | null> {
  await db
    .prepare(
      'UPDATE abode_users SET nickname = ?, updated_at = ? WHERE abode_id = ? AND number_hash = ?',
    )
    .bind(nickname, nowIso(), abodeId, numberHash)
    .run()
  const members = await getAbodeMembers(db, abodeId)
  return members.find((m) => m.numberHash === numberHash) ?? null
}
