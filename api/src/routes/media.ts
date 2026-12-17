import { Hono, type Context } from 'hono'
import {
  type AppEnv,
  authenticateUser,
  forbiddenResponse,
  makeMediaUrls,
  parseJson,
  requireAbodeMember,
  unauthorizedResponse,
} from '../lib/http'
import {
  signDownloadUrl,
  verifyDownloadSignature,
  verifyUploadSignature,
} from '../lib/signing'

export const mediaRoutes = new Hono<AppEnv>()

const handleMediaUpload = async (c: Context<AppEnv>) => {
  const rawKey = c.req.param('key') ?? ''
  const key = decodeURIComponent(rawKey)
  if (!key) return c.text('Missing key', 400)
  const valid = await verifyUploadSignature(
    c.env,
    key,
    c.req.query('exp'),
    c.req.query('sig'),
  )
  if (!valid) {
    return forbiddenResponse(
      c,
      'Invalid or expired upload signature',
      'INVALID_UPLOAD_SIGNATURE',
    )
  }
  const contentType =
    c.req.header('Content-Type') || 'application/octet-stream'
  const buf = await c.req.arrayBuffer()
  await c.env.MEDIA.put(key, buf, {
    httpMetadata: { contentType },
  })
  return c.body(null, 200)
}

mediaRoutes.put('/media-upload/:key{.+}', handleMediaUpload)
mediaRoutes.put('/mock-upload/:key{.+}', handleMediaUpload)

mediaRoutes.get('/media/:key{.+}', async (c) => {
  const rawKey = c.req.param('key') ?? ''
  const key = decodeURIComponent(rawKey)
  const valid = await verifyDownloadSignature(c.env, key, c.req.query('sig'))
  if (!valid) {
    return forbiddenResponse(
      c,
      'Invalid media signature',
      'INVALID_MEDIA_SIGNATURE',
    )
  }
  const obj = await c.env.MEDIA.get(key)
  if (!obj) return c.text('Not Found', 404)

  const headers = new Headers()
  obj.writeHttpMetadata(headers)
  headers.set('etag', obj.httpEtag)
  headers.set('cache-control', 'public, max-age=31536000, immutable')
  return new Response(obj.body, { headers })
})

const handleFileUploadUrl = async (c: Context<AppEnv>) => {
  const abodeIdParam = c.req.param('abodeId')
  if (abodeIdParam !== undefined) {
    const auth = await requireAbodeMember(c, Number(abodeIdParam))
    if ('response' in auth) return auth.response
  } else {
    const user = await authenticateUser(c)
    if (!user) return unauthorizedResponse(c)
  }
  const body = await parseJson<{ mime: string }>(c)
  const ext = body.mime?.split('/')[1]?.split(';')[0] || 'bin'
  const key =
    abodeIdParam !== undefined
      ? `abodes/${abodeIdParam}/files/${Date.now()}-${crypto.randomUUID()}.${ext}`
      : `files/${Date.now()}-${crypto.randomUUID()}.${ext}`
  return c.json(await makeMediaUrls(c, key))
}

mediaRoutes.post('/file', handleFileUploadUrl)
mediaRoutes.post('/abodes/:abodeId/upload', handleFileUploadUrl)

mediaRoutes.get('/file', async (c) => {
  const user = await authenticateUser(c)
  if (!user) return unauthorizedResponse(c)
  const path = c.req.query('path') ?? ''
  const origin = new URL(c.req.url).origin
  const url = path.startsWith('http')
    ? path
    : await signDownloadUrl(c.env, origin, path)
  return c.json({ url })
})
