import { Hono, type Context } from 'hono'
import {
  addWidgetToAbode,
  fetchAllWidgetsForAbode,
  getWidgetLayout,
  removeWidget,
  removeWidgetDataItem,
  resetWidget,
  setWidgetLayout,
  updateWidget,
  upsertWidgetDataItem,
} from '../db'
import {
  type AppEnv,
  broadcastWS,
  errorResponse,
  makeMediaUrls,
  notFoundResponse,
  parseJson,
  requireAbodeMember,
  requireWidgetMember,
} from '../lib/http'
import type { Widget, WidgetDataItem, WidgetLayoutItem } from '../types'
import { getTemplatesBySupportedIds } from '../widgetTemplates'

export const widgetRoutes = new Hono<AppEnv>()

widgetRoutes.get('/widgets/templates', (c) => {
  const supportedIds = c.req.queries('supportedIds')
  return c.json({ templates: getTemplatesBySupportedIds(supportedIds) })
})

widgetRoutes.get('/widgets/showcase', (c) => {
  const supportedIds = c.req.queries('supportedIds')
  return c.json({ templates: getTemplatesBySupportedIds(supportedIds) })
})

widgetRoutes.get('/abodes/:abodeId/widgets', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const result = await fetchAllWidgetsForAbode(c.env.DB, abodeId)
  return c.json(result)
})

widgetRoutes.post('/abodes/:abodeId/widgets', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{
    templateId: string
    title: string | null
    theme: number | null
    initialContentData: string[] | null
  }>(c)

  if (!body.templateId) {
    return errorResponse(
      c,
      400,
      'Bad Request',
      'templateId is required',
      'MISSING_TEMPLATE_ID',
    )
  }

  const created = await addWidgetToAbode(c.env.DB, abodeId, auth.user.id, {
    templateId: body.templateId,
    title: body.title,
    theme: body.theme,
    initialContentData: body.initialContentData,
  })
  await broadcastWS(c, abodeId, {
    type: 'abode_widget_added',
    abodeId,
    widget: created.widget,
    data: created.data,
    senderId: auth.user.id,
    userId: auth.user.id,
  })
  return c.json(created)
})

