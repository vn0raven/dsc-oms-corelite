# CS 213 – 10-Minute Live Demo Guide (`dsc-oms-corelite`)

## 1. Launch Before Presenting
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Start-OMS.ps1
```
Open **http://127.0.0.1:3000**.

## 2. Synthetic Accounts (5-Role Strict Separation of Duties)
| Role | Email | Password | What to Prove |
| --- | --- | --- | --- |
| **Admin** | `admin@dsc.test` | `AdminPass#2026` | Dept/User CRUD, Reports, Data Mart, Audit Log (`403` on Events/Tasks writes) |
| **Adviser** | `adviser@dsc.test` | `AdviserPass#2026` | Read-Only Oversight across all pages, Reports & Audit Log (`403` on all writes) |
| **Lead** | `lead@dsc.test` | `LeadPass#2026` | Events, Appointments, Tasks CRUD + Safe Delete (`403` on Reports/Admin) |
| **Executive** | `exec@dsc.test` | `ExecPass#2026` | Creatives dept tasks (`403` on Reports/Admin) |
| **Member** | `member@dsc.test` | `MemberPass#2026` | Accepted `Event Director` on *Demo Git & SQL Workshop* (`403` on Reports/Admin) |

## 3. Step-by-Step Demo Flow
1. **Login Denial & Member Event Director (`2 min`):** Enter a wrong password (`401`), then sign in as `member@dsc.test`. Open **Events → Demo Git & SQL Workshop**, point out the `Accepted` **Event Director** appointment, click **+ New Event Task**, and create an unassigned task (`EVENT_TASK_CREATED`). Open **Tasks** to show the exact same PostgreSQL row, then prove `Reports` is hidden and `fetch('/api/reports/overview')` returns `403`. Sign out.
2. **Lead Operations & Safe Delete (`2 min`):** Sign in as `lead@dsc.test`. Create an unstarted `Created` task, show **Delete Permanently** works on `Created` tasks (`TASK_DELETED`), while assigned/completed tasks only allow **Archive / Restore** (`409 TASK_DELETE_NOT_SAFE`).
3. **Admin Governance, Reports & Data Mart (`3 min`):** Sign in as `admin@dsc.test`. Show `Admin` can manage **Departments** & **Members**, yet has **no Task/Event create/edit buttons** (Strict SoD). Open **Reports** (locked 4-tab viewport):
   - **Detailed & Summary:** Show Grouped Summary exclusions + click **View Detailed Tasks** modal.
   - **Exceptions:** Apply cutoff `2026-11-25` and click summary cards to open modal lists.
   - **Data Mart:** Click **Refresh Data Mart** → verify **`Reconciled (N Tasks)`** badge, toggle **View By** (`Monthly` / `Quarterly`), and open **Sync History**.
   - **Audit Log:** Click any row (`EVENT_TASK_CREATED`, `TASK_DELETED`, `DATAMART_REFRESHED`) to inspect JSON details.
4. **Adviser Read-Only Oversight (`1 min`):** Sign in as `adviser@dsc.test`. Point out the **Read-Only Oversight** pill: Reports & Audit Log load (`200`), while every write button is absent and blocked (`403`).
5. **Q&A Evidence (`2 min`):** Open `docs/evidence/cs213_results.json` to show `TC-05` commit, `TC-06` trigger rollback (`0` orphan rows), `TC-07` concurrent Director race (`[201, 409]`), and `TC-DB-PRIV` (`dsc_app` denied `DROP TABLE`).
