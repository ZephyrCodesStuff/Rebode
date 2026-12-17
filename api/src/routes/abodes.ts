import { Hono, type Context } from 'hono'
import {
  createAbodeForUser,
  getAbodesForUser,
  getMemoryForDay,
  getSimplifiedAbodeByInviteCode,
  getSummariesForAbode,
  inviteUserToAbode,
  joinAbodeByInviteCode,
  kickAbodeUser,
  updateAbode,
  updateAbodeUserNickname,
} from '../db'
import {
  type AppEnv,
  authenticateUser,
  broadcastToUsersWS,
  broadcastWS,
  makeMediaUrls,
  notFoundResponse,
  parseJson,
  requireAbodeMember,
  unauthorizedResponse,
} from '../lib/http'

export const abodeRoutes = new Hono<AppEnv>()

const handleCreateAbode = async (c: Context<AppEnv>) => {
  const user = await authenticateUser(c)
  if (!user) return unauthorizedResponse(c)
  const body = await parseJson<{
    name: string
    theme: string
    invites: Array<{ phoneNumber: string; nickname: string }>
  }>(c)

  const abode = await createAbodeForUser(
    c.env.DB,
    user,
    body.name ?? 'My Abode',
    body.theme ?? 'bloom',
  )
  for (const inv of body.invites ?? []) {
    if (inv.phoneNumber) {
      await inviteUserToAbode(
        c.env.DB,
        abode.id,
        inv.phoneNumber,
        inv.nickname || inv.phoneNumber,
      )
    }
  }
  const fresh =
    (await getAbodesForUser(c.env.DB, user.id)).find((a) => a.id === abode.id) ??
    abode
  return c.json({ abode: fresh })
}

abodeRoutes.post('/abodes', handleCreateAbode)
abodeRoutes.post('/abode', handleCreateAbode)

abodeRoutes.get('/abode/invite-code/:code', async (c) => {
  const code = c.req.param('code')
  const abode = await getSimplifiedAbodeByInviteCode(c.env.DB, code)
  if (!abode) {
    return notFoundResponse(c, 'Invalid invite code', 'INVALID_INVITE_CODE')
  }
  return c.json({
    abode: {
      name: abode.name,
      icon: abode.icon,
      userCount: abode.userCount,
      canJoin: abode.canJoin,
    },
  })
})

const handleJoinByCode = async (c: Context<AppEnv>) => {
  const user = await authenticateUser(c)
  if (!user) return unauthorizedResponse(c)
  const code = c.req.param('code') ?? ''
  const abode = await joinAbodeByInviteCode(c.env.DB, user, code)
  if (!abode) {
    return notFoundResponse(c, 'Invalid invite code', 'INVALID_INVITE_CODE')
  }
  const joinedMember = abode.users.find((u) => u.userId === user.id)
  if (joinedMember) {
    await broadcastWS(c, abode.id, {
      type: 'abode_new_user',
      abodeId: abode.id,
      user: joinedMember,
    })
  }
  return c.json({ abode, user })
}

abodeRoutes.post('/abode/invite-code/:code/join', handleJoinByCode)
abodeRoutes.post('/abodes/join/:code', handleJoinByCode)
abodeRoutes.post('/abode/join/:code', handleJoinByCode)

abodeRoutes.post('/abodes/:abodeId/invite', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{ phoneNumber: string; nickname: string }>(c)
  const beforeAbode = (await getAbodesForUser(c.env.DB, auth.user.id)).find(
    (a) => a.id === abodeId,
  )
  const beforeIds = new Set((beforeAbode?.users ?? []).map((u) => u.id))
  const users = await inviteUserToAbode(
    c.env.DB,
    abodeId,
    body.phoneNumber || '+15555550199',
    body.nickname || 'Friend',
  )
  const added = users.find((u) => !beforeIds.has(u.id))
  if (added) {
    await broadcastWS(c, abodeId, {
      type: 'abode_new_user',
      abodeId,
      user: added,
    })
    if (added.userId) {
      const freshAbode = (await getAbodesForUser(c.env.DB, auth.user.id)).find(
        (a) => a.id === abodeId,
      )
      if (freshAbode) {
        await broadcastToUsersWS(c, [added.userId], {
          type: 'user_abode_invited',
          abode: freshAbode,
        })
      }
    }
  }
  return c.json({ users })
})

async function deleteR2ByPrefix(bucket: R2Bucket, prefix: string): Promise<void> {
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix, cursor })
    if (page.objects.length > 0) {
      await bucket.delete(page.objects.map((o) => o.key))
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
}

