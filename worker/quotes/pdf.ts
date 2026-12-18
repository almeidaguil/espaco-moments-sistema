import { PDFDocument, StandardFonts, clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb, type PDFFont } from 'pdf-lib'

import { dateOnly, dateTime, money, paymentMethods } from '../../shared/domain'
import type { QuoteSnapshot } from './service'

const ink = rgb(0.41, 0.11, 0.18)
const cream = rgb(0.965, 0.945, 0.91)
const gold = rgb(0.69, 0.55, 0.34)
const textColor = rgb(0.21, 0.17, 0.17)
const muted = rgb(0.43, 0.36, 0.36)
const pageWidth = 595.28
const pageHeight = 841.89
const left = 45
const right = pageWidth - left
const available = right - left

function encodable(value: string, font: PDFFont) {
  const supported = new Set(font.getCharacterSet())
  return [...value.normalize('NFC').replace(/\s+/g, ' ').trim()]
    .map((letter) => supported.has(letter.codePointAt(0)!) ? letter : '?').join('')
}

function wrap(value: string, font: PDFFont, size: number, max: number) {
  const lines: string[] = []
  let remaining = encodable(value, font)
  while (remaining.length) {
    let end = remaining.length
    while (font.widthOfTextAtSize(remaining.slice(0, end), size) > max) end--
    const space = remaining.lastIndexOf(' ', end)
    if (end < remaining.length && space > 0) end = space
    lines.push(remaining.slice(0, end))
    remaining = remaining.slice(end).trimStart()
  }
  return lines
}

export async function createProposalPdf(number: string, { draft, proposal }: QuoteSnapshot, logo: string | Uint8Array) {
  const pdf = await PDFDocument.create()
  pdf.setTitle(`Proposta Comercial ${number} | Espaço Moments`)
  const page = pdf.addPage([pageWidth, pageHeight])
  const [regular, bold, heading, brand] = await Promise.all([
    pdf.embedFont(StandardFonts.Helvetica), pdf.embedFont(StandardFonts.HelveticaBold),
    pdf.embedFont(StandardFonts.TimesRoman), pdf.embedPng(logo),
  ])
  const write = (value: string, x: number, y: number, size = 10, font = regular, color = textColor) => {
    page.drawText(encodable(value, font), { x, y, size, font, color })
  }
  const alignRight = (value: string, y: number, size = 10, font = regular, color = textColor, edge = right) => {
    const normalized = encodable(value, font)
    write(normalized, edge - font.widthOfTextAtSize(normalized, size), y, size, font, color)
  }
  const rule = (y: number) => page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.5, color: gold })
  const brl = (cents: number) => money.format(cents / 100)

  page.drawRectangle({ x: 0, y: 0, width: pageWidth, height: pageHeight, color: cream })
  page.drawRectangle({ x: 0, y: pageHeight - 8, width: pageWidth, height: 8, color: ink })
  const markWidth = 265
  const markHeight = brand.height * markWidth / brand.width
  page.pushOperators(pushGraphicsState(), rectangle(left, 735, markWidth, 67), clip(), endPath())
  page.drawImage(brand, { x: left, y: 768 - markHeight / 2, width: markWidth, height: markHeight })
  page.pushOperators(popGraphicsState())
  alignRight('PROPOSTA COMERCIAL', 788, 10, bold, ink)
  alignRight(`Nº ${number} / ${dateOnly.format(proposal.issuedAt)}`, 771, 9, regular, muted)
  rule(719)

  let y = 697
  write('PREPARADO ESPECIALMENTE PARA', left, y, 9, bold, ink)
  const clientLines = wrap(draft.client.toLocaleUpperCase('pt-BR'), heading, 21, available)
  for (const line of clientLines) { y -= 23; write(line, left, y, 21, heading, ink) }
  y -= 6
  for (const line of wrap(`${draft.eventType} • ${dateTime.format(draft.eventAt)}`, bold, 10, available)) {
    y -= 13; write(line, left, y, 10, bold)
  }
  for (const line of wrap(draft.place, regular, 9, available)) { y -= 12; write(line, left, y, 9, regular, muted) }

  y -= 24
  write('A SUA EXPERIÊNCIA', left, y, 10, bold, ink)
  rule(y - 7)

  y -= 6
  for (const item of proposal.lines) {
    y -= 15
    write(item.label, left, y, 10)
    alignRight(brl(item.cents), y, 10, bold)
  }
  y -= 16
  write('Acessórios fotográficos inclusos  •  Galeria digital incluída', left, y, 9, regular, muted)

  y -= 42
  page.drawRectangle({ x: left, y: y - 5, width: available, height: 39, color: ink })
  write('INVESTIMENTO TOTAL', left + 13, y + 10, 9, bold, cream)
  alignRight(brl(proposal.totalCents), y + 7, 23, heading, cream, right - 13)
  y -= 20

  if (proposal.balanceCents > 0) {
    write(`Entrada de ${proposal.depositBasisPoints / 100}%`, left, y, 8, regular, muted)
    alignRight('Saldo a parcelar', y, 8, regular, muted)
    y -= 15
    write(brl(proposal.entryCents), left, y, 12, bold, ink)
    alignRight(brl(proposal.balanceCents), y, 12, bold, ink)
    y -= 16
  }

  write('CRONOGRAMA DE PAGAMENTOS', left, y, 10, bold, ink)
  alignRight(paymentMethods[draft.paymentMethod], y, 9, regular, muted)
  rule(y - 7)
  y -= 19
  write('Parcela', left, y, 8, bold, ink)
  write('Vencimento', left + available * 0.48, y, 8, bold, ink)
  alignRight('Valor', y, 8, bold, ink)
  for (const [index, payment] of proposal.payments.entries()) {
    y -= proposal.payments.length > 8 ? 12.5 : 16
    const label = proposal.balanceCents === 0 ? 'Pagamento integral' : index === 0 ? 'Entrada' : `Parcela ${String(index).padStart(2, '0')}`
    write(label, left, y, 9)
    write(dateOnly.format(payment.dueAt), left + available * 0.48, y, 9)
    alignRight(brl(payment.amountCents), y, 9, bold)
  }

  rule(y - 9)
  y -= 23
  write(`Proposta válida até ${dateOnly.format(proposal.validThrough)}. Quitação até ${dateTime.format(proposal.latestDueAt)}.`, left, y, 8, regular, muted)
  y -= 13
  write('Reserva sujeita à disponibilidade da agenda.', left, y, 8, regular, muted)
  if (y < 68) throw new RangeError('Os dados da proposta excedem o espaço de uma página A4.')

  write('Sessões ilimitadas durante o período contratado  •  Duas tirinhas por sessão aprovada', left, 62, 8, regular, muted)
  write(`Personalização e entrega digital em até ${proposal.deliveryBusinessDays} dias úteis.`, left, 48, 8, regular, muted)
  page.drawRectangle({ x: 0, y: 0, width: pageWidth, height: 32, color: ink })
  write('@espaco.moments', left, 12, 9, bold, cream)
  alignRight('ESPAÇO MOMENTS', 12, 9, regular, cream)

  const bytes = await pdf.save()
  return Uint8Array.from(bytes).buffer
}
