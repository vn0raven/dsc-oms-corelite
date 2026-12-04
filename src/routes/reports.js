import crypto from 'node:crypto';
import express from 'express';
import { ApiError, asyncHandler, logActivity, withTransaction } from '../db.js';
import { blockAdviserWrites, requireRoles } from '../auth.js';

function localToday() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function buildDataMartPayload(pool, canRefresh) {
  const [rowsRes, runsRes, srcCountRes, excludedRes, driftRes] = await Promise.all([
    pool.query(`
      SELECT
        f.month_key AS "periodKey",
        m.label AS "periodLabel",
        m.year,
        m.month,
        m.quarter,
        CONCAT('Q', m.quarter, ' ', m.year) AS "quarterLabel",
        f.department_key AS "departmentId",
        d.department_name AS "departmentName",
        f.open_count AS "openCount",
        f.completed_count AS "completedCount",
        f.overdue_count AS "overdueCount",
        f.avg_progress::float AS "avgProgress"
      FROM dm_fact_department_monthly_tasks f
      JOIN dm_dim_month m ON m.month_key = f.month_key
      JOIN dm_dim_department d ON d.department_key = f.department_key
      ORDER BY f.month_key DESC, d.department_name ASC
    `),
    pool.query(`
      SELECT
        r.id,
        r.started_at AS "startedAt",
        r.completed_at AS "completedAt",
        r.triggered_by AS "triggeredBy",
        u.name AS "triggeredByName",
        r.source_task_count AS "sourceTaskCount",
        r.mart_task_count AS "martTaskCount",
        r.reconciled
      FROM dm_etl_runs r
      JOIN users u ON u.id = r.triggered_by
      ORDER BY r.completed_at DESC
      LIMIT 10
    `),
    pool.query("SELECT COUNT(*)::int AS cnt FROM tasks WHERE status <> 'Archived'"),
    pool.query("SELECT COUNT(*)::int AS cnt FROM tasks WHERE status = 'Archived'"),
    pool.query(`
      SELECT COUNT(*)::int AS cnt
      FROM departments src
      LEFT JOIN dm_dim_department dim ON dim.department_key = src.id
      WHERE dim.department_key IS NULL
         OR dim.department_name IS DISTINCT FROM src.name
         OR dim.status IS DISTINCT FROM src.status
    `),
  ]);

  const rows = rowsRes.rows;
  const martTotalTaskCount = rows.reduce((sum, r) => sum + Number(r.openCount) + Number(r.completedCount), 0);
  const oltpNonArchivedTaskCount = Number(srcCountRes.rows[0]?.cnt ?? 0);
  const excludedArchivedTaskCount = Number(excludedRes.rows[0]?.cnt ?? 0);
  const dimensionsSynced = Number(driftRes.rows[0]?.cnt ?? 0) === 0;
  const reconciled = oltpNonArchivedTaskCount === martTotalTaskCount && dimensionsSynced;

  return {
    canRefresh,
    latestRun: runsRes.rows[0] || null,
    recentRuns: runsRes.rows,
    rows,
    reconciliation: {
      oltpNonArchivedTaskCount,
      martTotalTaskCount,
      excludedArchivedTaskCount,
      dimensionsSynced,
      reconciled,
    },
  };
}

