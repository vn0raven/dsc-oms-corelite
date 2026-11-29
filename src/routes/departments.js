import crypto from 'node:crypto';
import express from 'express';
import { ApiError, asyncHandler, logActivity, withTransaction } from '../db.js';
import { blockAdviserWrites, requireRoles } from '../auth.js';

export function createDepartmentsRouter(pool) {
  const router = express.Router();

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const { rows } = await pool.query(`
        SELECT
          d.id,
          d.name,
          d.status,
          d.created_at AS "createdAt",
          COUNT(DISTINCT u.id)::int AS "memberCount",
          COUNT(DISTINCT t.id) FILTER (WHERE t.status <> 'Archived')::int AS "activeTaskCount"
        FROM departments d
        LEFT JOIN users u ON u.department_id = d.id AND u.status = 'Active'
        LEFT JOIN tasks t ON t.department_id = d.id
        GROUP BY d.id
        ORDER BY d.name ASC
      `);
      res.json({ departments: rows });
    })
  );

  router.post(
    '/',
    blockAdviserWrites,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
      const name = String(req.body?.name || '').trim();
      if (name.length < 2 || name.length > 100) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Department name must be between 2 and 100 characters.');
      }
      const id = `dept_${crypto.randomUUID().slice(0, 8)}`;
      const department = await withTransaction(pool, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO departments (id, name, status) VALUES ($1, $2, 'Active') RETURNING id, name, status, created_at AS "createdAt"`,
          [id, name]
        );
        await logActivity(client, req.user, 'DEPARTMENT_CREATED', 'DEPARTMENT', id, { name });
        return rows[0];
      });
      res.status(201).json({ department });
    })
  );

  router.patch(
    '/:id',
    blockAdviserWrites,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
      const name = String(req.body?.name || '').trim();
      if (name.length < 2 || name.length > 100) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Department name must be between 2 and 100 characters.');
      }
      const department = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query('SELECT id, name, status FROM departments WHERE id = $1', [req.params.id]);
        if (!existing.length) throw new ApiError(404, 'DEPARTMENT_NOT_FOUND', 'Department not found.');
        const { rows } = await client.query(
          `UPDATE departments SET name = $1 WHERE id = $2 RETURNING id, name, status, created_at AS "createdAt"`,
          [name, req.params.id]
        );
        await logActivity(client, req.user, 'DEPARTMENT_UPDATED', 'DEPARTMENT', req.params.id, {
          from: existing[0].name,
          to: name,
        });
        return rows[0];
      });
      res.json({ department });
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
      const department = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query('SELECT id, name, status FROM departments WHERE id = $1', [req.params.id]);
        if (!existing.length) throw new ApiError(404, 'DEPARTMENT_NOT_FOUND', 'Department not found.');

        if (status === 'Inactive') {
          const { rows: otherActive } = await client.query(
            `SELECT COUNT(*)::int AS cnt FROM departments WHERE status = 'Active' AND id <> $1`,
            [req.params.id]
          );
          if (otherActive[0].cnt < 1) {
            throw new ApiError(409, 'DEPARTMENT_CONFLICT', 'At least one active department must remain.');
          }
        }

        const { rows } = await client.query(
          `UPDATE departments SET status = $1 WHERE id = $2 RETURNING id, name, status, created_at AS "createdAt"`,
          [status, req.params.id]
        );
        await logActivity(client, req.user, 'DEPARTMENT_STATUS_CHANGED', 'DEPARTMENT', req.params.id, {
          from: existing[0].status,
          to: status,
        });
        return rows[0];
      });
      res.json({ department });
    })
  );

  router.delete(
    '/:id',
    blockAdviserWrites,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
      const result = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query('SELECT id, name, status FROM departments WHERE id = $1', [req.params.id]);
        if (!existing.length) throw new ApiError(404, 'DEPARTMENT_NOT_FOUND', 'Department not found.');

        const { rows: refs } = await client.query(
          `SELECT
             (SELECT COUNT(*)::int FROM users WHERE department_id = $1) AS users_cnt,
             (SELECT COUNT(*)::int FROM tasks WHERE department_id = $1) AS tasks_cnt,
             (SELECT COUNT(*)::int FROM dm_fact_department_monthly_tasks WHERE department_key = $1) AS facts_cnt`,
          [req.params.id]
        );
        const r = refs[0];
        if (r.users_cnt > 0 || r.tasks_cnt > 0 || r.facts_cnt > 0) {
          throw new ApiError(
            409,
            'DEPARTMENT_DELETE_NOT_SAFE',
            'Only an unused department with zero members, tasks, or analytics facts can be permanently deleted. Use Deactivate instead.'
          );
        }

        await client.query('DELETE FROM dm_dim_department WHERE department_key = $1', [req.params.id]);
        await client.query('DELETE FROM departments WHERE id = $1', [req.params.id]);
        await logActivity(client, req.user, 'DEPARTMENT_DELETED', 'DEPARTMENT', req.params.id, {
          name: existing[0].name,
        });
        return { id: req.params.id, deleted: true };
      });
      res.json(result);
    })
  );

  return router;
}
