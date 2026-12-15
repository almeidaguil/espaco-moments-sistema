import { base64url, createRemoteJWKSet, jwtVerify, SignJWT } from 'jose'

export type AuthEnvironment = {
  ENVIRONMENT?: 'prod' | 'teste'
  AUTH_ORIGIN?: string
  AUTH_SESSION_SECRET?: string
  AUTH_ALLOWED_EMAILS?: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
}

type AuthConfig = {
  origin: string
  signingKey: Uint8Array
  allowedEmails: Set<string>
  clientId: string
  clientSecret: string
}

const SESSION_COOKIE = '__Host-moments-session'
const OAUTH_COOKIE = '__Host-moments-oauth'
const SESSION_SECONDS = 8 * 60 * 60
const OAUTH_SECONDS = 10 * 60
const ISSUER = 'espaco-moments'
const CALLBACK_PATH = '/api/auth/google/callback'
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

const responseHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }

function getConfig(env: AuthEnvironment): AuthConfig | undefined {
  const { AUTH_ORIGIN, AUTH_SESSION_SECRET, AUTH_ALLOWED_EMAILS, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = env
  if (!AUTH_ORIGIN || !AUTH_SESSION_SECRET || !AUTH_ALLOWED_EMAILS || !GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) return

  try {
    const origin = new URL(AUTH_ORIGIN)
    const allowedEmails = new Set(AUTH_ALLOWED_EMAILS.toLowerCase().split(/[\s,]+/).filter(Boolean))
    const signingKey = base64url.decode(AUTH_SESSION_SECRET.trim())
    if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/' || signingKey.length < 32 || !allowedEmails.size) return

    return { origin: origin.origin, signingKey, allowedEmails, clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET }
  } catch {
    return
  }
}

function cookie(name: string, value: string, maxAge: number) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`
}

function readCookie(request: Request, name: string) {
  return request.headers.get('Cookie')?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))?.slice(name.length + 1)
}

function redirect(location: string, ...cookies: string[]) {
  const headers = new Headers({ ...responseHeaders, Location: location })
  for (const value of cookies) headers.append('Set-Cookie', value)
  return new Response(null, { status: 303, headers })
}

function signToken(claims: Record<string, string>, config: AuthConfig, audience: string, lifetime: number) {
  return new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).setIssuer(ISSUER)
    .setAudience(audience).setIssuedAt().setExpirationTime(`${lifetime}s`).sign(config.signingKey)
}

async function readToken(request: Request, name: string, config: AuthConfig, audience: string) {
  const token = readCookie(request, name)
  if (!token) return

  try {
    return (await jwtVerify(token, config.signingKey, {
      algorithms: ['HS256'],
      audience,
      issuer: ISSUER,
      requiredClaims: ['exp', 'iat'],
    })).payload
  } catch {
    return
  }
}

function randomToken() {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(32)))
}

async function startGoogleLogin(config: AuthConfig) {
  const state = randomToken()
  const nonce = randomToken()
  const verifier = randomToken()
  const challenge = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const requestToken = await signToken({ state, nonce, verifier }, config, 'google-login', OAUTH_SECONDS)
  const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  authorize.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.origin + CALLBACK_PATH,
    response_type: 'code',
    scope: 'openid email',
    state,
    nonce,
    code_challenge: base64url.encode(new Uint8Array(challenge)),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()

  return redirect(authorize.href, cookie(OAUTH_COOKIE, requestToken, OAUTH_SECONDS))
}

async function finishGoogleLogin(request: Request, url: URL, config: AuthConfig) {
  const clearLogin = cookie(OAUTH_COOKIE, '', 0)
  const rejectLogin = (reason: 'sessao' | 'google' | 'troca' | 'identidade' | 'conta' | 'servico') =>
    redirect('/?login=erro&motivo=' + reason, clearLogin)
  const attempt = await readToken(request, OAUTH_COOKIE, config, 'google-login')
  if (!attempt || typeof attempt.state !== 'string' ||
      typeof attempt.verifier !== 'string' || typeof attempt.nonce !== 'string' ||
      url.searchParams.get('state') !== attempt.state) return rejectLogin('sessao')
  const code = url.searchParams.get('code')
  if (!code || url.searchParams.has('error')) return rejectLogin('google')

  let idToken: string
  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code_verifier: attempt.verifier,
        redirect_uri: config.origin + CALLBACK_PATH,
        grant_type: 'authorization_code',
      }),
    })
    if (!tokenResponse.ok) return rejectLogin('troca')

    const tokens: { id_token?: unknown } = await tokenResponse.json()
    if (typeof tokens.id_token !== 'string') return rejectLogin('identidade')
    idToken = tokens.id_token
  } catch {
    return rejectLogin('servico')
  }

  try {
    const { payload } = await jwtVerify(idToken, googleKeys, {
      algorithms: ['RS256'],
      issuer: GOOGLE_ISSUERS,
      audience: config.clientId,
      requiredClaims: ['email', 'email_verified', 'exp', 'iat', 'nonce', 'sub'],
      maxTokenAge: OAUTH_SECONDS,
    })
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : ''
    const isGoogleHosted = email.endsWith('@gmail.com') || (typeof payload.hd === 'string' && payload.hd.length > 0)
    const hasAuthorizedParty = payload.azp !== undefined || (Array.isArray(payload.aud) && payload.aud.length > 1)
    if (payload.nonce !== attempt.nonce || payload.email_verified !== true || !payload.sub ||
        (hasAuthorizedParty && payload.azp !== config.clientId) || !isGoogleHosted) return rejectLogin('identidade')
    if (!config.allowedEmails.has(email)) return rejectLogin('conta')

    const session = await signToken({ sub: payload.sub, email }, config, 'session', SESSION_SECONDS)
    return redirect('/', clearLogin, cookie(SESSION_COOKIE, session, SESSION_SECONDS))
  } catch {
    return rejectLogin('identidade')
  }
}

export async function handleAuthRequest(request: Request, url: URL, env: AuthEnvironment) {
  if (!url.pathname.startsWith('/api/auth/')) return

  const config = getConfig(env)
  const enabled = !!config && url.origin === config.origin
  const method = url.pathname === '/api/auth/logout' ? 'POST' : 'GET'
  if (request.method !== method) return new Response(null, { status: 405, headers: { ...responseHeaders, Allow: method } })

  if (url.pathname === '/api/auth/session') {
    const user = enabled ? await readSession(request, config) : undefined
    return Response.json({ enabled, email: user?.email ?? null, environment: env.ENVIRONMENT ?? 'teste' }, { headers: responseHeaders })
  }
  if (!enabled) return Response.json({ error: 'Login indisponível.' }, { status: 503, headers: responseHeaders })

  switch (url.pathname) {
    case '/api/auth/google':
      return startGoogleLogin(config)
    case CALLBACK_PATH:
      return finishGoogleLogin(request, url, config)
    case '/api/auth/logout':
      if (request.headers.get('Origin') !== config.origin) return new Response(null, { status: 403, headers: responseHeaders })
      return redirect('/', cookie(SESSION_COOKIE, '', 0), cookie(OAUTH_COOKIE, '', 0))
    default:
      return new Response(null, { status: 404, headers: responseHeaders })
  }
}

async function readSession(request: Request, config: AuthConfig) {
  const session = await readToken(request, SESSION_COOKIE, config, 'session')
  if (!session?.sub || typeof session.email !== 'string' || !config.allowedEmails.has(session.email)) return
  return { id: session.sub, email: session.email }
}

export async function authenticatedUser(request: Request, url: URL, env: AuthEnvironment) {
  const config = getConfig(env)
  if (!config || config.origin !== url.origin) return
  return readSession(request, config)
}
