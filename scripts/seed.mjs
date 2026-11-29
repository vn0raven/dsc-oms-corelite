import crypto from 'node:crypto';
import pg from 'pg';
import { requireEnv } from '../src/env.js';

const { Pool } = pg;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex');
  return { hash, salt, iterations: 100000 };
}

export async function runSeed(connectionString = requireEnv('PG_ADMIN_URL')) {
  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      TRUNCATE TABLE
        dm_etl_runs,
        dm_fact_department_monthly_tasks,
        dm_dim_department,
        dm_dim_month,
        activity_log,
        tasks,
        event_appointments,
        events,
        auth_sessions,
        users,
        departments
      CASCADE
    `);

    const departments = [
      ['dept_fin', 'Finance', 'Active'],
      ['dept_ops', 'Operations', 'Active'],
      ['dept_creatives', 'Creatives', 'Active'],
      ['dept_tech', 'Technology', 'Active'],
      ['dept_aws', 'AWS SBG', 'Active'],
    ];
    for (const [id, name, status] of departments) {
      await client.query(
        'INSERT INTO departments (id, name, status) VALUES ($1, $2, $3)',
        [id, name, status]
      );
    }

    const users = [
      ['usr_admin', 'System Administrator', 'admin@dsc.test', null, 'Admin', 'AdminPass#2026'],
      ['usr_adviser', 'Prof. Faculty Adviser', 'adviser@dsc.test', null, 'Adviser', 'AdviserPass#2026'],
      ['usr_lead', 'Demo Lead', 'lead@dsc.test', 'dept_tech', 'Lead', 'LeadPass#2026'],
      ['usr_exec', 'Demo Creatives Head', 'exec@dsc.test', 'dept_creatives', 'Executive', 'ExecPass#2026'],
      ['usr_member', 'Demo Member', 'member@dsc.test', 'dept_tech', 'Member', 'MemberPass#2026'],
    ];

    for (const [id, name, email, deptId, role, password] of users) {
      const cred = hashPassword(password);
      await client.query(
        `INSERT INTO users (id, name, email, department_id, role, status, password_hash, password_salt, iterations)
         VALUES ($1, $2, $3, $4, $5, 'Active', $6, $7, $8)`,
        [id, name, email, deptId, role, cred.hash, cred.salt, cred.iterations]
      );
    }

    const events = [
      ['evt_git_workshop', 'Demo Git & SQL Workshop', 'Hands-on PostgreSQL and Git lab for DSC members.', 'Active', '2026-11-18T09:00:00Z', '2026-11-18T17:00:00Z', 'usr_lead'],
      ['evt_design_jam', 'Q4 Design & Branding Jam', 'Creatives department layout sprint.', 'Active', '2026-11-22T13:00:00Z', '2026-11-22T17:00:00Z', 'usr_lead'],
      ['evt_draft_ga', 'Next-Term General Assembly (Draft)', 'Planning outline awaiting Lead activation.', 'Draft', '2026-12-10T10:00:00Z', '2026-12-10T15:00:00Z', 'usr_lead'],
    ];
    for (const [id, name, desc, status, starts, ends, createdBy] of events) {
      await client.query(
        `INSERT INTO events (id, name, description, status, starts_at, ends_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, name, desc, status, starts, ends, createdBy]
      );
    }

    await client.query(
      `INSERT INTO event_appointments (id, event_id, user_id, role, status, proposed_by, responded_at)
       VALUES
         ('appt_git_dir', 'evt_git_workshop', 'usr_member', 'Event Director', 'Accepted', 'usr_lead', NOW()),
         ('appt_jam_staff', 'evt_design_jam', 'usr_exec', 'Event Staff', 'Proposed', 'usr_lead', NULL)`
    );

    const tasks = [
      ['task_101', 'Prepare PostgreSQL workshop slides', 'Slide deck and local psql handout', 'dept_tech', 'evt_git_workshop', 'usr_member', 'usr_lead', 'High', 'Assigned', 20, '2026-11-15', null, null, '2026-11-05T08:00:00Z'],
      ['task_102', 'Reserve CIC 303 computer lab', 'Confirm lab booking and projector', 'dept_ops', 'evt_git_workshop', null, 'usr_member', 'Critical', 'Created', 0, '2026-11-12', null, null, '2026-11-08T08:00:00Z'],
      ['task_103', 'Design workshop pubmat banners', 'Main poster and Facebook header', 'dept_creatives', 'evt_git_workshop', 'usr_exec', 'usr_lead', 'Medium', 'Completed', 100, '2026-10-25', '2026-10-24T12:00:00Z', null, '2026-10-12T08:00:00Z'],
      ['task_104', 'Submit Q4 budget breakdown', 'Audit receipts for October activities', 'dept_fin', null, 'usr_lead', 'usr_lead', 'High', 'Ongoing', 65, '2026-11-10', null, null, '2026-10-18T08:00:00Z'],
      ['task_105', 'Update AWS SBG learner onboarding checklist', 'Verify study jam tracks', 'dept_aws', null, null, 'usr_lead', 'High', 'Created', 0, '2026-11-20', null, null, '2026-11-14T08:00:00Z'],
      ['task_106', 'Finalize Design Jam Figma kit', 'Shared UI components for teams', 'dept_creatives', 'evt_design_jam', 'usr_exec', 'usr_lead', 'Medium', 'Ongoing', 50, '2026-12-05', null, null, '2026-11-19T08:00:00Z'],
      ['task_107', 'Archive October orientation attendance sheet', 'Completed historical deliverable', 'dept_ops', null, 'usr_lead', 'usr_lead', 'Low', 'Archived', 100, '2026-10-15', '2026-10-14T10:00:00Z', '2026-10-20T10:00:00Z', '2026-10-03T08:00:00Z'],
      ['task_108', 'Publish October Tech study notes', 'Notes uploaded to shared drive', 'dept_tech', null, 'usr_member', 'usr_lead', 'Medium', 'Completed', 100, '2026-10-28', '2026-10-27T14:00:00Z', null, '2026-10-09T08:00:00Z'],
    ];

    for (const t of tasks) {
      await client.query(
        `INSERT INTO tasks
           (id, title, description, department_id, event_id, assignee_id, created_by, priority, status, progress, deadline, completed_at, archived_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14)`,
        t
      );
    }

    await client.query(
      `INSERT INTO activity_log (id, actor_user_id, actor_name, actor_role, action, reference_type, reference_id, details)
       VALUES
         ('act_seed_1', 'usr_lead', 'Demo Lead', 'Lead', 'EVENT_APPOINTMENT_ACCEPTED', 'EVENT', 'evt_git_workshop', '{"userId":"usr_member","role":"Event Director"}'::jsonb),
         ('act_seed_2', 'usr_member', 'Demo Member', 'Member', 'EVENT_TASK_CREATED', 'TASK', 'task_102', '{"eventId":"evt_git_workshop"}'::jsonb)`
    );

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
      ON CONFLICT (department_key) DO UPDATE SET department_name = EXCLUDED.department_name, status = EXCLUDED.status
    `);

    await client.query(`
      INSERT INTO dm_fact_department_monthly_tasks
        (month_key, department_key, open_count, completed_count, overdue_count, avg_progress)
      SELECT
        TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month_key,
        department_id AS department_key,
        COUNT(*) FILTER (WHERE status <> 'Completed')::int AS open_count,
        COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed_count,
        COUNT(*) FILTER (WHERE status <> 'Completed' AND deadline IS NOT NULL AND deadline <= DATE '2026-11-29')::int AS overdue_count,
        ROUND(COALESCE(AVG(progress), 0), 2) AS avg_progress
      FROM tasks
      WHERE status <> 'Archived'
      GROUP BY 1, 2
    `);

    const counts = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM tasks WHERE status <> 'Archived') AS src,
        (SELECT COALESCE(SUM(open_count + completed_count), 0)::int FROM dm_fact_department_monthly_tasks) AS mart
    `);
    const { src, mart } = counts.rows[0];
    await client.query(
      `INSERT INTO dm_etl_runs (id, started_at, completed_at, triggered_by, source_task_count, mart_task_count, reconciled)
       VALUES ('dm_seed_1', NOW(), NOW(), 'usr_admin', $1, $2, $3)`,
      [src, mart, src === mart]
    );

    await client.query('COMMIT');
    console.log(`Seeded dsc_oms_corelite cleanly (${src} live tasks == ${mart} Data Mart tasks).`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (process.argv[1] && process.argv[1].endsWith('seed.mjs')) {
  runSeed().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
