import 'dotenv/config'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { pool } from './db.js'
import { accountRoutes } from './routes/account.js'
import { authRoutes } from './routes/auth.js'
import { usersRoutes } from './routes/users.js'

const app = new Hono()

app.use(
  '*',
  cors({
    origin: ['http://localhost:4321', 'http://localhost:5173'],
    credentials: true
  })
)

app.get('/health', async (c) => {
  try {
    const result = await pool.query<{ time: Date }>('SELECT NOW() AS time')
    return c.json({
      status: 'ok',
      db: 'connected',
      time: result.rows[0]?.time ?? null
    })
  } catch (error) {
    console.error('Error conectando a PostgreSQL:', error)
    return c.json({ status: 'error', db: 'disconnected' }, 500)
  }
})

app.route('/auth', authRoutes)
app.route('/account', accountRoutes)
app.route('/users', usersRoutes)

const port = Number(process.env.PORT) || 3000

serve({
  fetch: app.fetch,
  port
})

console.log(`Servidor corriendo en http://localhost:${port}`)
