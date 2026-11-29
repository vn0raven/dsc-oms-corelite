# DSC OMS Core-Lite — 20-Slide Hackathon / Info-Session PPTX-Making Handover

> [!NOTE]
> Complete slide-by-slide production handover for building an **expanded 20-slide Hackathon / Info-Session Presentation Deck** (**DSC OMS Core-Lite — Event Task Tracking & Strict Separation of Duties Defense**), synced 1:1 with the `dsc-oms-corelite` repository (`PostgreSQL 18`, `11` tables, Strict 5-Role Separation of Duties, 3 audit-hardening fixes), [05_LIVE_DEMO_GUIDE.md](file:///C:/Users/dinga/.gemini/antigravity/scratch/dsc-oms-corelite/docs/05_LIVE_DEMO_GUIDE.md), and the November 29–30, 2026 verified test evidence (`18/18` PostgreSQL + `5/5` Browser E2E).

---

## 1. Visual Design System & Hackathon/Info-Session Rules

| Token | Specification |
| --- | --- |
| **Slide Size** | Widescreen `16:9` (`13.333 in × 7.5 in`) |
| **Canvas Background** | Clean `#FFFFFF` (white), generous margins (`0.65 in` left/right, `0.55 in` top/bottom) |
| **Top Accent Bar** | Thin crimson top rule (`4 px` height, `#A61C1C`) across all slides |
| **Primary Accent** | USeP / DSC Crimson `#A61C1C` (headings/highlights) & `#D71920` (active pills/buttons) |
| **Dark Ink & Table Headers** | Charcoal `#18181B` (table headers, primary titles), `#27272A` (body text) |
| **Muted / Zebra Surfaces** | Soft gray `#F4F4F5` (alternating table rows, callout cards), border `#E4E4E7`, muted text `#52525B` |
| **Typography** | **Segoe UI** (or **Arial**): Slide Title `26–30 pt Bold`, Kicker `10.5 pt Uppercase`, Body `15–16 pt`, Table `12–13 pt`, Footer `10 pt` (`DSC OMS CORE-LITE · CS 213 SA 3xx / 20`) |
| **Logos (Slide 1)** | **USeP Seal** + **CIC Seal** paired cleanly on Slide 1; keep interior slides clutter-free |
| **Bite-Sized Rule** | **1 clear idea per slide.** Max **25–45 words** of prose outside tables. Big KPIs, short bullets (≤ 10 words each), zero raw SQL/JS code dumps. |

---

## 2. Companion Deliverables & Bundled Pack Assets

All files below are bundled inside `DSC-OMS-CoreLite-PPTX-Handover-Pack.zip`:

| Archive Path | Role |
| --- | --- |
| `DSC-OMS-CoreLite-PPTX-Making-Handover.md` | This 20-slide hackathon/info-session build spec |
| `template/DSC-OMS-CS213-Live-Defense-v2.pptx` | Visual theme, seals, typography, and layout reference |
| `docs/DSC-OMS-CoreLite-Complete-Documentation.pdf` | Full technical manual + 3 Crow's Foot ERDs + `18/18` test report |
| `docs/DSC-OMS-CoreLite-Complete-Documentation.docx` | Editable Word version of Complete Documentation |
| `docs/DSC-OMS-CoreLite-Live-Demo-Guide.pdf` | 10-minute live defense script & synthetic credentials |
| `docs/evidence/cs213_results.json` | Raw `18/18` PASS PostgreSQL verification JSON |
| `docs/evidence/browser_e2e_results.json` | Raw `5/5` PASS (`0` page errors) Playwright E2E JSON |
| `screenshots/slide07_event_workspace.png` | Slide 9 screenshot (*Demo Git & SQL Workshop* Event modal) |
| `screenshots/slide08_main_tasks_page.png` | Slide 10 screenshot (main **Tasks** table) |
| `screenshots/slide08_inset_task_audit.png` | Slide 11 screenshot (`EVENT_TASK_CREATED` activity modal) |
| `screenshots/slide11_reports_datamart.png` | Slide 17 screenshot (`Reports → Data Mart`, `Reconciled (8 Tasks)`) |

---

## 3. Slide-by-Slide Production Spec (Slides 1–20)

### Act 1 — The Hook & Organization (Slides 1–4)

#### Slide 1 — Title & Hero Question *(01 / 20)*
- **Logos:** USeP Seal + College of Information and Computing (CIC) Seal.
- **Title:** `DSC OMS Core-Lite`
- **Subtitle:** `Organization Management System — Developer Student Community at USeP Obrero`
- **Hero Question Card:** *"How can a student take on temporary Event authority while keeping their department role, enforcing strict separation of duties, and preserving a traceable PostgreSQL record?"*
- **Footer Metadata:** `CS 213 Database Management Systems · College of Information and Computing · Prof. Ivy Kim D. Machica`

#### Slide 2 — The Problem *(02 / 20)*
- **Headline:** `Why separate sheets break down`
- **Subhead:** `Spreadsheets track lists—not authority, accountability, or state transitions.`
- **Layout:** 3 clean problem cards side by side:
  1. **Authority Ambiguity:** Hard to tell who holds temporary Event power vs. permanent department scope.
  2. **Unchecked Admin Edits:** Nothing stops system admins from altering operational tasks without a boundary.
  3. **Broken Audit Trails:** Task updates, deletions, and approvals scatter across chats and sheets.

#### Slide 3 — How DSC Is Organized *(03 / 20)*
- **Headline:** `How DSC is organized`
- **Layout:** Two clean cards side by side + bottom takeaway bar:
  - **Left Card — Developer Student Community (DSC):**
    - Organization **Lead** (operational head; `Co-Lead` dropped for a clean 5-role hierarchy)
    - 4 core departments: **Finance**, **Operations**, **Creatives**, **Technology**
    - Oversight (`department_id = NULL`): **Admin** (system & reporting) and **Adviser** (read-only)
  - **Right Card — Fifth Organizational Unit:**
    - **DSC – AWS SBG at USeP Obrero** (`5` core team members + `12` learners)
- **Bottom Bar:** *"Temporary Event appointments grant Event-scoped workflow power without changing a student's permanent role."*

#### Slide 4 — Who Will Use DSC OMS *(04 / 20)*
- **Headline:** `Who will use DSC OMS`
- **Subhead:** `Estimated 43-user roster across core departments and AWS SBG.`
- **Layout:** Clean `#18181B`-header table with zebra rows:

| DSC unit / role group | Leads / core team | Members / learners | Total |
| --- | :---: | :---: | :---: |
| **Finance** | 1 | 3 | 4 |
| **Operations** | 1 | 6 | 7 |
| **Creatives** | 1 | 7 | 8 |
| **Technology** | 1 | 4 | 5 |
| **Organization Lead / Executive Officers** | 2 | 0 | 2 |
| **Core DSC Subtotal** | **6** | **20** | **26** |
| **DSC – AWS SBG at USeP Obrero** | 5 | 12 | 17 |
| **Estimated Total Users** | | | **43** |

- **Footnote:** *Assumes no roster overlap. Admin and Adviser sit above departments (`department_id = NULL`).*

---

### Act 2 — Scope & Governance (Slides 5–8)

#### Slide 5 — Focused Core-Lite Scope *(05 / 20)*
- **Headline:** `One end-to-end workflow to defend`
- **Subhead:** `Core-Lite drops separate Projects & Announcements modules to focus 100% on verifiable Event task tracking.`
- **Layout:** 3 large numbered horizontal step cards:
  1. **Accept Appointment:** Student accepts a temporary `Event Director` role on an Active Event.
  2. **Create & Track Task:** Event Director creates an unassigned workshop task visible across views.
  3. **Reconcile Data Mart:** Admin refreshes the Star Schema so monthly totals match OLTP `1:1`.

#### Slide 6 — The 11-Table PostgreSQL 18 Blueprint *(06 / 20)*
- **Headline:** `11 normalized tables in PostgreSQL 18`
- **Subhead:** `Clean separation between 3NF operational transactions (OLTP) and Star Schema analytics (OLAP).`
- **Layout:** Two side-by-side schema cards with pill badges:
  - **Left Card — 7 OLTP Core Tables (3NF):** `departments` · `users` · `auth_sessions` · `events` · `event_appointments` · `tasks` · `activity_log`
  - **Right Card — 4 OLAP Data Mart Tables (Star Schema):** `dm_dim_month` · `dm_dim_department` · `dm_fact_department_monthly_tasks` · `dm_etl_runs`

#### Slide 7 — Strict 5-Role Separation of Duties *(07 / 20)*
- **Headline:** `Strict 5-role Separation of Duties`
- **Subhead:** `Authority is split across three independent tiers—enforced by Express middleware and PostgreSQL triggers.`
- **Layout:** 3 clean vertical tier cards:
  - **Tier 1 — Governance & Oversight (`dept = NULL`):** **Admin** (users, departments, Data Mart refresh; zero operational task/event writes) · **Adviser** (100% read-only across all views, reports & audit log).
  - **Tier 2 — Operational Management:** **Lead** (events, appointments, all tasks, safe delete) · **Executive** (own-department task creation, assignment & progress).
  - **Tier 3 — Execution & Temporary Event Scope:** **Member** (executes assigned tasks; only an `Accepted` `Event Director` can create unassigned Event tasks).

#### Slide 8 — Role Boundary Matrix *(08 / 20)*
- **Headline:** `Permission boundaries enforced at API & DB`
- **Layout:** Crisp 5-row table:

| Role | Workspace scope | Hard boundary (`403` & DB guard) |
| --- | --- | --- |
| **Admin** (`dept = NULL`) | Departments, Users, Reports, Data Mart, Audit Log | Denied all Event, Appointment & Task writes (`fn_task_lifecycle_guard`) |
| **Adviser** (`dept = NULL`) | Read-only oversight across pages, Reports & Audit Log | Denied **all** writes, including Data Mart refresh (`403`) |
| **Lead** | Events, Appointments, Tasks (CRUD, archive, safe delete) | Denied Departments, Users, Reports, Data Mart & Audit Log |
| **Executive** | Own-department Tasks (create, assign, update, archive) | Denied Admin, Events, other departments & permanent delete |
| **Member** | Assigned Tasks; `Accepted Event Director` creates Event tasks | Denied assignment, `Event Staff` task creation, Admin & Reports |

---

### Act 3 — Live Workflow Story (Slides 9–12)

#### Slide 9 — Step 1: Temporary Event Director Authority *(09 / 20)*
- **Headline:** `Step 1: Event Director creates an unassigned task`
- **Subhead:** `Accepted appointment → + New Event Task → Created / Unassigned.`
- **Visual:** `screenshots/slide07_event_workspace.png` (cropped cleanly, dark card border).
- **2-Bullet Callout:**
  - `Demo Member` holds `Accepted` **Event Director** on *Demo Git & SQL Workshop*.
  - Only **Lead** or an `Accepted` **Event Director** can create Event tasks (`Event Staff` is blocked `403` + `EVENT_TASK_GUARD`).

#### Slide 10 — Step 2: One Record, Two Operational Views *(10 / 20)*
- **Headline:** `Step 2: Same task in the main Tasks workspace`
- **Subhead:** `One PostgreSQL tasks row linked by event_id—no duplicate spreadsheets.`
- **Visual:** `screenshots/slide08_main_tasks_page.png`
- **Caption Bar:** *Created by the Event Director as `Unassigned`; subsequent assignee changes require `Lead` or `Executive` permissions.*

#### Slide 11 — Step 3: Traceable Audit Evidence *(11 / 20)*
- **Headline:** `Step 3: Immutable activity_log proof`
- **Subhead:** `Every creation, update, and deletion writes an atomic audit record in the same SQL transaction.`
- **Visual:** `screenshots/slide08_inset_task_audit.png`
- **Key Callout:** `EVENT_TASK_CREATED · Demo Member (Member)` persisted alongside the `tasks` insert.

#### Slide 12 — Assignee Self-Service Boundaries *(12 / 20)*
- **Headline:** `Guarded task lifecycle state machine`
- **Subhead:** `PL/pgSQL trigger + Express route guards prevent illegal status jumps.`
- **Layout:** Clean horizontal 5-step flow diagram (`Created → Assigned → Ongoing → Completed → Archived`) + 2 concise cards below:
  - **Assignee (`Member`) Self-Service:** May only transition their assigned task `Assigned ↔ Ongoing → Completed`.
  - **Blocked Bypass (`403`):** Assignees cannot reset tasks to `Created` or jump to `Archived` via `PATCH /api/tasks/:id`.

---

### Act 4 — PostgreSQL 18 Under the Hood (Slides 13–17)

#### Slide 13 — Three-Tier Local Stack & Least Privilege *(13 / 20)*
- **Headline:** `Three-tier local architecture`
- **Subhead:** `Browser SPA → Node.js / Express 4.21 → PostgreSQL 18 (least-privilege dsc_app).`
- **Layout:** 2 clean architecture cards:
  - **Application Tier:** Cookie sessions, 5-role SoD guards, 4 workspace views, `.env` externalized secrets.
  - **Database Tier (`dsc_app`):** DML-only runtime role (`TC-DB-PRIV`: `DROP TABLE` rejected), `ux_users_email_nocase`, `trg_protect_last_admin`.

#### Slide 14 — Full CRUD & Safe Permanent Delete *(14 / 20)*
- **Headline:** `PostgreSQL 18 CRUD & safe delete`
- **Layout:** Clean 5-row summary table:

| Operation | Behavior in PostgreSQL 18 |
| --- | --- |
| **Create** | `BEGIN / COMMIT` inserts `tasks` + `activity_log` atomically |
| **Read** | Normalized `JOIN` queries across Event, Tasks & Reports |
| **Update** | Role-guarded `UPDATE` + `fn_task_lifecycle_guard` state check |
| **Archive / Deactivate** | Soft status transitions (`Archived` / `Inactive`) preserve history |
| **Delete (Safe)** | `Lead` deletes unused `Created` tasks; `Admin` deletes empty depts; in-use returns `409` |

#### Slide 15 — ACID Commit vs. Controlled Rollback *(15 / 20)*
- **Headline:** `Atomic commit & trigger rollback proof`
- **Subhead:** `Synthetic classroom tests prove zero partial writes when a business rule fails mid-transaction.`
- **Layout:** Clean side-by-side comparison table:

| Table | `TC-05` • `201` Commit (Active Event) | `TC-06` • `409` Rollback (Draft Event) |
| --- | :---: | :---: |
| **`tasks`** | `8 → 9` (`+1` row) | `9 → 9` (`0` partial rows) |
| **`activity_log`** | `14 → 15` (`+1` row) | `15 → 15` (`0` partial rows) |

#### Slide 16 — Concurrency & Audit-Hardening Proof *(16 / 20)*
- **Headline:** `Concurrency & post-audit hardening`
- **Layout:** 2 crisp proof cards:
  - **Left Card — `TC-07` Director Race (`[201, 409]`):** Parallel `Promise.all` proposals hit partial unique index `ux_event_one_open_director`; PostgreSQL guarantees `1` open Director.
  - **Right Card — `TC-AUDIT-01` (3 Hardened Guards):**
    1. Accepted `Event Staff` blocked (`403` + `EVENT_TASK_GUARD`).
    2. Assignee `PATCH` to `Created`/`Archived` blocked (`403`).
    3. `Detailed Report` date filters aligned to `AT TIME ZONE 'UTC'`.

#### Slide 17 — Operational Reporting & Star-Schema Data Mart *(17 / 20)*
- **Headline:** `Operational reporting & Data Mart`
- **Subhead:** `Admin refreshes the Star Schema; Adviser monitors all four tabs in read-only mode.`
- **Visual:** `screenshots/slide11_reports_datamart.png` (`Reconciled (8 Tasks)`, `Sync History (4)`).
- **Caption Bar:** *Tabs: `Overview` · `Detailed & Summary` · `Exceptions` · `Data Mart`. `Lead`, `Executive`, and `Member` receive `403` on Reports.*

---

### Act 5 — Proof, Live Demo & Q&A (Slides 18–20)

#### Slide 18 — Reconciliation & Reporting Proof *(18 / 20)*
- **Headline:** `1:1 OLTP-to-Data-Mart reconciliation`
- **Layout:** Left monthly totals table + right bullet highlights:

| Month | OLTP | Data Mart |
| --- | :---: | :---: |
| **October 2026** | 3 | 3 |
| **November 2026** | 5 | 5 |
| **Total Active Tasks** | **8** | **8** |

- **Highlights (`TC-08`–`TC-11`):**
  - Excludes `1` archived task and `1` draft event cleanly.
  - Flags `4` overdue tasks & `3` unassigned priority tasks (`Nov 25`).
  - Detects department rename drift (`dimensionsSynced: false`) and heals on Admin refresh.

#### Slide 19 — Verification Scorecard & Live Demo Cue *(19 / 20)*
- **Headline:** `Verified & ready for live defense`
- **Layout:** 4 bold KPI cards across the top + bottom demo launch strip:
  - **`18 / 18`** — PostgreSQL API/DB cases PASS (`TC-01`–`TC-12`, `TC-AUDIT-01`, `TC-DB-PRIV`)
  - **`5 / 5`** — Playwright Browser E2E PASS (`0` uncaught page errors)
  - **`4 / 4`** — Architecture + 3-Level Crow's Foot ERDs (`0` syntax errors)
  - **`0`** — Hardcoded DB credentials in source (`.env` externalized)
- **Demo Launch Strip:** *Next: 10-minute live walkthrough via `scripts/Start-OMS.ps1` on `http://127.0.0.1:3000` (PostgreSQL 18 on `:5433`).*

#### Slide 20 — Technical References & Q&A Reserve *(20 / 20)*
- **Headline:** `Technical references for Q&A`
- **Subhead:** `Keep Complete Documentation PDF and raw evidence JSONs open in reserve.`
- **Layout:** Clean 4-row reference table:

| Reference document | Where to find it |
| --- | --- |
| **3 Crow's Foot ERDs & 3NF Proof** | `Complete Documentation PDF` · `docs/02_THREE_LEVEL_ERDS_AND_NORMALIZATION.md` |
| **11-Table Data Dictionary & Triggers** | `Complete Documentation PDF` · `docs/03_DATA_DICTIONARY.md` |
| **18/18 Executed Test Report & Defects** | `Complete Documentation PDF` · `docs/04_TEST_PLAN_AND_EXECUTED_REPORT.md` |
| **Raw Verification JSONs** | `docs/evidence/cs213_results.json` · `docs/evidence/browser_e2e_results.json` |

---

## 4. PPTX Builder Execution Checklist

1. **Extract `DSC-OMS-CoreLite-PPTX-Handover-Pack.zip`** into a working folder.
2. **Use `template/DSC-OMS-CS213-Live-Defense-v2.pptx`** for slide dimensions (`13.333 × 7.5 in`), crimson palette (`#A61C1C` / `#D71920`), charcoal headers (`#18181B`), and USeP + CIC seals on Slide 1.
3. **Generate all 20 bite-sized slides** in 5 acts using the exact copy, tables, and KPIs in Section 3.
4. **Embed the 4 verified screenshots** on their exact target slides:
   - Slide 9 → `screenshots/slide07_event_workspace.png`
   - Slide 10 → `screenshots/slide08_main_tasks_page.png`
   - Slide 11 → `screenshots/slide08_inset_task_audit.png`
   - Slide 17 → `screenshots/slide11_reports_datamart.png`
5. **Render every slide to PNG** (e.g., LibreOffice + `pdftoppm`) and visually inspect for zero text clipping, zero overlapping badges, and crisp contrast before presenting.
