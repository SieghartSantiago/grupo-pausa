import { Hono } from 'hono'
import type pg from 'pg'
import { pool } from '../db.js'
import { hashPassword } from '../lib/crypto.js'
import { isPgUniqueError, readJsonObject } from '../lib/http.js'
import { recordHistory } from '../lib/history.js'
import {
  type AuthEnv,
  requireAuth,
  requirePermission
} from '../middleware/auth.js'

export const usersRoutes = new Hono<AuthEnv>()

usersRoutes.use('*', requireAuth, requirePermission('users:manage'))

interface UserSnapshot {
  id: number
  username: string
  name: string
  email: string
  active: boolean
  permissions: string[]
}

async function getUserSnapshot(
  executor: pg.Pool | pg.PoolClient,
  userId: number
): Promise<UserSnapshot | null> {
  const result = await executor.query<UserSnapshot>(
    `SELECT
       u.id,
       u.username,
       u.name,
       u.email,
       u.active,
       COALESCE(
         ARRAY_AGG(p.code ORDER BY p.code) FILTER (WHERE p.code IS NOT NULL),
         '{}'
       ) AS permissions
     FROM users u
     LEFT JOIN users_permissions up ON up.user_id = u.id
     LEFT JOIN permissions p ON p.id = up.permission_id
     WHERE u.id = $1
     GROUP BY u.id`,
    [userId]
  )

  return result.rows[0] ?? null
}

async function resolvePermissionIds(
  executor: pg.Pool | pg.PoolClient,
  codes: string[]
): Promise<{ ids: number[]; invalid: string[] }> {
  const uniqueCodes = [...new Set(codes)]
  if (uniqueCodes.length === 0) {
    return { ids: [], invalid: [] }
  }

  const result = await executor.query<{ id: number; code: string }>(
    `SELECT id, code FROM permissions WHERE code = ANY($1::varchar[])`,
    [uniqueCodes]
  )

  const foundMap = new Map(result.rows.map((r) => [r.code, r.id]))
  const invalid = uniqueCodes.filter((code) => !foundMap.has(code))
  const ids = result.rows.map((r) => r.id)

  return { ids, invalid }
}

// Catálogo de permisos disponibles (útil para el formulario del panel)
usersRoutes.get('/permissions', async (c) => {
  const result = await pool.query<{
    id: number
    code: string
    description: string
  }>(`SELECT id, code, description FROM permissions ORDER BY id ASC`)

  return c.json({ permissions: result.rows })
})

