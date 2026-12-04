# DSC OMS Core-Lite (Node.js + PostgreSQL 18)

Lean, verifiable **CS 213 Database Management System** Operations Management System for the Developer Student Community (DSC), featuring an **11-table PostgreSQL 18 schema**, **Strict 5-Role Separation of Duties** (`Admin`, `Adviser`, `Lead`, `Executive`, `Member`), temporary consent-based **Event Director** task creation, ACID multi-table rollbacks, full CRUD (`Archive/Deactivate` + safe permanent `Delete`), and a reconciled Star Schema **Operations Data Mart**.

---

## Prerequisites & Environment (`.env.example`)

- **Node.js 20+** (`npm install` installs `express` and `pg`)
- **PostgreSQL 18** (local instance initialized automatically in `.pgdata/` on port `5433` via `scripts/pg-local.ps1`)
- **Zero Hardcoded Credentials:** `scripts/pg-local.ps1` generates a gitignored `.env` matching [`.env.example`](.env.example) (`PORT`, `PG_ADMIN_PASSWORD`, `PG_APP_PASSWORD`, `DATABASE_URL` using least-privilege `dsc_app`, and `PG_ADMIN_URL` for schema/test setup).

---

## Quick Start

```powershell
npm install
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Start-OMS.ps1
```

Open **http://127.0.0.1:3000** and sign in with any synthetic classroom account:

| Role | Email | Password | Strict Separation of Duties Scope |
| --- | --- | --- | --- |
| **Admin** | `admin@dsc.test` | `AdminPass#2026` | Departments, User Accounts, Reports, Data Mart Refresh, Audit Log (**`403` on Event/Task mutations**) |
| **Adviser** | `adviser@dsc.test` | `AdviserPass#2026` | **Read-only oversight** across all pages, Reports & Audit Log (**`403` on every write**) |
| **Lead** | `lead@dsc.test` | `LeadPass#2026` | Events, Appointments, Tasks CRUD + Safe Task Delete + Read-Only Operational Reports (**`403` on Admin/Audit Log/Data Mart Refresh**) |
| **Executive** | `exec@dsc.test` | `ExecPass#2026` | Own-department Tasks (`Creatives`) (**`403` on Admin/Reports/Audit**) |
| **Member** | `member@dsc.test` | `MemberPass#2026` | Assigned progress + Accepted **Event Director** on *Demo Git & SQL Workshop* (**`403` on Admin/Reports**) |

### Data Mart & Automated Verification

- **Data Mart Refresh:** Sign in as **Admin**, open **Reports → Data Mart**, and click **Refresh Data Mart** (or `POST /api/reports/datamart/refresh`) to atomically rebuild `dm_dim_month`, `dm_dim_department`, `dm_fact_department_monthly_tasks`, and `dm_etl_runs`.
- **Run Automated Suites:**

```powershell
npm test
python test/browser_e2e.py
```

---

## CS 213 Documentation & Compiled Exports (`docs/`)

- [DSC-OMS-CoreLite-Complete-Documentation.pdf](docs/exports/DSC-OMS-CoreLite-Complete-Documentation.pdf) · [DOCX](docs/exports/DSC-OMS-CoreLite-Complete-Documentation.docx) · [TEX](docs/exports/DSC-OMS-CoreLite-Complete-Documentation.tex) — Full CS 213 project paper with USeP CIC cover page, `booktabs` tables, 3 Crow's Foot ERDs, Data Dictionary, and 10 live execution screenshots
- [DSC-OMS-CoreLite-Test-Plan-and-Report.pdf](docs/exports/DSC-OMS-CoreLite-Test-Plan-and-Report.pdf) — Standalone Test Plan & Executed Report (`18/18 PASS`)
- [01_PROJECT_DOCUMENTATION.md](docs/01_PROJECT_DOCUMENTATION.md) — Problem, Scope, Requirements (`FR`/`SEC`/`TRX`/`RPT`/`ADV`), Strict 5-Role Matrix, Architecture & Walkthrough
- [02_THREE_LEVEL_ERDS_AND_NORMALIZATION.md](docs/02_THREE_LEVEL_ERDS_AND_NORMALIZATION.md) — Three separate Crow's Foot ERDs (Conceptual, Logical + 3NF, Physical PostgreSQL 18)
- [03_DATA_DICTIONARY.md](docs/03_DATA_DICTIONARY.md) — Complete 11-table PostgreSQL Data Dictionary, Indexes & Triggers
- [04_TEST_PLAN_AND_EXECUTED_REPORT.md](docs/04_TEST_PLAN_AND_EXECUTED_REPORT.md) — Executed CS 213 Test Report (`18/18 PASS`) backed by [cs213_results.json](docs/evidence/cs213_results.json) & [browser_e2e_results.json](docs/evidence/browser_e2e_results.json)
