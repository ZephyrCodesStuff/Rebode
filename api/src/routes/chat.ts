import { Hono } from 'hono'
import {
  deleteChatMessage,
  getChatMessageOwner,
  insertChatMessage,
  listChatMessages,
  updateChatMessage,
} from '../db'
import {
  type AppEnv,
  broadcastWS,
  forbiddenResponse,
  notFoundResponse,
  parseJson,
  requireAbodeMember,
} from '../lib/http'

export const chatRoutes = new Hono<AppEnv>()

chatRoutes.get('/abodes/:abodeId/messages', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const limit = Number(c.req.query('limit') ?? '50') || 50
  const cursor = c.req.query('cursor') ?? null

  const page = await listChatMessages(c.env.DB, abodeId, limit, cursor)
  return c.json(page)
})

chatRoutes.post('/abodes/:abodeId/messages', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{
    uuid: string
    content: string
    type: string
    blurhash: string | null
    thumbnail: string | null
    mentionedUserIds: number[]
    attachment: string | null
  }>(c)

  const message = await insertChatMessage(c.env.DB, abodeId, auth.user.id, body)
  await broadcastWS(c, abodeId, {
    type: 'abode_chat_message_added',
    abodeId,
    senderId: auth.user.id,
    userId: auth.user.id,
    data: message,
  })
  return c.json({ message })
})

chatRoutes.patch('/abodes/:abodeId/messages/:uuid', async (c) => {
  const uuid = c.req.param('uuid')
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response

  const owner = await getChatMessageOwner(c.env.DB, uuid)
  if (!owner) {
    return notFoundResponse(c, 'Message not found', 'MESSAGE_NOT_FOUND')
  }
  if (owner.abodeId !== abodeId || owner.userId !== auth.user.id) {
    return forbiddenResponse(
      c,
      'You can only edit your own messages',
      'MESSAGE_FORBIDDEN',
    )
  }

  const body = await parseJson<{
    content: string | null
    thumbnail: string | null
    attachment: string | null
  }>(c)

  const updated = await updateChatMessage(c.env.DB, uuid, body)
  if (updated) {
    await broadcastWS(c, abodeId, {
      type: 'abode_chat_message_updated',
      abodeId,
      senderId: auth.user.id,
      userId: auth.user.id,
      uuid,
      data: { uuid, ...body, userId: auth.user.id, abodeId },
    })
  }
  return c.json({ updated })
})

chatRoutes.delete('/abodes/:abodeId/messages/:uuid', async (c) => {
  const uuid = c.req.param('uuid')
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response

  const owner = await getChatMessageOwner(c.env.DB, uuid)
  if (!owner) {
    return notFoundResponse(c, 'Message not found', 'MESSAGE_NOT_FOUND')
  }
  if (owner.abodeId !== abodeId || owner.userId !== auth.user.id) {
    return forbiddenResponse(
      c,
      'You can only delete your own messages',
      'MESSAGE_FORBIDDEN',
    )
  }

  await deleteChatMessage(c.env.DB, uuid)
  await broadcastWS(c, abodeId, {
    type: 'abode_chat_message_removed',
    abodeId,
    uuid,
  })
  return c.json({ uuid })
})
