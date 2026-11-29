-- DSC OMS Core-Lite: Lean 11-Table PostgreSQL Schema (3NF OLTP + Star Schema Data Mart)
-- Enforces Strict 5-Role Separation of Duties: Admin, Adviser, Lead, Executive, Member.

-- 1. Core Organization Units
CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_departments_name_nocase
  ON departments (LOWER(name));

-- 2. Users (Admin and Adviser are org-wide; operational roles require a department)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('Admin', 'Adviser', 'Lead', 'Executive', 'Member')),
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  iterations INTEGER NOT NULL DEFAULT 100000 CHECK (iterations >= 100000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_user_department_by_role CHECK (role IN ('Admin', 'Adviser') OR department_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_users_email_nocase
  ON users (LOWER(email));

CREATE INDEX IF NOT EXISTS idx_users_dept_status
  ON users (department_id, status);

-- 3. Revocable Server Auth Sessions
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user
  ON auth_sessions (user_id, revoked_at);

-- 4. Events (4-state lifecycle)
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Active', 'Completed', 'Cancelled')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_event_dates CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at)
);

-- 5. Temporary Consent-Based Event Appointments
CREATE TABLE IF NOT EXISTS event_appointments (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('Event Director', 'Event Staff')),
  status TEXT NOT NULL DEFAULT 'Proposed' CHECK (status IN ('Proposed', 'Accepted', 'Declined', 'Ended')),
  proposed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  proposed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  responded_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ
);

-- Native PostgreSQL partial unique index: guarantees max 1 open Event Director per Event under concurrency
CREATE UNIQUE INDEX IF NOT EXISTS ux_event_one_open_director
  ON event_appointments (event_id)
  WHERE role = 'Event Director' AND status IN ('Proposed', 'Accepted');

CREATE UNIQUE INDEX IF NOT EXISTS ux_event_user_open_appt
  ON event_appointments (event_id, user_id)
  WHERE status IN ('Proposed', 'Accepted');

-- 6. Tasks (Department tasks or Event-linked tasks; supports Archive + Safe Delete of Created tasks)
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  department_id TEXT NOT NULL REFERENCES departments(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  event_id TEXT REFERENCES events(id) ON DELETE RESTRICT,
  assignee_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High', 'Critical')),
  status TEXT NOT NULL DEFAULT 'Created' CHECK (status IN ('Created', 'Assigned', 'Ongoing', 'Completed', 'Archived')),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  deadline DATE,
  completed_at TIMESTAMPTZ,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasks_dept_status_created
  ON tasks (department_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tasks_status_deadline
  ON tasks (status, deadline);

-- 7. Immutable Audit Trail
CREATE TABLE IF NOT EXISTS activity_log (
  id TEXT PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  reference_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  details JSONB
);

CREATE INDEX IF NOT EXISTS idx_activity_log_occurred
  ON activity_log (occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_log_ref
  ON activity_log (reference_type, reference_id, occurred_at DESC);

-- 8-11. Operations Analytics Data Mart (Star Schema + ETL Reconciliation Log)
CREATE TABLE IF NOT EXISTS dm_dim_month (
  month_key TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  quarter INTEGER NOT NULL CHECK (quarter BETWEEN 1 AND 4),
  label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dm_dim_department (
  department_key TEXT PRIMARY KEY REFERENCES departments(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  department_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Active', 'Inactive'))
);

CREATE TABLE IF NOT EXISTS dm_fact_department_monthly_tasks (
  month_key TEXT NOT NULL REFERENCES dm_dim_month(month_key) ON DELETE RESTRICT,
  department_key TEXT NOT NULL REFERENCES dm_dim_department(department_key) ON DELETE RESTRICT,
  open_count INTEGER NOT NULL DEFAULT 0,
  completed_count INTEGER NOT NULL DEFAULT 0,
  overdue_count INTEGER NOT NULL DEFAULT 0,
  avg_progress NUMERIC(5,2) NOT NULL DEFAULT 0,
  loaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (month_key, department_key)
);

CREATE TABLE IF NOT EXISTS dm_etl_runs (
  id TEXT PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  triggered_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  source_task_count INTEGER NOT NULL,
  mart_task_count INTEGER NOT NULL,
  reconciled BOOLEAN NOT NULL
);

-- Database Triggers (Defense-in-Depth Invariants)
CREATE OR REPLACE FUNCTION fn_protect_last_admin()
RETURNS TRIGGER AS $$
DECLARE
  remaining_admins INTEGER;
BEGIN
  IF OLD.role = 'Admin' AND OLD.status = 'Active' THEN
    IF TG_OP = 'DELETE' OR NEW.role <> 'Admin' OR NEW.status <> 'Active' THEN
      SELECT COUNT(*) INTO remaining_admins
      FROM users
      WHERE role = 'Admin' AND status = 'Active' AND id <> OLD.id;
      IF remaining_admins < 1 THEN
        RAISE EXCEPTION 'LAST_ADMIN_PROTECTED: At least one active Admin must remain.' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_last_lead ON users;
DROP TRIGGER IF EXISTS trg_protect_last_admin ON users;
CREATE TRIGGER trg_protect_last_admin
  BEFORE UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION fn_protect_last_admin();

CREATE OR REPLACE FUNCTION fn_task_lifecycle_guard()
RETURNS TRIGGER AS $$
DECLARE
  creator_role TEXT;
  creator_status TEXT;
  evt_status TEXT;
  has_appt BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT role, status INTO creator_role, creator_status FROM users WHERE id = NEW.created_by;
    IF creator_status IS DISTINCT FROM 'Active' THEN
      RAISE EXCEPTION 'TASK_CREATOR_INACTIVE: Creator account must be Active.' USING ERRCODE = 'P0001';
    END IF;
    IF creator_role IN ('Admin', 'Adviser') THEN
      RAISE EXCEPTION 'SOD_VIOLATION: Admin and Adviser cannot create operational tasks.' USING ERRCODE = 'P0001';
    END IF;

    IF NEW.event_id IS NOT NULL THEN
      SELECT status INTO evt_status FROM events WHERE id = NEW.event_id;
      IF evt_status IS DISTINCT FROM 'Active' THEN
        RAISE EXCEPTION 'EVENT_TASK_GUARD: Event must be Active.' USING ERRCODE = 'P0001';
      END IF;
      IF creator_role <> 'Lead' THEN
        SELECT EXISTS (
          SELECT 1 FROM event_appointments
          WHERE event_id = NEW.event_id AND user_id = NEW.created_by AND status = 'Accepted' AND role = 'Event Director'
        ) INTO has_appt;
        IF NOT has_appt THEN
          RAISE EXCEPTION 'EVENT_TASK_GUARD: Creator lacks an Accepted Event Director appointment.' USING ERRCODE = 'P0001';
        END IF;
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF NOT (
      (OLD.status = 'Created' AND NEW.status = 'Assigned') OR
      (OLD.status = 'Assigned' AND NEW.status IN ('Created', 'Ongoing')) OR
      (OLD.status = 'Ongoing' AND NEW.status IN ('Assigned', 'Completed')) OR
      (OLD.status = 'Completed' AND NEW.status = 'Archived') OR
      (OLD.status = 'Archived' AND NEW.status = 'Completed')
    ) THEN
      RAISE EXCEPTION 'TASK_STATE_INVALID: Invalid transition from % to %.', OLD.status, NEW.status USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_task_lifecycle_guard ON tasks;
CREATE TRIGGER trg_task_lifecycle_guard
  BEFORE INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION fn_task_lifecycle_guard();
