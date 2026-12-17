import type { Widget, WidgetDataItem, WidgetLayoutItem } from '../types'
import { WIDGET_TEMPLATES } from '../widgetTemplates'
import { nowIso } from './schema'

function mapWidget(row: Record<string, unknown>): Widget {
  return {
    id: Number(row.id),
    templateId: String(row.template_id),
    abodeId: Number(row.abode_id),
    title: String(row.title),
    createdBy: Number(row.created_by),
    createdAt: String(row.created_at),
    canBeResized: Boolean(row.can_be_resized),
    canBeRenamed: Boolean(row.can_be_renamed),
    canBeThemed: Boolean(row.can_be_themed),
    singleActionPerUser:
      row.single_action_per_user === null
        ? null
        : Boolean(row.single_action_per_user),
    isUnique: Boolean(row.is_unique),
    spansBothColumns: Boolean(row.spans_both_columns),
    scores: [],
    stats: [],
    theme: row.theme === null ? null : Number(row.theme),
  }
}

function mapWidgetDataItem(row: Record<string, unknown>): WidgetDataItem {
  return {
    id: Number(row.id),
    uuid: String(row.uuid),
    type: String(row.type),
    widgetId: Number(row.widget_id),
    userId: Number(row.user_id),
    data: row.data === null ? null : String(row.data),
    updatedAt: String(row.updated_at),
    associatedContentUuid:
      row.associated_content_uuid === null
        ? null
        : String(row.associated_content_uuid),
  }
}

export async function getAbodeIdForWidget(
  db: D1Database,
  widgetId: number,
): Promise<number | null> {
  if (!Number.isFinite(widgetId) || widgetId <= 0) return null
  const row = await db
    .prepare('SELECT abode_id FROM widgets WHERE id = ?')
    .bind(widgetId)
    .first()
  return row ? Number(row.abode_id) : null
}

export async function getWidgetLayout(
  db: D1Database,
  abodeId: number,
): Promise<WidgetLayoutItem[]> {
  const rows = await db
    .prepare(
      `SELECT widget_id, offset, column_name FROM widget_layout
       WHERE abode_id = ? ORDER BY offset ASC`,
    )
    .bind(abodeId)
    .all()
  return rows.results.map((r) => ({
    widgetId: Number(r.widget_id),
    offset: Number(r.offset),
    column: String(r.column_name),
  }))
}

