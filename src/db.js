import crypto from 'node:crypto';
import pg from 'pg';
import { requireEnv } from './env.js';

const { Pool } = pg;

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createPool(connectionString = requireEnv('DATABASE_URL')) {
  return new Pool({ connectionString });
}

export async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function logActivity(client, actor, action, referenceType, referenceId, details = null) {
  await client.query(
    `INSERT INTO activity_log (id, actor_user_id, actor_name, actor_role, action, reference_type, reference_id, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      `act_${crypto.randomUUID()}`,
      actor?.id ?? null,
      actor?.name ?? 'Anonymous',
      actor?.role ?? 'Guest',
      action,
      referenceType,
      referenceId,
      details ? JSON.stringify(details) : null,
    ]
  );
}

export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export function mapPgError(err) {
  if (!err || typeof err !== 'object') return null;
  if (err.code === '23505') {
    if (String(err.constraint || '').includes('ux_event_one_open_director')) {
      return new ApiError(409, 'EVENT_DIRECTOR_CONFLICT', 'This Event already has an open or accepted Event Director.');
    }
    if (String(err.constraint || '').includes('ux_event_user_open_appt')) {
      return new ApiError(409, 'APPOINTMENT_CONFLICT', 'This user already has an open appointment on this Event.');
    }
    if (String(err.constraint || '').includes('ux_departments_name')) {
      return new ApiError(409, 'DEPARTMENT_CONFLICT', 'A department with this name already exists.');
    }
    if (String(err.constraint || '').includes('ux_users_email')) {
      return new ApiError(409, 'USER_CONFLICT', 'An account with this email already exists.');
    }
    return new ApiError(409, 'CONFLICT', 'Duplicate record violates a uniqueness constraint.');
  }
  if (err.code === '23503') {
    return new ApiError(409, 'REFERENTIAL_CONFLICT', 'Record is still referenced by related operational or historical data.');
  }
  if (err.code === '23514') {
    return new ApiError(400, 'CONSTRAINT_VIOLATION', 'Submitted value violates a database check constraint.');
  }
  if (err.code === 'P0001') {
    const msg = String(err.message || 'Database trigger rejected this change.');
    return new ApiError(409, 'DB_GUARD_REJECTED', msg);
  }
  return null;
}
