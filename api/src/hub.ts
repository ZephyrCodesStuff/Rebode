import { DurableObject } from 'cloudflare:workers'
import {
  addChatReaction,
  deleteChatMessage,
  getAbodeIdForChatMessage,
  getAbodeIdForWidget,
  getAbodeMemberUserIds,
  getChatMessageOwner,
  getUserById,
  insertChatMessage,
  isAbodeMember,
  removeChatReaction,
  updateChatMessage,
  upsertWidgetDataItem,
} from './db'

interface WsEnvelope {
  type?: string
  pingId?: number
  abodeId?: number
  targetAbodeId?: number
  userId?: number
  targetUserId?: number
  senderId?: number
  uuid?: string
  messageUuid?: string
  reaction?: string
  metadata?: string | null
  sound?: string
  content?: string | null
  blurhash?: string | null
  thumbnail?: string | null
  attachment?: string | null
  mentionedUserIds?: number[]
  isOnline?: boolean
  isInAbode?: number | null
  isOnScreen?: string | null
  appIsActive?: boolean
  averagePingTimes?: number | null
  data?: Record<string, unknown>
  [key: string]: unknown
}

interface UserStatus {
  senderId: number
  isOnline: boolean
  isInAbode: number | null
  isOnScreen: string | null
  appIsActive: boolean
}

