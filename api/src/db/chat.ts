import type { ChatMessage, ChatMessageReaction } from '../types'
import { nowIso } from './schema'

function parseJsonArray<T>(raw: unknown): T[] {
  try {
    return JSON.parse(String(raw ?? '[]')) as T[]
  } catch {
    return []
  }
}

function mapChatMessage(row: Record<string, unknown>): ChatMessage {
  return {
    uuid: String(row.uuid),
    abodeId: Number(row.abode_id),
    userId: Number(row.user_id),
    content: String(row.content),
    blurhash: row.blurhash === null ? null : String(row.blurhash),
    createdAt: String(row.created_at),
    widgetId: row.widget_id === null ? null : Number(row.widget_id),
    activityType: row.activity_type === null ? null : String(row.activity_type),
    thumbnail: row.thumbnail === null ? null : String(row.thumbnail),
    attachment: row.attachment === null ? null : String(row.attachment),
    mentionedUserIds: parseJsonArray<number>(row.mentioned_user_ids),
    iconId: row.icon_id === null ? null : String(row.icon_id),
    type: String(row.type),
    reactions: parseJsonArray<ChatMessageReaction>(row.reactions),
  }
}

export async function getAbodeIdForChatMessage(
  db: D1Database,
  uuid: string,
): Promise<number | null> {
  if (!uuid) return null
  const row = await db
    .prepare('SELECT abode_id FROM chat_messages WHERE uuid = ?')
    .bind(uuid)
    .first()
  return row ? Number(row.abode_id) : null
}

export async function getChatMessageOwner(
  db: D1Database,
  uuid: string,
): Promise<{ abodeId: number; userId: number } | null> {
  if (!uuid) return null
  const row = await db
    .prepare('SELECT abode_id, user_id FROM chat_messages WHERE uuid = ?')
    .bind(uuid)
    .first()
  if (!row) return null
  return { abodeId: Number(row.abode_id), userId: Number(row.user_id) }
}

export async function insertChatMessage(
  db: D1Database,
  abodeId: number,
  userId: number,
  body: {
    uuid?: string
    content?: string
    type?: string
    blurhash?: string | null
    thumbnail?: string | null
    mentionedUserIds?: number[]
    attachment?: string | null
  },
): Promise<ChatMessage> {
  const uuid = body.uuid || crypto.randomUUID()
  const now = nowIso()

  await db
    .prepare(
      `INSERT OR REPLACE INTO chat_messages
       (uuid, abode_id, user_id, content, type, blurhash, thumbnail, attachment, mentioned_user_ids, reactions, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?)`,
    )
    .bind(
      uuid,
      abodeId,
      userId,
      body.content ?? '',
      body.type ?? 'text',
      body.blurhash ?? null,
      body.thumbnail ?? null,
      body.attachment ?? null,
      JSON.stringify(body.mentionedUserIds ?? []),
      now,
    )
    .run()

  const row = await db
    .prepare('SELECT * FROM chat_messages WHERE uuid = ?')
    .bind(uuid)
    .first()
  if (!row) throw new Error('Failed to load inserted chat message')
  return mapChatMessage(row)
}

export async function listChatMessages(
  db: D1Database,
  abodeId: number,
  limit = 50,
  cursor?: string | null,
): Promise<{
  items: ChatMessage[]
  hasMore: boolean
  currentCursor: string | null
  nextCursor: string | null
  limit: number
}> {
  const clamped = Math.max(1, Math.min(limit, 100))
  const rows = cursor
    ? await db
        .prepare(
          `SELECT * FROM chat_messages
           WHERE abode_id = ? AND created_at < ?
           ORDER BY created_at DESC
           LIMIT ?`,
        )
        .bind(abodeId, cursor, clamped + 1)
        .all()
    : await db
        .prepare(
          `SELECT * FROM chat_messages
           WHERE abode_id = ?
           ORDER BY created_at DESC
           LIMIT ?`,
        )
        .bind(abodeId, clamped + 1)
        .all()

  const hasMore = rows.results.length > clamped
  const slice = rows.results.slice(0, clamped).map(mapChatMessage)
  const nextCursor =
    hasMore && slice.length > 0 ? slice[slice.length - 1].createdAt : null

  return {
    items: slice,
    hasMore,
    currentCursor: cursor ?? null,
    nextCursor,
    limit: clamped,
  }
}

export async function updateChatMessage(
  db: D1Database,
  uuid: string,
  patch: {
    content?: string | null
    thumbnail?: string | null
    attachment?: string | null
  },
): Promise<boolean> {
  const existing = await db
    .prepare('SELECT * FROM chat_messages WHERE uuid = ?')
    .bind(uuid)
    .first()
  if (!existing) return false

  await db
    .prepare(
      'UPDATE chat_messages SET content = ?, thumbnail = ?, attachment = ? WHERE uuid = ?',
    )
    .bind(
      patch.content ?? String(existing.content),
      patch.thumbnail !== undefined
        ? patch.thumbnail
        : existing.thumbnail === null
          ? null
          : String(existing.thumbnail),
      patch.attachment !== undefined
        ? patch.attachment
        : existing.attachment === null
          ? null
          : String(existing.attachment),
      uuid,
    )
    .run()
  return true
}

