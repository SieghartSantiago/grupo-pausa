import type pg from 'pg'
import { pool } from '../db.js'

export type HistoryModule = 'users' | 'news' | 'services'
export type HistoryAction = 'CREATE' | 'UPDATE' | 'DELETE'

export interface RecordHistoryInput {
  userId: number
  userUsername: string
  module: HistoryModule
  serviceId?: number | null
  action: HistoryAction
  before?: unknown
  after?: unknown
}

export async function recordHistory(
  input: RecordHistoryInput,
  executor: pg.Pool | pg.PoolClient = pool
): Promise<void> {
  await executor.query(
    `INSERT INTO history (user_id, user_username, module, service_id, action, before, after)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
    [
      input.userId,
      input.userUsername,
      input.module,
      input.serviceId ?? null,
      input.action,
      input.before !== undefined && input.before !== null
        ? JSON.stringify(input.before)
        : null,
      input.after !== undefined && input.after !== null
        ? JSON.stringify(input.after)
        : null
    ]
  )
}
