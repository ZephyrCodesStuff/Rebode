import type { Context } from 'hono'
import {
  getAbodeIdForWidget,
  getUserById,
  getUserIdFromBearer,
  isAbodeMember,
} from '../db'
import type { AbodeHub } from '../hub'
import type { ServerErrorResponse, User } from '../types'
import { signDownloadUrl, signUploadUrl } from './signing'

export type AppEnv = { Bindings: Env }

export async function parseJson<T extends object>(
  c: Context<AppEnv>,
): Promise<Partial<T>> {
  try {
    return (await c.req.json()) as Partial<T>
  } catch {
    return {}
  }
}

export function errorResponse(
  c: Context<AppEnv>,
  statusCode: 400 | 401 | 403 | 404,
  error: string,
  message: string,
  code: string,
) {
  return c.json(
    {
      error,
      message,
      statusCode,
      code,
    } satisfies ServerErrorResponse,
    statusCode,
  )
}

export function unauthorizedResponse(
  c: Context<AppEnv>,
  message = 'Authentication required',
  code = 'UNAUTHENTICATED',
) {
  return errorResponse(c, 401, 'Unauthorized', message, code)
}

export function forbiddenResponse(
  c: Context<AppEnv>,
  message = 'You do not have access to this abode',
  code = 'FORBIDDEN',
) {
  return errorResponse(c, 403, 'Forbidden', message, code)
}

export function notFoundResponse(
  c: Context<AppEnv>,
  message: string,
  code: string,
) {
  return errorResponse(c, 404, 'Not Found', message, code)
}

export async function authenticateUser(
  c: Context<AppEnv>,
): Promise<User | null> {
  const authHeader =
    c.req.header('Authorization') ??
    (c.req.query('token') ? `Bearer ${c.req.query('token')}` : undefined)
  const bearerId = await getUserIdFromBearer(c.env.DB, authHeader)
  if (bearerId === null) return null
  return getUserById(c.env.DB, bearerId)
}

export async function requireAbodeMember(
  c: Context<AppEnv>,
  abodeId: number,
): Promise<{ user: User } | { response: Response }> {
  const user = await authenticateUser(c)
  if (!user) return { response: unauthorizedResponse(c) }
  const member = await isAbodeMember(c.env.DB, abodeId, user.id)
  if (!member) return { response: forbiddenResponse(c) }
  return { user }
}

export async function requireWidgetMember(
  c: Context<AppEnv>,
  widgetId: number,
): Promise<{ user: User; abodeId: number } | { response: Response }> {
  const user = await authenticateUser(c)
  if (!user) return { response: unauthorizedResponse(c) }
  const abodeId = await getAbodeIdForWidget(c.env.DB, widgetId)
  if (abodeId === null) {
    return {
      response: notFoundResponse(
        c,
        `Widget ${widgetId} not found`,
        'WIDGET_NOT_FOUND',
      ),
    }
  }
  const routeAbodeId = c.req.param('abodeId')
  if (routeAbodeId !== undefined && Number(routeAbodeId) !== abodeId) {
    return { response: forbiddenResponse(c) }
  }
  const member = await isAbodeMember(c.env.DB, abodeId, user.id)
  if (!member) return { response: forbiddenResponse(c) }
  return { user, abodeId }
}

export function getHub(c: Context<AppEnv>): DurableObjectStub<AbodeHub> {
  const ns = c.env.ABODE_HUB as unknown as DurableObjectNamespace<AbodeHub>
  return ns.getByName('global')
}

export async function broadcastWS(
  c: Context<AppEnv>,
  abodeId: number,
  payload: unknown,
): Promise<void> {
  try {
    await getHub(c).broadcastToAbode(abodeId, payload)
  } catch {
    // ignore broadcast failures when hub has no listeners
  }
}

export async function broadcastToUsersWS(
  c: Context<AppEnv>,
  userIds: number[],
  payload: unknown,
): Promise<void> {
  try {
    await getHub(c).broadcastToUsers(userIds, payload)
  } catch {
    // ignore broadcast failures when hub has no listeners
  }
}

export function isDebugAuthEnabled(env: Env): boolean {
  const isViteDev =
    (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true
  return isViteDev || (env.DEBUG_AUTH as string) === 'true'
}

export async function makeMediaUrls(c: Context<AppEnv>, key: string) {
  const origin = new URL(c.req.url).origin
  const [path, url] = await Promise.all([
    signDownloadUrl(c.env, origin, key),
    signUploadUrl(c.env, origin, key),
  ])
  return { path, url }
}
