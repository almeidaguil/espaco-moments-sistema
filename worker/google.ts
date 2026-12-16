import { base64url } from 'jose'

export type GoogleEnvironment = {
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  GOOGLE_SYNC_REFRESH_TOKEN?: string
  GOOGLE_DRIVE_REFRESH_TOKEN?: string
  GOOGLE_DRIVE_ROOT_ID?: string
  GOOGLE_DRIVE_PROPOSALS_ID?: string
  GOOGLE_CALENDAR_EVENTS_ID?: string
  GOOGLE_CALENDAR_FINANCE_ID?: string
  GOOGLE_CALENDAR_DESIGN_ID?: string
  GOOGLE_CALENDAR_DELIVERY_ID?: string
  GOOGLE_ALERT_TO?: string
  GOOGLE_ALERT_FROM?: string
}

export type CalendarResource = {
  calendar: string
  key: string
  startsAt: number
  endsAt: number
  summary: string
  description: string
  location?: string
  reminders?: number[]
}

type DriveFile = { id: string; webViewLink?: string }
export type LegacyCalendarEvent = { id: string; status?: string; start?: { dateTime?: string }; extendedProperties?: { private?: Record<string,string> } }

const drive = 'https://www.googleapis.com/drive/v3/files'
const calendar = 'https://www.googleapis.com/calendar/v3/calendars'
const gmail = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'

export class GoogleError extends Error {
  readonly service: string
  readonly status: number

  constructor(service: string, status: number) {
    super(status > 0 ? `${service} retornou HTTP ${status}.` : `${service} não respondeu.`)
    this.service = service
    this.status = status
  }
}

export function googleConfiguration(env: GoogleEnvironment) {
  const sender = (env.GOOGLE_ALERT_FROM ?? '').trim()
  const recipients = (env.GOOGLE_ALERT_TO ?? '').trim().split(/[\s,]+/).filter(Boolean)
  const emailAddress = /^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_SYNC_REFRESH_TOKEN ||
      !env.GOOGLE_DRIVE_ROOT_ID || !env.GOOGLE_DRIVE_PROPOSALS_ID || !env.GOOGLE_CALENDAR_EVENTS_ID ||
      !env.GOOGLE_CALENDAR_FINANCE_ID || !env.GOOGLE_CALENDAR_DESIGN_ID || !env.GOOGLE_CALENDAR_DELIVERY_ID ||
      !emailAddress.test(sender) || !recipients.length || recipients.some((email) => !emailAddress.test(email))) return

  return {
    clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, refreshToken: env.GOOGLE_SYNC_REFRESH_TOKEN,
    driveRefreshToken: env.GOOGLE_DRIVE_REFRESH_TOKEN,
    root: env.GOOGLE_DRIVE_ROOT_ID, proposals: env.GOOGLE_DRIVE_PROPOSALS_ID, sender, recipients,
    calendars: { event: env.GOOGLE_CALENDAR_EVENTS_ID, finance: env.GOOGLE_CALENDAR_FINANCE_ID,
      design: env.GOOGLE_CALENDAR_DESIGN_ID, delivery: env.GOOGLE_CALENDAR_DELIVERY_ID },
  }
}

export type GoogleConfiguration = NonNullable<ReturnType<typeof googleConfiguration>>

async function call(service: string, url: string, options: RequestInit) {
  let response: Response
  try { response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(8_000) }) }
  catch { throw new GoogleError(service, 0) }
  if (!response.ok) throw new GoogleError(service, response.status)
  return response
}

async function refreshAccessToken(config: GoogleConfiguration, refreshToken: string, service: string) {
  const response = await call(service, 'https://oauth2.googleapis.com/token', { method: 'POST',
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }) })
  const token = (await response.json() as { access_token?: string }).access_token
  if (!token) throw new GoogleError(service, 401)
  return token
}

export async function accessGoogle(config: GoogleConfiguration) {
  const token = await refreshAccessToken(config, config.refreshToken, 'Autorização Google')
  const { driveRefreshToken } = config
  const authorizeDrive = driveRefreshToken && driveRefreshToken !== config.refreshToken
    ? () => refreshAccessToken(config, driveRefreshToken, 'Autorização do Drive') : undefined
  return new GoogleClient(token, authorizeDrive)
}

const driveQuery = (text: string) => text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
const eventUrl = (calendarId: string) => `${calendar}/${encodeURIComponent(calendarId)}/events`
const absent = (error: unknown) => error instanceof GoogleError && (error.status === 404 || error.status === 410)

export class GoogleClient {
  private readonly token: string
  private readonly authorizeDrive?: () => Promise<string>
  private driveAccess?: Promise<string>

  constructor(token: string, authorizeDrive?: () => Promise<string>) {
    this.token = token
    this.authorizeDrive = authorizeDrive
  }

  private driveToken() {
    if (!this.authorizeDrive) return this.token
    return this.driveAccess ??= this.authorizeDrive()
  }

