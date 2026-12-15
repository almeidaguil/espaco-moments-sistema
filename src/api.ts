export async function api<T>(path: string, method = 'GET', payload?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: payload === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? 'Não foi possível concluir a operação.')
  return data as T
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Não foi possível concluir a operação.'
}

export function asCents(value: FormDataEntryValue | null) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(String(value ?? '0').trim() || '0')
  if (!match) throw new Error('Informe os valores em reais com até duas casas decimais.')
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  if (!Number.isSafeInteger(cents)) throw new Error('Valor acima do limite permitido.')
  return cents
}
