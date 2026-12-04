# CS 213 – Database Management System (SA 3)
# DSC Operations Management System Core-Lite — Project Documentation

**Course:** CS 213 – Database Management System  
**Assessment:** SA 3 – Database Application Project  
**Prepared for:** Prof. Ivy Kim D. Machica  
**Project Folder:** `dsc-oms-corelite/`  
**Database Platform:** PostgreSQL 18 (11-Table Schema: `sql/schema.sql`)  
**Date:** December 2026

---

## 1. Problem Statement, Scope & Intended Users

### 1.1 What DSC OMS Core-Lite Does
**DSC OMS Core-Lite** is a three-tier client–server web database application built for the **Developer Student Community (DSC)** on **Node.js (Express) + PostgreSQL 18**. It replaces fragmented spreadsheet trackers with a single normalized relational database covering **Departments**, **User Accounts & Sessions**, **Events**, **Temporary Consent-Based Event Appointments**, **Tasks**, an **Immutable Audit Log**, and a **Star-Schema Operations Data Mart**.

### 1.2 Problem Solved
- **Manual Spreadsheet Process:** Task lists, officer rosters, and event staffing were tracked in separate sheets without role boundaries, multi-table atomicity, or reconciled reporting.
- **DBMS Guarantees Added:**
  1. **Strict Separation of Duties:** Governance (`Admin`), Read-Only Oversight (`Adviser`), and Daily Operations (`Lead`, `Executive`, `Member`) cannot cross into each other's privileges.
  2. **Atomic Transactions & Concurrency Locks:** Event task creation commits or rolls back atomically; a native PostgreSQL partial unique index prevents simultaneous competing Event Directors.
  3. **Reconciled Reporting & Data Mart:** Provides Detailed, Grouped Summary (excluding `Archived` tasks & `Draft` events), and Exception Reports plus an atomic Star Schema Data Mart.

### 1.3 System Scope
- **What the System WILL Do:**
  - Authenticate active users with **PBKDF2-SHA256** (`100,000` iterations) and SHA-256 `HttpOnly` session cookies (`auth_sessions`).
  - Enforce **Strict 5-Role Separation of Duties** on the Express server, in PostgreSQL triggers, and via a least-privilege DB role (`dsc_app`).
  - Support full CRUD (`Create`, `Read`, `Update`, `Archive/Deactivate`, and `Safe Permanent Delete` with `409` referential-integrity protection).
  - Run one complete end-to-end workflow: **Accept Event Appointment → Create Unassigned Event Task → Track/Complete/Archive → Refresh & Reconcile Data Mart → Inspect Audit Log**.
- **What the System WILL NOT Do:**
  - The browser **never** connects directly to PostgreSQL or receives database credentials (`.env` holds credentials outside source files).
  - `Admin` and `Adviser` **never** create or modify operational Events or Tasks.
  - Temporary Event roles (`Event Director`, `Event Staff`) **never** grant permanent admin, department, or reporting rights.

---

## 2. Functional & DBMS Requirements (`Core` vs. `Enhancement`)

