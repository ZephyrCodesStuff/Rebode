import { Hono } from 'hono'
import { logger } from 'hono/logger'
import { AbodeHub } from './hub'
import {
  type AppEnv,
  authenticateUser,
  getHub,
  notFoundResponse,
  unauthorizedResponse,
} from './lib/http'
import { abodeRoutes } from './routes/abodes'
import { authRoutes } from './routes/auth'
import { chatRoutes } from './routes/chat'
import { mediaRoutes } from './routes/media'
import { userRoutes } from './routes/user'
import { widgetRoutes } from './routes/widgets'

export { AbodeHub }

const app = new Hono<AppEnv>()

app.use('*', logger())

app.get('/', async (c) => {
  if (c.req.header('upgrade')?.toLowerCase() === 'websocket') {
    const user = await authenticateUser(c)
    if (!user) return unauthorizedResponse(c)
    const wsUrl = new URL(c.req.url)
    wsUrl.searchParams.set('userId', String(user.id))
    return getHub(c).fetch(new Request(wsUrl.toString(), c.req.raw))
  }
  return c.json({ ok: true, service: 'rebode', storage: 'd1+r2+do' })
})

app.route('/', authRoutes)
app.route('/', userRoutes)
app.route('/', mediaRoutes)
app.route('/', abodeRoutes)
app.route('/', chatRoutes)
app.route('/', widgetRoutes)

app.notFound((c) =>
  notFoundResponse(
    c,
    `No route for ${c.req.method} ${c.req.path}`,
    'ROUTE_NOT_FOUND',
  ),
)

export default app
