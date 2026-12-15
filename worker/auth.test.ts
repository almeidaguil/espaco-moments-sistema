import assert from 'node:assert/strict'
import test from 'node:test'
import { base64url, exportJWK, generateKeyPair, SignJWT } from 'jose'

import { handleAuthRequest, type AuthEnvironment } from './auth.ts'

const origin = 'https://moments.example'
const env = {
  AUTH_ORIGIN: origin,
  AUTH_SESSION_SECRET: base64url.encode(new Uint8Array(32).fill(21)),
  AUTH_ALLOWED_EMAILS: 'teste@moments.example',
  GOOGLE_CLIENT_ID: 'client-ficticio.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'segredo-ficticio',
}

async function request(path: string, init?: RequestInit, environment: AuthEnvironment = env) {
  const url = new URL(path, origin)
  const response = await handleAuthRequest(new Request(url, init), url, environment)
  assert.ok(response)
  return response
}

test('sem credenciais a API mantém o login fechado', async () => {
  const session = await request('/api/auth/session', undefined, {})
  assert.deepEqual(await session.json(), { enabled: false, email: null, environment: 'teste' })
  assert.equal((await request('/api/auth/google', undefined, {})).status, 503)
  assert.equal((await request('https://outro.example/api/auth/google')).status, 503)
})

test('login usa PKCE e recusa callback sem estado válido', async () => {
  const start = await request('/api/auth/google')
  assert.equal(start.status, 303)
  const authorize = new URL(start.headers.get('Location')!)
  assert.equal(authorize.origin, 'https://accounts.google.com')
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256')
  assert.match(authorize.searchParams.get('code_challenge')!, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(authorize.searchParams.get('scope'), 'openid email')
  assert.match(start.headers.getSetCookie()[0], /HttpOnly; Secure; SameSite=Lax/)

  const callback = await request('/api/auth/google/callback?code=ficticio&state=invalido', {
    headers: { Cookie: start.headers.getSetCookie()[0].split(';')[0] },
  })
  assert.equal(callback.headers.get('Location'), '/?login=erro&motivo=sessao')
  assert.match(callback.headers.getSetCookie()[0], /Max-Age=0/)
})

test('callback aceita assinatura e identidade Google válidas e nega contas fora da lista', async (context) => {
  const keyPair = await generateKeyPair('RS256')
  const publicKey = { ...(await exportJWK(keyPair.publicKey)), kid: 'simulacao-1', alg: 'RS256' }
  let nonce = ''
  let email = 'teste@moments.example'
  let challenge = ''
  let refuseExchange = false

  context.mock.method(globalThis, 'fetch', async (resource: string | URL | Request, options?: RequestInit) => {
    const url = typeof resource === 'object' && 'url' in resource ? resource.url : String(resource)
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json({ keys: [publicKey] })
    assert.equal(url, 'https://oauth2.googleapis.com/token')
    assert.ok(options?.body instanceof URLSearchParams)
    assert.equal(options.body.get('client_secret'), env.GOOGLE_CLIENT_SECRET)
    const verifier = options.body.get('code_verifier')!
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
    assert.equal(base64url.encode(new Uint8Array(digest)), challenge)
    if (refuseExchange) return Response.json({ error: 'invalid_grant' }, { status: 400 })

    const idToken = await new SignJWT({ email, email_verified: true, hd: 'moments.example', nonce })
      .setProtectedHeader({ alg: 'RS256', kid: 'simulacao-1' }).setIssuer('https://accounts.google.com')
      .setSubject('identidade-ficticia').setAudience(env.GOOGLE_CLIENT_ID)
      .setIssuedAt().setExpirationTime('5m').sign(keyPair.privateKey)
    return Response.json({ id_token: idToken })
  })

  async function completeLogin(result = 'code=ficticio') {
    const start = await request('/api/auth/google')
    const authorize = new URL(start.headers.get('Location')!)
    const state = authorize.searchParams.get('state')!
    nonce = authorize.searchParams.get('nonce')!
    challenge = authorize.searchParams.get('code_challenge')!
    return request('/api/auth/google/callback?' + result + '&state=' + state, {
      headers: { Cookie: start.headers.getSetCookie()[0].split(';')[0] },
    })
  }

  const accepted = await completeLogin()
  assert.equal(accepted.headers.get('Location'), '/')
  const sessionCookie = accepted.headers.getSetCookie().find((value) => value.startsWith('__Host-moments-session='))!
  const cookieHeader = { Cookie: sessionCookie.split(';')[0] }
  const session = await request('/api/auth/session', { headers: cookieHeader })
  assert.deepEqual(await session.json(), { enabled: true, email, environment: 'teste' })

  const revoked = await request('/api/auth/session', { headers: cookieHeader }, { ...env, AUTH_ALLOWED_EMAILS: 'outro@moments.example' })
  assert.deepEqual(await revoked.json(), { enabled: true, email: null, environment: 'teste' })

  const [name, jwt] = cookieHeader.Cookie.split('=')
  const [header, claims, signature] = jwt.split('.')
  const invalid = await request('/api/auth/session', {
    headers: { Cookie: `${name}=${header}.${claims}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}` },
  })
  assert.deepEqual(await invalid.json(), { enabled: true, email: null, environment: 'teste' })

  email = 'nao-autorizado@moments.example'
  const denied = await completeLogin()
  assert.equal(denied.headers.get('Location'), '/?login=erro&motivo=conta')
  assert.equal(denied.headers.getSetCookie().length, 1)

  const cancelled = await completeLogin('error=access_denied')
  assert.equal(cancelled.headers.get('Location'), '/?login=erro&motivo=google')
  refuseExchange = true
  const failed = await completeLogin()
  assert.equal(failed.headers.get('Location'), '/?login=erro&motivo=troca')
  assert.equal(failed.headers.getSetCookie().length, 1)
})

test('logout só aceita POST da própria origem e apaga os cookies', async () => {
  assert.equal((await request('/api/auth/logout')).status, 405)
  assert.equal((await request('/api/auth/logout', { method: 'POST', headers: { Origin: 'https://outro.example' } })).status, 403)
  const logout = await request('/api/auth/logout', { method: 'POST', headers: { Origin: origin } })
  assert.equal(logout.headers.get('Location'), '/')
  assert.equal(logout.headers.getSetCookie().length, 2)
  assert.ok(logout.headers.getSetCookie().every((value) => value.includes('Max-Age=0')))
})
