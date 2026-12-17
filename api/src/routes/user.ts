import { Hono, type Context } from 'hono'
import {
  deleteUserAccount,
  getAbodesForUser,
  getPublicUsersByPhones,
  kickAbodeUser,
  updateUser,
} from '../db'
import {
  type AppEnv,
  authenticateUser,
  broadcastWS,
  forbiddenResponse,
  isDebugAuthEnabled,
  makeMediaUrls,
  parseJson,
  unauthorizedResponse,
} from '../lib/http'
import { deleteR2ByPrefix, extractR2Key, reapAbodeMedia } from '../lib/r2'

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

const handleRequestDeleteAccount = async (c: Context<AppEnv>) => {
  const current = await authenticateUser(c)
  if (!current) return unauthorizedResponse(c)
  if (!isDebugAuthEnabled(c.env)) {
    return forbiddenResponse(
      c,
      'Account deletion confirmation is disabled in production until OTP is implemented',
      'AUTH_DISABLED',
    )
  }
  return c.json({ message: 'Confirmation code sent' })
}

userRoutes.delete('/user', handleRequestDeleteAccount)
userRoutes.delete('/user/account', handleRequestDeleteAccount)
userRoutes.post('/user/delete', handleRequestDeleteAccount)

userRoutes.post('/user/delete/confirm', async (c) => {
  const current = await authenticateUser(c)
  if (!current) return unauthorizedResponse(c)
  if (!isDebugAuthEnabled(c.env)) {
    return forbiddenResponse(
      c,
      'Account deletion confirmation is disabled in production until OTP is implemented',
      'AUTH_DISABLED',
    )
  }

  const body = await parseJson<{ confirmationCode: string }>(c)
  const expectedCode = current.phoneNumber.replace(/\D/g, '').slice(0, 6)
  if (!expectedCode || body.confirmationCode !== expectedCode) {
    return unauthorizedResponse(
      c,
      'Invalid verification code',
      'INVALID_VERIFICATION_CODE',
    )
  }

  const abodes = await getAbodesForUser(c.env.DB, current.id)
  for (const abode of abodes) {
    const member = abode.users.find((u) => u.userId === current.id)
    if (!member) continue
    const { reaped, mediaKeys, widgetIds } = await kickAbodeUser(
      c.env.DB,
      abode.id,
      member.numberHash,
    )
    if (reaped) {
      c.executionCtx.waitUntil(
        reapAbodeMedia(c.env.MEDIA, abode.id, mediaKeys, widgetIds),
      )
    } else {
      await broadcastWS(c, abode.id, {
        type: 'abode_removed_user',
        abodeId: abode.id,
        user: member,
      })
    }
  }

  const avatarKey = extractR2Key(current.avatarUrl)
  c.executionCtx.waitUntil(
    (async () => {
      if (avatarKey) await c.env.MEDIA.delete(avatarKey)
      await deleteR2ByPrefix(c.env.MEDIA, `avatars/${current.id}-`)
    })(),
  )

  await deleteUserAccount(c.env.DB, current.id)
  return c.json({ message: 'Account deleted' })
})
