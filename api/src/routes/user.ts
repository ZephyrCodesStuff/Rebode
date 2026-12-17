import { Hono, type Context } from 'hono'
import { getAbodesForUser, getPublicUsersByPhones, updateUser } from '../db'
import {
  type AppEnv,
  authenticateUser,
  broadcastWS,
  makeMediaUrls,
  parseJson,
  unauthorizedResponse,
} from '../lib/http'

export const userRoutes = new Hono<AppEnv>()

userRoutes.get('/user', async (c) => {
  const user = await authenticateUser(c)
  if (!user) return unauthorizedResponse(c)
  const abodes = await getAbodesForUser(c.env.DB, user.id)
  return c.json({ user, abodes })
})

userRoutes.patch('/user', async (c) => {
  const current = await authenticateUser(c)
  if (!current) return unauthorizedResponse(c)
  const body = await parseJson<{
    name: string | null
    avatarPath: string | null
    hapticsEnabled: boolean | null
    soundsEnabled: boolean | null
    birthday: string | null
  }>(c)

  const user = (await updateUser(c.env.DB, current.id, body)) ?? current
  const abodes = await getAbodesForUser(c.env.DB, user.id)
  for (const abode of abodes) {
    const member = abode.users.find((u) => u.userId === user.id)
    if (member) {
      await broadcastWS(c, abode.id, {
        type: 'abode_user_updated',
        abodeId: abode.id,
        user: member,
      })
    }
  }
  return c.json({ user })
})

userRoutes.post('/user/avatar/upload', async (c) => {
  const current = await authenticateUser(c)
  if (!current) return unauthorizedResponse(c)
  const body = await parseJson<{ mime: string }>(c)
  const ext = body.mime?.includes('png') ? 'png' : 'jpg'
  const key = `avatars/${current.id}-${Date.now()}.${ext}`
  return c.json(await makeMediaUrls(c, key))
})

userRoutes.on(['POST', 'PUT'], '/user/notification-token', async (c) => {
  const current = await authenticateUser(c)
  if (!current) return unauthorizedResponse(c)
  const body = await parseJson<{ token: string; sandbox: boolean }>(c)
  return c.json({ sandbox: body.sandbox ?? true })
})

userRoutes.post('/users/public', async (c) => {
  const current = await authenticateUser(c)
  if (!current) return unauthorizedResponse(c)
  const body = await parseJson<{ phoneNumbers: string[] }>(c)
  const users = await getPublicUsersByPhones(
    c.env.DB,
    body.phoneNumbers ?? [],
  )
  return c.json({ users })
})

const handleNotificationSettings = async (c: Context<AppEnv>) => {
  const current = await authenticateUser(c)
  if (!current) return unauthorizedResponse(c)
  const body = await parseJson<{
    level: string | null
    chat: string | null
    morningSummaryEnabled: boolean | null
    activityEnabled: boolean | null
  }>(c)

  const level = body.level ?? 'all'
  const chat = body.chat ?? 'all'
  const morningSummaryEnabled = body.morningSummaryEnabled ?? true
  const activityEnabled = body.activityEnabled ?? true

  await c.env.DB.prepare(
    `INSERT INTO notification_settings (user_id, level, chat, morning_summary_enabled, activity_enabled)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       level = excluded.level,
       chat = excluded.chat,
       morning_summary_enabled = excluded.morning_summary_enabled,
       activity_enabled = excluded.activity_enabled`,
  )
    .bind(
      current.id,
      level,
      chat,
      morningSummaryEnabled ? 1 : 0,
      activityEnabled ? 1 : 0,
    )
    .run()

  return c.json({
    settings: {
      level,
      chat,
      morningSummaryEnabled,
      activityEnabled,
    },
  })
}

userRoutes.on(
  ['GET', 'PATCH', 'PUT', 'POST'],
  '/notification/settings',
  handleNotificationSettings,
)
userRoutes.on(
  ['GET', 'PATCH', 'PUT', 'POST'],
  '/abodes/:abodeId/notification/settings',
  handleNotificationSettings,
)
