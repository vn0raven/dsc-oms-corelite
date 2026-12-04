# CS 213 – Complete Data Dictionary & Design Rationale

**DBMS:** PostgreSQL 18 (`sql/schema.sql`, least-privilege runtime role `dsc_app`)

---

## 1. Operational Tables (OLTP — 7 Tables)

### `departments`
| Column | Meaning | Type | Key / Constraint | Valid Values |
| --- | --- | --- | --- | --- |
| `id` | Department ID | `TEXT` | `PRIMARY KEY` | e.g., `dept_tech` |
| `name` | Department name | `TEXT` | `NOT NULL`, `ux_departments_name_nocase` | Unique case-insensitive (`2–100` chars) |
| `status` | Availability | `TEXT` | `NOT NULL DEFAULT 'Active'`, `CHECK` | `'Active'`, `'Inactive'` |
| `created_at` | Creation timestamp | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | UTC timestamp |

### `users`
| Column | Meaning | Type | Key / Constraint | Valid Values |
| --- | --- | --- | --- | --- |
| `id` | User ID | `TEXT` | `PRIMARY KEY` | e.g., `usr_admin` |
| `name` | Display name | `TEXT` | `NOT NULL` | Free text (`2+` chars) |
| `email` | Login email | `TEXT` | `NOT NULL`, `ux_users_email_nocase` | Unique case-insensitive email |
| `department_id` | Accountable dept | `TEXT` | `FK -> departments(id) ON UPDATE CASCADE ON DELETE RESTRICT`, `chk_user_department_by_role` | `NULL` for `Admin`/`Adviser`; required otherwise |
| `role` | System role | `TEXT` | `NOT NULL CHECK` | `'Admin'`, `'Adviser'`, `'Lead'`, `'Executive'`, `'Member'` |
| `status` | Account status | `TEXT` | `NOT NULL DEFAULT 'Active'`, `CHECK` | `'Active'`, `'Inactive'` |
| `password_hash` | Derived digest | `TEXT` | `NOT NULL` | PBKDF2-SHA256 hex |
| `password_salt` | Per-user salt | `TEXT` | `NOT NULL` | 16-byte random hex |
| `iterations` | Work factor | `INTEGER` | `NOT NULL DEFAULT 100000 CHECK >= 100000` | `>= 100000` |
| `created_at`, `updated_at` | Audit timestamps | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | UTC timestamp |

### `auth_sessions`
| Column | Meaning | Type | Key / Constraint | Valid Values |
| --- | --- | --- | --- | --- |
| `token_hash` | SHA-256 session token | `TEXT` | `PRIMARY KEY` | 64-char hex |
| `user_id` | Session owner | `TEXT` | `NOT NULL FK -> users(id) ON DELETE CASCADE` | Active user ID |
| `created_at`, `expires_at` | Session window | `TIMESTAMPTZ` | `NOT NULL` | `expires_at = +24h` |
| `revoked_at` | Revocation time | `TIMESTAMPTZ` | Nullable | `NULL` (active) or logout/deactivation time |

### `events`
| Column | Meaning | Type | Key / Constraint | Valid Values |
| --- | --- | --- | --- | --- |
| `id` | Event ID | `TEXT` | `PRIMARY KEY` | e.g., `evt_git_workshop` |
| `name`, `description` | Event details | `TEXT` | `name NOT NULL` | Text |
| `status` | Lifecycle stage | `TEXT` | `NOT NULL DEFAULT 'Draft' CHECK` | `'Draft'`, `'Active'`, `'Completed'`, `'Cancelled'` |
| `starts_at`, `ends_at` | Schedule bounds | `TIMESTAMPTZ` | `chk_event_dates (ends_at >= starts_at)` | Nullable UTC timestamps |
| `created_by` | Creating Lead | `TEXT` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | User ID |
| `created_at`, `updated_at` | Audit timestamps | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | UTC timestamp |

### `event_appointments`
| Column | Meaning | Type | Key / Constraint | Valid Values |
| --- | --- | --- | --- | --- |
| `id` | Appointment ID | `TEXT` | `PRIMARY KEY` | e.g., `appt_git_dir` |
| `event_id` | Target Event | `TEXT` | `NOT NULL FK -> events(id) ON DELETE CASCADE` | Event ID |
| `user_id` | Appointed member | `TEXT` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | Operational user ID |
| `role` | Temporary role | `TEXT` | `NOT NULL CHECK` | `'Event Director'`, `'Event Staff'` |
| `status` | Consent status | `TEXT` | `NOT NULL DEFAULT 'Proposed' CHECK` | `'Proposed'`, `'Accepted'`, `'Declined'`, `'Ended'` |
| `proposed_by` | Proposing Lead | `TEXT` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | User ID |
| `proposed_at`, `responded_at`, `ended_at` | Timeline | `TIMESTAMPTZ` | `proposed_at NOT NULL` | UTC timestamp |

