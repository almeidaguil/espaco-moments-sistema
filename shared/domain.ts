import { z } from 'zod'

const text = (max: number) => z.string().trim().min(1).max(max)
const nonnegative = z.int().nonnegative()
const positive = z.int().positive()
const state = z.string().regex(/^[A-Z]{2}$/)

export const settingsSchema = z.object({
  commercial: z.object({
    depositBasisPoints: z.int().min(1).max(9999),
    quoteValidDays: positive,
    settlementHours: nonnegative,
    scrapbookPriceCents: nonnegative,
    galleryDeliveryBusinessDays: positive,
    galleryAvailableDays: positive,
    reminderDays: nonnegative,
    travelRateCentsPerKm: nonnegative,
    travelOriginCity: text(120),
    travelOriginState: state,
  }),
  packages: z.array(z.object({
    durationMinutes: positive,
    priceCents: positive,
    extraHourCents: nonnegative,
    active: z.boolean(),
  })),
  holidays: z.array(z.object({ date: z.iso.date(), name: text(120) })),
  cities: z.array(z.object({
    state,
    name: text(120),
    oneWayDistanceMeters: nonnegative,
    status: z.enum(['pending', 'verified', 'exempt']),
  })),
})

export const paymentMethods = {
  'pix-integral': 'Pix à vista',
  'pix-entrada-saldo': 'Pix entrada + saldo',
  'parcelamento-direto': 'Parcelamento direto',
  cartao: 'Cartão',
} as const

export const quoteDraftSchema = z.object({
  client: text(160),
  eventType: text(100),
  place: text(220),
  eventAt: z.int(),
  guests: nonnegative.nullable(),
  durationMinutes: positive,
  scrapbookQuantity: nonnegative,
  extraHours: z.string().trim().regex(/^\d{1,16}(?:[.,]\d{1,16})?$/),
  travelCents: nonnegative,
  otherChargesCents: nonnegative,
  cardFeeCents: nonnegative,
  discountCents: nonnegative,
  paymentMethod: z.enum(Object.keys(paymentMethods) as (keyof typeof paymentMethods)[]),
  installmentsAfterEntry: z.int().min(1).max(12),
})

export const quoteSaveSchema = z.object({
  id: z.uuid(),
  draft: quoteDraftSchema,
  payments: z.array(z.object({ amountCents: positive, dueAt: z.int() })).min(1).max(13),
})

export type Settings = z.infer<typeof settingsSchema>
export type StoredSettings = Omit<Settings, 'commercial'> & { commercial: Settings['commercial'] | null }
export type QuoteDraft = z.infer<typeof quoteDraftSchema>
export type QuoteSave = z.infer<typeof quoteSaveSchema>
export type QuotePayment = QuoteSave['payments'][number]

export type QuotePreview = {
  issuedAt: number
  validThrough: number
  expiresAt: number
  settlesBy: number
  earliestDueAt: number
  latestDueAt: number
  eventEndAt: number
  totalCents: number
  entryCents: number
  balanceCents: number
  depositBasisPoints: number
  deliveryBusinessDays: number
  lines: { label: string; cents: number }[]
  payments: QuotePayment[]
  overlaps: { reference: string; eventAt: number }[]
}

export const stateLabels = {
  awaiting: 'Aguardando aprovação',
  contracted: 'Contratado',
  declined: 'Não aprovado',
  canceled: 'Cancelado',
  expired: 'Vencido',
} as const

export type QuoteState = keyof typeof stateLabels
export type QuoteSummary = {
  id: string
  reference: string
  state: QuoteState
  client: string
  eventType: string
  place: string
  eventAt: number
  totalCents: number
}

export const zone = 'America/Fortaleza'
export const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const dateOnly = new Intl.DateTimeFormat('pt-BR', { timeZone: zone, dateStyle: 'short' })
export const dateTime = new Intl.DateTimeFormat('pt-BR', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' })
const formTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

export function toLocalTime(value: number) {
  return formTime.format(value).replace(' ', 'T')
}

export function fromLocalTime(value: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return NaN
  const timestamp = Date.parse(value + ':00-03:00')
  return Number.isFinite(timestamp) && toLocalTime(timestamp) === value ? timestamp : NaN
}

export function reference(year: number, number: number) {
  return `${year}-${String(number).padStart(4, '0')}`
}
