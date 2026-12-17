const encoder = new TextEncoder()

function getSigningSecret(env: Env): string {
  const secret = (env as { MEDIA_SIGNING_SECRET?: string }).MEDIA_SIGNING_SECRET
  if (secret && secret.length > 0) return secret
  const isViteDev =
    (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true
  if (isViteDev) return 'abode-local-dev-media-signing-secret'
  throw new Error('MEDIA_SIGNING_SECRET is not configured')
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

export async function signUploadUrl(
  env: Env,
  origin: string,
  key: string,
  ttlMs = 15 * 60 * 1000,
): Promise<string> {
  const exp = Date.now() + ttlMs
  const sig = await hmacHex(getSigningSecret(env), `PUT:${key}:${exp}`)
  return `${origin}/media-upload/${encodeURIComponent(key)}?exp=${exp}&sig=${sig}`
}

export async function verifyUploadSignature(
  env: Env,
  key: string,
  expParam: string | undefined,
  sigParam: string | undefined,
): Promise<boolean> {
  if (!expParam || !sigParam) return false
  const exp = Number(expParam)
  if (!Number.isFinite(exp) || exp <= Date.now()) return false
  const expected = await hmacHex(getSigningSecret(env), `PUT:${key}:${exp}`)
  return timingSafeEqual(expected, sigParam)
}

export async function signDownloadUrl(
  env: Env,
  origin: string,
  key: string,
): Promise<string> {
  const sig = await hmacHex(getSigningSecret(env), `GET:${key}`)
  return `${origin}/media/${encodeURIComponent(key)}?sig=${sig}`
}

export async function verifyDownloadSignature(
  env: Env,
  key: string,
  sigParam: string | undefined,
): Promise<boolean> {
  if (!sigParam) return false
  const expected = await hmacHex(getSigningSecret(env), `GET:${key}`)
  return timingSafeEqual(expected, sigParam)
}