export class AbodeHub extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 })
    }

    const url = new URL(request.url)
    const userId = Number(url.searchParams.get('userId') ?? '0')
    if (!Number.isFinite(userId) || userId <= 0) {
      return new Response('Unauthorized', { status: 401 })
    }

    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)

    const initialStatus: UserStatus = {
      senderId: userId,
      isOnline: true,
      isInAbode: null,
      isOnScreen: null,
      appIsActive: true,
    }
    this.ctx.acceptWebSocket(server, [`user:${userId}`])
    server.serializeAttachment(initialStatus)

    try {
      const coMembers = await this.getCoMemberUserIds(userId)
      const userStatus: UserStatus[] = []
      for (const coId of coMembers) {
        if (coId === userId) continue
        const sockets = this.ctx.getWebSockets(`user:${coId}`)
        if (sockets.length === 0) continue
        const att = sockets[sockets.length - 1].deserializeAttachment() as
          | UserStatus
          | null
        userStatus.push(
          att ?? {
            senderId: coId,
            isOnline: true,
            isInAbode: null,
            isOnScreen: null,
            appIsActive: true,
          },
        )
      }
      server.send(JSON.stringify({ type: 'ready', userStatus }))
    } catch {
      // ignore if closed immediately
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  async broadcastToUsers(userIds: number[], payload: unknown): Promise<void> {
    const text = JSON.stringify(payload)
    const seen = new Set<number>()
    for (const userId of userIds) {
      if (!Number.isFinite(userId) || userId <= 0 || seen.has(userId)) continue
      seen.add(userId)
      for (const ws of this.ctx.getWebSockets(`user:${userId}`)) {
        try {
          ws.send(text)
        } catch {
          // socket closed
        }
      }
    }
  }

  async broadcastToAbode(abodeId: number, payload: unknown): Promise<void> {
    if (!Number.isFinite(abodeId) || abodeId <= 0) return
    const memberIds = await getAbodeMemberUserIds(this.env.DB, abodeId)
    await this.broadcastToUsers(memberIds, payload)
  }

  private async getCoMemberUserIds(userId: number): Promise<number[]> {
    const rows = await this.env.DB.prepare(
      `SELECT DISTINCT au2.user_id
       FROM abode_users au1
       INNER JOIN abode_users au2 ON au2.abode_id = au1.abode_id
       WHERE au1.user_id = ? AND au2.user_id IS NOT NULL`,
    )
      .bind(userId)
      .all()
    const ids = rows.results
      .map((r) => Number(r.user_id))
      .filter((id) => Number.isFinite(id) && id > 0)
    if (!ids.includes(userId)) ids.push(userId)
    return ids
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    const raw =
      typeof message === 'string'
        ? message
        : new TextDecoder().decode(message)

    let msg: WsEnvelope
    try {
      msg = JSON.parse(raw) as WsEnvelope
    } catch {
      return
    }

    const tags = this.ctx.getTags(ws)
    const userTag = tags.find((t) => t.startsWith('user:'))
    const actorUserId = userTag ? Number(userTag.slice(5)) : 0
    if (!Number.isFinite(actorUserId) || actorUserId <= 0) {
      return
    }

    if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong', pingId: msg.pingId }))
      return
    }

    if (msg.type === 'app_ping' || msg.type === 'pong') {
      const pingId = typeof msg.pingId === 'number' ? msg.pingId : 0
      ws.send(
        JSON.stringify({
          type: 'pong_resp',
          pingId,
          userId: actorUserId,
        }),
      )
      const status: UserStatus = {
        senderId: actorUserId,
        isOnline: typeof msg.isOnline === 'boolean' ? msg.isOnline : true,
        isInAbode: typeof msg.isInAbode === 'number' ? msg.isInAbode : null,
        isOnScreen: typeof msg.isOnScreen === 'string' ? msg.isOnScreen : null,
        appIsActive:
          typeof msg.appIsActive === 'boolean' ? msg.appIsActive : true,
      }
      ws.serializeAttachment(status)
      const recipients = (await this.getCoMemberUserIds(actorUserId)).filter(
        (id) => id !== actorUserId,
      )
      if (recipients.length > 0) {
        await this.broadcastToUsers(recipients, {
          type: 'user_ping',
          ...status,
          pingId,
          averagePingTimes:
            typeof msg.averagePingTimes === 'number'
              ? msg.averagePingTimes
              : null,
        })
      }
      return
    }

    if (msg.type === 'abode_chat_message_add') {
      const abodeId = Number(msg.abodeId ?? msg.targetAbodeId ?? 0)
      if (!abodeId || !(await isAbodeMember(this.env.DB, abodeId, actorUserId))) {
        return
      }
      const d = (msg.data ?? {}) as Record<string, unknown>
      const message = await insertChatMessage(this.env.DB, abodeId, actorUserId, {
        uuid: typeof d.uuid === 'string' ? d.uuid : msg.uuid,
        content: typeof d.content === 'string' ? d.content : (msg.content ?? ''),
        type: typeof d.type === 'string' ? d.type : 'text',
        blurhash:
          typeof d.blurhash === 'string'
            ? d.blurhash
            : (msg.blurhash ?? null),
        thumbnail:
          typeof d.thumbnail === 'string'
            ? d.thumbnail
            : (msg.thumbnail ?? null),
        mentionedUserIds: Array.isArray(d.mentionedUserIds)
          ? (d.mentionedUserIds as number[])
          : (msg.mentionedUserIds ?? []),
        attachment:
          typeof d.attachment === 'string'
            ? d.attachment
            : (msg.attachment ?? null),
      })
      await this.broadcastToAbode(abodeId, {
        type: 'abode_chat_message_added',
        abodeId,
        senderId: actorUserId,
        userId: actorUserId,
        data: message,
      })
      return
    }

    if (msg.type === 'abode_chat_message_update') {
      const d = (msg.data ?? {}) as Record<string, unknown>
      const uuid =
        typeof d.uuid === 'string'
          ? d.uuid
          : (msg.uuid ?? msg.messageUuid ?? '')
      if (!uuid) return
      const owner = await getChatMessageOwner(this.env.DB, uuid)
      if (!owner || owner.userId !== actorUserId) return
      const abodeId = owner.abodeId
      if (!(await isAbodeMember(this.env.DB, abodeId, actorUserId))) {
        return
      }
      const patch = {
        content:
          d.content !== undefined
            ? (d.content as string | null)
            : msg.content,
        thumbnail:
          d.thumbnail !== undefined
            ? (d.thumbnail as string | null)
            : msg.thumbnail,
        attachment:
          d.attachment !== undefined
            ? (d.attachment as string | null)
            : msg.attachment,
      }
      const updated = await updateChatMessage(this.env.DB, uuid, patch)
      if (updated) {
        await this.broadcastToAbode(abodeId, {
          type: 'abode_chat_message_updated',
          abodeId,
          senderId: actorUserId,
          userId: actorUserId,
          uuid,
          data: {
            uuid,
            content: patch.content ?? null,
            blurhash: null,
            thumbnail: patch.thumbnail ?? null,
            attachment: patch.attachment ?? null,
            userId: actorUserId,
            abodeId,
          },
        })
      }
      return
    }

    if (msg.type === 'abode_chat_message_remove') {
      const uuid = msg.uuid ?? msg.messageUuid ?? ''
      if (!uuid) return
      const owner = await getChatMessageOwner(this.env.DB, uuid)
      if (!owner || owner.userId !== actorUserId) return
      const abodeId = owner.abodeId
      if (!(await isAbodeMember(this.env.DB, abodeId, actorUserId))) {
        return
      }
      await deleteChatMessage(this.env.DB, uuid)
      await this.broadcastToAbode(abodeId, {
        type: 'abode_chat_message_removed',
        abodeId,
        uuid,
      })
      return
    }

    if (msg.type === 'abode_widget_data_update') {
      const d = (msg.data ?? {}) as Record<string, unknown>
      const widgetId = Number(d.widgetId ?? msg.widgetId ?? 0)
      if (!widgetId) return
      const abodeId =
        Number(msg.abodeId ?? 0) ||
        (await getAbodeIdForWidget(this.env.DB, widgetId)) ||
        0
      if (!abodeId || !(await isAbodeMember(this.env.DB, abodeId, actorUserId))) {
        return
      }
      const item = await upsertWidgetDataItem(
        this.env.DB,
        widgetId,
        actorUserId,
        {
          uuid: typeof d.uuid === 'string' ? d.uuid : undefined,
          type: typeof d.type === 'string' ? d.type : 'content',
          data: typeof d.data === 'string' ? d.data : null,
        },
      )
      await this.broadcastToAbode(abodeId, {
        type: 'abode_widget_data_updated',
        abodeId,
        senderId: actorUserId,
        userId: actorUserId,
        widgetId,
        data: item,
      })
      return
    }

    if (msg.type === 'abode_user_nudge' || msg.type === 'knock') {
      const actor = await getUserById(this.env.DB, actorUserId)
      if (!actor) return
      const publicUser = {
        id: actor.id,
        name: actor.name,
        avatarUrl: actor.avatarUrl,
      }
      const sound = typeof msg.sound === 'string' && msg.sound ? msg.sound : 'default'
      const targetAbodeId = Number(msg.targetAbodeId ?? msg.abodeId ?? 0)
      const targetUserId = Number(msg.targetUserId ?? msg.userId ?? 0)

      if (targetAbodeId > 0) {
        if (!(await isAbodeMember(this.env.DB, targetAbodeId, actorUserId))) {
          return
        }
        const recipients =
          targetUserId > 0 && targetUserId !== actorUserId
            ? [targetUserId]
            : (await getAbodeMemberUserIds(this.env.DB, targetAbodeId)).filter(
                (id) => id !== actorUserId,
              )
        await this.broadcastToUsers(recipients, {
          type: 'knock',
          sound,
          user: publicUser,
          senderId: actorUserId,
          abodeId: targetAbodeId,
        })
      } else {
        const recipients = (await this.getCoMemberUserIds(actorUserId)).filter(
          (id) => id !== actorUserId,
        )
        await this.broadcastToUsers(recipients, {
          type: 'knock',
          sound,
          user: publicUser,
          senderId: actorUserId,
        })
      }
      return
    }

    if (
      msg.type === 'abode_chat_reaction_add' &&
      (msg.messageUuid || msg.uuid) &&
      msg.reaction
    ) {
      const messageUuid = (msg.messageUuid ?? msg.uuid)!
      const abodeId =
        Number(msg.abodeId ?? 0) ||
        (await getAbodeIdForChatMessage(this.env.DB, messageUuid)) ||
        0
      if (!abodeId || !(await isAbodeMember(this.env.DB, abodeId, actorUserId))) {
        return
      }
      await addChatReaction(
        this.env.DB,
        messageUuid,
        actorUserId,
        msg.reaction,
        msg.metadata ?? JSON.stringify({ timestamp: Date.now() }),
      )
      await this.broadcastToAbode(abodeId, {
        ...msg,
        abodeId,
        messageUuid,
        uuid: messageUuid,
        type: 'abode_chat_reaction_added',
        userId: actorUserId,
        senderId: actorUserId,
      })
      return
    }

    if (
      msg.type === 'abode_chat_reaction_remove' &&
      (msg.messageUuid || msg.uuid) &&
      msg.reaction
    ) {
      const messageUuid = (msg.messageUuid ?? msg.uuid)!
      const abodeId =
        Number(msg.abodeId ?? 0) ||
        (await getAbodeIdForChatMessage(this.env.DB, messageUuid)) ||
        0
      if (!abodeId || !(await isAbodeMember(this.env.DB, abodeId, actorUserId))) {
        return
      }
      await removeChatReaction(
        this.env.DB,
        messageUuid,
        actorUserId,
        msg.reaction,
      )
      await this.broadcastToAbode(abodeId, {
        ...msg,
        abodeId,
        messageUuid,
        uuid: messageUuid,
        type: 'abode_chat_reaction_removed',
        userId: actorUserId,
        senderId: actorUserId,
      })
      return
    }

    // Fan out presence, typing, nudge, and live updates scoped to abode members
    if (msg.type) {
      const targetAbodeId = Number(msg.abodeId ?? msg.targetAbodeId ?? 0)
      if (targetAbodeId > 0) {
        if (!(await isAbodeMember(this.env.DB, targetAbodeId, actorUserId))) {
          return
        }
        await this.broadcastToAbode(targetAbodeId, {
          ...msg,
          userId: actorUserId,
          senderId: actorUserId,
        })
      } else {
        const coMemberIds = await this.getCoMemberUserIds(actorUserId)
        await this.broadcastToUsers(coMemberIds, {
          ...msg,
          userId: actorUserId,
          senderId: actorUserId,
        })
      }
    }
  }

  private async handleSocketDisconnect(ws: WebSocket): Promise<void> {
    const tags = this.ctx.getTags(ws)
    const userTag = tags.find((t) => t.startsWith('user:'))
    const userId = userTag ? Number(userTag.slice(5)) : 0
    try {
      ws.close()
    } catch {
      // already closed
    }
    if (!Number.isFinite(userId) || userId <= 0) return
    const remaining = this.ctx
      .getWebSockets(`user:${userId}`)
      .filter((s) => s !== ws)
    if (remaining.length > 0) return
    try {
      const recipients = (await this.getCoMemberUserIds(userId)).filter(
        (id) => id !== userId,
      )
      if (recipients.length > 0) {
        await this.broadcastToUsers(recipients, {
          type: 'user_ping',
          senderId: userId,
          pingId: 0,
          isOnline: false,
          isInAbode: null,
          isOnScreen: null,
          appIsActive: false,
          averagePingTimes: null,
        })
      }
    } catch {
      // ignore disconnect broadcast errors
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.handleSocketDisconnect(ws)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleSocketDisconnect(ws)
  }
}