export async function setWidgetLayout(
  db: D1Database,
  abodeId: number,
  layout: WidgetLayoutItem[],
): Promise<WidgetLayoutItem[]> {
  await db
    .prepare('DELETE FROM widget_layout WHERE abode_id = ?')
    .bind(abodeId)
    .run()
  if (layout.length > 0) {
    await db.batch(
      layout.map((item) =>
        db
          .prepare(
            `INSERT INTO widget_layout (abode_id, widget_id, offset, column_name)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(abodeId, item.widgetId, item.offset, item.column),
      ),
    )
  }
  return getWidgetLayout(db, abodeId)
}

export async function getWidgetDataItems(
  db: D1Database,
  widgetId: number,
): Promise<WidgetDataItem[]> {
  const rows = await db
    .prepare(
      'SELECT * FROM widget_data WHERE widget_id = ? ORDER BY sort_key ASC, id ASC',
    )
    .bind(widgetId)
    .all()
  return rows.results.map(mapWidgetDataItem)
}

export async function fetchAllWidgetsForAbode(
  db: D1Database,
  abodeId: number,
): Promise<{
  widgets: Array<
    Widget & {
      data: {
        hasMore: boolean
        currentCursor: string | null
        nextCursor: string | null
        limit: number
        items: WidgetDataItem[]
        actionItems: WidgetDataItem[]
      }
    }
  >
  layout: WidgetLayoutItem[]
}> {
  const rows = await db
    .prepare('SELECT * FROM widgets WHERE abode_id = ? ORDER BY id ASC')
    .bind(abodeId)
    .all()

  const widgets = []
  for (const r of rows.results) {
    const w = mapWidget(r)
    const allItems = await getWidgetDataItems(db, w.id)
    widgets.push({
      ...w,
      data: {
        hasMore: false,
        currentCursor: null,
        nextCursor: null,
        limit: 50,
        items: allItems.filter((i) => i.type !== 'action'),
        actionItems: allItems.filter((i) => i.type === 'action'),
      },
    })
  }
  const layout = await getWidgetLayout(db, abodeId)
  return { widgets, layout }
}

export async function addWidgetToAbode(
  db: D1Database,
  abodeId: number,
  userId: number,
  body: {
    templateId: string
    title?: string | null
    theme?: number | null
    initialContentData?: string[] | null
  },
): Promise<{ widget: Widget; data: WidgetDataItem[] }> {
  const tpl = WIDGET_TEMPLATES.find((t) => t.id === body.templateId)
  const title = body.title || tpl?.name || body.templateId
  const now = nowIso()

  const res = await db
    .prepare(
      `INSERT INTO widgets
       (template_id, abode_id, title, created_by, created_at, can_be_resized, can_be_renamed, can_be_themed, single_action_per_user, is_unique, spans_both_columns, theme)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      body.templateId,
      abodeId,
      title,
      userId,
      now,
      tpl?.canBeResized === false ? 0 : 1,
      tpl?.canBeRenamed === false ? 0 : 1,
      tpl?.canBeThemed === false ? 0 : 1,
      tpl?.singleActionPerUser ? 1 : 0,
      tpl?.isUnique ? 1 : 0,
      tpl?.spansBothColumnsDefault ? 1 : 0,
      body.theme ?? 0,
    )
    .run()

  const widgetId = Number(res.meta.last_row_id)
  const existingLayout = await getWidgetLayout(db, abodeId)

  await db.batch([
    db
      .prepare(
        `INSERT INTO widget_layout (abode_id, widget_id, offset, column_name)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(abodeId, widgetId, existingLayout.length, 'left'),
    db
      .prepare(
        'UPDATE abodes SET widget_count = (SELECT COUNT(*) FROM widgets WHERE abode_id = ?) WHERE id = ?',
      )
      .bind(abodeId, abodeId),
  ])

  if (body.initialContentData && body.initialContentData.length > 0) {
    for (let idx = 0; idx < body.initialContentData.length; idx++) {
      await upsertWidgetDataItem(db, widgetId, userId, {
        uuid: crypto.randomUUID(),
        type: 'content',
        data: body.initialContentData[idx],
        sortKey: idx,
      })
    }
  }

  const row = await db
    .prepare('SELECT * FROM widgets WHERE id = ?')
    .bind(widgetId)
    .first()
  if (!row) throw new Error('Failed to load created widget')
  const data = await getWidgetDataItems(db, widgetId)
  return { widget: mapWidget(row), data }
}

export async function updateWidget(
  db: D1Database,
  widgetId: number,
  patch: {
    title?: string | null
    theme?: number | null
    spansBothColumns?: boolean | null
    layout?: WidgetLayoutItem[] | null
  },
): Promise<{ widget: Widget; layout: WidgetLayoutItem[] | null } | null> {
  const existing = await db
    .prepare('SELECT * FROM widgets WHERE id = ?')
    .bind(widgetId)
    .first()
  if (!existing) return null

  const abodeId = Number(existing.abode_id)
  const nextTitle = patch.title ?? String(existing.title)
  const nextTheme =
    patch.theme !== undefined
      ? patch.theme
      : existing.theme === null
        ? null
        : Number(existing.theme)
  const nextSpans =
    patch.spansBothColumns !== undefined && patch.spansBothColumns !== null
      ? patch.spansBothColumns
      : Boolean(existing.spans_both_columns)

  await db
    .prepare(
      'UPDATE widgets SET title = ?, theme = ?, spans_both_columns = ? WHERE id = ?',
    )
    .bind(nextTitle, nextTheme, nextSpans ? 1 : 0, widgetId)
    .run()

  const layout = patch.layout
    ? await setWidgetLayout(db, abodeId, patch.layout)
    : null

  const updated = await db
    .prepare('SELECT * FROM widgets WHERE id = ?')
    .bind(widgetId)
    .first()
  if (!updated) return null
  return { widget: mapWidget(updated), layout }
}

export async function removeWidget(
  db: D1Database,
  widgetId: number,
): Promise<number | null> {
  const existing = await db
    .prepare('SELECT abode_id FROM widgets WHERE id = ?')
    .bind(widgetId)
    .first()
  if (!existing) return null
  const abodeId = Number(existing.abode_id)

  await db.batch([
    db.prepare('DELETE FROM widget_data WHERE widget_id = ?').bind(widgetId),
    db.prepare('DELETE FROM widget_layout WHERE widget_id = ?').bind(widgetId),
    db.prepare('DELETE FROM widgets WHERE id = ?').bind(widgetId),
    db
      .prepare(
        'UPDATE abodes SET widget_count = (SELECT COUNT(*) FROM widgets WHERE abode_id = ?) WHERE id = ?',
      )
      .bind(abodeId, abodeId),
  ])
  return abodeId
}

export async function resetWidget(
  db: D1Database,
  widgetId: number,
): Promise<{ widget: Widget; data: WidgetDataItem[] } | null> {
  const existing = await db
    .prepare('SELECT * FROM widgets WHERE id = ?')
    .bind(widgetId)
    .first()
  if (!existing) return null
  await db
    .prepare('DELETE FROM widget_data WHERE widget_id = ?')
    .bind(widgetId)
    .run()
  return { widget: mapWidget(existing), data: [] }
}

export async function upsertWidgetDataItem(
  db: D1Database,
  widgetId: number,
  userId: number,
  body: {
    uuid?: string
    type?: string | null
    data?: string | null
    sortKey?: number | null
    associatedContentUuid?: string | null
  },
): Promise<WidgetDataItem> {
  const uuid = body.uuid || crypto.randomUUID()
  const now = nowIso()

  await db
    .prepare(
      `INSERT INTO widget_data (uuid, type, widget_id, user_id, data, sort_key, updated_at, associated_content_uuid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET
         type = COALESCE(excluded.type, widget_data.type),
         data = COALESCE(excluded.data, widget_data.data),
         sort_key = COALESCE(excluded.sort_key, widget_data.sort_key),
         updated_at = excluded.updated_at,
         associated_content_uuid = COALESCE(excluded.associated_content_uuid, widget_data.associated_content_uuid)`,
    )
    .bind(
      uuid,
      body.type ?? 'content',
      widgetId,
      userId,
      body.data ?? null,
      body.sortKey ?? 0,
      now,
      body.associatedContentUuid ?? null,
    )
    .run()

  const row = await db
    .prepare('SELECT * FROM widget_data WHERE uuid = ?')
    .bind(uuid)
    .first()
  if (!row) throw new Error('Failed to load upserted widget data item')
  return mapWidgetDataItem(row)
}

export async function removeWidgetDataItem(
  db: D1Database,
  uuid: string,
): Promise<void> {
  await db.prepare('DELETE FROM widget_data WHERE uuid = ?').bind(uuid).run()
}