| ID | Category | Classification | Requirement Statement |
| --- | --- | --- | --- |
| `FR-01` | Operations | **Core** | Authorized operational roles (`Lead`, `Executive`) shall create, view, search, update, archive/restore, and safely delete eligible unused `Created` tasks; `Admin` shall manage Departments (`Create`/`Rename`/`Deactivate`/`Safe Delete`). |
| `FR-02` | Integrity | **Core** | PostgreSQL `UNIQUE` indexes shall reject case-insensitive duplicate department names and user emails (`409 Conflict`). |
| `FR-03` | Governance | **Core** | `Lead` shall manage Events (`Draft`, `Active`, `Completed`, `Cancelled`) and propose temporary appointments (`Proposed` → `Accepted`/`Declined`/`Ended`). |
| `FR-04` | Delegation | **Enhancement** | An `Active` Member/Executive holding an `Accepted` `Event Director` appointment on an `Active` Event may create unassigned Event tasks without gaining permanent admin rights (`Event Staff` cannot create Event tasks). |
| `SEC-01` | Security | **Enhancement** | Users authenticate via PBKDF2-SHA256 hashes and revocable `HttpOnly` sessions (`401` immediately on logout/deactivation). |
| `SEC-02` | Security | **Core** | Strict Separation of Duties: `Admin` manages governance/reports/Data Mart ETL and is denied (`403`) operational Event/Task writes; `Lead` accesses operational Reports read-only (`403` on Admin/Audit/ETL); `Executive`/`Member` are denied (`403`) Admin/Reports/Audit; `Adviser` is read-only (`403` on all writes). |
| `SEC-03` | Security | **Core** | All SQL queries use `$1..$n` parameterization; app connects as least-privilege `dsc_app` (cannot `DROP TABLE`); DB passwords reside strictly in gitignored `.env`. |
| `SEC-04` | Auditing | **Core** | Security and data mutations are recorded in `activity_log` with actor ID, name, role, timestamp, target, and `JSONB details`. |
| `TRX-01` | Transactions | **Enhancement** | Multi-table writes (task creation + audit log, Data Mart refresh) execute inside explicit `BEGIN`/`COMMIT`/`ROLLBACK` transactions; trigger failures roll back all changes (`0` orphan rows). |
| `TRX-02` | Concurrency | **Core** | Simultaneous proposals for `Event Director` on the same Event allow only `1` commit (`201`) and reject the conflict (`409`) via `ux_event_one_open_director`. |
| `RPT-01` | Reporting | **Enhancement** | `Admin`, `Adviser`, and `Lead` can view Detailed Task Records filtered by UTC date boundaries, department, and status (excluding `Archived` by default). |
| `RPT-02` | Reporting | **Enhancement** | `Admin`, `Adviser`, and `Lead` can view a Grouped Summary by department excluding `Archived` tasks and `Draft` events with explicit exclusion counts. |
| `RPT-03` | Reporting | **Enhancement** | `Admin`, `Adviser`, and `Lead` can view an Exception Report for a cutoff date flagging overdue incomplete tasks and unassigned `High`/`Critical` tasks. |
| `ADV-01` | Data Mart | **Enhancement** | `Admin` runs an atomic ETL refresh into `dm_dim_month`, `dm_dim_department`, `dm_fact_department_monthly_tasks`, and `dm_etl_runs`, reconciling totals (`Mart == OLTP Non-Archived`) and flagging department dimension drift (`dimensionsSynced`); `Adviser` and `Lead` view the reconciled mart read-only. |

---

## 3. Core Business Rules

1. **Account & Session Rules:** Only `Active` accounts hold valid sessions; deactivating a user atomically stamps `revoked_at` on `auth_sessions`.
2. **Department Rule by Role:** `CHECK (role IN ('Admin', 'Adviser') OR department_id IS NOT NULL)` ensures all student officers/members belong to an accountable department while org-wide `Admin`/`Adviser` stay independent.
3. **Referential Protection & Safe Delete:** Departments and Tasks with active/historical dependencies cannot be hard-deleted (`ON DELETE RESTRICT` + pre-delete checks returning `409 *_DELETE_NOT_SAFE`); only unused departments and unstarted `Created` tasks support permanent `DELETE`.
4. **PostgreSQL Trigger Guards:**
   - `trg_protect_last_admin`: blocks demoting, deactivating, or deleting the last active `Admin`.
   - `trg_task_lifecycle_guard`: blocks `Admin`/`Adviser` from inserting tasks at DB level, requires `Active` event + `Accepted` `Event Director` appointment (or `Lead`) for Event tasks, and enforces valid status transitions (non-manager assignees are restricted to `Assigned <-> Ongoing -> Completed`).
5. **Operational & Privacy Guards:** `Archived` tasks are read-only until restored (`409`); closing an Event (`Completed`/`Cancelled`) locks its state (`409`) and auto-ends open appointments; `Admin` cannot self-demote or self-deactivate (`409`); `Executive` non-Event assignments are scoped to their own department (`403`); `POST /api/auth/change-password` revokes other active sessions; and `GET /api/users` masks other members' emails for `Executive`/`Member`.

---

## 4. Strict 5-Role Permission Matrix (Page 4 Separation of Duties)

