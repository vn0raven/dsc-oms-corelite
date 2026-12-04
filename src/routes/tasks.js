import crypto from 'node:crypto';
import express from 'express';
import { ApiError, asyncHandler, logActivity, withTransaction } from '../db.js';
import { blockAdviserWrites, requireRoles } from '../auth.js';

const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];

function taskPermissions(task, user) {
  if (!user || user.role === 'Admin' || user.role === 'Adviser') {
    return { canEdit: false, canAssign: false, canAdvance: false, canArchive: false, canRestore: false, canDelete: false };
  }
  const isLead = user.role === 'Lead';
  const isDeptExec = user.role === 'Executive' && user.departmentId === task.departmentId;
  const isManager = isLead || isDeptExec;
  const isAssignee = task.assigneeId === user.id;

  return {
    canEdit: isManager && ['Created', 'Assigned', 'Ongoing'].includes(task.status),
    canAssign: isManager && ['Created', 'Assigned'].includes(task.status),
    canAdvance: (isManager || isAssignee) && ['Assigned', 'Ongoing'].includes(task.status),
    canArchive: isManager && task.status === 'Completed',
    canRestore: isManager && task.status === 'Archived',
    canDelete: isLead && task.status === 'Created',
  };
}

export function createTasksRouter(pool) {
  const router = express.Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const { rows } = await pool.query(`
        SELECT
          t.id,
          t.title,
          t.description,
          t.department_id AS "departmentId",
          d.name AS "departmentName",
          t.event_id AS "eventId",
          e.name AS "eventName",
          t.assignee_id AS "assigneeId",
          au.name AS "assigneeName",
          t.created_by AS "createdBy",
          cu.name AS "createdByName",
          t.priority,
          t.status,
          t.progress,
          TO_CHAR(t.deadline, 'YYYY-MM-DD') AS deadline,
          t.completed_at AS "completedAt",
          t.archived_at AS "archivedAt",
          t.created_at AS "createdAt",
          t.updated_at AS "updatedAt"
        FROM tasks t
        JOIN departments d ON d.id = t.department_id
        JOIN users cu ON cu.id = t.created_by
        LEFT JOIN events e ON e.id = t.event_id
        LEFT JOIN users au ON au.id = t.assignee_id
        ORDER BY t.created_at DESC
      `);

      res.json({
        tasks: rows.map((t) => ({ ...t, permissions: taskPermissions(t, req.user) })),
      });
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const { rows } = await pool.query(
        `SELECT
           t.id, t.title, t.description,
           t.department_id AS "departmentId", d.name AS "departmentName",
           t.event_id AS "eventId", e.name AS "eventName",
           t.assignee_id AS "assigneeId", au.name AS "assigneeName",
           t.created_by AS "createdBy", cu.name AS "createdByName",
           t.priority, t.status, t.progress,
           TO_CHAR(t.deadline, 'YYYY-MM-DD') AS deadline,
           t.created_at AS "createdAt", t.updated_at AS "updatedAt"
         FROM tasks t
         JOIN departments d ON d.id = t.department_id
         JOIN users cu ON cu.id = t.created_by
         LEFT JOIN events e ON e.id = t.event_id
         LEFT JOIN users au ON au.id = t.assignee_id
         WHERE t.id = $1`,
        [req.params.id]
      );
      if (!rows.length) throw new ApiError(404, 'TASK_NOT_FOUND', 'Task not found.');
      const task = rows[0];
      const { rows: activity } = await pool.query(
        `SELECT id, occurred_at AS "occurredAt", actor_name AS "actorName", actor_role AS "actorRole", action, details
         FROM activity_log
         WHERE reference_type = 'TASK' AND reference_id = $1
         ORDER BY occurred_at DESC
         LIMIT 25`,
        [req.params.id]
      );
      res.json({ task: { ...task, permissions: taskPermissions(task, req.user) }, activity });
    })
  );

  router.post(
    '/',
    blockAdviserWrites,
    requireRoles('Lead', 'Executive'),
    asyncHandler(async (req, res) => {
      const title = String(req.body?.title || '').trim();
      const description = req.body?.description ? String(req.body.description).trim() : null;
      const departmentId = String(req.body?.departmentId || req.user.departmentId || '').trim();
      const eventId = req.body?.eventId ? String(req.body.eventId).trim() : null;
      const assigneeId = req.body?.assigneeId ? String(req.body.assigneeId).trim() : null;
      const priority = PRIORITIES.includes(req.body?.priority) ? req.body.priority : 'Medium';
      const deadline = req.body?.deadline ? String(req.body.deadline).trim() : null;

      if (title.length < 3 || title.length > 200) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Task title must be between 3 and 200 characters.');
      }
      if (req.user.role === 'Executive' && departmentId !== req.user.departmentId) {
        throw new ApiError(403, 'FORBIDDEN', 'Executives can only create tasks for their own department.');
      }

      const { rows: deptRows } = await pool.query("SELECT id FROM departments WHERE id = $1 AND status = 'Active'", [departmentId]);
      if (!deptRows.length) throw new ApiError(400, 'DEPARTMENT_INVALID', 'Selected department must be Active.');

      if (assigneeId) {
        const { rows: userRows } = await pool.query(
          "SELECT id, role, department_id FROM users WHERE id = $1 AND status = 'Active'",
          [assigneeId]
        );
        if (!userRows.length || ['Admin', 'Adviser'].includes(userRows[0].role)) {
          throw new ApiError(400, 'ASSIGNEE_INVALID', 'Assignee must be an Active operational member or officer.');
        }
        if (req.user.role === 'Executive' && !eventId && userRows[0].department_id !== req.user.departmentId) {
          throw new ApiError(403, 'FORBIDDEN', 'Executives can only assign own-department members to non-Event tasks.');
        }
      }

      const initialStatus = assigneeId ? 'Assigned' : 'Created';
      const id = `task_${crypto.randomUUID().slice(0, 8)}`;

      const task = await withTransaction(pool, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO tasks (id, title, description, department_id, event_id, assignee_id, created_by, priority, status, deadline)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id, title, description, department_id AS "departmentId", event_id AS "eventId",
                     assignee_id AS "assigneeId", priority, status, progress, TO_CHAR(deadline, 'YYYY-MM-DD') AS deadline, created_at AS "createdAt"`,
          [id, title, description, departmentId, eventId, assigneeId, req.user.id, priority, initialStatus, deadline]
        );
        await logActivity(client, req.user, 'TASK_CREATED', 'TASK', id, { title, departmentId, status: initialStatus });
        return rows[0];
      });

      res.status(201).json({ task });
    })
  );

  router.patch(
    '/:id',
    blockAdviserWrites,
    asyncHandler(async (req, res) => {
      if (req.user.role === 'Admin') {
        throw new ApiError(403, 'FORBIDDEN', 'Admin accounts cannot modify operational tasks (Separation of Duties).');
      }
      const task = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
        if (!existing.length) throw new ApiError(404, 'TASK_NOT_FOUND', 'Task not found.');
        const cur = existing[0];

        const isLead = req.user.role === 'Lead';
        const isDeptExec = req.user.role === 'Executive' && req.user.departmentId === cur.department_id;
        const isManager = isLead || isDeptExec;
        const isAssignee = cur.assignee_id === req.user.id;

        if (!isManager && !isAssignee) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to update this task.');
        }
        if (cur.status === 'Archived') {
          throw new ApiError(409, 'TASK_ARCHIVED', 'Archived tasks are read-only; restore the task before editing.');
        }

        let nextTitle = cur.title;
        let nextDesc = cur.description;
        let nextPriority = cur.priority;
        let nextDeadline = cur.deadline;
        let nextAssignee = cur.assignee_id;
        let nextStatus = cur.status;
        let nextProgress = cur.progress;

        if (isManager) {
          if (req.body?.title !== undefined) {
            nextTitle = String(req.body.title).trim();
            if (nextTitle.length < 3 || nextTitle.length > 200) {
              throw new ApiError(400, 'VALIDATION_ERROR', 'Task title must be between 3 and 200 characters.');
            }
          }
          if (req.body?.description !== undefined) nextDesc = req.body.description ? String(req.body.description).trim() : null;
          if (req.body?.priority !== undefined && PRIORITIES.includes(req.body.priority)) nextPriority = req.body.priority;
          if (req.body?.deadline !== undefined) nextDeadline = req.body.deadline || null;
          if (req.body?.assigneeId !== undefined) {
            nextAssignee = req.body.assigneeId || null;
            if (nextAssignee) {
              const { rows: usrs } = await client.query("SELECT id, role, department_id FROM users WHERE id = $1 AND status = 'Active'", [nextAssignee]);
              if (!usrs.length || ['Admin', 'Adviser'].includes(usrs[0].role)) {
                throw new ApiError(400, 'ASSIGNEE_INVALID', 'Assignee must be Active and an operational role.');
              }
              if (req.user.role === 'Executive' && !cur.event_id && usrs[0].department_id !== req.user.departmentId) {
                throw new ApiError(403, 'FORBIDDEN', 'Executives can only assign own-department members to non-Event tasks.');
              }
              if (cur.status === 'Created') nextStatus = 'Assigned';
            } else if (cur.status === 'Assigned') {
              nextStatus = 'Created';
            }
          }
        }

        if (req.body?.status !== undefined) {
          const requestedStatus = String(req.body.status);
          if (!isManager && requestedStatus !== cur.status) {
            const allowedSelfService =
              (cur.status === 'Assigned' && requestedStatus === 'Ongoing') ||
              (cur.status === 'Ongoing' && (requestedStatus === 'Completed' || requestedStatus === 'Assigned'));
            if (!allowedSelfService) {
              throw new ApiError(
                403,
                'FORBIDDEN',
                'Assignees may only transition assigned tasks between Assigned, Ongoing, and Completed.'
              );
            }
          }
          nextStatus = requestedStatus;
        }
        if (req.body?.progress !== undefined) {
          const p = Number(req.body.progress);
          if (!Number.isInteger(p) || p < 0 || p > 100) {
            throw new ApiError(400, 'VALIDATION_ERROR', 'Progress must be an integer between 0 and 100.');
          }
          nextProgress = p;
        }
        if (nextStatus === 'Completed') nextProgress = 100;

        const { rows } = await client.query(
          `UPDATE tasks
           SET title = $1,
               description = $2,
               priority = $3,
               deadline = $4,
               assignee_id = $5,
               status = $6,
               progress = $7,
               completed_at = CASE WHEN $6 = 'Completed' AND completed_at IS NULL THEN NOW() ELSE completed_at END,
               updated_at = NOW()
           WHERE id = $8
           RETURNING id, title, description, department_id AS "departmentId", event_id AS "eventId",
                     assignee_id AS "assigneeId", priority, status, progress, TO_CHAR(deadline, 'YYYY-MM-DD') AS deadline`,
          [nextTitle, nextDesc, nextPriority, nextDeadline, nextAssignee, nextStatus, nextProgress, req.params.id]
        );
        await logActivity(client, req.user, 'TASK_UPDATED', 'TASK', req.params.id, {
          status: nextStatus,
          progress: nextProgress,
          assigneeId: nextAssignee,
        });
        return rows[0];
      });
      res.json({ task });
    })
  );

  router.post(
    '/:id/archive',
    blockAdviserWrites,
    requireRoles('Lead', 'Executive'),
    asyncHandler(async (req, res) => {
      const task = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
        if (!existing.length) throw new ApiError(404, 'TASK_NOT_FOUND', 'Task not found.');
        if (req.user.role === 'Executive' && existing[0].department_id !== req.user.departmentId) {
          throw new ApiError(403, 'FORBIDDEN', 'Executives may only archive tasks in their own department.');
        }
        if (existing[0].status !== 'Completed') {
          throw new ApiError(409, 'TASK_NOT_COMPLETED', 'Only Completed tasks can be archived.');
        }
        const { rows } = await client.query(
          `UPDATE tasks SET status = 'Archived', archived_at = NOW(), updated_at = NOW() WHERE id = $1
           RETURNING id, title, status`,
          [req.params.id]
        );
        await logActivity(client, req.user, 'TASK_ARCHIVED', 'TASK', req.params.id, { title: existing[0].title });
        return rows[0];
      });
      res.json({ task });
    })
  );

  router.post(
    '/:id/restore',
    blockAdviserWrites,
    requireRoles('Lead', 'Executive'),
    asyncHandler(async (req, res) => {
      const task = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
        if (!existing.length) throw new ApiError(404, 'TASK_NOT_FOUND', 'Task not found.');
        if (req.user.role === 'Executive' && existing[0].department_id !== req.user.departmentId) {
          throw new ApiError(403, 'FORBIDDEN', 'Executives may only restore tasks in their own department.');
        }
        if (existing[0].status !== 'Archived') {
          throw new ApiError(409, 'TASK_NOT_ARCHIVED', 'Only Archived tasks can be restored.');
        }
        const { rows } = await client.query(
          `UPDATE tasks SET status = 'Completed', archived_at = NULL, updated_at = NOW() WHERE id = $1
           RETURNING id, title, status`,
          [req.params.id]
        );
        await logActivity(client, req.user, 'TASK_RESTORED', 'TASK', req.params.id, { title: existing[0].title });
        return rows[0];
      });
      res.json({ task });
    })
  );

  router.delete(
    '/:id',
    blockAdviserWrites,
    requireRoles('Lead'),
    asyncHandler(async (req, res) => {
      const result = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query('SELECT id, title, status FROM tasks WHERE id = $1', [req.params.id]);
        if (!existing.length) throw new ApiError(404, 'TASK_NOT_FOUND', 'Task not found.');
        if (existing[0].status !== 'Created') {
          throw new ApiError(
            409,
            'TASK_DELETE_NOT_SAFE',
            'Only unstarted Created tasks can be permanently deleted. Use Archive for completed tasks.'
          );
        }
        await client.query('DELETE FROM tasks WHERE id = $1', [req.params.id]);
        await logActivity(client, req.user, 'TASK_DELETED', 'TASK', req.params.id, {
          title: existing[0].title,
          status: existing[0].status,
        });
        return { id: req.params.id, deleted: true };
      });
      res.json(result);
    })
  );

  return router;
}