export async function deleteChatMessage(
  db: D1Database,
  uuid: string,
): Promise<boolean> {
  const res = await db
    .prepare('DELETE FROM chat_messages WHERE uuid = ?')
    .bind(uuid)
    .run()
  return (res.meta.changes ?? 0) > 0
}

export async function addChatReaction(
  db: D1Database,
  messageUuid: string,
  userId: number,
  reaction: string,
  metadata: string | null,
): Promise<ChatMessageReaction[]> {
  const row = await db
    .prepare('SELECT reactions FROM chat_messages WHERE uuid = ?')
    .bind(messageUuid)
    .first()
  if (!row) return []

  const reactions = parseJsonArray<ChatMessageReaction>(row.reactions)
  const exists = reactions.some(
    (r) => r.userId === userId && r.reaction === reaction,
  )
  if (!exists) {
    reactions.push({ userId, reaction, metadata })
    await db
      .prepare('UPDATE chat_messages SET reactions = ? WHERE uuid = ?')
      .bind(JSON.stringify(reactions), messageUuid)
      .run()
  }
  return reactions
}

export async function removeChatReaction(
  db: D1Database,
  messageUuid: string,
  userId: number,
  reaction: string,
): Promise<ChatMessageReaction[]> {
  const row = await db
    .prepare('SELECT reactions FROM chat_messages WHERE uuid = ?')
    .bind(messageUuid)
    .first()
  if (!row) return []

  const reactions = parseJsonArray<ChatMessageReaction>(row.reactions)
  const next = reactions.filter(
    (r) => !(r.userId === userId && r.reaction === reaction),
  )
  await db
    .prepare('UPDATE chat_messages SET reactions = ? WHERE uuid = ?')
    .bind(JSON.stringify(next), messageUuid)
    .run()
  return next
}

export async function getMemoryForDay(
  db: D1Database,
  abodeId: number,
  dayIsoPrefix: string,
): Promise<{
  content: string
  startDate: string
  endDate: string
  participants: number[]
  messageCount: number
  photoCount: number
  awards: Array<{ userId: number; award: string; emoji: string }>
} | null> {
  const day = dayIsoPrefix.slice(0, 10)
  const startDate = `${day}T00:00:00.000Z`
  const endDate = `${day}T23:59:59.999Z`

  const rows = await db
    .prepare(
      `SELECT user_id, type, content FROM chat_messages
       WHERE abode_id = ? AND created_at >= ? AND created_at <= ?
       ORDER BY created_at ASC`,
    )
    .bind(abodeId, startDate, endDate)
    .all()

  if (rows.results.length === 0) return null

  const participantSet = new Set<number>()
  const countsByUser = new Map<number, number>()
  let photoCount = 0

  for (const r of rows.results) {
    const uid = Number(r.user_id)
    participantSet.add(uid)
    countsByUser.set(uid, (countsByUser.get(uid) ?? 0) + 1)
    if (r.type === 'image' || r.type === 'video') photoCount++
  }

  let topUserId = 1
  let topCount = -1
  for (const [uid, cnt] of countsByUser) {
    if (cnt > topCount) {
      topCount = cnt
      topUserId = uid
    }
  }

  return {
    content: `${rows.results.length} messages shared on ${day}.`,
    startDate,
    endDate,
    participants: Array.from(participantSet),
    messageCount: rows.results.length,
    photoCount,
    awards: [{ userId: topUserId, award: 'Most Active', emoji: '🔥' }],
  }
}

export async function getSummariesForAbode(
  db: D1Database,
  abodeId: number,
  limit = 20,
): Promise<{
  items: Array<{
    id: number
    abodeId: number
    content: string
    startDate: string
    endDate: string
    createdAt: string
    participants: number[]
    highlightImages: Array<{
      thumbnailPath: string
      originalPath: string
      type: string
    }>
  }>
  hasMore: boolean
  currentCursor: string | null
  nextCursor: string | null
  limit: number
}> {
  const clamped = Math.max(1, Math.min(limit, 50))
  const rows = await db
    .prepare(
      `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS cnt
       FROM chat_messages
       WHERE abode_id = ?
       GROUP BY day
       ORDER BY day DESC
       LIMIT ?`,
    )
    .bind(abodeId, clamped)
    .all()

  const items = []
  let idx = 1
  for (const r of rows.results) {
    const day = String(r.day)
    const startDate = `${day}T00:00:00.000Z`
    const endDate = `${day}T23:59:59.999Z`
    const msgs = await db
      .prepare(
        `SELECT user_id, type, thumbnail, attachment FROM chat_messages
         WHERE abode_id = ? AND created_at >= ? AND created_at <= ?`,
      )
      .bind(abodeId, startDate, endDate)
      .all()

    const participants = Array.from(
      new Set(msgs.results.map((m) => Number(m.user_id))),
    )
    const highlightImages = msgs.results
      .filter((m) => m.attachment && (m.type === 'image' || m.type === 'video'))
      .slice(0, 6)
      .map((m) => ({
        thumbnailPath: String(m.thumbnail ?? m.attachment),
        originalPath: String(m.attachment),
        type: String(m.type),
      }))

    items.push({
      id: idx++,
      abodeId,
      content: `${Number(r.cnt)} messages exchanged on ${day}.`,
      startDate,
      endDate,
      createdAt: endDate,
      participants,
      highlightImages,
    })
  }

  return {
    items,
    hasMore: false,
    currentCursor: null,
    nextCursor: null,
    limit: clamped,
  }
}