| System Function | `Admin` | `Adviser` | `Lead` | `Executive` | `Member` |
| --- | :---: | :---: | :---: | :---: | :---: |
| Sign In / Sign Out & View Directory | Allowed | Allowed | Allowed | Allowed | Allowed |
| **Manage Departments** *(Create / Rename / Deactivate / Safe Delete)* | **Allowed** | Denied (`403`) | Denied (`403`) | Denied (`403`) | Denied (`403`) |
| **Manage User Accounts** *(Create / Role / Status)* | **Allowed** | Denied (`403`) | Denied (`403`) | Denied (`403`) | Denied (`403`) |
| **Manage Events & Propose Appointments** | Denied (`403`) | Denied (`403`) | **Allowed** | Denied (`403`) | Denied (`403`) |
| **Accept / Decline Own Appointment** | Denied (`403`) | Denied (`403`) | **Allowed** | **Allowed** | **Allowed** |
| **Create / Edit / Assign / Archive Tasks** | Denied (`403`) | Denied (`403`) | **Allowed** | Own Dept | Assigned progress + Accepted Event Dir. task create |
| **Safe Permanent Delete (`Created` Task)** | Denied (`403`) | Denied (`403`) | **Allowed** | Denied (`403`) | Denied (`403`) |
| **View Operational Reports (Overview, Summary, Detailed, Exceptions, Data Mart)** | **Allowed** | **Allowed** | **Allowed** (Read-Only) | Denied (`403`) | Denied (`403`) |
| **View Immutable Audit Log** | **Allowed** | **Allowed** | Denied (`403`) | Denied (`403`) | Denied (`403`) |
| **Refresh Data Mart (ETL)** | **Allowed** | Denied (`403`) | Denied (`403`) | Denied (`403`) | Denied (`403`) |

---

## 5. Three-Tier Client–Server Architecture & Request Walkthrough

```mermaid
flowchart LR
  subgraph Client["Client Tier (Web Browser)"]
    UI["HTML / CSS / Vanilla JS\n(Locked 4-Tab Reports, Modals, Forms)"]
  end
  subgraph Server["Application & Security Tier (Node.js + Express)"]
    AUTH["Cookie Session Auth\n(PBKDF2-SHA256, HttpOnly)"]
    RBAC["Strict 5-Role SoD Middleware\n(Admin / Adviser / Lead / Exec / Member)"]
  end
  subgraph DB["Database Tier (PostgreSQL 18 · Role: dsc_app)"]
    OLTP["Operational Tables (OLTP)\n(departments, users, auth_sessions,\nevents, event_appointments, tasks, activity_log)"]
    MART["Analytics Data Mart (OLAP)\n(dm_dim_month, dm_dim_department,\ndm_fact_department_monthly_tasks, dm_etl_runs)"]
  end

  UI -- "HTTP/JSON (No DB Credentials)" --> AUTH
  AUTH --> RBAC
  RBAC -- "Parameterized SQL ($1..$n) & BEGIN/COMMIT" --> OLTP
  RBAC -- "Atomic ETL Refresh & Reconciliation" --> MART
```

### Request-to-Result Walkthrough (`POST /api/events/:id/tasks`)
1. **Browser:** Accepted Event Director (`member@dsc.test`) submits the **New Event Task** form on *Demo Git & SQL Workshop*.
2. **Auth Middleware:** Express extracts `dsc_oms_lite_session`, hashes it with SHA-256, and verifies an active row in `auth_sessions` joined with `users.status = 'Active'`.
3. **SoD & Appointment Check:** Express rejects `Admin` and `Adviser` (`403`), confirms the task payload leaves `assigneeId` unset, and checks `event_appointments` (`status = 'Accepted' AND role = 'Event Director'`).
4. **PostgreSQL Transaction (`BEGIN` → `COMMIT`):** Inserts into `tasks` (firing `trg_task_lifecycle_guard` to verify `Active` event & creator authority at DB level) and inserts `EVENT_TASK_CREATED` into `activity_log`. On any error, `ROLLBACK` leaves `0` partial rows.
5. **Response:** Returns `201 Created` with the saved task JSON.
