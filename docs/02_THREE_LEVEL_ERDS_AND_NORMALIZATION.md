# CS 213 – Three Levels of Database Design (Crow's Foot ERDs & 3NF)

Following CS 213 design methodology, **DSC OMS Core-Lite** is modeled across three separate levels using **Crow's Foot notation** (`erDiagram`), covering all **11 tables** in `sql/schema.sql`.

---

## 1. Level 1 — Conceptual Crow's Foot ERD

*Focus: Core business entities and real-world cardinalities (no SQL types, FKs, or indexes).*

```mermaid
erDiagram
  DEPARTMENT ||--o{ USER : "employs (optional for Admin/Adviser)"
  DEPARTMENT ||--o{ TASK : "accounts for"
  USER ||--o{ AUTH_SESSION : "authenticates via"
  USER ||--o{ EVENT : "creates"
  USER ||--o{ EVENT_APPOINTMENT : "serves in"
  EVENT ||--o{ EVENT_APPOINTMENT : "staffed by"
  EVENT ||--o{ TASK : "organizes (optional)"
  USER ||--o{ TASK : "creates or assigned to"
  USER ||--o{ ACTIVITY_LOG : "performs"
  DM_MONTH ||--o{ DM_FACT_MONTHLY_TASKS : "slices by period"
  DM_DEPARTMENT ||--o{ DM_FACT_MONTHLY_TASKS : "slices by department"
  DEPARTMENT ||--o| DM_DEPARTMENT : "mirrored to"
  USER ||--o{ DM_ETL_RUN : "triggers"
```

---

## 2. Level 2 — Logical Crow's Foot ERD & 3NF Normalization

*Focus: Primary keys, foreign keys, associative entity (`EVENT_APPOINTMENT`), and normalization through 3NF.*

```mermaid
erDiagram
  DEPARTMENTS {
    string id PK
    string name UK
    string status
  }
  USERS {
    string id PK
    string name
    string email UK
    string department_id FK "nullable for Admin/Adviser"
    string role
    string status
  }
  AUTH_SESSIONS {
    string token_hash PK
    string user_id FK
    datetime expires_at
    datetime revoked_at
  }
  EVENTS {
    string id PK
    string name
    string status
    string created_by FK
  }
  EVENT_APPOINTMENTS {
    string id PK
    string event_id FK
    string user_id FK
    string role
    string status
    string proposed_by FK
  }
  TASKS {
    string id PK
    string title
    string department_id FK
    string event_id FK "nullable"
    string assignee_id FK "nullable"
    string created_by FK
    string priority
    string status
    int progress
    date deadline
  }
  ACTIVITY_LOG {
    string id PK
    datetime occurred_at
    string actor_user_id FK "nullable"
    string actor_name
    string actor_role
    string action
    string reference_type
    string reference_id
  }
  DM_DIM_MONTH {
    string month_key PK
    int year
    int month
    int quarter
    string label
  }
  DM_DIM_DEPARTMENT {
    string department_key PK,FK
    string department_name
    string status
  }
  DM_FACT_DEPARTMENT_MONTHLY_TASKS {
    string month_key PK,FK
    string department_key PK,FK
    int open_count
    int completed_count
    int overdue_count
    decimal avg_progress
  }
  DM_ETL_RUNS {
    string id PK
    datetime started_at
    datetime completed_at
    string triggered_by FK
    int source_task_count
    int mart_task_count
    boolean reconciled
  }

  DEPARTMENTS ||--o{ USERS : "department_id"
  USERS ||--o{ AUTH_SESSIONS : "user_id"
  USERS ||--o{ EVENTS : "created_by"
  EVENTS ||--o{ EVENT_APPOINTMENTS : "event_id"
  USERS ||--o{ EVENT_APPOINTMENTS : "user_id"
  DEPARTMENTS ||--o{ TASKS : "department_id"
  EVENTS ||--o{ TASKS : "event_id"
  USERS ||--o{ TASKS : "created_by / assignee_id"
  USERS ||--o{ ACTIVITY_LOG : "actor_user_id"
  DEPARTMENTS ||--o| DM_DIM_DEPARTMENT : "department_key"
  DM_DIM_MONTH ||--o{ DM_FACT_DEPARTMENT_MONTHLY_TASKS : "month_key"
  DM_DIM_DEPARTMENT ||--o{ DM_FACT_DEPARTMENT_MONTHLY_TASKS : "department_key"
  USERS ||--o{ DM_ETL_RUNS : "triggered_by"
```