async function reapAbodeMedia(
  bucket: R2Bucket,
  abodeId: number,
  mediaKeys: string[],
  widgetIds: number[],
): Promise<void> {
  if (mediaKeys.length > 0) {
    for (let i = 0; i < mediaKeys.length; i += 1000) {
      await bucket.delete(mediaKeys.slice(i, i + 1000))
    }
  }
  await deleteR2ByPrefix(bucket, `abodes/${abodeId}/`)
  for (const wid of widgetIds) {
    await deleteR2ByPrefix(bucket, `widgets/${wid}/`)
  }
}

abodeRoutes.post('/abodes/:abodeId/kick', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{ numberHash: string }>(c)
  const beforeAbode = (await getAbodesForUser(c.env.DB, auth.user.id)).find(
    (a) => a.id === abodeId,
  )
  const kicked = beforeAbode?.users.find(
    (u) => u.numberHash === (body.numberHash ?? ''),
  )
  const { users, reaped, mediaKeys, widgetIds } = await kickAbodeUser(
    c.env.DB,
    abodeId,
    body.numberHash ?? '',
  )
  if (reaped) {
    c.executionCtx.waitUntil(
      reapAbodeMedia(c.env.MEDIA, abodeId, mediaKeys, widgetIds),
    )
  }
  if (kicked) {
    await broadcastWS(c, abodeId, {
      type: 'abode_removed_user',
      abodeId,
      user: kicked,
    })
    if (kicked.userId && beforeAbode) {
      await broadcastToUsersWS(c, [kicked.userId], {
        type: 'user_abode_removed',
        abode: beforeAbode,
      })
    }
  }
  return c.json({ users })
})

const handleUpdateAbodeUser = async (c: Context<AppEnv>) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{ nickname: string; numberHash: string }>(c)
  const user = await updateAbodeUserNickname(
    c.env.DB,
    abodeId,
    body.numberHash ?? '',
    body.nickname ?? '',
  )
  if (!user) {
    return notFoundResponse(c, 'Abode member not found', 'ABODE_USER_NOT_FOUND')
  }
  await broadcastWS(c, abodeId, {
    type: 'abode_user_updated',
    abodeId,
    user,
  })
  return c.json({ user })
}

abodeRoutes.on(
  ['PATCH', 'PUT', 'POST'],
  '/abodes/:abodeId/user/settings',
  handleUpdateAbodeUser,
)
abodeRoutes.on(
  ['PATCH', 'PUT', 'POST'],
  '/abodes/:abodeId/users',
  handleUpdateAbodeUser,
)
abodeRoutes.on(
  ['PATCH', 'PUT', 'POST'],
  '/abodes/:abodeId/user',
  handleUpdateAbodeUser,
)

abodeRoutes.post('/abodes/:abodeId/upload-icon', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{ mime: string }>(c)
  const ext = body.mime?.includes('png') ? 'png' : 'jpg'
  const key = `abodes/${abodeId}/icon-${Date.now()}.${ext}`
  return c.json(await makeMediaUrls(c, key))
})

abodeRoutes.patch('/abodes/:abodeId', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{
    name: string | null
    theme: string | null
    iconPath: string | null
  }>(c)

  const abode = await updateAbode(c.env.DB, abodeId, auth.user.id, body)
  if (!abode) {
    return notFoundResponse(c, `Abode ${abodeId} not found`, 'ABODE_NOT_FOUND')
  }
  await broadcastWS(c, abodeId, {
    type: 'abode_updated',
    abodeId,
    abode,
  })
  return c.json({ abode })
})

abodeRoutes.get('/abode/rankings', async (c) => {
  const user = await authenticateUser(c)
  if (!user) return unauthorizedResponse(c)
  return c.json({
    hasMore: false,
    limit: 20,
    nextCursor: null,
    currentCursor: null,
    items: [],
  })
})

abodeRoutes.get('/abodes/:abodeId/memory/:date', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const date = c.req.param('date')
  const memory = await getMemoryForDay(c.env.DB, abodeId, date)
  return c.json({ memory })
})

abodeRoutes.get('/abodes/:abodeId/summaries', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const limit = Number(c.req.query('limit') ?? '20') || 20
  const page = await getSummariesForAbode(c.env.DB, abodeId, limit)
  return c.json(page)
})

abodeRoutes.get('/abodes/:abodeId/voice-token/:env', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  return c.json({ token: 'mock-voice-token' })
})
