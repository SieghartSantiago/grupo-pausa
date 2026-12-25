import type { HonoRequest } from 'hono'

/** Lee el cuerpo JSON y devuelve un objeto plano, o null si es inválido. */
export async function readJsonObject(
  req: HonoRequest
): Promise<Record<string, unknown> | null> {
  const body: unknown = await req.json().catch(() => null)
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return null
  }
  return body as Record<string, unknown>
}

/** Detecta violación de constraint UNIQUE de PostgreSQL (23505). */
export function isPgUniqueError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  )
}
