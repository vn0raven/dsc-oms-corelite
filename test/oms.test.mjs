import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { requireEnv } from '../src/env.js';
import { createApp } from '../src/server.js';
import { runSeed } from '../scripts/seed.mjs';

const { Pool } = pg;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE_PATH = path.join(ROOT, 'docs', 'evidence', 'cs213_results.json');
const ADMIN_URL = requireEnv('PG_ADMIN_URL');

async function startServer() {
  await runSeed(ADMIN_URL);
  const { app, pool } = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { baseUrl, server, pool };
}

async function req(baseUrl, reqPath, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  const setCookie = res.headers.get('set-cookie');
  const sid = setCookie ? (/(dsc_oms_lite_session=[^;]+)/.exec(setCookie)?.[1] || null) : null;
  return { status: res.status, body: json, cookie: sid };
}

async function login(baseUrl, email, password) {
  const r = await req(baseUrl, '/api/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r));
  return r.cookie;
}

test('DSC OMS Core-Lite CS 213 Complete PostgreSQL Verification Suite', async (t) => {
  const { baseUrl, server, pool } = await startServer();
  const adminPool = new Pool({ connectionString: ADMIN_URL });
  const evidence = {
    executedAt: new Date().toISOString(),
    dbms: 'PostgreSQL 18',
    schemaTables: 11,
    cases: {},
  };

  t.after(async () => {
    fs.mkdirSync(path.dirname(EVIDENCE_PATH), { recursive: true });
    fs.writeFileSync(EVIDENCE_PATH, JSON.stringify(evidence, null, 2), 'utf8');
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
    await adminPool.end();
  });

  // TC-03: Authentication, wrong password denial & logout session revocation
  const badLogin = await req(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'lead@dsc.test', password: 'WrongPassword!' },
  });
  assert.equal(badLogin.status, 401);
  assert.equal((await req(baseUrl, '/api/tasks')).status, 401);

  const adminCookie = await login(baseUrl, 'admin@dsc.test', 'AdminPass#2026');
  const adviserCookie = await login(baseUrl, 'adviser@dsc.test', 'AdviserPass#2026');
  const leadCookie = await login(baseUrl, 'lead@dsc.test', 'LeadPass#2026');
  const execCookie = await login(baseUrl, 'exec@dsc.test', 'ExecPass#2026');
  const memberCookie = await login(baseUrl, 'member@dsc.test', 'MemberPass#2026');

  const tempExec = await login(baseUrl, 'exec@dsc.test', 'ExecPass#2026');
  assert.equal((await req(baseUrl, '/api/auth/logout', { method: 'POST', cookie: tempExec })).status, 200);
  assert.equal((await req(baseUrl, '/api/tasks', { cookie: tempExec })).status, 401);
  evidence.cases['TC-03'] = { status: 'PASS', wrongPassword: 401, unauth: 401, postLogout: 401 };

  // TC-01: Core workflow CRUD as Lead (Create -> Read -> Update -> Reload)
  const createdCore = await req(baseUrl, '/api/tasks', {
    method: 'POST',
    cookie: leadCookie,
    body: { title: 'CS213 Core Task', description: 'Initial', departmentId: 'dept_tech', priority: 'High' },
  });
  assert.equal(createdCore.status, 201);
  const coreId = createdCore.body.task.id;
  const updatedCore = await req(baseUrl, `/api/tasks/${coreId}`, {
    method: 'PATCH',
    cookie: leadCookie,
    body: { description: 'Updated core description' },
  });
  assert.equal(updatedCore.status, 200);
  const reloadedCore = await req(baseUrl, `/api/tasks/${coreId}`, { cookie: leadCookie });
  assert.equal(reloadedCore.status, 200);
  assert.equal(reloadedCore.body.task.description, 'Updated core description');
  evidence.cases['TC-01'] = { status: 'PASS', taskId: coreId };

  // Clean up TC-01 task via Delete so counts stay deterministic for TC-08..TC-11
  assert.equal((await req(baseUrl, `/api/tasks/${coreId}`, { method: 'DELETE', cookie: leadCookie })).status, 200);

  // TC-02: Data integrity (case-insensitive UNIQUE rejection on email and department name)
  const usersBefore = (await adminPool.query('SELECT COUNT(*)::int AS cnt FROM users')).rows[0].cnt;
  const dupEmail = await req(baseUrl, '/api/users', {
    method: 'POST',
    cookie: adminCookie,
    body: { name: 'Dup Lead', email: 'LEAD@DSC.TEST', role: 'Member', departmentId: 'dept_tech', password: 'UserPass#2026' },
  });
  assert.equal(dupEmail.status, 409);
  const dupDept = await req(baseUrl, '/api/departments', {
    method: 'POST',
    cookie: adminCookie,
    body: { name: 'technology' },
  });
  assert.equal(dupDept.status, 409);
  const usersAfter = (await adminPool.query('SELECT COUNT(*)::int AS cnt FROM users')).rows[0].cnt;
  assert.equal(usersAfter, usersBefore);
  evidence.cases['TC-02'] = { status: 'PASS', dupEmailStatus: 409, dupDeptStatus: 409, usersCount: usersAfter };

  // TC-04 & TC-SEC-01: Authorization matrix (Member denied reports/users; Lead allowed read-only reports, denied users/audit/refresh; Admin allowed)
  assert.equal(
    (await req(baseUrl, '/api/users', {
      method: 'POST',
      cookie: memberCookie,
      body: { name: 'Clerk', email: 'test_clerk@dsc.test', role: 'Member', departmentId: 'dept_tech', password: 'UserPass#2026' },
    })).status,
    403
  );
  assert.equal(
    (await req(baseUrl, '/api/users', {
      method: 'POST',
      cookie: leadCookie,
      body: { name: 'Clerk', email: 'test_clerk@dsc.test', role: 'Member', departmentId: 'dept_tech', password: 'UserPass#2026' },
    })).status,
    403
  );
  assert.equal((await req(baseUrl, '/api/reports/overview', { cookie: memberCookie })).status, 403);
  assert.equal((await req(baseUrl, '/api/reports/overview', { cookie: leadCookie })).status, 200);
  assert.equal((await req(baseUrl, '/api/reports/audit-log', { cookie: leadCookie })).status, 403);
  assert.equal((await req(baseUrl, '/api/reports/datamart/refresh', { method: 'POST', cookie: leadCookie, body: {} })).status, 403);

  const adminCreateUser = await req(baseUrl, '/api/users', {
    method: 'POST',
    cookie: adminCookie,
    body: { name: 'Test Clerk', email: 'test_clerk@dsc.test', role: 'Member', departmentId: 'dept_tech', password: 'UserPass#2026' },
  });
  assert.equal(adminCreateUser.status, 201);
  assert.equal((await req(baseUrl, '/api/reports/overview', { cookie: adminCookie })).status, 200);
  evidence.cases['TC-04'] = { status: 'PASS', memberDenied: 403, leadDeniedUsersAndAudit: 403, leadReportsRead: 200, adminAllowed: 201 };
  evidence.cases['TC-SEC-01'] = { status: 'PASS', testClerkEmail: 'test_clerk@dsc.test', createdByAdmin: 201 };

  // TC-ADMIN-SOD: Strict Page 4 Separation of Duties (Admin denied 403 on Events & Tasks mutations)
  assert.equal((await req(baseUrl, '/api/tasks', { method: 'POST', cookie: adminCookie, body: { title: 'Blocked', departmentId: 'dept_tech' } })).status, 403);
  assert.equal((await req(baseUrl, '/api/events', { method: 'POST', cookie: adminCookie, body: { name: 'Blocked Event', status: 'Active' } })).status, 403);
  assert.equal((await req(baseUrl, '/api/events/evt_git_workshop/tasks', { method: 'POST', cookie: adminCookie, body: { title: 'Blocked Ev Task', departmentId: 'dept_tech' } })).status, 403);
  assert.equal((await req(baseUrl, '/api/tasks/task_102', { method: 'DELETE', cookie: adminCookie })).status, 403);
  evidence.cases['TC-ADMIN-SOD'] = { status: 'PASS', adminTaskCreate: 403, adminEventCreate: 403, adminTaskDelete: 403 };

  // TC-ADVISER-RO: Adviser read-only oversight (200 on all GETs incl. Reports & Audit; 403 on all writes)
  assert.equal((await req(baseUrl, '/api/reports/overview', { cookie: adviserCookie })).status, 200);
  assert.equal((await req(baseUrl, '/api/reports/datamart', { cookie: adviserCookie })).status, 200);
  assert.equal((await req(baseUrl, '/api/reports/audit-log', { cookie: adviserCookie })).status, 200);
  assert.equal((await req(baseUrl, '/api/tasks', { method: 'POST', cookie: adviserCookie, body: { title: 'Blocked', departmentId: 'dept_tech' } })).status, 403);
  assert.equal((await req(baseUrl, '/api/departments', { method: 'POST', cookie: adviserCookie, body: { name: 'Blocked' } })).status, 403);
  assert.equal((await req(baseUrl, '/api/reports/datamart/refresh', { method: 'POST', cookie: adviserCookie, body: {} })).status, 403);
  evidence.cases['TC-ADVISER-RO'] = { status: 'PASS', reportsRead: 200, auditRead: 200, writeBlocked: 403 };

  // TC-05: Successful multi-table atomic transaction (Event Director Member creates Event task)
  const beforeTC05 = (await adminPool.query('SELECT (SELECT COUNT(*)::int FROM tasks) AS tasks, (SELECT COUNT(*)::int FROM activity_log) AS audit')).rows[0];
  const evTask = await req(baseUrl, '/api/events/evt_git_workshop/tasks', {
    method: 'POST',
    cookie: memberCookie,
    body: { title: 'Verify PG workshop backup', departmentId: 'dept_tech', priority: 'High' },
  });
  assert.equal(evTask.status, 201);
  const afterTC05 = (await adminPool.query('SELECT (SELECT COUNT(*)::int FROM tasks) AS tasks, (SELECT COUNT(*)::int FROM activity_log) AS audit')).rows[0];
  assert.equal(afterTC05.tasks, beforeTC05.tasks + 1);
  assert.equal(afterTC05.audit, beforeTC05.audit + 1);
  evidence.cases['TC-05'] = { status: 'PASS', httpStatus: 201, before: beforeTC05, after: afterTC05 };

  // TC-06: Controlled ACID rollback on PostgreSQL trigger abort (zero partial writes)
  const beforeTC06 = (await adminPool.query('SELECT (SELECT COUNT(*)::int FROM tasks) AS tasks, (SELECT COUNT(*)::int FROM activity_log) AS audit')).rows[0];
  const blockedEvTask = await req(baseUrl, '/api/events/evt_draft_ga/tasks', {
    method: 'POST',
    cookie: leadCookie,
    body: { title: 'Should rollback on Draft event', departmentId: 'dept_tech' },
  });
  assert.equal(blockedEvTask.status, 409);
  const afterTC06 = (await adminPool.query('SELECT (SELECT COUNT(*)::int FROM tasks) AS tasks, (SELECT COUNT(*)::int FROM activity_log) AS audit')).rows[0];
  assert.deepEqual(afterTC06, beforeTC06);
  evidence.cases['TC-06'] = { status: 'PASS', httpStatus: 409, before: beforeTC06, after: afterTC06 };

  // TC-07: Concurrent Event Director proposals -> [201, 409] enforced by ux_event_one_open_director
  const [raceA, raceB] = await Promise.all([
    req(baseUrl, '/api/events/evt_design_jam/appointments', {
      method: 'POST',
      cookie: leadCookie,
      body: { userId: 'usr_member', role: 'Event Director' },
    }),
    req(baseUrl, '/api/events/evt_design_jam/appointments', {
      method: 'POST',
      cookie: leadCookie,
      body: { userId: 'usr_exec', role: 'Event Director' },
    }),
  ]);
  const raceStatuses = [raceA.status, raceB.status].sort();
  assert.deepEqual(raceStatuses, [201, 409]);
  const openDirectors = (await adminPool.query(
    "SELECT COUNT(*)::int AS cnt FROM event_appointments WHERE event_id='evt_design_jam' AND role='Event Director' AND status IN ('Proposed','Accepted')"
  )).rows[0].cnt;
  assert.equal(openDirectors, 1);
  evidence.cases['TC-07'] = { status: 'PASS', concurrentStatuses: raceStatuses, openDirectorCountInDb: openDirectors };

  // TC-08: Detailed report date filters (October vs November excluding Archived; TC-05 task is in current UTC month)
  const octDet = await req(baseUrl, '/api/reports/detailed?startDate=2026-10-01&endDate=2026-10-31', { cookie: adminCookie });
  const novDet = await req(baseUrl, '/api/reports/detailed?startDate=2026-11-01&endDate=2026-11-30', { cookie: adminCookie });
  const curYm = new Date().toISOString().slice(0, 7);
  const curDet = await req(baseUrl, `/api/reports/detailed?startDate=${curYm}-01&endDate=${curYm}-31`, { cookie: adminCookie });
  assert.equal(octDet.status, 200);
  assert.equal(novDet.status, 200);
  assert.equal(curDet.status, 200);
  assert.equal(octDet.body.report.totalCount, 3);
  assert.equal(novDet.body.report.totalCount, curYm === '2026-11' ? 5 : 4);
  assert.ok(curDet.body.report.totalCount >= 1);
  evidence.cases['TC-08'] = {
    status: 'PASS',
    octoberCount: octDet.body.report.totalCount,
    novemberCount: novDet.body.report.totalCount,
    currentMonthCount: curDet.body.report.totalCount,
  };

  // TC-09: Grouped Summary accuracy & Draft/Archived exclusions
  const sumRes = await req(baseUrl, '/api/reports/summary', { cookie: adviserCookie });
  assert.equal(sumRes.status, 200);
  assert.equal(sumRes.body.report.totals.totalTasks, 8);
  assert.equal(sumRes.body.report.exclusions.excludedArchivedTasks, 1);
  assert.equal(sumRes.body.report.exclusions.excludedDraftEvents, 1);
  evidence.cases['TC-09'] = {
    status: 'PASS',
    totalTasks: sumRes.body.report.totals.totalTasks,
    exclusions: sumRes.body.report.exclusions,
  };

  // TC-10: Exception report cutoff thresholds
  const excRes = await req(baseUrl, '/api/reports/exceptions?asOfDate=2026-11-25', { cookie: adviserCookie });
  assert.equal(excRes.status, 200);
  assert.ok(excRes.body.report.overdueTasks.length >= 4);
  assert.ok(excRes.body.report.unassignedPriorityTasks.length >= 2);
  evidence.cases['TC-10'] = {
    status: 'PASS',
    asOfDate: '2026-11-25',
    overdueCount: excRes.body.report.overdueTasks.length,
    unassignedPriorityCount: excRes.body.report.unassignedPriorityTasks.length,
  };

  // TC-11: Data Mart ETL reconciliation & dimension drift detection
  const renameRes = await req(baseUrl, '/api/departments/dept_fin', {
    method: 'PATCH',
    cookie: adminCookie,
    body: { name: 'Finance & Audit' },
  });
  assert.equal(renameRes.status, 200);
  const staleDm = await req(baseUrl, '/api/reports/datamart', { cookie: adviserCookie });
  assert.equal(staleDm.status, 200);
  assert.equal(staleDm.body.report.reconciliation.dimensionsSynced, false);

  const refreshedDm = await req(baseUrl, '/api/reports/datamart/refresh', { method: 'POST', cookie: adminCookie, body: {} });
  assert.equal(refreshedDm.status, 200);
  assert.equal(refreshedDm.body.report.reconciliation.reconciled, true);
  assert.equal(refreshedDm.body.report.reconciliation.dimensionsSynced, true);
  assert.equal(
    refreshedDm.body.report.reconciliation.martTotalTaskCount,
    refreshedDm.body.report.reconciliation.oltpNonArchivedTaskCount
  );
  evidence.cases['TC-11'] = {
    status: 'PASS',
    staleDimensionsSynced: false,
    reconciled: refreshedDm.body.report.reconciliation.reconciled,
    oltpNonArchivedTaskCount: refreshedDm.body.report.reconciliation.oltpNonArchivedTaskCount,
    martTotalTaskCount: refreshedDm.body.report.reconciliation.martTotalTaskCount,
  };

  // TC-DEL-01: Safe Permanent Delete (Lead deletes Created task; Admin deletes unused Dept; 409 on in-use)
  const tempTask = await req(baseUrl, '/api/tasks', {
    method: 'POST',
    cookie: leadCookie,
    body: { title: 'Disposable Created Task', departmentId: 'dept_ops' },
  });
  assert.equal(tempTask.status, 201);
  assert.equal((await req(baseUrl, `/api/tasks/${tempTask.body.task.id}`, { method: 'DELETE', cookie: execCookie })).status, 403);
  assert.equal((await req(baseUrl, `/api/tasks/${tempTask.body.task.id}`, { method: 'DELETE', cookie: leadCookie })).status, 200);
  assert.equal((await req(baseUrl, `/api/tasks/${tempTask.body.task.id}`, { cookie: leadCookie })).status, 404);
  const delAssigned = await req(baseUrl, '/api/tasks/task_101', { method: 'DELETE', cookie: leadCookie });
  assert.equal(delAssigned.status, 409);
  assert.equal(delAssigned.body.error, 'TASK_DELETE_NOT_SAFE');

  const tempDept = await req(baseUrl, '/api/departments', { method: 'POST', cookie: adminCookie, body: { name: 'Temp Media' } });
  assert.equal(tempDept.status, 201);
  assert.equal((await req(baseUrl, '/api/departments/dept_creatives', { method: 'DELETE', cookie: adminCookie })).status, 409);
  assert.equal((await req(baseUrl, `/api/departments/${tempDept.body.department.id}`, { method: 'DELETE', cookie: adminCookie })).status, 200);
  evidence.cases['TC-DEL-01'] = { status: 'PASS', taskDeleteGuard: 409, deptDeleteGuard: 409 };

  // TC-AUDIT-01: Audit hardening regression checks (Event Staff scope, Assignee status guard, UTC Detailed Report)
  const staffAppt = await req(baseUrl, '/api/events/evt_git_workshop/appointments', {
    method: 'POST',
    cookie: leadCookie,
    body: { userId: 'usr_exec', role: 'Event Staff' },
  });
  assert.equal(staffAppt.status, 201);
  assert.equal(
    (await req(baseUrl, `/api/events/evt_git_workshop/appointments/${staffAppt.body.appointment.id}`, {
      method: 'PATCH',
      cookie: execCookie,
      body: { status: 'Accepted' },
    })).status,
    200
  );
  const staffEvDetail = await req(baseUrl, '/api/events/evt_git_workshop', { cookie: execCookie });
  assert.equal(staffEvDetail.status, 200);
  assert.equal(staffEvDetail.body.event.canCreateEventTask, false);
  assert.equal(
    (await req(baseUrl, '/api/events/evt_git_workshop/tasks', {
      method: 'POST',
      cookie: execCookie,
      body: { title: 'Blocked Event Staff Task', departmentId: 'dept_tech' },
    })).status,
    403
  );
  await assert.rejects(
    () =>
      adminPool.query(
        `INSERT INTO tasks (id, title, department_id, event_id, created_by, status)
         VALUES ('task_staff_blocked', 'DB Trigger Check', 'dept_tech', 'evt_git_workshop', 'usr_exec', 'Created')`
      ),
    /EVENT_TASK_GUARD/i
  );

  assert.equal(
    (await req(baseUrl, '/api/tasks/task_101', { method: 'PATCH', cookie: memberCookie, body: { status: 'Created' } })).status,
    403
  );
  assert.equal(
    (await req(baseUrl, '/api/tasks/task_101', { method: 'PATCH', cookie: memberCookie, body: { status: 'Archived' } })).status,
    403
  );
  assert.equal(
    (await req(baseUrl, '/api/tasks/task_101', { method: 'PATCH', cookie: memberCookie, body: { status: 'Ongoing', progress: 40 } })).status,
    200
  );
  assert.equal(
    (await req(baseUrl, '/api/tasks/task_101', { method: 'PATCH', cookie: memberCookie, body: { status: 'Completed' } })).status,
    200
  );
  assert.equal(
    (await req(baseUrl, '/api/tasks/task_101', { method: 'PATCH', cookie: memberCookie, body: { status: 'Archived' } })).status,
    403
  );

  await adminPool.query(
    `INSERT INTO tasks (id, title, department_id, created_by, status, created_at)
     VALUES ('task_utc_edge', 'UTC Boundary Check', 'dept_tech', 'usr_lead', 'Created', '2026-10-31T23:30:00Z')`
  );
  const octEdge = await req(baseUrl, '/api/reports/detailed?startDate=2026-10-31&endDate=2026-10-31', { cookie: adminCookie });
  assert.equal(octEdge.status, 200);
  assert.ok(octEdge.body.report.rows.some((t) => t.id === 'task_utc_edge'));
  const novEdge = await req(baseUrl, '/api/reports/detailed?startDate=2026-11-01&endDate=2026-11-01', { cookie: adminCookie });
  assert.equal(novEdge.status, 200);
  assert.ok(!novEdge.body.report.rows.some((t) => t.id === 'task_utc_edge'));
  await adminPool.query('DELETE FROM tasks WHERE id = $1', ['task_utc_edge']);

  // Real-world logic checks: Inactive dept on role change, terminal Event lock, title length on PATCH
  const inactiveDept = await req(baseUrl, '/api/departments', { method: 'POST', cookie: adminCookie, body: { name: 'Dormant Guild' } });
  assert.equal(inactiveDept.status, 201);
  assert.equal(
    (await req(baseUrl, `/api/departments/${inactiveDept.body.department.id}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { status: 'Inactive' },
    })).status,
    200
  );
  assert.equal(
    (await req(baseUrl, `/api/users/${adminCreateUser.body.user.id}/role`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { role: 'Member', departmentId: inactiveDept.body.department.id },
    })).status,
    400
  );
  assert.equal((await req(baseUrl, `/api/departments/${inactiveDept.body.department.id}`, { method: 'DELETE', cookie: adminCookie })).status, 200);

  const compEvt = await req(baseUrl, '/api/events', {
    method: 'POST',
    cookie: leadCookie,
    body: { name: 'Finished Summit', status: 'Completed' },
  });
  assert.equal(compEvt.status, 201);
  assert.equal(
    (await req(baseUrl, `/api/events/${compEvt.body.event.id}`, {
      method: 'PATCH',
      cookie: leadCookie,
      body: { status: 'Active' },
    })).status,
    409
  );
  assert.equal(
    (await req(baseUrl, '/api/tasks/task_101', { method: 'PATCH', cookie: leadCookie, body: { title: 'A' } })).status,
    400
  );

  // Additional real-world guards (#1-#6):
  const archivedId = (await adminPool.query("SELECT id FROM tasks WHERE status = 'Archived' LIMIT 1")).rows[0].id;
  assert.equal(
    (await req(baseUrl, `/api/tasks/${archivedId}`, { method: 'PATCH', cookie: leadCookie, body: { description: 'Blocked edit' } })).status,
    409
  );

  const closeEvt = await req(baseUrl, '/api/events', { method: 'POST', cookie: leadCookie, body: { name: 'Closing Lab', status: 'Active' } });
  assert.equal(closeEvt.status, 201);
  const openAppt = await req(baseUrl, `/api/events/${closeEvt.body.event.id}/appointments`, {
    method: 'POST',
    cookie: leadCookie,
    body: { userId: 'usr_member', role: 'Event Staff' },
  });
  assert.equal(openAppt.status, 201);
  assert.equal(
    (await req(baseUrl, `/api/events/${closeEvt.body.event.id}`, { method: 'PATCH', cookie: leadCookie, body: { status: 'Completed' } })).status,
    200
  );
  const endedStatus = (await adminPool.query('SELECT status FROM event_appointments WHERE id = $1', [openAppt.body.appointment.id])).rows[0].status;
  assert.equal(endedStatus, 'Ended');

  assert.equal(
    (await req(baseUrl, '/api/users/usr_admin/status', { method: 'PATCH', cookie: adminCookie, body: { status: 'Inactive' } })).status,
    409
  );
  assert.equal(
    (await req(baseUrl, '/api/users/usr_admin/role', { method: 'PATCH', cookie: adminCookie, body: { role: 'Member', departmentId: 'dept_tech' } })).status,
    409
  );

  assert.equal(
    (await req(baseUrl, '/api/tasks', {
      method: 'POST',
      cookie: execCookie,
      body: { title: 'Cross-Dept Assign Test', departmentId: 'dept_creatives', assigneeId: 'usr_member' },
    })).status,
    403
  );

  const clerkSessionA = await login(baseUrl, 'test_clerk@dsc.test', 'UserPass#2026');
  const clerkSessionB = await login(baseUrl, 'test_clerk@dsc.test', 'UserPass#2026');
  assert.equal(
    (await req(baseUrl, '/api/auth/change-password', {
      method: 'POST',
      cookie: clerkSessionA,
      body: { currentPassword: 'WrongPassword!', newPassword: 'NewClerkPass#2026' },
    })).status,
    401
  );
  assert.equal(
    (await req(baseUrl, '/api/auth/change-password', {
      method: 'POST',
      cookie: clerkSessionA,
      body: { currentPassword: 'UserPass#2026', newPassword: 'NewClerkPass#2026' },
    })).status,
    200
  );
  assert.equal((await req(baseUrl, '/api/tasks', { cookie: clerkSessionB })).status, 401);
  assert.ok(await login(baseUrl, 'test_clerk@dsc.test', 'NewClerkPass#2026'));

  const memDir = await req(baseUrl, '/api/users', { cookie: memberCookie });
  assert.equal(memDir.status, 200);
  assert.equal(memDir.body.users.find((u) => u.id === 'usr_member').email, 'member@dsc.test');
  assert.equal(memDir.body.users.find((u) => u.id === 'usr_admin').email, null);
  const leadDir = await req(baseUrl, '/api/users', { cookie: leadCookie });
  assert.equal(leadDir.body.users.find((u) => u.id === 'usr_admin').email, 'admin@dsc.test');

  evidence.cases['TC-AUDIT-01'] = {
    status: 'PASS',
    eventStaffApiBlocked: 403,
    eventStaffTriggerBlocked: true,
    memberStatusBypassBlocked: 403,
    utcBoundaryExactMatch: true,
    inactiveDeptRoleBlocked: 400,
    terminalEventReopenBlocked: 409,
    shortTitlePatchBlocked: 400,
    archivedTaskEditBlocked: 409,
    eventCloseEndedAppointments: true,
    adminSelfActionBlocked: 409,
    execCrossDeptAssignBlocked: 403,
    passwordChangeRevokedOtherSessions: true,
    directoryEmailPrivacyEnforced: true,
  };

  // TC-12: Audit trail completeness
  const auditRes = await req(baseUrl, '/api/reports/audit-log?page=1&pageSize=50', { cookie: adviserCookie });
  assert.equal(auditRes.status, 200);
  const actions = new Set(auditRes.body.entries.map((e) => e.action));
  for (const required of ['AUTH_LOGIN_FAILED', 'AUTH_LOGIN_SUCCESS', 'AUTH_LOGOUT', 'USER_CREATED', 'EVENT_TASK_CREATED', 'TASK_DELETED', 'DEPARTMENT_DELETED', 'DATAMART_REFRESHED']) {
    assert.ok(actions.has(required), `Missing audit action ${required}`);
  }
  evidence.cases['TC-12'] = { status: 'PASS', verifiedActions: [...actions] };

  // TC-DB-PRIV: Least-privilege PostgreSQL role proof (dsc_app cannot DROP TABLE)
  await assert.rejects(() => pool.query('DROP TABLE activity_log'), /must be owner of table|permission denied/i);
  evidence.cases['TC-DB-PRIV'] = { status: 'PASS', dscAppDropRejected: true };
});
