# CS 213 – Test Plan & Executed Test Report

## 1. Test Plan Overview
- **System Under Test:** DSC OMS Core-Lite (`dsc-oms-corelite/`)
- **Application Version:** `v1.0.0`
- **DBMS:** PostgreSQL 18 (11 tables, least-privilege runtime role `dsc_app`)
- **Database Setup & Reset Procedure:** Run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/pg-local.ps1 -Reset` (re-initializes `.pgdata/`, applies `sql/schema.sql` and `sql/db_roles.sql`, and executes `node scripts/seed.mjs`).
- **Automated Suites:** `node --test test/oms.test.mjs` (`18/18` API & DB cases) and `python test/browser_e2e.py` (live Playwright UI verification).
- **Test Data Summary (Synthetic Only):** `5` DSC departments (`Finance`, `Operations`, `Creatives`, `Technology`, `AWS SBG`), `5` accounts (`admin@dsc.test`, `adviser@dsc.test`, `lead@dsc.test`, `exec@dsc.test`, `member@dsc.test`), `3` events (`2` Active, `1` Draft), and `8` seeded tasks across October–November 2026 (`7` non-archived + `1` archived).
- **Person Responsible:** CS 213 Project Team
- **Executed At:** `2026-12-04T09:37:44Z` ([cs213_results.json](file:///C:/Users/dinga/.gemini/antigravity/scratch/dsc-oms-corelite/docs/evidence/cs213_results.json)) and `2026-12-04T09:35:58Z` ([browser_e2e_results.json](file:///C:/Users/dinga/.gemini/antigravity/scratch/dsc-oms-corelite/docs/evidence/browser_e2e_results.json): `5/5` live browser flows PASS, `0` page errors).

---

## 2. Executed Test Cases (`18 / 18` PASS)

| Test ID | Req ID | Preconditions | Steps & Inputs | Expected Result | Actual Result & Database State | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **TC-01** | `FR-01` | Seeded DB; signed in as `Lead` (`lead@dsc.test`). | Create task `"CS213 Core Task"` (`dept_tech`, `High`), update description to `"Updated core description"`, reload `GET /api/tasks/:id`. | Task saves (`201`), updates (`200`), and persists updated text on reload (`200`). | Created `task_04930ac6` (`201`), updated (`200`), retrieved `"Updated core description"` (`200`). | **PASS** | `cs213_results.json` |
| **TC-02** | `FR-02` | Seeded `users` (`5` rows) and `departments` (`Technology`). | As `Admin`, `POST /api/users` with `'LEAD@DSC.TEST'` and `POST /api/departments` with `'technology'`. | Both rejected (`409`); `users` row count stays `5`. | Both returned `409`; `users` count remained `5`. | **PASS** | `cs213_results.json` |
| **TC-03** | `SEC-01` | Active seeded accounts; no session cookie. | 1. Login with `'WrongPassword!'`. 2. Call `GET /api/tasks` unauth. 3. Login as `Executive`, logout, then call `GET /api/tasks`. | Wrong password `401`, unauth `401`, login `200`, post-logout `401`. | Wrong password `401`, unauth `401`, logout `200`, post-logout `401`. | **PASS** | `cs213_results.json`, `browser_e2e_results.json` |
| **TC-04** | `SEC-02` | Active `Member`, `Lead`, and `Admin` sessions. | `Member` denied `POST /api/users` & Reports; `Lead` allowed `GET /api/reports/overview` (`200`) but denied `POST /api/users`, `audit-log`, & `datamart/refresh` (`403`); `Admin` allowed both. | `Member` `403`; `Lead` `200` on Reports, `403` on Admin/Audit/ETL; `Admin` `201` / `200`. | `Member`: `403`; `Lead`: `200` Reports / `403` Audit & Users; `Admin`: `201` & `200`. | **PASS** | `cs213_results.json`, `browser_e2e_results.json` |
| **TC-SEC-01** | `SEC-02`, `SEC-04` | `test_clerk@dsc.test` absent in `users`. | Non-Admins attempt creating `test_clerk@dsc.test`; `Admin` creates `test_clerk@dsc.test`. | Non-Admins `403`; `Admin` `201` + `USER_CREATED` logged. | Non-Admins `403`; `Admin` `201` (`test_clerk@dsc.test` created & audited). | **PASS** | `cs213_results.json` |
| **TC-ADMIN-SOD** | `SEC-02` | Active `Admin` session (`admin@dsc.test`). | `Admin` attempts `POST /api/tasks`, `POST /api/events`, `POST /api/events/evt_git_workshop/tasks`, `DELETE /api/tasks/task_102`. | All operational mutations denied (`403`) under Separation of Duties. | Returned `403` on all 4 operational endpoints; write buttons hidden in UI. | **PASS** | `cs213_results.json`, `browser_e2e_results.json` |
| **TC-ADVISER-RO** | `SEC-02` | Active `Adviser` session (`adviser@dsc.test`). | Read `Reports`, `Data Mart`, `Audit Log`; attempt `POST /api/tasks`, `POST /api/departments`, `POST /api/reports/datamart/refresh`. | Reads succeed (`200`); every write denied (`403`). | All reads `200`; all writes `403`; `Read-Only Oversight` pill shown in UI. | **PASS** | `cs213_results.json`, `browser_e2e_results.json` |
| **TC-05** | `TRX-01` | `Member` holds `Accepted` `Event Director` on Active `evt_git_workshop`. | `Member` posts `"Verify PG workshop backup"` to `/api/events/evt_git_workshop/tasks`. | `201 Created`; `tasks` and `activity_log` increment together. | `201 Created`. Before: `tasks=8, audit=14`; After: `tasks=9, audit=15`. | **PASS** | `cs213_results.json` |
| **TC-06** | `TRX-01` | `evt_draft_ga` is in `Draft` status. | `Lead` posts Event task to `/api/events/evt_draft_ga/tasks` so `trg_task_lifecycle_guard` aborts mid-transaction. | Transaction aborts (`409`); `0` partial rows committed. | Returned `409`. Before: `tasks=9, audit=15`; After: `tasks=9, audit=15`. | **PASS** | `cs213_results.json` |
| **TC-07** | `TRX-02` | `evt_design_jam` has `0` open `Event Director` rows. | `Lead` fires two concurrent `POST /appointments` via `Promise.all` for `usr_member` and `usr_exec`. | One succeeds (`201`), one conflicts (`409`); DB keeps `1` open Director. | Outcomes `[201, 409]`; PostgreSQL holds `1` row (`ux_event_one_open_director`). | **PASS** | `cs213_results.json` |
| **TC-08** | `RPT-01` | Seeded Oct & Nov 2026 tasks (+1 from `TC-05`, `1` Archived). | `Admin` queries `GET /api/reports/detailed` for `2026-10-01..2026-10-31` and `2026-11-01..2026-11-30`. | October returns Oct non-archived rows; November returns Nov rows. | October: `3` rows; November: `5` rows (`Archived` excluded). | **PASS** | `cs213_results.json` |
| **TC-09** | `RPT-02` | Seeded DB with `1` `Archived` task and `1` `Draft` event. | `Adviser` queries `GET /api/reports/summary`. | Summary total equals `8` live tasks and lists `1` archived + `1` draft excluded. | `totalTasks = 8`; exclusions: `excludedArchivedTasks: 1`, `excludedDraftEvents: 1`. | **PASS** | `cs213_results.json` |
| **TC-10** | `RPT-03` | Seeded overdue and unassigned `High`/`Critical` tasks. | `Adviser` queries `GET /api/reports/exceptions?asOfDate=2026-11-25`. | Flags overdue incomplete tasks (`<= 2026-11-25`) and unassigned `High`/`Critical` tasks. | Flagged `4` overdue tasks and `3` unassigned `High`/`Critical` tasks. | **PASS** | `cs213_results.json` |
| **TC-11** | `ADV-01` | Seeded Data Mart synced; `Admin` renames `dept_fin` to `'Finance & Audit'`. | 1. `Adviser` checks `GET /api/reports/datamart`. 2. `Admin` posts `POST /api/reports/datamart/refresh`. | Drift sets `dimensionsSynced=false`; refresh restores `reconciled=true` (`Mart == OLTP`). | Stale `dimensionsSynced=false`; after refresh `reconciled=true` (`8 == 8`). | **PASS** | `cs213_results.json`, `browser_e2e_results.json` |
| **TC-DEL-01** | `FR-01` | Unused `Created` task & empty dept vs. `Assigned` task `task_101` & `dept_creatives`. | `Lead` deletes `Created` task & tries `task_101`; `Admin` deletes empty dept & tries `dept_creatives`. | Unused records delete (`200`, follow-up `GET` `404`); in-use records return `409`. | Unused task & dept deleted (`200`); `task_101` & `dept_creatives` blocked (`409`). | **PASS** | `cs213_results.json`, `browser_e2e_results.json` |
| **TC-AUDIT-01** | `SEC-02`, `RPT-01` | Accepted `Event Staff`, `Member` assignee, UTC task, `Inactive` dept, `Completed` event, `Archived` task, `Admin` self-action, cross-dept `Executive`, `change-password`, and directory email check. | Verify `Event Staff` (`403` + `EVENT_TASK_GUARD`), assignee status bypass (`403`), UTC boundary, `Inactive` dept role (`400`), terminal event lock (`409`) + auto-ended appointments, short title (`400`), `Archived` edit lock (`409`), `Admin` self-demote/deactivate (`409`), cross-dept assign (`403`), password change session revocation, and email masking. | All 12 audit & real-world guards enforced across API and DB. | All 12 assertions passed (`403`/`400`/`409` guards, `Ended` appointments, revoked session `401`, masked `email: null`). | **PASS** | `cs213_results.json` |
| **TC-12** | `SEC-04` | Above auth, CRUD, delete & ETL actions executed. | `Adviser` queries `GET /api/reports/audit-log?page=1&pageSize=30`. | Audit log records actor, role, action, target, and timestamp for all key events. | Verified `AUTH_LOGIN_*`, `AUTH_LOGOUT`, `USER_CREATED`, `EVENT_TASK_CREATED`, `TASK_DELETED`, `DEPARTMENT_DELETED`, `DATAMART_REFRESHED`. | **PASS** | `cs213_results.json` |
| **TC-DB-PRIV** | `SEC-03` | Runtime pool connected as least-privilege role `dsc_app`. | Execute `DROP TABLE activity_log` using the runtime `dsc_app` pool. | PostgreSQL rejects DDL (`must be owner of table` / `permission denied`). | Rejected cleanly by PostgreSQL (`dscAppDropRejected: true`). | **PASS** | `cs213_results.json` |

---

## 3. Defect & Retest Log

| ID | Area | Defect Found | Fix Applied & Retest |
| --- | --- | --- | --- |
| `DEF-01` | Seed Fixture vs Trigger | Seeded `task_106` originally listed an unaccepted appointee as `created_by`, triggering `EVENT_TASK_GUARD` abort during seeding. | Updated seed author to `usr_lead` while keeping `exec` appointment `Proposed` for live Accept demo. **Retest: PASS**. |
| `DEF-02` | Local PG Startup | Initial `pg-local.ps1` stored `postgres.log` inside `.pgdata` and hit a `psql` null-trim error when DB didn't exist yet. | Moved `postgres.log` outside `.pgdata`, used non-blocking `pg_ctl` + `pg_isready` polling, and fixed `("$dbExists").Trim()`. **Retest: PASS**. |
| `DEF-03` | Credential Hygiene | Default fallback DB passwords existed in source files. | Externalized all DB passwords to gitignored `.env` loaded by `src/env.js` and `psql -v app_pass`. **Retest: PASS**. |
| `DEF-04` | Event Staff Scope | `fn_task_lifecycle_guard` and `events.js` checked `status = 'Accepted'` without `role = 'Event Director'`, allowing accepted `Event Staff` to create Event tasks. | Added `AND role = 'Event Director'` in both `sql/schema.sql` and `src/routes/events.js`; verified via `TC-AUDIT-01`. **Retest: PASS**. |
| `DEF-05` | Assignee Status Bypass | `PATCH /api/tasks/:id` allowed a non-manager `Member` assignee to set `status` to `Created` or `Archived`. | Restricted non-manager assignees to `Assigned <-> Ongoing -> Completed` self-service transitions (`403` otherwise); verified via `TC-AUDIT-01`. **Retest: PASS**. |
| `DEF-06` | Detailed Report Timezone | `GET /api/reports/detailed` filtered `t.created_at::date` in local DB timezone while Data Mart ETL grouped by `AT TIME ZONE 'UTC'`. | Updated `startDate`/`endDate` predicates in `src/routes/reports.js` to `(t.created_at AT TIME ZONE 'UTC')::date`; verified via `TC-AUDIT-01`. **Retest: PASS**. |

---

## 4. Execution Evidence (Live Application Screenshots)

![Figure 4.1 — TC-03 Authentication Guard: Wrong Password Rejected on Sign-In](assets/evidence/fig_01_login_wrong_pass.png)

![Figure 4.2 — TC-01 / TC-DEL-01 Core CRUD & Safe Delete: Lead Task Modal](assets/evidence/fig_02_lead_tasks_crud.png)

![Figure 4.3 — TC-05 Atomic Event Task Creation: Accepted Event Director Workspace](assets/evidence/fig_03_member_event_director.png)

![Figure 4.4 — TC-05 Cross-View Persistence: Same Task Row Linked by event_id in Tasks](assets/evidence/fig_04_tasks_cross_view.png)

![Figure 4.5 — TC-04 / TC-ADMIN-SOD Governance View: Admin Departments & Role Scope](assets/evidence/fig_05_admin_sod_departments.png)

![Figure 4.6 — TC-08 / TC-09 Reporting: Detailed & Summary Totals Excluding Archived & Draft](assets/evidence/fig_06_reports_detailed_summary.png)

![Figure 4.7 — TC-10 Reporting: Exception Report Flagging Overdue & Unassigned Priority Tasks](assets/evidence/fig_07_reports_exceptions.png)

![Figure 4.8 — TC-11 Operations Data Mart: Admin Atomic Refresh & 1:1 Reconciliation](assets/evidence/fig_08_reports_datamart.png)

![Figure 4.9 — TC-ADVISER-RO Oversight: Read-Only Mode with Write Controls Hidden](assets/evidence/fig_09_adviser_readonly.png)

![Figure 4.10 — TC-12 Audit Trail: Immutable activity_log Entries with Actor & Role](assets/evidence/fig_10_audit_log.png)

---

## 5. Honest Scope & Limitations
- Runs on a local computer (`127.0.0.1:3000` + PostgreSQL 18 on `5433`) using synthetic demo accounts.
- Data Mart refresh performs full atomic recomputation per run—ideal for student organization scale.
