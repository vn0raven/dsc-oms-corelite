# DSC OMS Core-Lite (Node.js + PostgreSQL 18)

Lean, easily defendable **CS 213 Database Management System** Operations Management System for the Developer Student Community (DSC), featuring an **11-table PostgreSQL 18 schema**, **Strict 5-Role Separation of Duties** (`Admin`, `Adviser`, `Lead`, `Executive`, `Member`), temporary consent-based **Event Director** task creation, ACID multi-table rollbacks, full CRUD (`Archive/Deactivate` + safe permanent `Delete`), and a reconciled Star Schema **Operations Data Mart**.

---

## Quick Start (Zero Hardcoded Credentials in Source)

All database credentials are generated locally into a gitignored `.env` file by `scripts/pg-local.ps1` (see `.env.example` for configuration keys). PostgreSQL 18 runs isolated in `.pgdata/` on port `5433` under least-privilege role `dsc_app`.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Start-OMS.ps1
```

Open **http://127.0.0.1:3000** and sign in with any synthetic demo account:

| Role | Email | Password | Strict Separation of Duties Scope |
| --- | --- | --- | --- |
| **Admin** | `admin@dsc.test` | `AdminPass#2026` | Departments, User Accounts, Reports, Data Mart Refresh, Audit Log (**`403` on Event/Task mutations**) |
| **Adviser** | `adviser@dsc.test` | `AdviserPass#2026` | **Read-only oversight** across all pages, Reports & Audit Log (**`403` on every write**) |
| **Lead** | `lead@dsc.test` | `LeadPass#2026` | Events, Appointments, Tasks CRUD + Safe Task Delete (**`403` on Admin/Reports/Audit**) |
| **Executive** | `exec@dsc.test` | `ExecPass#2026` | Own-department Tasks (`Creatives`) (**`403` on Admin/Reports/Audit**) |
| **Member** | `member@dsc.test` | `MemberPass#2026` | Assigned progress + Accepted **Event Director** on *Demo Git & SQL Workshop* (**`403` on Admin/Reports**) |

Run the automated CS 213 PostgreSQL & browser verification suites anytime:

```powershell
node --test test/oms.test.mjs
python test/browser_e2e.py
```

---

## CS 213 Documentation & Compiled Exports (`docs/`)

- [DSC-OMS-CoreLite-Complete-Documentation.pdf](docs/exports/DSC-OMS-CoreLite-Complete-Documentation.pdf) · [DOCX](docs/exports/DSC-OMS-CoreLite-Complete-Documentation.docx) — Combined submission package with rendered Architecture & 3 Crow's Foot ERDs
- [DSC-OMS-CoreLite-Live-Demo-Guide.pdf](docs/exports/DSC-OMS-CoreLite-Live-Demo-Guide.pdf) — Printable 10-minute Live Classroom Walkthrough
- [01_PROJECT_DOCUMENTATION.md](docs/01_PROJECT_DOCUMENTATION.md) — Problem, Scope, Requirements (`FR`/`SEC`/`TRX`/`RPT`/`ADV`), Strict 5-Role Matrix, Architecture & Walkthrough
- [02_THREE_LEVEL_ERDS_AND_NORMALIZATION.md](docs/02_THREE_LEVEL_ERDS_AND_NORMALIZATION.md) — Three separate Crow's Foot ERDs (Conceptual, Logical + 3NF, Physical PostgreSQL 18)
- [03_DATA_DICTIONARY.md](docs/03_DATA_DICTIONARY.md) — Complete 11-table PostgreSQL Data Dictionary, Indexes & Triggers
- [04_TEST_PLAN_AND_EXECUTED_REPORT.md](docs/04_TEST_PLAN_AND_EXECUTED_REPORT.md) — Executed CS 213 Test Report (`17/17 PASS`) backed by [cs213_results.json](docs/evidence/cs213_results.json)
- [05_LIVE_DEMO_GUIDE.md](docs/05_LIVE_DEMO_GUIDE.md) — 10-minute Live Classroom Walkthrough