widgetRoutes.post('/abodes/:abodeId/widgets/bulk', async (c) => {
  const abodeId = Number(c.req.param('abodeId'))
  const auth = await requireAbodeMember(c, abodeId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{ templateIds: string[] }>(c)
  const ids = body.templateIds ?? []

  const widgets: Widget[] = []
  const data: WidgetDataItem[] = []
  for (const templateId of ids) {
    const res = await addWidgetToAbode(c.env.DB, abodeId, auth.user.id, {
      templateId,
    })
    widgets.push(res.widget)
    data.push(...res.data)
    await broadcastWS(c, abodeId, {
      type: 'abode_widget_added',
      abodeId,
      widget: res.widget,
      data: res.data,
      senderId: auth.user.id,
      userId: auth.user.id,
    })
  }
  const layout = await getWidgetLayout(c.env.DB, abodeId)
  await broadcastWS(c, abodeId, {
    type: 'abode_widget_layout_updated',
    abodeId,
    layout,
    senderId: auth.user.id,
    userId: auth.user.id,
  })
  return c.json({ widgets, data, layout })
})

widgetRoutes.on(
  ['POST', 'PATCH', 'PUT'],
  '/abodes/:abodeId/widget-layout',
  async (c) => {
    const abodeId = Number(c.req.param('abodeId'))
    const auth = await requireAbodeMember(c, abodeId)
    if ('response' in auth) return auth.response
    const body = await parseJson<{ layout: WidgetLayoutItem[] }>(c)
    const layout = await setWidgetLayout(c.env.DB, abodeId, body.layout ?? [])
    await broadcastWS(c, abodeId, {
      type: 'abode_widget_layout_updated',
      abodeId,
      layout,
      senderId: auth.user.id,
      userId: auth.user.id,
    })
    return c.json({ layout })
  },
)

const handleUpdateWidget = async (c: Context<AppEnv>) => {
  const widgetId = Number(c.req.param('widgetId'))
  const auth = await requireWidgetMember(c, widgetId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{
    title: string | null
    theme: number | null
    spansBothColumns: boolean | null
    layout: WidgetLayoutItem[] | null
  }>(c)
  const updated = await updateWidget(c.env.DB, widgetId, body)
  if (!updated) {
    return notFoundResponse(
      c,
      `Widget ${widgetId} not found`,
      'WIDGET_NOT_FOUND',
    )
  }
  await broadcastWS(c, auth.abodeId, {
    type: 'abode_widget_updated',
    abodeId: auth.abodeId,
    widget: updated.widget,
    senderId: auth.user.id,
    userId: auth.user.id,
    layout: updated.layout,
  })
  return c.json(updated)
}

const handleDeleteWidget = async (c: Context<AppEnv>) => {
  const widgetId = Number(c.req.param('widgetId'))
  const auth = await requireWidgetMember(c, widgetId)
  if ('response' in auth) return auth.response
  await removeWidget(c.env.DB, widgetId)
  await broadcastWS(c, auth.abodeId, {
    type: 'abode_widget_removed',
    abodeId: auth.abodeId,
    widgetId,
    senderId: auth.user.id,
    userId: auth.user.id,
    reason: null,
  })
  return c.json({ widgetId })
}

const handleResetWidget = async (c: Context<AppEnv>) => {
  const widgetId = Number(c.req.param('widgetId'))
  const auth = await requireWidgetMember(c, widgetId)
  if ('response' in auth) return auth.response
  const res = await resetWidget(c.env.DB, widgetId)
  if (!res) {
    return notFoundResponse(
      c,
      `Widget ${widgetId} not found`,
      'WIDGET_NOT_FOUND',
    )
  }
  await broadcastWS(c, auth.abodeId, {
    type: 'abode_widget_reset',
    abodeId: auth.abodeId,
    widget: res.widget,
    senderId: auth.user.id,
    userId: auth.user.id,
    data: res.data,
  })
  return c.json(res)
}

const handleUpsertWidgetData = async (c: Context<AppEnv>) => {
  const widgetId = Number(c.req.param('widgetId'))
  const auth = await requireWidgetMember(c, widgetId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{
    uuid: string
    type: string | null
    data: string | null
    sortKey: number | null
    associatedContentUuid: string | null
  }>(c)
  const item = await upsertWidgetDataItem(
    c.env.DB,
    widgetId,
    auth.user.id,
    body,
  )
  await broadcastWS(c, auth.abodeId, {
    type: 'abode_widget_data_updated',
    abodeId: auth.abodeId,
    senderId: auth.user.id,
    userId: auth.user.id,
    widgetId,
    data: item,
  })
  return c.json({ item })
}

const handleUpsertBulkWidgetData = async (c: Context<AppEnv>) => {
  const widgetId = Number(c.req.param('widgetId'))
  const auth = await requireWidgetMember(c, widgetId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{
    items: Array<{
      uuid: string
      type?: string | null
      data?: string | null
      sortKey?: number | null
      associatedContentUuid?: string | null
    }>
  }>(c)
  const items: WidgetDataItem[] = []
  for (const entry of body.items ?? []) {
    items.push(
      await upsertWidgetDataItem(c.env.DB, widgetId, auth.user.id, entry),
    )
  }
  await broadcastWS(c, auth.abodeId, {
    type: 'abode_widget_data_updated_multiple',
    abodeId: auth.abodeId,
    senderId: auth.user.id,
    userId: auth.user.id,
    data: items,
  })
  return c.json({ items })
}

const handleWidgetBulkUpload = async (c: Context<AppEnv>) => {
  const widgetId = Number(c.req.param('widgetId') ?? '0')
  const auth = await requireWidgetMember(c, widgetId)
  if ('response' in auth) return auth.response
  const body = await parseJson<{
    items: Array<{ mime: string; uuid: string }>
  }>(c)
  const items = await Promise.all(
    (body.items ?? []).map(async (entry) => {
      const ext = entry.mime?.split('/')[1]?.split(';')[0] || 'bin'
      const key = `widgets/${widgetId}/${entry.uuid}.${ext}`
      return { uuid: entry.uuid, ...(await makeMediaUrls(c, key)) }
    }),
  )
  return c.json({ items })
}

const handleDeleteWidgetData = async (c: Context<AppEnv>) => {
  const widgetId = Number(c.req.param('widgetId'))
  const auth = await requireWidgetMember(c, widgetId)
  if ('response' in auth) return auth.response
  const uuid = c.req.param('uuid') ?? ''
  await removeWidgetDataItem(c.env.DB, uuid)
  await broadcastWS(c, auth.abodeId, {
    type: 'abode_widget_data_removed',
    abodeId: auth.abodeId,
    uuid,
    senderId: auth.user.id,
    userId: auth.user.id,
  })
  return c.json({ uuid })
}

for (const prefix of [
  '/widgets/:widgetId',
  '/abodes/:abodeId/widgets/:widgetId',
]) {
  widgetRoutes.on(['PATCH', 'PUT'], prefix, handleUpdateWidget)
  widgetRoutes.delete(prefix, handleDeleteWidget)
  widgetRoutes.post(`${prefix}/reset`, handleResetWidget)
  widgetRoutes.on(['POST', 'PUT'], `${prefix}/data`, handleUpsertWidgetData)
  widgetRoutes.on(
    ['POST', 'PUT'],
    `${prefix}/bulk-data`,
    handleUpsertBulkWidgetData,
  )
  widgetRoutes.post(`${prefix}/bulk-upload`, handleWidgetBulkUpload)
  widgetRoutes.delete(`${prefix}/data/:uuid`, handleDeleteWidgetData)
}
