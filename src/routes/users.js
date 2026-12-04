import crypto from 'node:crypto';
import express from 'express';
import { ApiError, asyncHandler, logActivity, withTransaction } from '../db.js';
import { blockAdviserWrites, hashPassword, requireRoles } from '../auth.js';

const ROLES = ['Admin', 'Adviser', 'Lead', 'Executive', 'Member'];

export function createUsersRouter(pool) {
  const router = express.Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const canSeeAllEmails = ['Admin', 'Adviser', 'Lead'].includes(req.user.role);
      const { rows } = await pool.query(
        `SELECT
          u.id,
          u.name,
          CASE WHEN $1::boolean OR u.id = $2 THEN u.email ELSE NULL END AS email,
          u.role,
          u.status,
          u.department_id AS "departmentId",
          d.name AS "departmentName",
          u.created_at AS "createdAt"
        FROM users u
        LEFT JOIN departments d ON d.id = u.department_id
        ORDER BY
          CASE u.role
            WHEN 'Admin' THEN 0
            WHEN 'Adviser' THEN 1
            WHEN 'Lead' THEN 2
            WHEN 'Executive' THEN 3
            ELSE 4
          END,
          u.name ASC`,
        [canSeeAllEmails, req.user.id]
      );
      res.json({ users: rows });
    })
  );

  router.post(
    '/',
    blockAdviserWrites,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
      const name = String(req.body?.name || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      const role = String(req.body?.role || 'Member');
      const password = String(req.body?.password || '');
      const isOrgWide = role === 'Admin' || role === 'Adviser';
      const departmentId = isOrgWide ? null : String(req.body?.departmentId || '').trim();

      if (name.length < 2 || !email.includes('@')) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Valid name and email are required.');
      }
      if (!ROLES.includes(role)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid role.');
      }
      if (password.length < 8) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Initial password must be at least 8 characters.');
      }
      if (!isOrgWide && !departmentId) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'All operational roles require an active department.');
      }

      if (departmentId) {
        const { rows: depts } = await pool.query("SELECT id FROM departments WHERE id = $1 AND status = 'Active'", [departmentId]);
        if (!depts.length) {
          throw new ApiError(400, 'DEPARTMENT_INVALID', 'Selected department must exist and be Active.');
        }
      }

      const cred = hashPassword(password);
      const id = `usr_${crypto.randomUUID().slice(0, 8)}`;

      const user = await withTransaction(pool, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO users (id, name, email, department_id, role, status, password_hash, password_salt, iterations)
           VALUES ($1, $2, $3, $4, $5, 'Active', $6, $7, $8)
           RETURNING id, name, email, role, status, department_id AS "departmentId", created_at AS "createdAt"`,
          [id, name, email, departmentId, role, cred.hash, cred.salt, cred.iterations]
        );
        await logActivity(client, req.user, 'USER_CREATED', 'USER', id, { name, email, role, departmentId });
        return rows[0];
      });

      res.status(201).json({ user });
    })
  );

  router.patch(
    '/:id/role',
    blockAdviserWrites,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
      const role = String(req.body?.role || '');
      if (!ROLES.includes(role)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid role.');
      }
      if (req.params.id === req.user.id && role !== 'Admin') {
        throw new ApiError(409, 'SELF_ACTION_BLOCKED', 'Admins cannot demote their own active account.');
      }
      const user = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query('SELECT id, role, department_id FROM users WHERE id = $1', [req.params.id]);
        if (!existing.length) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
        const isOrgWide = role === 'Admin' || role === 'Adviser';
        const nextDept = isOrgWide ? null : req.body?.departmentId || existing[0].department_id;
        if (!isOrgWide && !nextDept) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Converting to an operational role requires departmentId.');
        }
        if (!isOrgWide) {
          const { rows: activeDepts } = await client.query(
            "SELECT id FROM departments WHERE id = $1 AND status = 'Active'",
            [nextDept]
          );
          if (!activeDepts.length) {
            throw new ApiError(400, 'DEPARTMENT_INVALID', 'Selected department must exist and be Active.');
          }
        }
        const { rows } = await client.query(
          `UPDATE users SET role = $1, department_id = $2, updated_at = NOW()
           WHERE id = $3
           RETURNING id, name, email, role, status, department_id AS "departmentId"`,
          [role, nextDept, req.params.id]
        );
        await logActivity(client, req.user, 'USER_ROLE_CHANGED', 'USER', req.params.id, {
          from: existing[0].role,
          to: role,
        });
        return rows[0];
      });
      res.json({ user });
    })
  );

  router.patch(
    '/:id/status',
    blockAdviserWrites,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
      const status = req.body?.status;
      if (status !== 'Active' && status !== 'Inactive') {
        throw new ApiError(400, 'VALIDATION_ERROR', "Status must be 'Active' or 'Inactive'.");
      }
      if (req.params.id === req.user.id && status === 'Inactive') {
        throw new ApiError(409, 'SELF_ACTION_BLOCKED', 'Admins cannot deactivate their own active account.');
      }
      const user = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query('SELECT id, status FROM users WHERE id = $1', [req.params.id]);
        if (!existing.length) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
        const { rows } = await client.query(
          `UPDATE users SET status = $1, updated_at = NOW()
           WHERE id = $2
           RETURNING id, name, email, role, status, department_id AS "departmentId"`,
          [status, req.params.id]
        );
        if (status === 'Inactive') {
          await client.query('UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [req.params.id]);
        }
        await logActivity(client, req.user, 'USER_STATUS_CHANGED', 'USER', req.params.id, {
          from: existing[0].status,
          to: status,
        });
        return rows[0];
      });
      res.json({ user });
    })
  );

  return router;
}