// Historial de cambios de usuarios
usersRoutes.get('/history', async (c) => {
  const limitParam = Number(c.req.query('limit') ?? 50)
  const offsetParam = Number(c.req.query('offset') ?? 0)
  const limit = Number.isInteger(limitParam)
    ? Math.min(Math.max(limitParam, 1), 100)
    : 50
  const offset =
    Number.isInteger(offsetParam) && offsetParam >= 0 ? offsetParam : 0

  const result = await pool.query(
    `SELECT id, user_id, user_username, action, before, after, created_at
     FROM history
     WHERE module = 'users'
     ORDER BY created_at DESC, id DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  )

  return c.json({ history: result.rows })
})

// Listar usuarios
usersRoutes.get('/', async (c) => {
  const result = await pool.query<UserSnapshot & { created_at: string }>(
    `SELECT
       u.id,
       u.username,
       u.name,
       u.email,
       u.active,
       u.created_at,
       COALESCE(
         ARRAY_AGG(p.code ORDER BY p.code) FILTER (WHERE p.code IS NOT NULL),
         '{}'
       ) AS permissions
     FROM users u
     LEFT JOIN users_permissions up ON up.user_id = u.id
     LEFT JOIN permissions p ON p.id = up.permission_id
     GROUP BY u.id
     ORDER BY u.id ASC`
  )

  return c.json({ users: result.rows })
})

// Crear usuario
usersRoutes.post('/', async (c) => {
  const actor = c.get('user')
  const body = (await readJsonObject(c.req)) ?? {}

  const username = typeof body.username === 'string' ? body.username.trim() : ''
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const email =
    typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const active = typeof body.active === 'boolean' ? body.active : true
  const permissions: string[] = Array.isArray(body.permissions)
    ? body.permissions.filter(
        (p: unknown): p is string => typeof p === 'string'
      )
    : []

  if (
    username.length < 3 ||
    username.length > 60 ||
    name.length < 1 ||
    name.length > 60 ||
    !email.includes('@') ||
    password.length < 8
  ) {
    return c.json(
      {
        error:
          'Datos inválidos (revisá usuario, nombre, email y contraseña de mínimo 8 caracteres)'
      },
      400
    )
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const { ids: permissionIds, invalid } = await resolvePermissionIds(
      client,
      permissions
    )
    if (invalid.length > 0) {
      await client.query('ROLLBACK')
      return c.json(
        { error: `Permisos inexistentes: ${invalid.join(', ')}` },
        400
      )
    }

    const passwordHash = await hashPassword(password)

    const insertResult = await client.query<{ id: number }>(
      `INSERT INTO users (username, name, password_hash, email, active)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [username, name, passwordHash, email, active]
    )

    const createdRow = insertResult.rows[0]
    if (!createdRow) {
      throw new Error('No se pudo crear el usuario')
    }

    for (const permId of permissionIds) {
      await client.query(
        `INSERT INTO users_permissions (user_id, permission_id)
         VALUES ($1, $2)`,
        [createdRow.id, permId]
      )
    }

    const after = await getUserSnapshot(client, createdRow.id)

    await recordHistory(
      {
        userId: actor.id,
        userUsername: actor.username,
        module: 'users',
        action: 'CREATE',
        before: null,
        after
      },
      client
    )

    await client.query('COMMIT')
    return c.json({ user: after }, 201)
  } catch (error) {
    await client.query('ROLLBACK')
    if (isPgUniqueError(error)) {
      return c.json(
        { error: 'El nombre de usuario o el email ya están registrados' },
        409
      )
    }
    console.error('Error creando usuario:', error)
    return c.json({ error: 'Error interno al crear usuario' }, 500)
  } finally {
    client.release()
  }
})

