import { bindings, defineConfig, exports } from 'cf/config'
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' }

const env =
  (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env ?? {}

const customDomain = env.CUSTOM_DOMAIN?.trim()
const d1Id = env.D1_DATABASE_ID?.trim()
const r2Name = env.R2_BUCKET_NAME?.trim()

export default defineConfig({
  worker: {
    name: env.WORKER_NAME?.trim() || 'abode-api',
    compatibilityDate: '2026-12-10',
    entrypoint,
    ...(customDomain ? { domains: [customDomain] } : {}),
    exports: {
      AbodeHub: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      DB: bindings.d1(d1Id ? { id: d1Id } : undefined),
      MEDIA: bindings.r2(r2Name ? { name: r2Name } : undefined),
      ABODE_HUB: bindings.durableObject({
        worker: env.WORKER_NAME?.trim() || 'abode-api',
        exportName: 'AbodeHub',
      }),
      DEBUG_AUTH: bindings.text(env.DEBUG_AUTH ?? 'false'),
      MEDIA_SIGNING_SECRET: bindings.secret(),
    },
  },
})
