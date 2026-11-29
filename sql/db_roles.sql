-- Least-privilege application database role (executed as PostgreSQL admin)
-- Password is supplied at runtime via psql -v app_pass='...' (never hardcoded in source).
SET app.pass = :'app_pass';

DO $$
DECLARE
  v_pass TEXT := current_setting('app.pass');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dsc_app') THEN
    EXECUTE format(
      'CREATE ROLE dsc_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE',
      v_pass
    );
  ELSE
    EXECUTE format('ALTER ROLE dsc_app WITH PASSWORD %L', v_pass);
  END IF;
END
$$;

GRANT CONNECT ON DATABASE dsc_oms_corelite TO dsc_app;
GRANT USAGE ON SCHEMA public TO dsc_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dsc_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO dsc_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dsc_app;