// Editar usuario (username, nombre, email, active, permisos y contraseña opcional)
usersRoutes.patch('/:id', async (c) => {
  const actor = c.get('user')
  const targetId = Number(c.req.param('id'))
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return c.json({ error: 'ID de usuario inválido' }, 400)
  }

  const body = await readJsonObject(c.req)
  if (!body) {
    return c.json({ error: 'Cuerpo JSON inválido' }, 400)
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const before = await getUserSnapshot(client, targetId)
    if (!before) {
      await client.query('ROLLBACK')
      return c.json({ error: 'Usuario no encontrado' }, 404)
    }

    const nextUsername =
      typeof body.username === 'string' ? body.username.trim() : before.username
    const nextName =
      typeof body.name === 'string' ? body.name.trim() : before.name
    const nextEmail =
      typeof body.email === 'string'
        ? body.email.trim().toLowerCase()
        : before.email
    const nextActive =
      typeof body.active === 'boolean' ? body.active : before.active

    if (
      nextUsername.length < 3 ||
      nextUsername.length > 60 ||
      nextName.length < 1 ||
      nextName.length > 60 ||
      !nextEmail.includes('@')
    ) {
      await client.query('ROLLBACK')
      return c.json({ error: 'Datos de usuario inválidos' }, 400)
    }

    // Evitar auto-bloqueo del administrador actual
    if (targetId === actor.id && !nextActive) {
      await client.query('ROLLBACK')
      return c.json({ error: 'No podés desactivar tu propia cuenta' }, 400)
    }

    let nextPermissionIds: number[] | null = null
    if (Array.isArray(body.permissions)) {
      const codes = body.permissions.filter(
        (p: unknown): p is string => typeof p === 'string'
      )
      if (targetId === actor.id && !codes.includes('users:manage')) {
        await client.query('ROLLBACK')
        return c.json(
          { error: 'No podés quitarte el permiso de administrar usuarios' },
          400
        )
      }

      const { ids, invalid } = await resolvePermissionIds(client, codes)
      if (invalid.length > 0) {
        await client.query('ROLLBACK')
        return c.json(
          { error: `Permisos inexistentes: ${invalid.join(', ')}` },
          400
        )
      }
      nextPermissionIds = ids
    }

    let newPasswordHash: string | null = null
    if (typeof body.password === 'string' && body.password.length > 0) {
      if (body.password.length < 8) {
        await client.query('ROLLBACK')
        return c.json(
          { error: 'La contraseña debe tener al menos 8 caracteres' },
          400
        )
      }
      newPasswordHash = await hashPassword(body.password)
    }

    await client.query(
      `UPDATE users
       SET username = $1,
           name = $2,
           email = $3,
           active = $4,
           password_hash = COALESCE($5, password_hash)
       WHERE id = $6`,
      [nextUsername, nextName, nextEmail, nextActive, newPasswordHash, targetId]
    )

    if (nextPermissionIds !== null) {
      await client.query(`DELETE FROM users_permissions WHERE user_id = $1`, [
        targetId
      ])
      for (const permId of nextPermissionIds) {
        await client.query(
          `INSERT INTO users_permissions (user_id, permission_id)
           VALUES ($1, $2)`,
          [targetId, permId]
        )
      }
    }

    // Si se desactiva o se resetea la contraseña, revocar sesiones activas
    // (si es el propio usuario, se conserva la sesión actual)
    if (!nextActive || newPasswordHash !== null) {
      await client.query(
        `UPDATE sessions
         SET revoked_at = NOW()
         WHERE user_id = $1
           AND revoked_at IS NULL
           AND ($2::int IS NULL OR id <> $2::int)`,
        [targetId, targetId === actor.id ? c.get('sessionId') : null]
      )
    }

    const after = await getUserSnapshot(client, targetId)

    await recordHistory(
      {
        userId: actor.id,
        userUsername: actor.username,
        module: 'users',
        action: 'UPDATE',
        before,
        after: newPasswordHash ? { ...after, password_reset: true } : after
      },
      client
    )

    await client.query('COMMIT')
    return c.json({ user: after })
  } catch (error) {
    await client.query('ROLLBACK')
    if (isPgUniqueError(error)) {
      return c.json(
        { error: 'El nombre de usuario o el email ya están registrados' },
        409
      )
    }
    console.error('Error editando usuario:', error)
    return c.json({ error: 'Error interno al editar usuario' }, 500)
  } finally {
    client.release()
  }
})

// Eliminar usuario
usersRoutes.delete('/:id', async (c) => {
  const actor = c.get('user')
  const targetId = Number(c.req.param('id'))
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return c.json({ error: 'ID de usuario inválido' }, 400)
  }

  if (targetId === actor.id) {
    return c.json({ error: 'No podés eliminar tu propia cuenta' }, 400)
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const before = await getUserSnapshot(client, targetId)
    if (!before) {
      await client.query('ROLLBACK')
      return c.json({ error: 'Usuario no encontrado' }, 404)
    }

    await client.query(`DELETE FROM users WHERE id = $1`, [targetId])

    await recordHistory(
      {
        userId: actor.id,
        userUsername: actor.username,
        module: 'users',
        action: 'DELETE',
        before,
        after: null
      },
      client
    )

    await client.query('COMMIT')
    return c.json({ ok: true })
  } catch (error) {
    await client.query('ROLLBACK')
    console.error('Error eliminando usuario:', error)
    return c.json({ error: 'Error interno al eliminar usuario' }, 500)
  } finally {
    client.release()
  }
})