### Normalization Proof (1NF → 2NF → 3NF)
- **1NF:** Every column holds a single atomic scalar value; many-to-many user-to-event staffing is resolved via `event_appointments`.
- **2NF:** Every table uses either a single-column surrogate PK (`id`, `token_hash`) or a full composite PK `dm_fact_department_monthly_tasks(month_key, department_key)` where every measure depends on the full key.
- **3NF:** Operational tables store only foreign keys (`department_id`, `event_id`, `assignee_id`)—never duplicated names or derived totals.
- **Two Documented Deliberate Exceptions to 3NF:**
  1. `activity_log.actor_name` & `actor_role`: Snapshotted at write time so historical audit records remain accurate even if a user changes role or name later.
  2. `dm_dim_department.department_name` & `dm_fact_department_monthly_tasks`: Intentional OLAP Star Schema denormalization for fast monthly/quarterly analytical slicing, reconciled against live OLTP `tasks` via `dm_etl_runs`.

---

## 3. Level 3 — Physical Crow's Foot ERD (PostgreSQL 18)

*Matches `sql/schema.sql` 1:1 with exact PostgreSQL types, constraints, and indexes.*

### Physical ERD Notation Legend
- **Keys & Uniqueness:** `PK` = Primary Key, `FK` = Foreign Key, `UK` = Unique Key / Case-Insensitive Unique Index (`ux_*_nocase`)
- **Nullability & Domains:** `NOT NULL` = Required field, `nullable` = Optional (`NULL` allowed), `DEFAULT` = Default value, `CHECK` = Domain/Range constraint
- **Referential Actions:** `ON DELETE RESTRICT` = Blocks parent delete when referenced, `ON DELETE CASCADE` = Deletes child rows (`auth_sessions`, `event_appointments`), `ON DELETE SET NULL` = Preserves `activity_log` history
- **PostgreSQL Types:** `TEXT`, `INTEGER`, `NUMERIC(5,2)`, `BOOLEAN`, `DATE`, `TIMESTAMPTZ` (timezone-aware UTC timestamp), `JSONB` (structured audit metadata)