export function createReportsRouter(pool) {
  const router = express.Router();
  const canViewReports = requireRoles('Admin', 'Adviser', 'Lead');
  const canViewAudit = requireRoles('Admin', 'Adviser');

  router.get(
    '/overview',
    canViewReports,
    asyncHandler(async (_req, res) => {
      const [kpiRes, statusRes, deptRes] = await Promise.all([
        pool.query(`
          SELECT
            (SELECT COUNT(*)::int FROM tasks WHERE status <> 'Archived') AS "totalTasks",
            (SELECT COUNT(*)::int FROM events WHERE status = 'Active') AS "activeEvents",
            (SELECT COUNT(*)::int FROM users WHERE status = 'Active') AS "activeUsers"
        `),
        pool.query(`
          SELECT status, COUNT(*)::int AS count
          FROM tasks
          GROUP BY status
        `),
        pool.query(`
          SELECT
            d.id,
            d.name,
            d.status,
            COUNT(t.id) FILTER (WHERE t.status <> 'Archived')::int AS "taskCount",
            COUNT(t.id) FILTER (WHERE t.status = 'Created')::int AS "createdCount",
            COUNT(t.id) FILTER (WHERE t.status IN ('Assigned', 'Ongoing'))::int AS "inProgressCount",
            COUNT(t.id) FILTER (WHERE t.status = 'Completed')::int AS "completedCount"
          FROM departments d
          LEFT JOIN tasks t ON t.department_id = d.id
          GROUP BY d.id
          HAVING d.status = 'Active' OR COUNT(t.id) FILTER (WHERE t.status <> 'Archived') > 0
          ORDER BY d.name ASC
        `),
      ]);
      const byStatus = {};
      for (const row of statusRes.rows) byStatus[row.status] = row.count;
      res.json({
        overview: {
          kpis: kpiRes.rows[0],
          byStatus,
          departmentWorkload: deptRes.rows,
        },
      });
    })
  );

  router.get(
    '/summary',
    canViewReports,
    asyncHandler(async (_req, res) => {
      const [deptRes, exclRes] = await Promise.all([
        pool.query(`
          SELECT
            d.id AS "departmentId",
            d.name AS "departmentName",
            d.status AS "departmentStatus",
            COUNT(t.id) FILTER (WHERE t.status <> 'Archived')::int AS "totalTasks",
            COUNT(t.id) FILTER (WHERE t.status = 'Created')::int AS "createdCount",
            COUNT(t.id) FILTER (WHERE t.status IN ('Assigned', 'Ongoing'))::int AS "activeCount",
            COUNT(t.id) FILTER (WHERE t.status = 'Completed')::int AS "completedCount",
            ROUND(COALESCE(AVG(t.progress) FILTER (WHERE t.status <> 'Archived'), 0), 1)::float AS "avgProgress"
          FROM departments d
          LEFT JOIN tasks t ON t.department_id = d.id
          GROUP BY d.id
          HAVING d.status = 'Active' OR COUNT(t.id) FILTER (WHERE t.status <> 'Archived') > 0
          ORDER BY d.name ASC
        `),
        pool.query(`
          SELECT
            (SELECT COUNT(*)::int FROM tasks WHERE status = 'Archived') AS "excludedArchivedTasks",
            (SELECT COUNT(*)::int FROM events WHERE status = 'Draft') AS "excludedDraftEvents"
        `),
      ]);
      const totalTasks = deptRes.rows.reduce((sum, r) => sum + Number(r.totalTasks), 0);
      res.json({
        report: {
          departments: deptRes.rows,
          totals: { totalTasks },
          exclusions: exclRes.rows[0],
        },
      });
    })
  );

  router.get(
    '/detailed',
    canViewReports,
    asyncHandler(async (req, res) => {
      const params = [];
      const where = [];
      if (req.query.startDate) {
        params.push(String(req.query.startDate));
        where.push(`(t.created_at AT TIME ZONE 'UTC')::date >= $${params.length}::date`);
      }
      if (req.query.endDate) {
        params.push(String(req.query.endDate));
        where.push(`(t.created_at AT TIME ZONE 'UTC')::date <= $${params.length}::date`);
      }
      if (req.query.departmentId) {
        params.push(String(req.query.departmentId));
        where.push(`t.department_id = $${params.length}`);
      }
      if (req.query.status) {
        params.push(String(req.query.status));
        where.push(`t.status = $${params.length}`);
      } else {
        where.push(`t.status <> 'Archived'`);
      }

      const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const { rows } = await pool.query(
        `SELECT
           t.id,
           t.title,
           d.name AS "departmentName",
           COALESCE(e.name, 'Department Work') AS context,
           t.status,
           t.priority,
           t.progress,
           TO_CHAR(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS "createdDate",
           TO_CHAR(t.deadline, 'YYYY-MM-DD') AS deadline,
           COALESCE(au.name, 'Unassigned') AS "assigneeName"
         FROM tasks t
         JOIN departments d ON d.id = t.department_id
         LEFT JOIN events e ON e.id = t.event_id
         LEFT JOIN users au ON au.id = t.assignee_id
         ${sqlWhere}
         ORDER BY t.created_at DESC`,
        params
      );
      res.json({ report: { totalCount: rows.length, rows } });
    })
  );

  router.get(
    '/exceptions',
    canViewReports,
    asyncHandler(async (req, res) => {
      const asOfDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.asOfDate || ''))
        ? String(req.query.asOfDate)
        : localToday();

      const [overdueRes, unassignedRes] = await Promise.all([
        pool.query(
          `SELECT t.id, t.title, d.name AS "departmentName", t.priority, t.status,
                  TO_CHAR(t.deadline, 'YYYY-MM-DD') AS deadline,
                  COALESCE(au.name, 'Unassigned') AS "assigneeName"
           FROM tasks t
           JOIN departments d ON d.id = t.department_id
           LEFT JOIN users au ON au.id = t.assignee_id
           WHERE t.status NOT IN ('Completed', 'Archived')
             AND t.deadline IS NOT NULL
             AND t.deadline <= $1::date
           ORDER BY t.deadline ASC`,
          [asOfDate]
        ),
        pool.query(`
          SELECT t.id, t.title, d.name AS "departmentName", t.priority, t.status,
                 TO_CHAR(t.deadline, 'YYYY-MM-DD') AS deadline
          FROM tasks t
          JOIN departments d ON d.id = t.department_id
          WHERE t.status NOT IN ('Completed', 'Archived')
            AND t.assignee_id IS NULL
            AND t.priority IN ('High', 'Critical')
          ORDER BY CASE t.priority WHEN 'Critical' THEN 0 ELSE 1 END, t.created_at ASC
        `),
      ]);

      res.json({
        report: {
          asOfDate,
          overdueTasks: overdueRes.rows,
          unassignedPriorityTasks: unassignedRes.rows,
        },
      });
    })
  );

  router.get(
    '/datamart',
    canViewReports,
    asyncHandler(async (req, res) => {
      const report = await buildDataMartPayload(pool, req.user.role === 'Admin');
      res.json({ report });
    })
  );

  router.post(
    '/datamart/refresh',
    blockAdviserWrites,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
      const asOfDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.asOfDate || ''))
        ? String(req.body.asOfDate)
        : localToday();

      await withTransaction(pool, async (client) => {
        const startedAt = new Date().toISOString();

        await client.query(`
          INSERT INTO dm_dim_month (month_key, year, month, quarter, label)
          SELECT DISTINCT
            TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM'),
            EXTRACT(YEAR FROM created_at AT TIME ZONE 'UTC')::int,
            EXTRACT(MONTH FROM created_at AT TIME ZONE 'UTC')::int,
            EXTRACT(QUARTER FROM created_at AT TIME ZONE 'UTC')::int,
            TO_CHAR(created_at AT TIME ZONE 'UTC', 'Mon YYYY')
          FROM tasks
          WHERE status <> 'Archived'
          ON CONFLICT (month_key) DO UPDATE SET label = EXCLUDED.label
        `);

        await client.query(`
          INSERT INTO dm_dim_department (department_key, department_name, status)
          SELECT id, name, status FROM departments
          ON CONFLICT (department_key) DO UPDATE
            SET department_name = EXCLUDED.department_name,
                status = EXCLUDED.status
        `);

        await client.query('DELETE FROM dm_fact_department_monthly_tasks');
        await client.query(
          `INSERT INTO dm_fact_department_monthly_tasks
             (month_key, department_key, open_count, completed_count, overdue_count, avg_progress)
           SELECT
             TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month_key,
             department_id AS department_key,
             COUNT(*) FILTER (WHERE status <> 'Completed')::int AS open_count,
             COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed_count,
             COUNT(*) FILTER (WHERE status <> 'Completed' AND deadline IS NOT NULL AND deadline <= $1::date)::int AS overdue_count,
             ROUND(COALESCE(AVG(progress), 0), 2) AS avg_progress
           FROM tasks
           WHERE status <> 'Archived'
           GROUP BY 1, 2`,
          [asOfDate]
        );

        const counts = await client.query(`
          SELECT
            (SELECT COUNT(*)::int FROM tasks WHERE status <> 'Archived') AS src,
            (SELECT COALESCE(SUM(open_count + completed_count), 0)::int FROM dm_fact_department_monthly_tasks) AS mart
        `);
        const { src, mart } = counts.rows[0];
        const runId = `dm_run_${crypto.randomUUID().slice(0, 8)}`;
        await client.query(
          `INSERT INTO dm_etl_runs (id, started_at, completed_at, triggered_by, source_task_count, mart_task_count, reconciled)
           VALUES ($1, $2, NOW(), $3, $4, $5, $6)`,
          [runId, startedAt, req.user.id, src, mart, src === mart]
        );
        await logActivity(client, req.user, 'DATAMART_REFRESHED', 'DATAMART', runId, {
          asOfDate,
          sourceTaskCount: src,
          martTaskCount: mart,
          reconciled: src === mart,
        });
      });

      const report = await buildDataMartPayload(pool, true);
      res.json({ report });
    })
  );

  router.get(
    '/audit-log',
    canViewAudit,
    asyncHandler(async (req, res) => {
      const page = Math.max(1, Number(req.query.page || 1) || 1);
      const pageSize = Math.min(50, Math.max(5, Number(req.query.pageSize || 12) || 12));
      const offset = (page - 1) * pageSize;

      const [countRes, rowsRes] = await Promise.all([
        pool.query('SELECT COUNT(*)::int AS total FROM activity_log'),
        pool.query(
          `SELECT id, occurred_at AS "occurredAt", actor_user_id AS "actorUserId",
                  actor_name AS "actorName", actor_role AS "actorRole",
                  action, reference_type AS "referenceType", reference_id AS "referenceId", details
           FROM activity_log
           ORDER BY occurred_at DESC
           LIMIT $1 OFFSET $2`,
          [pageSize, offset]
        ),
      ]);

      const total = Number(countRes.rows[0]?.total ?? 0);
      res.json({
        entries: rowsRes.rows,
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
      });
    })
  );

  return router;
}
