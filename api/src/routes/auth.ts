import { Hono } from 'hono'
import {
  createSession,
  findOrCreateUserByPhone,
  getAbodesForUser,
  getUserById,
  getUserIdFromBearer,
  getUserIdFromRefreshToken,
} from '../db'
import {
  type AppEnv,
  errorResponse,
  forbiddenResponse,
  parseJson,
  unauthorizedResponse,
} from '../lib/http'

function isDebugAuthEnabled(env: Env): boolean {
  const isViteDev =
    (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true
  return isViteDev || (env.DEBUG_AUTH as string) === 'true'
}

export const authRoutes = new Hono<AppEnv>()

authRoutes.post('/auth/phone', async (c) => {
  if (!isDebugAuthEnabled(c.env)) {
    return forbiddenResponse(
      c,
      'Authentication is disabled in production until OTP is implemented',
      'AUTH_DISABLED',
    )
  }

  const body = await parseJson<{ phoneNumber: string }>(c)
  const digits = (body.phoneNumber ?? '').replace(/\D/g, '')
  if (digits.length < 6) {
    return errorResponse(
      c,
      400,
      'Bad Request',
      'Phone number must contain at least 6 digits',
      'INVALID_PHONE_NUMBER',
    )
  }

  return c.json({ message: 'Confirmation code sent' })
})

authRoutes.post('/auth/verify', async (c) => {
  if (!isDebugAuthEnabled(c.env)) {
    return forbiddenResponse(
      c,
      'Authentication is disabled in production until OTP is implemented',
      'AUTH_DISABLED',
    )
  }

  const body = await parseJson<{
    phoneNumber: string
    confirmationCode: string
  }>(c)

  const digits = (body.phoneNumber ?? '').replace(/\D/g, '')
  const expectedCode = digits.slice(0, 6)
  if (digits.length < 6 || body.confirmationCode !== expectedCode) {
    return unauthorizedResponse(
      c,
      'Invalid verification code',
      'INVALID_VERIFICATION_CODE',
    )
  }

  const user = await findOrCreateUserByPhone(c.env.DB, body.phoneNumber!)
  const token = await createSession(c.env.DB, user.id)
  const abodes = await getAbodesForUser(c.env.DB, user.id)

  return c.json({ token, user, abodes })
})

authRoutes.post('/auth/refresh', async (c) => {
  const body = await parseJson<{ refreshToken: string }>(c)
  const authHeader = c.req.header('Authorization')
  const bearerRaw = authHeader?.replace(/^Bearer\s+/i, '').trim()

  let userId = await getUserIdFromRefreshToken(c.env.DB, body.refreshToken)
  if (userId === null && bearerRaw) {
    userId = await getUserIdFromRefreshToken(c.env.DB, bearerRaw)
  }
  if (userId === null && authHeader) {
    userId = await getUserIdFromBearer(c.env.DB, authHeader)
  }
  if (userId === null) {
    return unauthorizedResponse(
      c,
      'Invalid refresh token',
      'INVALID_REFRESH_TOKEN',
    )
  }

  const user = await getUserById(c.env.DB, userId)
  if (!user) {
    return unauthorizedResponse(
      c,
      'Invalid refresh token',
      'INVALID_REFRESH_TOKEN',
    )
  }

  const token = await createSession(c.env.DB, user.id)
  return c.json({ token })
})
