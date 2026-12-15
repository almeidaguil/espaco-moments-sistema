import type { ZodType } from 'zod'

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export const privateHeaders = { 'Cache-Control': 'no-store' }

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: privateHeaders })
}

export async function requestBody<T>(request: Request, schema: ZodType<T>) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'Envie os dados no formato JSON.')
  }

  const reader = request.body?.getReader()
  if (!reader) throw new HttpError(400, 'Informe os dados da solicitação.')
  const decoder = new TextDecoder()
  let size = 0
  let input = ''
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > 512 * 1024) {
        await reader.cancel()
        throw new HttpError(413, 'A solicitação tem dados demais.')
      }
      input += decoder.decode(part.value, { stream: true })
    }
    input += decoder.decode()
  } finally {
    reader.releaseLock()
  }

  let payload: unknown
  try { payload = JSON.parse(input) } catch { throw new HttpError(400, 'O corpo da solicitação não é um JSON válido.') }
  const result = schema.safeParse(payload)
  if (!result.success) {
    const field = result.error.issues[0]?.path.join('.')
    throw new HttpError(422, field ? `Confira o campo ${field}.` : 'Confira os dados enviados.')
  }
  return result.data
}