### `tasks`
| Column | Meaning | Type | Key / Constraint | Valid Values |
| --- | --- | --- | --- | --- |
| `id` | Task ID | `TEXT` | `PRIMARY KEY` | e.g., `task_101` |
| `title`, `description` | Task work content | `TEXT` | `title NOT NULL` | Text |
| `department_id` | Accountable dept | `TEXT` | `NOT NULL FK -> departments(id) ON DELETE RESTRICT` | Department ID |
| `event_id` | Optional Event link | `TEXT` | `FK -> events(id) ON DELETE RESTRICT` | `NULL` or Event ID |
| `assignee_id` | Optional assignee | `TEXT` | `FK -> users(id) ON DELETE RESTRICT` | `NULL` or active operational user |
| `created_by` | Task creator | `TEXT` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | Operational user ID |
| `priority` | Urgency | `TEXT` | `NOT NULL DEFAULT 'Medium' CHECK` | `'Low'`, `'Medium'`, `'High'`, `'Critical'` |
| `status` | Workflow stage | `TEXT` | `NOT NULL DEFAULT 'Created' CHECK` | `'Created'`, `'Assigned'`, `'Ongoing'`, `'Completed'`, `'Archived'` |
| `progress` | Completion % | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (0..100)` | `0`–`100` |
| `deadline` | Due date | `DATE` | Nullable | `YYYY-MM-DD` |
| `completed_at`, `archived_at`, `created_at`, `updated_at` | Lifecycle timestamps | `TIMESTAMPTZ` | `created_at`, `updated_at NOT NULL` | UTC timestamp |

### `activity_log`
| Column | Meaning | Type | Key / Constraint | Valid Values |
| --- | --- | --- | --- | --- |
| `id` | Audit entry ID | `TEXT` | `PRIMARY KEY` | `act_<uuid>` |
| `occurred_at` | Event timestamp | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | UTC timestamp |
| `actor_user_id` | Acting user FK | `TEXT` | `FK -> users(id) ON DELETE SET NULL` | User ID or `NULL` |
| `actor_name`, `actor_role` | Actor snapshot | `TEXT` | `NOT NULL` | Preserves history |
| `action` | Action code | `TEXT` | `NOT NULL` | e.g., `EVENT_TASK_CREATED`, `TASK_DELETED` |
| `reference_type`, `reference_id` | Affected target | `TEXT` | `NOT NULL` | e.g., `TASK`, `DEPARTMENT`, `DATAMART` |
| `details` | Structured metadata | `JSONB` | Nullable | JSON object |

---

## 2. Operations Data Mart (Star Schema — 4 Tables)

- **`dm_dim_month`**: `month_key (PK)`, `year`, `month (1..12)`, `quarter (1..4)`, `label`.
- **`dm_dim_department`**: `department_key (PK, FK -> departments.id ON UPDATE CASCADE ON DELETE RESTRICT)`, `department_name`, `status`.
- **`dm_fact_department_monthly_tasks`**: `PRIMARY KEY (month_key, department_key)`, `open_count`, `completed_count`, `overdue_count`, `avg_progress NUMERIC(5,2)`, `loaded_at`.
- **`dm_etl_runs`**: `id (PK)`, `started_at`, `completed_at`, `triggered_by (FK -> users.id)`, `source_task_count`, `mart_task_count`, `reconciled BOOLEAN`.

### Rationale: Why an Operations Data Mart?
- **CS 213 Advanced Feature (`ADV-01` / `TC-11`):** Implements a verifiable Star Schema warehousing design aligned with a student organization's scale rather than artificial horizontal sharding.
- **OLTP vs. OLAP Separation:** Isolates monthly and quarterly department KPI aggregations (`open_count`, `completed_count`, `overdue_count`, `avg_progress`) from live operational task writes.
- **Auditable 1:1 Reconciliation & Drift Detection:** `dm_etl_runs` records every Admin refresh actor, timestamp, and `Mart == OLTP` verification while flagging department rename drift (`dimensionsSynced`) until refreshed.

---

## 3. Indexes & PL/pgSQL Trigger Design Rationale

- **Partial Unique Index (`ux_event_one_open_director`)**: `UNIQUE (event_id) WHERE role = 'Event Director' AND status IN ('Proposed', 'Accepted')` pushes concurrency safety into PostgreSQL's storage engine, returning SQLSTATE `23505` (`409`) under parallel requests.
- **Case-Insensitive Uniqueness**: `ux_departments_name_nocase` and `ux_users_email_nocase` prevent `'Technology'` vs `'technology'` or `'LEAD@DSC.TEST'` duplicates.
- **Reporting Indexes**: `idx_tasks_dept_status_created` accelerates Detailed/Summary reports; `idx_tasks_status_deadline` accelerates Exception overdue scans.
- **Triggers**: `trg_protect_last_admin` guarantees at least one active `Admin` remains; `trg_task_lifecycle_guard` enforces state-machine transitions and blocks `Admin`/`Adviser`, non-active Event, or non-`Event Director` Event task inserts at commit time.
