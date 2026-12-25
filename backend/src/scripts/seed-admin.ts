import 'dotenv/config'
import { pool } from '../db.js'
import { hashPassword } from '../lib/crypto.js'

async function seedAdmin() {
  const username = process.env.ADMIN_USERNAME || 'admin'
  const name = process.env.ADMIN_NAME || 'Administrador'
  const email = process.env.ADMIN_EMAIL || 'admin@grupopausa.ar'
  const password = process.env.ADMIN_PASSWORD || 'admin1234'

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const passwordHash = await hashPassword(password)

    const userResult = await client.query<{ id: number }>(
      `INSERT INTO users (username, name, password_hash, email, active)
       VALUES ($1, $2, $3, $4, TRUE)
       ON CONFLICT (username) DO UPDATE
       SET password_hash = EXCLUDED.password_hash,
           active = TRUE
       RETURNING id`,
      [username, name, passwordHash, email]
    )

    const userRow = userResult.rows[0]
    if (!userRow)
      throw new Error('No se pudo crear u obtener el usuario administrador')

    const userId = userRow.id

    await client.query(
      `INSERT INTO users_permissions (user_id, permission_id)
       SELECT $1, id FROM permissions
       ON CONFLICT DO NOTHING`,
      [userId]
    )

    await client.query('COMMIT')
    console.log(
      `Usuario administrador '${username}' listo con todos los permisos.`
    )
  } catch (error) {
    await client.query('ROLLBACK')
    console.error('Error ejecutando seed-admin:', error)
    process.exitCode = 1
  } finally {
    client.release()
    await pool.end()
  }
}

seedAdmin()
