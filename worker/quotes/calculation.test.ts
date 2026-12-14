import assert from 'node:assert/strict'
import test from 'node:test'

import { calculateQuote, getQuoteTerms, suggestPaymentPlan, validateSchedule } from './calculation.ts'

const rates = { packagePriceCents: 89_999, scrapbookUnitCents: 7_600, extraHourCents: 12_345 }
const charges = {
  scrapbookQuantity: 2,
  extraHours: '0,75',
  travelCents: 4_012,
  otherChargesCents: 1_234,
  cardFeeCents: 1_067,
  discountCents: 1_000,
}
const issuedAt = Date.parse('2032-06-01T00:00:00-03:00')
const eventAt = Date.parse('2032-06-09T18:00:00-03:00')
const settlement = Date.parse('2032-06-07T18:00:00-03:00')

test('calcula os itens em centavos e arredonda a hora extra fracionária', () => {
  assert.deepEqual(calculateQuote(rates, charges), {
    packageCents: 89_999,
    scrapbookCents: 15_200,
    extraHoursCents: 9_259,
    travelCents: 4_012,
    otherChargesCents: 1_234,
    cardFeeCents: 1_067,
    discountCents: 1_000,
    totalCents: 119_771,
  })
  assert.throws(() => calculateQuote(rates, { ...charges, scrapbookQuantity: 1.5 }), /scrapbooks/)
  assert.throws(() => calculateQuote(rates, { ...charges, discountCents: 130_000 }), /total/)
  assert.throws(() => calculateQuote(rates, { ...charges, travelCents: Number.MAX_SAFE_INTEGER }), /limite/)
})

test('Pix integral e Pix com saldo geram as quantidades de cobranças esperadas', () => {
  assert.deepEqual(suggestPaymentPlan(10_098, 'pix-integral', 2_700).suggestedAmountsCents, [10_098])
  assert.deepEqual(suggestPaymentPlan(10_098, 'pix-entrada-saldo', 2_700).suggestedAmountsCents, [2_726, 7_372])
})

test('parcelamento ajusta a última cobrança e mantém todas as parcelas positivas', () => {
  const plan = suggestPaymentPlan(10_098, 'cartao', 2_700, 3)
  assert.deepEqual(plan.suggestedAmountsCents, [2_726, 2_457, 2_457, 2_458])

  const small = suggestPaymentPlan(31, 'parcelamento-direto', 3_000, 12)
  assert.equal(small.suggestedAmountsCents.length, 13)
  assert.ok(small.suggestedAmountsCents.every((amount) => amount > 0))
  assert.equal(small.suggestedAmountsCents.reduce((sum, amount) => sum + amount, 0), 31)
  assert.throws(() => suggestPaymentPlan(5, 'parcelamento-direto', 3_000, 12), /insuficiente/)
  assert.throws(() => suggestPaymentPlan(10_098, 'cartao', 2_700, 13), /1 a 12/)
})

test('o prazo aceita parcelamento no limite de 48 horas e exige Pix depois dele', () => {
  const input = { issuedAt, eventAt, now: settlement, validDays: 7, settlementHours: 48 } as const
  const terms = getQuoteTerms({ ...input, paymentMethod: 'cartao' })
  assert.equal(terms.latestDueAt, settlement)
  assert.equal(terms.validThrough, Date.parse('2032-06-08T00:00:00-03:00'))
  assert.equal(terms.expiresAt, Date.parse('2032-06-09T00:00:00-03:00'))
  assert.throws(() => getQuoteTerms({ ...input, now: settlement + 1, paymentMethod: 'cartao' }), /Pix/)
  assert.throws(() => getQuoteTerms({ ...input, now: terms.expiresAt, paymentMethod: 'pix-integral' }), /vencida/)

  const late = getQuoteTerms({ ...input, now: settlement + 1, paymentMethod: 'pix-integral' })
  assert.equal(late.earliestDueAt, settlement + 1 - 60_000)
  assert.equal(late.latestDueAt, eventAt)
})

test('cronograma aceita valores acordados depois da entrada e rejeita divergências', () => {
  const plan = suggestPaymentPlan(10_098, 'cartao', 2_700, 2)
  const terms = { earliestDueAt: issuedAt, latestDueAt: settlement }
  const entry = { amountCents: 2_726, dueAt: issuedAt }
  const first = { amountCents: 3_000, dueAt: issuedAt }
  const last = { amountCents: 4_372, dueAt: settlement }

  assert.doesNotThrow(() => validateSchedule(plan, terms, [entry, first, last]))
  assert.throws(() => validateSchedule(plan, terms, [entry, last, first]), /ordem/)
  assert.throws(() => validateSchedule(plan, terms, [entry, first, { ...last, dueAt: settlement + 1 }]), /prazo/)
  assert.throws(() => validateSchedule(plan, terms, [entry, first, { ...last, amountCents: 4_371 }]), /soma/)
})
