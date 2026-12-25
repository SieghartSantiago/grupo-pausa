import type { Context, Env } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { defineMiddleware } from 'hono/handler'
import { pool } from '../db.js'
import { hashToken } from '../lib/crypto.js'

export const SESSION_COOKIE = 'pausa_session'
export const SESSION_MAX_AGE_SECONDS = 3 * 60 * 60 // 3 horas

export interface AuthUser {
  id: number
  username: string
  name: string
  email: string
  active: boolean
  permissions: string[]
}

export type AuthEnv = {
  Variables: {
    user: AuthUser
    sessionId: number
  }
}

export function setSessionCookie<E extends Env>(
  c: Context<E>,
  token: string
): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_MAX_AGE_SECONDS
  })
}

export function clearSessionCookie<E extends Env>(c: Context<E>): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
}

export async function loadPermissions(userId: number): Promise<string[]> {
  const result = await pool.query<{ code: string }>(
    `SELECT p.code
     FROM permissions p
     JOIN users_permissions up ON up.permission_id = p.id
     WHERE up.user_id = $1
     ORDER BY p.code`,
    [userId]
  )
  return result.rows.map((row) => row.code)
}

interface SessionRow {
  session_id: number
  id: number
  username: string
  name: string
  email: string
  active: boolean
}

export const requireAuth = defineMiddleware<AuthEnv>(async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE)

  if (!token) {
    clearSessionCookie(c)
    return c.json({ error: 'No autenticado' }, 401)
  }

  const result = await pool.query<SessionRow>(
    `SELECT s.id AS session_id, u.id, u.username, u.name, u.email, u.active
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires > NOW()
       AND u.active = TRUE`,
    [hashToken(token)]
  )

  const row = result.rows[0]
  if (!row) {
    clearSessionCookie(c)
    return c.json({ error: 'Sesión inválida o expirada' }, 401)
  }

  // Expiración deslizante: cada request válida extiende la sesión 3 horas
  await pool.query(
    `UPDATE sessions SET expires = NOW() + INTERVAL '3 hours' WHERE id = $1`,
    [row.session_id]
  )
  setSessionCookie(c, token)

  const permissions = await loadPermissions(row.id)

  c.set('user', {
    id: row.id,
    username: row.username,
    name: row.name,
    email: row.email,
    active: row.active,
    permissions
  })
  c.set('sessionId', row.session_id)

  await next()
})

export function requirePermission(code: string) {
  return defineMiddleware<AuthEnv>(async (c, next) => {
    const user = c.get('user')
    if (!user.permissions.includes(code)) {
      return c.json(
        { error: 'No tenés permisos para realizar esta acción' },
        403
      )
    }
    await next()
  })
}
