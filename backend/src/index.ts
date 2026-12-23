import 'dotenv/config';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import pg from 'pg';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const app = new Hono();

app.use(
  '*',
  cors({
    origin: ['http://localhost:4321', 'http://localhost:5173'],
    credentials: true,
  })
);

app.get('/health', async (c) => {
  try {
    const result = await pool.query('SELECT NOW() AS time');
    return c.json({
      status: 'ok',
      db: 'connected',
      time: result.rows[0].time,
    });
  } catch (error) {
    console.error('Error conectando a PostgreSQL:', error);
    return c.json(
      {
        status: 'error',
        db: 'disconnected',
      },
      500
    );
  }
});

const port = Number(process.env.PORT) || 3000;

serve({
  fetch: app.fetch,
  port,
});

console.log(`Servidor corriendo en http://localhost:${port}`);