  private async request(service: string, url: string, method: string, body?: unknown) {
    const token = service === 'Drive' ? await this.driveToken() : this.token
    return call(service, url, { method, headers: { Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
  }

  async findFile(parent: string, key: string) {
    const q = `trashed = false and '${driveQuery(parent)}' in parents and appProperties has { key='momentsResource' and value='${driveQuery(key)}' }`
    return this.findDriveEntry(q)
  }

  async findFolder(parent: string, name: string) {
    const q = `trashed = false and '${driveQuery(parent)}' in parents and mimeType = 'application/vnd.google-apps.folder' and name = '${driveQuery(name)}'`
    return this.findDriveEntry(q)
  }

  private async findDriveEntry(q: string) {
    const query = new URLSearchParams({ q, fields: 'nextPageToken,files(id,webViewLink)', pageSize: '10', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' })
    const files: DriveFile[] = []
    do {
      const result = await this.request('Drive', `${drive}?${query}`, 'GET')
      const page = await result.json() as { nextPageToken?: string; files: DriveFile[] }
      files.push(...page.files)
      if (files.length > 1) throw new GoogleError('Drive (vínculo ambíguo)', 409)
      if (!page.nextPageToken) return files[0]
      query.set('pageToken', page.nextPageToken)
    } while (true)
  }

  async createFile(parent: string, key: string, name: string, mimeType: string, shortcut?: string): Promise<DriveFile> {
    const response = await this.request('Drive', `${drive}?fields=id,webViewLink&supportsAllDrives=true`, 'POST', {
      name, mimeType, parents: [parent], appProperties: { momentsResource: key }, ...(shortcut ? { shortcutDetails: { targetId: shortcut } } : {}),
    })
    return response.json() as Promise<DriveFile>
  }

  async uploadPdf(parent: string, key: string, name: string, pdf: ArrayBuffer): Promise<DriveFile> {
    const boundary = `moments-${crypto.randomUUID()}`
    const metadata = JSON.stringify({ name, parents: [parent], mimeType: 'application/pdf', appProperties: { momentsResource: key } })
    const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
      `--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`, pdf, `\r\n--${boundary}--\r\n`])
    const token = await this.driveToken()
    const response = await call('Drive', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink&supportsAllDrives=true', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
    })
    return response.json() as Promise<DriveFile>
  }

  async moveFolder(id: string, oldParent: string, newParent: string, name: string) {
    const query = new URLSearchParams({ addParents: newParent, removeParents: oldParent, supportsAllDrives: 'true' })
    await this.request('Drive', `${drive}/${encodeURIComponent(id)}?${query}`, 'PATCH', { name })
  }

  async folderParent(id: string) {
    const response = await this.request('Drive', `${drive}/${encodeURIComponent(id)}?fields=parents&supportsAllDrives=true`, 'GET')
    return (await response.json() as { parents?: string[] }).parents?.[0]
  }

  async calendarEvent(item: CalendarResource, eventId: string, known: boolean) {
    const url = eventUrl(item.calendar)
    const body = {
      summary: item.summary, description: item.description, location: item.location ?? '',
      start: { dateTime: new Date(item.startsAt).toISOString(), timeZone: 'America/Fortaleza' },
      end: { dateTime: new Date(item.endsAt).toISOString(), timeZone: 'America/Fortaleza' },
      reminders: { useDefault: false, overrides: (item.reminders ?? []).map((minutes) => ({ method: 'popup', minutes })) },
    }
    const existing = `${url}/${encodeURIComponent(eventId)}?sendUpdates=none`
    if (known) {
      try { await this.request('Agenda', existing, 'PATCH', body); return } catch (error) { if (!absent(error)) throw error }
    }
    try { await this.request('Agenda', `${url}?sendUpdates=none`, 'POST', { ...body, id: eventId }) }
    catch (error) {
      if (!(error instanceof GoogleError) || error.status !== 409) throw error
      await this.request('Agenda', existing, 'PATCH', body)
    }
  }

  async removeCalendarEvent(id: string, eventId: string) {
    try { await this.request('Agenda', `${eventUrl(id)}/${encodeURIComponent(eventId)}?sendUpdates=none`, 'DELETE') }
    catch (error) { if (!absent(error)) throw error }
  }

  async legacyCalendarEvent(calendarId: string, eventId: string) {
    const query = new URLSearchParams({ fields: 'id,status,start,extendedProperties' })
    try {
      const response = await this.request('Agenda', `${eventUrl(calendarId)}/${encodeURIComponent(eventId)}?${query}`, 'GET')
      const event = await response.json() as LegacyCalendarEvent
      if (event.id === eventId && event.status !== 'cancelled') return event
    } catch (error) { if (!absent(error)) throw error }
  }

  async legacyCalendarEvents(id: string, number: string) {
    const query = new URLSearchParams({ privateExtendedProperty: `momentsContrato=${number}`,
      fields: 'nextPageToken,items(id,start,extendedProperties)', maxResults: '250', showDeleted: 'false' })
    const events: LegacyCalendarEvent[] = []
    do {
      const response = await this.request('Agenda', `${eventUrl(id)}?${query}`, 'GET')
      const page = await response.json() as { items?: LegacyCalendarEvent[]; nextPageToken?: string }
      events.push(...(page.items ?? []))
      if (!page.nextPageToken) break
      query.set('pageToken', page.nextPageToken)
    } while (true)
    return events
  }

  async sendAlert(sender: string, recipients: string[], subject: string, text: string) {
    const raw = base64url.encode(`From: ${sender}\r\nTo: ${recipients.join(', ')}\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${text}`)
    await this.request('Gmail', gmail, 'POST', { raw })
  }
}
