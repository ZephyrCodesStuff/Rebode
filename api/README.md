# Rebode API

Cleanroom Cloudflare Workers + Hono backend for the discontinued **Abode** iOS app, backed by D1 (SQLite), R2 (HMAC-signed media URLs), and Hibernatable Durable Objects (`AbodeHub`).

## Prerequisites

- [Bun](https://bun.sh/) (or Node.js 22.18+)
- A Cloudflare account

## Local Development

```bash
cd api
bun install
cp .dev.vars.example .dev.vars
```

Edit `.dev.vars` if needed (`DEBUG_AUTH=true` enables local login using the first 6 digits of your phone number, i.e. `+1 (555) 123-4567` would become `155512` since the prefix is included), then apply the D1 schema locally and start `cf dev`:

```bash
bunx cf d1 migrations apply local --local
bun run dev
```

*(If `cf d1 migrations apply` asks for a database ID after provisioning, pass your `D1_DATABASE_ID`.)*

## Deploying to Cloudflare

```bash
cd api
bun install
bunx cf auth login

# Optional: auto-configure a Cloudflare Custom Domain on deploy
CUSTOM_DOMAIN=abode.yourdomain.com bunx cf deploy
```

`cf deploy` automatically provisions your D1 database, R2 bucket, and `AbodeHub` Durable Object, then prints the provisioned `DB` database ID.

Next, apply the D1 migrations and set the media signing secret:

```bash
bunx cf d1 migrations apply <D1_DATABASE_ID>
bunx wrangler secret put MEDIA_SIGNING_SECRET --name abode-api
```

### Environment Variables (`cloudflare.config.ts`)

| Variable | Purpose | Default |
| --- | --- | --- |
| `CUSTOM_DOMAIN` | Optional custom domain to bind on deploy | *(unset — uses `*.workers.dev`)* |
| `WORKER_NAME` | Cloudflare Worker name | `abode-api` |
| `D1_DATABASE_ID` | Existing D1 database ID (optional; auto-provisioned if unset) | *(auto)* |
| `R2_BUCKET_NAME` | Existing R2 bucket name (optional; auto-provisioned if unset) | *(auto)* |
| `DEBUG_AUTH` | Set to `"true"` to allow first-6-digit phone verification (dev/friend testing only) | `"false"` |
| `MEDIA_SIGNING_SECRET` | Secret for HMAC-SHA256 signed R2 upload/download URLs (`wrangler secret put`) | *(required in prod)* |

### Typechecking & Building

```bash
bun run typecheck   # regenerates .cloudflare/types/index.d.ts and runs tsc
bun run build
```
