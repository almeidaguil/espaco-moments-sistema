import { z } from 'zod'

export const eventPhases = ['Aguardando informações', 'Em preparação', 'Aguardando aprovação das artes', 'Pronto para realização',
  'Evento realizado', 'Galeria entregue', 'Finalizado', 'Cancelado'] as const
export const personalizationPhases = ['Aguardando informações', 'Em criação', 'Aguardando aprovação', 'Ajustes solicitados', 'Aprovada'] as const

export const eventFields = {
  contactPhone: 'WhatsApp do contratante', contactEmail: 'E-mail do contratante', address: 'Endereço do evento', mapUrl: 'Google Maps',
  responsible: 'Responsável pelo evento', responsiblePhone: 'Contato do responsável', planner: 'Cerimonialista', plannerPhone: 'Contato do cerimonialista',
  power: 'Energia elétrica', setupAccess: 'Espaço e acesso para montagem', theme: 'Tema', palette: 'Paleta de cores',
  artworkUrl: 'Link das artes', contractUrl: 'Link do contrato manual', galleryUrl: 'Link da galeria', notes: 'Observações operacionais',
} as const

export type EventField = keyof typeof eventFields
const details = z.partialRecord(z.enum(Object.keys(eventFields) as EventField[]), z.string().trim().max(1000))
const safeUrl = z.url({ protocol: /^https$/ }).or(z.literal(''))

export const eventUpdateSchema = z.object({
  revision: z.uuid(), phase: z.enum(eventPhases), personalization: z.enum(personalizationPhases), deliveredAt: z.int().nullable(), details,
}).refine(({ details: values }) => (['mapUrl', 'artworkUrl', 'contractUrl', 'galleryUrl'] as const)
  .every((field) => safeUrl.safeParse(values[field] ?? '').success), { path: ['details'], message: 'Os links devem usar HTTPS.' })

export const rescheduleSchema = z.object({ revision: z.uuid(), eventAt: z.int(), place: z.string().trim().min(1).max(220), reason: z.string().trim().min(1).max(500) })
export const transitionSchema = z.object({ state: z.enum(['contracted', 'declined', 'canceled', 'expired']) })

export const paymentSchema = z.object({
  id: z.uuid(), quoteId: z.uuid(), installmentNumber: z.int().min(1).max(13), amountCents: z.int().positive(), paidAt: z.int(),
  method: z.enum(['Pix', 'Cartão', 'Dinheiro', 'Transferência', 'Outro']), notes: z.string().trim().max(500), receipt: safeUrl,
})

export type EventUpdate = z.infer<typeof eventUpdateSchema>
export type Reschedule = z.infer<typeof rescheduleSchema>
export type PaymentInput = z.infer<typeof paymentSchema>
export type EventRecord = {
  quoteId: string; reference: string; client: string; eventType: string; eventAt: number; setupAt: number; endAt: number; cutoffAt: number;
  place: string; phase: (typeof eventPhases)[number]; personalization: (typeof personalizationPhases)[number]; revision: string;
  deliveryDueAt: number; deliveredAt: number | null; galleryExpiresAt: number | null; driveUrl: string | null; details: EventUpdate['details'];
  reschedules: { oldEventAt: number; newEventAt: number; oldPlace: string; newPlace: string; reason: string; changedAt: number }[];
}

export type FinanceRow = {
  quoteId: string; reference: string; client: string; number: number; label: string; dueAt: number; effectiveDueAt: number;
  amountCents: number; receivedCents: number; status: 'Pendente' | 'Parcial' | 'Atrasado' | 'Pago' | 'Cancelado';
  payments: Omit<PaymentInput, 'quoteId' | 'installmentNumber'>[];
}
