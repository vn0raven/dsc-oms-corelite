"""Live Playwright browser E2E verification for DSC OMS Core-Lite (PostgreSQL 18)."""
from __future__ import annotations

import json
import os
import subprocess
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE_PATH = ROOT / "docs" / "evidence" / "browser_e2e_results.json"
PORT = 3015
BASE_URL = f"http://127.0.0.1:{PORT}"


def wait_health(timeout_s: float = 20.0) -> None:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{BASE_URL}/api/health", timeout=2) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.3)
    raise RuntimeError("Server did not become healthy in time.")


def login_ui(page, email: str, password: str) -> None:
    page.fill('#login-form input[name="email"]', email)
    page.fill('#login-form input[name="password"]', password)
    page.click('#login-form button[type="submit"]')
    page.wait_for_selector("#app-view:not([hidden])", timeout=10000)


def logout_ui(page) -> None:
    page.click("#logout-btn")
    page.wait_for_selector("#login-view:not([hidden])", timeout=10000)


def main() -> None:
    subprocess.run(
        ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "scripts" / "pg-local.ps1")],
        cwd=str(ROOT),
        check=True,
    )

    env = os.environ.copy()
    env["PORT"] = str(PORT)
    server = subprocess.Popen(["node", "src/server.js"], cwd=str(ROOT), env=env)
    page_errors: list[str] = []
    checks: list[dict] = []

    try:
        wait_health()
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1366, "height": 820})
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on("dialog", lambda d: d.accept())

            page.goto(BASE_URL, wait_until="networkidle")
            page.wait_for_selector("#login-view:not([hidden])", timeout=10000)

            # 1. Wrong password denied
            page.fill('#login-form input[name="email"]', "admin@dsc.test")
            page.fill('#login-form input[name="password"]', "WrongPass!99")
            page.click('#login-form button[type="submit"]')
            page.wait_for_selector("#login-error:not([hidden])", timeout=5000)
            checks.append({"step": "wrong_password_denied", "error": page.inner_text("#login-error"), "passed": True})

            # 2. Admin: Reports (4 tabs + modals), Audit Log modal, Departments (+ New Dept), SoD (no New Task/Event)
            login_ui(page, "admin@dsc.test", "AdminPass#2026")
            page.click('[data-nav="departments"]')
            page.wait_for_selector("#new-dept-btn", timeout=5000)

            page.click('[data-nav="tasks"]')
            page.wait_for_selector("#tasks-tbody", timeout=5000)
            assert page.locator("#new-task-btn").count() == 0, "Admin must not see + New Task"

            page.click('[data-nav="events"]')
            page.wait_for_selector("[data-event-id]", timeout=5000)
            assert page.locator("#new-event-btn").count() == 0, "Admin must not see + New Event"

            page.click('[data-nav="reports"]')
            page.wait_for_selector('[data-rtab="summary"]', timeout=5000)
            page.click('[data-rtab="summary"]')
            page.click("#open-detailed-modal")
            page.wait_for_selector("#modal-backdrop:not([hidden])", timeout=5000)
            page.click("#modal-close")

            page.click('[data-rtab="exceptions"]')
            page.click("#card-overdue")
            page.wait_for_selector("#modal-backdrop:not([hidden])", timeout=5000)
            page.click("#modal-close")

            page.click('[data-rtab="datamart"]')
            page.wait_for_selector("#refresh-dm-btn", timeout=5000)
            page.click("#refresh-dm-btn")
            page.wait_for_selector('[data-dm-reconciled="true"]', timeout=5000)
            dm_badge = page.inner_text('[data-dm-reconciled="true"]')
            page.click("#sync-history-btn")
            page.wait_for_selector("#modal-backdrop:not([hidden])", timeout=5000)
            page.click("#modal-close")

            page.click('[data-nav="audit"]')
            page.wait_for_selector("[data-aidx]", timeout=5000)
            page.locator("[data-aidx]").first.click()
            page.wait_for_selector("#modal-backdrop:not([hidden])", timeout=5000)
            page.click("#modal-close")
            checks.append({"step": "admin_sod_reports_audit", "badge": dm_badge, "passed": True})
            logout_ui(page)

            # 3. Adviser: Read-only oversight pill, Reports & Audit readable, Refresh hidden, POST blocked 403
            login_ui(page, "adviser@dsc.test", "AdviserPass#2026")
            page.wait_for_selector("#readonly-pill:not([hidden])", timeout=5000)
            page.click('[data-nav="reports"]')
            page.click('[data-rtab="datamart"]')
            page.wait_for_selector('[data-dm-reconciled="true"]', timeout=5000)
            assert page.locator("#refresh-dm-btn").count() == 0, "Adviser must not see Refresh Data Mart"
            adv_post = page.evaluate(
                "async () => (await fetch('/api/tasks', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({title:'Blocked',departmentId:'dept_tech'})})).status"
            )
            assert adv_post == 403, f"Expected 403 for Adviser POST, got {adv_post}"
            checks.append({"step": "adviser_readonly_oversight", "postStatus": adv_post, "passed": True})
            logout_ui(page)

            # 4. Lead: sees Reports (no Refresh) & no Audit Log, creates & deletes Created task, GET /api/reports/audit-log -> 403
            login_ui(page, "lead@dsc.test", "LeadPass#2026")
            assert page.locator('[data-nav="reports"]').count() == 1, "Lead must see Reports nav"
            assert page.locator('[data-nav="audit"]').count() == 0, "Lead must not see Audit Log nav"
            page.click('[data-nav="reports"]')
            page.wait_for_selector('[data-rtab="datamart"]', timeout=5000)
            page.click('[data-rtab="datamart"]')
            page.wait_for_selector('[data-dm-reconciled="true"]', timeout=5000)
            assert page.locator("#refresh-dm-btn").count() == 0, "Lead must not see Refresh Data Mart"
            page.click('[data-nav="tasks"]')
            page.click("#new-task-btn")
            page.fill('#create-task-form input[name="title"]', "E2E Temp Delete Task")
            page.click('#create-task-form button[type="submit"]')
            page.wait_for_selector("text=E2E Temp Delete Task", timeout=5000)
            page.locator('tr[data-task-id]:has-text("E2E Temp Delete Task")').click()
            page.wait_for_selector("#delete-task", timeout=5000)
            page.click("#delete-task")
            page.wait_for_selector("#modal-backdrop[hidden]", state="attached", timeout=5000)
            lead_audit = page.evaluate("async () => (await fetch('/api/reports/audit-log')).status")
            assert lead_audit == 403, f"Expected 403 for Lead audit-log, got {lead_audit}"
            checks.append({"step": "lead_ops_reports_and_safe_delete", "auditStatus": lead_audit, "passed": True})
            logout_ui(page)

            # 5. Member (Accepted Event Director): creates Event task, finds it in Tasks, Reports -> 403
            login_ui(page, "member@dsc.test", "MemberPass#2026")
            page.click('[data-nav="events"]')
            page.locator('[data-event-id]:has-text("Demo Git & SQL Workshop")').click()
            page.wait_for_selector("#new-ev-task", timeout=5000)
            page.click("#new-ev-task")
            page.fill('#evt-task-form input[name="title"]', "E2E Event Director Task")
            page.click('#evt-task-form button[type="submit"]')
            page.wait_for_selector("text=E2E Event Director Task", timeout=5000)
            page.click("#modal-close")
            page.click('[data-nav="tasks"]')
            page.wait_for_selector("text=E2E Event Director Task", timeout=5000)
            mem_rpt = page.evaluate("async () => (await fetch('/api/reports/overview')).status")
            assert mem_rpt == 403, f"Expected 403 for Member reports, got {mem_rpt}"
            checks.append({"step": "member_event_director_and_rbac", "reportsStatus": mem_rpt, "passed": True})

            browser.close()

        assert not page_errors, f"Uncaught browser page errors: {page_errors}"
        payload = {
            "executedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "pageErrors": 0,
            "checks": checks,
        }
        EVIDENCE_PATH.parent.mkdir(parents=True, exist_ok=True)
        EVIDENCE_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        print("Live browser E2E PASSED:", json.dumps(payload, indent=2))
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except Exception:
            server.kill()
        subprocess.run(["node", "scripts/seed.mjs"], cwd=str(ROOT), check=False)
        subprocess.run(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "scripts" / "pg-local.ps1"), "-Stop"],
            cwd=str(ROOT),
            check=False,
        )


if __name__ == "__main__":
    main()
