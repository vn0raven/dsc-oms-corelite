import crypto from 'node:crypto';
import express from 'express';
import { ApiError, asyncHandler, logActivity, withTransaction } from '../db.js';
import { blockAdviserWrites, requireRoles } from '../auth.js';

const EVENT_STATUSES = ['Draft', 'Active', 'Completed', 'Cancelled'];
const APPT_ROLES = ['Event Director', 'Event Staff'];

export function createEventsRouter(pool) {
  const router = express.Router();

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const { rows } = await pool.query(`
        SELECT
          e.id,
          e.name,
          e.description,
          e.status,
          e.starts_at AS "startsAt",
          e.ends_at AS "endsAt",
          e.created_by AS "createdBy",
          e.created_at AS "createdAt",
          (SELECT COUNT(*)::int FROM event_appointments a WHERE a.event_id = e.id AND a.status = 'Accepted') AS "acceptedStaffCount",
          (SELECT COUNT(*)::int FROM tasks t WHERE t.event_id = e.id AND t.status <> 'Archived') AS "taskCount"
        FROM events e
        ORDER BY e.starts_at DESC NULLS LAST, e.created_at DESC
      `);
      res.json({ events: rows });
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const { rows: events } = await pool.query(
        `SELECT id, name, description, status, starts_at AS "startsAt", ends_at AS "endsAt", created_by AS "createdBy", created_at AS "createdAt"
         FROM events WHERE id = $1`,
        [req.params.id]
      );
      if (!events.length) throw new ApiError(404, 'EVENT_NOT_FOUND', 'Event not found.');
      const event = events[0];

      const [apptsRes, tasksRes] = await Promise.all([
        pool.query(
          `SELECT a.id, a.event_id AS "eventId", a.user_id AS "userId", u.name AS "userName", u.role AS "permanentRole",
                  d.name AS "departmentName", a.role, a.status, a.proposed_at AS "proposedAt", a.responded_at AS "respondedAt"
           FROM event_appointments a
           JOIN users u ON u.id = a.user_id
           LEFT JOIN departments d ON d.id = u.department_id
           WHERE a.event_id = $1
           ORDER BY CASE a.role WHEN 'Event Director' THEN 0 ELSE 1 END, a.proposed_at DESC`,
          [req.params.id]
        ),
        pool.query(
          `SELECT t.id, t.title, t.status, t.priority, t.progress, t.deadline, d.name AS "departmentName",
                  au.name AS "assigneeName", t.created_by AS "createdBy", t.created_at AS "createdAt"
           FROM tasks t
           JOIN departments d ON d.id = t.department_id
           LEFT JOIN users au ON au.id = t.assignee_id
           WHERE t.event_id = $1
           ORDER BY t.created_at DESC`,
          [req.params.id]
        ),
      ]);

      const acceptedDirector = apptsRes.rows.find(
        (a) => a.userId === req.user.id && a.status === 'Accepted' && a.role === 'Event Director'
      );
      const canManageEvent = req.user.role === 'Lead';
      const canCreateEventTask =
        !['Admin', 'Adviser'].includes(req.user.role) &&
        event.status === 'Active' &&
        (canManageEvent || Boolean(acceptedDirector));

      res.json({
        event: {
          ...event,
          canManageEvent,
          canCreateEventTask,
          viewerAppointment: apptsRes.rows.find((a) => a.userId === req.user.id) || null,
        },
        appointments: apptsRes.rows,
        tasks: tasksRes.rows,
      });
    })
  );

  router.post(
    '/',
    blockAdviserWrites,
    requireRoles('Lead'),
    asyncHandler(async (req, res) => {
      const name = String(req.body?.name || '').trim();
      const description = req.body?.description ? String(req.body.description).trim() : null;
      const status = String(req.body?.status || 'Draft');
      const startsAt = req.body?.startsAt || null;
      const endsAt = req.body?.endsAt || null;

      if (name.length < 3 || name.length > 160) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Event name must be between 3 and 160 characters.');
      }
      if (!EVENT_STATUSES.includes(status)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid event status.');
      }

      const id = `evt_${crypto.randomUUID().slice(0, 8)}`;
      const event = await withTransaction(pool, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO events (id, name, description, status, starts_at, ends_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, name, description, status, starts_at AS "startsAt", ends_at AS "endsAt", created_by AS "createdBy"`,
          [id, name, description, status, startsAt, endsAt, req.user.id]
        );
        await logActivity(client, req.user, 'EVENT_CREATED', 'EVENT', id, { name, status });
        return rows[0];
      });
      res.status(201).json({ event });
    })
  );

  router.patch(
    '/:id',
    blockAdviserWrites,
    requireRoles('Lead'),
    asyncHandler(async (req, res) => {
      const event = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query('SELECT * FROM events WHERE id = $1', [req.params.id]);
        if (!existing.length) throw new ApiError(404, 'EVENT_NOT_FOUND', 'Event not found.');
        const cur = existing[0];
        const nextStatus = req.body?.status ?? cur.status;
        if (!EVENT_STATUSES.includes(nextStatus)) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid event status.');
        }
        if (['Completed', 'Cancelled'].includes(cur.status) && nextStatus !== cur.status) {
          throw new ApiError(409, 'EVENT_STATE_LOCKED', `Cannot transition a ${cur.status} event to ${nextStatus}.`);
        }
        const nextName = req.body?.name !== undefined ? String(req.body.name).trim() : cur.name;
        const nextDesc = req.body?.description !== undefined ? String(req.body.description || '').trim() || null : cur.description;

        const { rows } = await client.query(
          `UPDATE events SET name = $1, description = $2, status = $3, updated_at = NOW()
           WHERE id = $4
           RETURNING id, name, description, status, starts_at AS "startsAt", ends_at AS "endsAt"`,
          [nextName, nextDesc, nextStatus, req.params.id]
        );
        if (['Completed', 'Cancelled'].includes(nextStatus) && nextStatus !== cur.status) {
          await client.query(
            `UPDATE event_appointments SET status = 'Ended', ended_at = NOW()
             WHERE event_id = $1 AND status IN ('Proposed', 'Accepted')`,
            [req.params.id]
          );
        }
        await logActivity(client, req.user, 'EVENT_UPDATED', 'EVENT', req.params.id, { status: nextStatus });
        return rows[0];
      });
      res.json({ event });
    })
  );

  // Concurrent Event Director lock proved via ux_event_one_open_director (23505 -> 409)
  router.post(
    '/:id/appointments',
    blockAdviserWrites,
    requireRoles('Lead'),
    asyncHandler(async (req, res) => {
      const userId = String(req.body?.userId || '').trim();
      const role = String(req.body?.role || '');
      if (!userId || !APPT_ROLES.includes(role)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Valid userId and role (Event Director or Event Staff) are required.');
      }

      const appointment = await withTransaction(pool, async (client) => {
        const { rows: evts } = await client.query('SELECT id, status FROM events WHERE id = $1', [req.params.id]);
        if (!evts.length) throw new ApiError(404, 'EVENT_NOT_FOUND', 'Event not found.');
        if (evts[0].status === 'Completed' || evts[0].status === 'Cancelled') {
          throw new ApiError(409, 'EVENT_CLOSED', 'Cannot appoint staff to a Completed or Cancelled Event.');
        }

        const { rows: usrs } = await client.query("SELECT id, role, status FROM users WHERE id = $1 AND status = 'Active'", [userId]);
        if (!usrs.length) throw new ApiError(400, 'USER_INVALID', 'Appointed user must be Active.');
        if (usrs[0].role === 'Admin' || usrs[0].role === 'Adviser') {
          throw new ApiError(400, 'SOD_VIOLATION', 'System Admin and Adviser accounts cannot hold operational Event appointments.');
        }

        const id = `appt_${crypto.randomUUID().slice(0, 8)}`;
        const { rows } = await client.query(
          `INSERT INTO event_appointments (id, event_id, user_id, role, status, proposed_by)
           VALUES ($1, $2, $3, $4, 'Proposed', $5)
           RETURNING id, event_id AS "eventId", user_id AS "userId", role, status, proposed_at AS "proposedAt"`,
          [id, req.params.id, userId, role, req.user.id]
        );
        await logActivity(client, req.user, 'EVENT_APPOINTMENT_PROPOSED', 'EVENT', req.params.id, { userId, role, apptId: id });
        return rows[0];
      });

      res.status(201).json({ appointment });
    })
  );

  router.patch(
    '/:id/appointments/:apptId',
    blockAdviserWrites,
    asyncHandler(async (req, res) => {
      if (req.user.role === 'Admin') {
        throw new ApiError(403, 'FORBIDDEN', 'Admin accounts cannot perform operational Event actions.');
      }
      const nextStatus = String(req.body?.status || '');
      if (!['Accepted', 'Declined', 'Ended'].includes(nextStatus)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Appointment status must be Accepted, Declined, or Ended.');
      }

      const appointment = await withTransaction(pool, async (client) => {
        const { rows: existing } = await client.query(
          'SELECT * FROM event_appointments WHERE id = $1 AND event_id = $2',
          [req.params.apptId, req.params.id]
        );
        if (!existing.length) throw new ApiError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found.');
        const cur = existing[0];

        if (nextStatus === 'Ended') {
          if (req.user.role !== 'Lead') {
            throw new ApiError(403, 'FORBIDDEN', 'Only the Lead may end an appointment.');
          }
          if (!['Proposed', 'Accepted'].includes(cur.status)) {
            throw new ApiError(409, 'CONFLICT', 'Only Proposed or Accepted appointments can be ended.');
          }
        } else {
          if (cur.user_id !== req.user.id) {
            throw new ApiError(403, 'FORBIDDEN', 'Only the appointed student can Accept or Decline.');
          }
          if (cur.status !== 'Proposed') {
            throw new ApiError(409, 'CONFLICT', 'Only Proposed appointments can be responded to.');
          }
        }

        const { rows } = await client.query(
          `UPDATE event_appointments
           SET status = $1,
               responded_at = CASE WHEN $1 IN ('Accepted', 'Declined') THEN NOW() ELSE responded_at END,
               ended_at = CASE WHEN $1 = 'Ended' THEN NOW() ELSE ended_at END
           WHERE id = $2
           RETURNING id, event_id AS "eventId", user_id AS "userId", role, status`,
          [nextStatus, cur.id]
        );
        await logActivity(client, req.user, `EVENT_APPOINTMENT_${nextStatus.toUpperCase()}`, 'EVENT', req.params.id, {
          apptId: cur.id,
          role: cur.role,
        });
        return rows[0];
      });

      res.json({ appointment });
    })
  );

  // Accepted Event Director (or Lead) creates an unassigned Event task atomically
  router.post(
    '/:id/tasks',
    blockAdviserWrites,
    asyncHandler(async (req, res) => {
      if (req.user.role === 'Admin') {
        throw new ApiError(403, 'FORBIDDEN', 'Admin accounts cannot create operational Event tasks (Separation of Duties).');
      }
      const title = String(req.body?.title || '').trim();
      const description = req.body?.description ? String(req.body.description).trim() : null;
      const priority = ['Low', 'Medium', 'High', 'Critical'].includes(req.body?.priority) ? req.body.priority : 'Medium';
      const deadline = req.body?.deadline ? String(req.body.deadline).trim() : null;
      const departmentId = String(req.body?.departmentId || req.user.departmentId || '').trim();

      if (title.length < 3 || title.length > 200) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Task title must be between 3 and 200 characters.');
      }
      if (!departmentId) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Department is required.');
      }
      if (req.body?.assigneeId) {
        throw new ApiError(400, 'DELEGATION_SCOPE_EXCEEDED', 'Event task creation leaves tasks unassigned; assignment uses separate permissions.');
      }

      const isLead = req.user.role === 'Lead';
      const task = await withTransaction(pool, async (client) => {
        if (!isLead) {
          const { rows: appts } = await client.query(
            `SELECT 1 FROM event_appointments WHERE event_id = $1 AND user_id = $2 AND status = 'Accepted' AND role = 'Event Director'`,
            [req.params.id, req.user.id]
          );
          if (!appts.length) {
            throw new ApiError(403, 'FORBIDDEN', 'An accepted Event Director appointment is required to create tasks for this Event.');
          }
        }

        const id = `task_${crypto.randomUUID().slice(0, 8)}`;
        const { rows } = await client.query(
          `INSERT INTO tasks (id, title, description, department_id, event_id, created_by, priority, status, deadline)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'Created', $8)
           RETURNING id, title, description, department_id AS "departmentId", event_id AS "eventId", priority, status, progress, deadline, created_at AS "createdAt"`,
          [id, title, description, departmentId, req.params.id, req.user.id, priority, deadline]
        );
        await logActivity(client, req.user, 'EVENT_TASK_CREATED', 'TASK', id, {
          eventId: req.params.id,
          title,
          departmentId,
        });
        return rows[0];
      });

      res.status(201).json({ task });
    })
  );

  return router;
}
