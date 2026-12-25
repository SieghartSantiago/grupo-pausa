import { Hono } from 'hono'
import { pool } from '../db.js'
import { hashPassword, verifyPassword } from '../lib/crypto.js'
import { isPgUniqueError, readJsonObject } from '../lib/http.js'
import { recordHistory } from '../lib/history.js'
import { type AuthEnv, requireAuth } from '../middleware/auth.js'

export const accountRoutes = new Hono<AuthEnv>()

accountRoutes.use('*', requireAuth)

accountRoutes.patch('/username', async (c) => {
  const actor = c.get('user')
  const body = (await readJsonObject(c.req)) ?? {}
  const newUsername =
    typeof body.username === 'string' ? body.username.trim() : ''

  if (newUsername.length < 3 || newUsername.length > 60) {
    return c.json(
      { error: 'El nombre de usuario debe tener entre 3 y 60 caracteres' },
      400
    )
  }

  if (newUsername === actor.username) {
    return c.json({ user: actor })
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    await client.query(`UPDATE users SET username = $1 WHERE id = $2`, [
      newUsername,
      actor.id
    ])

    await recordHistory(
      {
        userId: actor.id,
        userUsername: actor.username,
        module: 'users',
        action: 'UPDATE',
        before: { id: actor.id, username: actor.username },
        after: { id: actor.id, username: newUsername }
      },
      client
    )

    await client.query('COMMIT')
    return c.json({ user: { ...actor, username: newUsername } })
  } catch (error) {
    await client.query('ROLLBACK')
    if (isPgUniqueError(error)) {
      return c.json({ error: 'Ese nombre de usuario ya está en uso' }, 409)
    }
    console.error('Error actualizando username:', error)
    return c.json({ error: 'Error interno al actualizar usuario' }, 500)
  } finally {
    client.release()
  }
})

accountRoutes.patch('/password', async (c) => {
  const actor = c.get('user')
  const currentSessionId = c.get('sessionId')
  const body = (await readJsonObject(c.req)) ?? {}

  const currentPassword =
    typeof body.currentPassword === 'string' ? body.currentPassword : ''
  const newPassword =
    typeof body.newPassword === 'string' ? body.newPassword : ''

  if (!currentPassword || newPassword.length < 8) {
    return c.json(
      {
        error:
          'Ingresá tu contraseña actual y una nueva de al menos 8 caracteres'
      },
      400
    )
  }

  const result = await pool.query<{ password_hash: string }>(
    `SELECT password_hash FROM users WHERE id = $1`,
    [actor.id]
  )

  const row = result.rows[0]
  if (!row) {
    return c.json({ error: 'Usuario no encontrado' }, 404)
  }

  const isValid = await verifyPassword(currentPassword, row.password_hash)
  if (!isValid) {
    return c.json({ error: 'La contraseña actual es incorrecta' }, 401)
  }

  const newHash = await hashPassword(newPassword)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    await client.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [
      newHash,
      actor.id
    ])

    // Revocar otras sesiones activas manteniendo la actual
    await client.query(
      `UPDATE sessions
       SET revoked_at = NOW()
       WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
      [actor.id, currentSessionId]
    )

    await client.query('COMMIT')
    return c.json({ ok: true })
  } catch (error) {
    await client.query('ROLLBACK')
    console.error('Error actualizando contraseña:', error)
    return c.json({ error: 'Error interno al cambiar contraseña' }, 500)
  } finally {
    client.release()
  }
})
