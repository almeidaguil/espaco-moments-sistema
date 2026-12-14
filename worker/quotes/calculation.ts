export type PaymentMethod = 'pix-integral' | 'pix-entrada-saldo' | 'parcelamento-direto' | 'cartao'

type QuoteRates = {
  packagePriceCents: number
  scrapbookUnitCents: number
  extraHourCents: number
}

type QuoteCharges = {
  scrapbookQuantity: number
  extraHours: string
  travelCents: number
  otherChargesCents: number
  cardFeeCents: number
  discountCents: number
}

type PaymentPlan = {
  totalCents: number
  entryCents: number
  balanceCents: number
  suggestedAmountsCents: number[]
}

type QuoteTermsInput = {
  issuedAt: number
  eventAt: number
  now: number
  validDays: number
  settlementHours: number
  paymentMethod: PaymentMethod
}

type ScheduledPayment = { amountCents: number; dueAt: number }

const HOUR_MS = 60 * 60 * 1_000
const DAY_MS = 24 * HOUR_MS
const MAX_INSTALLMENTS = 12

function wholeNumber(value: number, minimum: number, errorMessage: string): bigint {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError(errorMessage)
  return BigInt(value)
}

function safeCents(value: bigint): number {
  const cents = Number(value)
  if (!Number.isSafeInteger(cents)) throw new RangeError('Valor acima do limite do orçamento.')
  return cents
}

function roundDivision(value: bigint, divisor: bigint): bigint {
  return (value + divisor / 2n) / divisor
}

function extraHoursCost(hours: string, hourlyRate: bigint): bigint {
  const decimal = /^(\d{1,16})(?:[.,](\d{1,16}))?$/.exec(hours.trim())
  if (!decimal) throw new RangeError('Informe uma quantidade válida de horas extras.')

  const fraction = decimal[2] ?? ''
  return roundDivision(hourlyRate * BigInt(decimal[1] + fraction), 10n ** BigInt(fraction.length))
}

export function calculateQuote(rates: QuoteRates, charges: QuoteCharges) {
  const packageCost = wholeNumber(rates.packagePriceCents, 1, 'O pacote deve ter valor positivo.')
  const scrapbook =
    wholeNumber(rates.scrapbookUnitCents, 0, 'Preço do scrapbook inválido.') *
    wholeNumber(charges.scrapbookQuantity, 0, 'Quantidade de scrapbooks inválida.')
  const extraHours = extraHoursCost(charges.extraHours, wholeNumber(rates.extraHourCents, 0, 'Preço da hora extra inválido.'))
  const travel = wholeNumber(charges.travelCents, 0, 'Valor de deslocamento inválido.')
  const otherCharges = wholeNumber(charges.otherChargesCents, 0, 'Valor de outros adicionais inválido.')
  const cardFee = wholeNumber(charges.cardFeeCents, 0, 'Acréscimo de cartão inválido.')
  const discount = wholeNumber(charges.discountCents, 0, 'Desconto inválido.')
  const total = packageCost + scrapbook + extraHours + travel + otherCharges + cardFee - discount

  if (total <= 0n) throw new RangeError('O total do orçamento deve ser positivo.')

  return {
    packageCents: safeCents(packageCost),
    scrapbookCents: safeCents(scrapbook),
    extraHoursCents: safeCents(extraHours),
    travelCents: safeCents(travel),
    otherChargesCents: safeCents(otherCharges),
    cardFeeCents: safeCents(cardFee),
    discountCents: safeCents(discount),
    totalCents: safeCents(total),
  }
}

export function suggestPaymentPlan(
  totalCents: number,
  paymentMethod: PaymentMethod,
  depositBasisPoints: number,
  installmentsAfterEntry?: number,
): PaymentPlan {
  const total = wholeNumber(totalCents, 1, 'O total do orçamento deve ser positivo.')
  if (paymentMethod === 'pix-integral') {
    return { totalCents, entryCents: totalCents, balanceCents: 0, suggestedAmountsCents: [totalCents] }
  }

  const count = paymentMethod === 'pix-entrada-saldo' ? 1 : (installmentsAfterEntry ?? 0)
  if (!Number.isInteger(count) || count < 1 || count > MAX_INSTALLMENTS) {
    throw new RangeError('Informe de 1 a 12 parcelas após a entrada.')
  }

  const basisPoints = wholeNumber(depositBasisPoints, 1, 'Percentual de entrada inválido.')
  if (basisPoints >= 10_000n) throw new RangeError('O percentual de entrada deve ser menor que 100%.')

  const entry = roundDivision(total * basisPoints, 10_000n)
  const balance = total - entry
  const installmentCount = BigInt(count)
  if (entry === 0n || balance < installmentCount) throw new RangeError('O valor é insuficiente para esse cronograma.')

  const rounded = roundDivision(balance, installmentCount)
  const precedingCount = installmentCount - 1n
  // Preserve a positive final payment even when rounding up would consume the balance.
  const suggested = balance - rounded * precedingCount > 0n ? rounded : balance / installmentCount
  const finalInstallment = balance - suggested * precedingCount

  return {
    totalCents,
    entryCents: safeCents(entry),
    balanceCents: safeCents(balance),
    suggestedAmountsCents: [safeCents(entry), ...Array<number>(count - 1).fill(safeCents(suggested)), safeCents(finalInstallment)],
  }
}

export function getQuoteTerms({ issuedAt, eventAt, now, validDays, settlementHours, paymentMethod }: QuoteTermsInput) {
  if (![issuedAt, eventAt, now, validDays, settlementHours].every(Number.isSafeInteger) || validDays <= 0 || settlementHours < 0) {
    throw new RangeError('Confira as datas e os parâmetros de prazo do orçamento.')
  }

  const validThrough = issuedAt + validDays * DAY_MS
  const expiresAt = validThrough + DAY_MS
  const settlesBy = eventAt - settlementHours * HOUR_MS
  if (![expiresAt, settlesBy].every(Number.isSafeInteger)) throw new RangeError('Prazo do orçamento inválido.')
  if (eventAt <= issuedAt || eventAt <= now) throw new RangeError('O evento deve estar no futuro e ocorrer após a emissão.')
  if (now >= expiresAt) throw new RangeError('A proposta está vencida.')

  const late = now > settlesBy
  if (late && paymentMethod !== 'pix-integral') throw new RangeError('O prazo restante exige pagamento integral por Pix.')

  return {
    validThrough,
    expiresAt,
    settlesBy,
    earliestDueAt: late ? Math.max(issuedAt, now - 60_000) : issuedAt,
    latestDueAt: late ? eventAt : settlesBy,
  }
}

export function validateSchedule(
  plan: PaymentPlan,
  terms: Pick<ReturnType<typeof getQuoteTerms>, 'earliestDueAt' | 'latestDueAt'>,
  payments: readonly ScheduledPayment[],
): void {
  if (payments.length !== plan.suggestedAmountsCents.length || payments[0]?.amountCents !== plan.entryCents) {
    throw new RangeError('Confira o número de parcelas e o valor da primeira cobrança.')
  }

  let total = 0n
  let earliest = terms.earliestDueAt
  for (const { amountCents, dueAt } of payments) {
    if (!Number.isSafeInteger(dueAt) || dueAt < earliest || dueAt > terms.latestDueAt) {
      throw new RangeError('As parcelas devem vencer em ordem cronológica, dentro do prazo de pagamento.')
    }
    total += wholeNumber(amountCents, 1, 'Cada parcela deve ter valor positivo.')
    earliest = dueAt
  }
  if (total !== BigInt(plan.totalCents)) throw new RangeError('A soma das parcelas deve ser igual ao total.')
}