```mermaid
erDiagram
  departments {
    TEXT id PK
    TEXT name UK "NOT NULL, ux_departments_name_nocase"
    TEXT status "NOT NULL DEFAULT Active"
    TIMESTAMPTZ created_at "NOT NULL DEFAULT NOW()"
  }
  users {
    TEXT id PK
    TEXT name "NOT NULL"
    TEXT email UK "NOT NULL, ux_users_email_nocase"
    TEXT department_id FK "ON DELETE RESTRICT"
    TEXT role "CHECK Admin|Adviser|Lead|Executive|Member"
    TEXT status "NOT NULL DEFAULT Active"
    TEXT password_hash "NOT NULL PBKDF2-SHA256"
    TEXT password_salt "NOT NULL"
    INTEGER iterations "CHECK >= 100000"
    TIMESTAMPTZ created_at "NOT NULL"
    TIMESTAMPTZ updated_at "NOT NULL"
  }
  auth_sessions {
    TEXT token_hash PK
    TEXT user_id FK "NOT NULL ON DELETE CASCADE"
    TIMESTAMPTZ created_at "NOT NULL"
    TIMESTAMPTZ expires_at "NOT NULL"
    TIMESTAMPTZ revoked_at "nullable"
  }
  events {
    TEXT id PK
    TEXT name "NOT NULL"
    TEXT description "nullable"
    TEXT status "CHECK Draft|Active|Completed|Cancelled"
    TIMESTAMPTZ starts_at "nullable"
    TIMESTAMPTZ ends_at "CHECK >= starts_at"
    TEXT created_by FK "NOT NULL ON DELETE RESTRICT"
  }
  event_appointments {
    TEXT id PK
    TEXT event_id FK "NOT NULL ON DELETE CASCADE"
    TEXT user_id FK "NOT NULL ON DELETE RESTRICT"
    TEXT role "CHECK Event Director|Event Staff"
    TEXT status "CHECK Proposed|Accepted|Declined|Ended"
    TEXT proposed_by FK "NOT NULL ON DELETE RESTRICT"
  }
  tasks {
    TEXT id PK
    TEXT title "NOT NULL"
    TEXT department_id FK "NOT NULL ON DELETE RESTRICT"
    TEXT event_id FK "nullable ON DELETE RESTRICT"
    TEXT assignee_id FK "nullable ON DELETE RESTRICT"
    TEXT created_by FK "NOT NULL ON DELETE RESTRICT"
    TEXT priority "CHECK Low|Medium|High|Critical"
    TEXT status "CHECK Created|Assigned|Ongoing|Completed|Archived"
    INTEGER progress "CHECK 0..100"
    DATE deadline "nullable"
  }
  activity_log {
    TEXT id PK
    TIMESTAMPTZ occurred_at "NOT NULL"
    TEXT actor_user_id FK "nullable ON DELETE SET NULL"
    TEXT actor_name "NOT NULL"
    TEXT actor_role "NOT NULL"
    TEXT action "NOT NULL"
    TEXT reference_type "NOT NULL"
    TEXT reference_id "NOT NULL"
    JSONB details "nullable"
  }
  dm_dim_month {
    TEXT month_key PK
    INTEGER year "NOT NULL"
    INTEGER month "CHECK 1..12"
    INTEGER quarter "CHECK 1..4"
    TEXT label "NOT NULL"
  }
  dm_dim_department {
    TEXT department_key PK,FK "ON DELETE RESTRICT"
    TEXT department_name "NOT NULL"
    TEXT status "CHECK Active|Inactive"
  }
  dm_fact_department_monthly_tasks {
    TEXT month_key PK,FK "ON DELETE RESTRICT"
    TEXT department_key PK,FK "ON DELETE RESTRICT"
    INTEGER open_count "NOT NULL DEFAULT 0"
    INTEGER completed_count "NOT NULL DEFAULT 0"
    INTEGER overdue_count "NOT NULL DEFAULT 0"
    NUMERIC avg_progress "NUMERIC(5,2)"
  }
  dm_etl_runs {
    TEXT id PK
    TIMESTAMPTZ started_at "NOT NULL"
    TIMESTAMPTZ completed_at "NOT NULL"
    TEXT triggered_by FK "NOT NULL ON DELETE RESTRICT"
    INTEGER source_task_count "NOT NULL"
    INTEGER mart_task_count "NOT NULL"
    BOOLEAN reconciled "NOT NULL"
  }

  departments ||--o{ users : "fk"
  users ||--o{ auth_sessions : "fk"
  users ||--o{ events : "fk"
  events ||--o{ event_appointments : "fk"
  users ||--o{ event_appointments : "fk"
  departments ||--o{ tasks : "fk"
  events ||--o{ tasks : "fk"
  users ||--o{ tasks : "fk"
  users ||--o{ activity_log : "fk"
  departments ||--o| dm_dim_department : "fk"
  dm_dim_month ||--o{ dm_fact_department_monthly_tasks : "fk"
  dm_dim_department ||--o{ dm_fact_department_monthly_tasks : "fk"
  users ||--o{ dm_etl_runs : "fk"
```
