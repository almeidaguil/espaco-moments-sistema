import assert from 'node:assert/strict'
import { test } from 'node:test'

import { accessGoogle, googleConfiguration, GoogleError } from './google.ts'

const environment = {
  GOOGLE_CLIENT_ID: 'cliente-oauth', GOOGLE_CLIENT_SECRET: 'segredo-oauth', GOOGLE_SYNC_REFRESH_TOKEN: 'equipe',
  GOOGLE_DRIVE_ROOT_ID: 'eventos-drive', GOOGLE_DRIVE_PROPOSALS_ID: 'orcamentos-drive',
  GOOGLE_CALENDAR_EVENTS_ID: 'eventos', GOOGLE_CALENDAR_FINANCE_ID: 'financeiro',
  GOOGLE_CALENDAR_DESIGN_ID: 'artes', GOOGLE_CALENDAR_DELIVERY_ID: 'entregas',
  GOOGLE_ALERT_FROM: 'equipe@example.com', GOOGLE_ALERT_TO: 'equipe@example.com',
}

test('usa a conta do Drive para arquivos e a conta da equipe para Agenda e Gmail', async (context) => {
  const refreshes: string[] = []
  const request = context.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
    const url = new URL(input)
    if (url.hostname === 'oauth2.googleapis.com') {
      const principal = (options.body as URLSearchParams).get('refresh_token')!
      refreshes.push(principal)
      return Response.json({ access_token: `acesso-${principal}` })
    }
    const isDrive = url.pathname.includes('/drive/v3/files')
    assert.equal(new Headers(options.headers).get('Authorization'), `Bearer acesso-${isDrive ? 'arquivos' : 'equipe'}`)
    return Response.json({ id: 'id-ficticio', files: [] })
  })
  const config = googleConfiguration({ ...environment, GOOGLE_DRIVE_REFRESH_TOKEN: 'arquivos' })!
  const client = await accessGoogle(config)
  await Promise.all([client.findFile(config.root, 'evento'), client.uploadPdf(config.proposals, 'pdf', 'Orçamento.pdf', new ArrayBuffer(2))])
  await client.legacyCalendarEvents(config.calendars.event, '2026-0001')
  await client.sendAlert(config.sender, config.recipients, 'Ensaio', 'Dados fictícios')
  assert.deepEqual(refreshes, ['equipe', 'arquivos'])
  assert.equal(request.mock.callCount(), 6)
})

test('aceita uma credencial compartilhada e mantém os alertas quando a autorização separada do Drive falha', async (context) => {
  context.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
    if (new URL(input).hostname === 'oauth2.googleapis.com') {
      const principal = (options.body as URLSearchParams).get('refresh_token')
      if (principal === 'drive-expirado') return Response.json({}, { status: 400 })
      return Response.json({ access_token: 'acesso-equipe' })
    }
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer acesso-equipe')
    return Response.json({ id: 'id-ficticio', files: [] })
  })
  const previous = googleConfiguration(environment)!
  await (await accessGoogle(previous)).findFile(previous.root, 'evento')
  const separate = googleConfiguration({ ...environment, GOOGLE_DRIVE_REFRESH_TOKEN: 'drive-expirado' })!
  const client = await accessGoogle(separate)
  await assert.rejects(() => client.findFile(separate.root, 'evento'), (error) => error instanceof GoogleError && error.service === 'Autorização do Drive')
  await client.sendAlert(separate.sender, separate.recipients, 'Ensaio', 'Dados fictícios')
})
