export function extractR2Key(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  if (value.startsWith('http://') || value.startsWith('https://')) {
    try {
      const url = new URL(value)
      if (!url.pathname.startsWith('/media/')) return null
      return decodeURIComponent(url.pathname.slice('/media/'.length))
    } catch {
      return null
    }
  }
  return value.startsWith('abodes/') ||
    value.startsWith('files/') ||
    value.startsWith('widgets/') ||
    value.startsWith('avatars/')
    ? value
    : null
}

export async function deleteR2ByPrefix(
  bucket: R2Bucket,
  prefix: string,
): Promise<void> {
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix, cursor })
    if (page.objects.length > 0) {
      await bucket.delete(page.objects.map((o) => o.key))
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
}

export async function reapAbodeMedia(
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
