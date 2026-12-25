import { Hono } from 'hono'
import { pool } from '../db.js'
import { generateSessionToken, verifyPassword } from '../lib/crypto.js'
import { readJsonObject } from '../lib/http.js'
import {
  type AuthEnv,
  clearSessionCookie,
  loadPermissions,
  requireAuth,
  setSessionCookie
} from '../middleware/auth.js'

export const authRoutes = new Hono<AuthEnv>()

interface LoginRow {
  id: number
  username: string
  name: string
  email: string
  active: boolean
  password_hash: string
}

authRoutes.post('/login', async (c) => {
  const body = (await readJsonObject(c.req)) ?? {}

  const username = typeof body.username === 'string' ? body.username.trim() : ''
  const password = typeof body.password === 'string' ? body.password : ''

  if (!username || !password) {
    return c.json({ error: 'Ingresá tu usuario y contraseña' }, 400)
  }

  const result = await pool.query<LoginRow>(
    `SELECT id, username, name, email, active, password_hash
     FROM users
     WHERE username = $1`,
    [username]
  )

  const row = result.rows[0]
  const isValid = row
    ? await verifyPassword(password, row.password_hash)
    : false

  if (!row || !isValid) {
    return c.json({ error: 'Usuario o contraseña incorrectos' }, 401)
  }

  if (!row.active) {
    return c.json({ error: 'La cuenta está desactivada' }, 403)
  }

  const { token, tokenHash } = generateSessionToken()

  await pool.query(
    `INSERT INTO sessions (user_id, token_hash, expires)
     VALUES ($1, $2, NOW() + INTERVAL '3 hours')`,
    [row.id, tokenHash]
  )

  setSessionCookie(c, token)

  const permissions = await loadPermissions(row.id)

  return c.json({
    user: {
      id: row.id,
      username: row.username,
      name: row.name,
      email: row.email,
      active: row.active,
      permissions
    }
  })
})

authRoutes.post('/logout', requireAuth, async (c) => {
  await pool.query(`UPDATE sessions SET revoked_at = NOW() WHERE id = $1`, [
    c.get('sessionId')
  ])
  clearSessionCookie(c)
  return c.json({ ok: true })
})

authRoutes.get('/me', requireAuth, (c) => {
  return c.json({ user: c.get('user') })
})
