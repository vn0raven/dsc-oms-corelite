"""Start PostgreSQL 18 + DSC OMS Core-Lite locally, exercise all 5 roles in Light Theme,
and capture 10 execution-evidence PNGs under docs/assets/evidence/."""
from __future__ import annotations

import os
import subprocess
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "docs" / "assets" / "evidence"
PORT = 3016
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


def ensure_light_theme(page) -> None:
    page.evaluate("document.documentElement.dataset.theme = 'light'")
    btn = page.locator("#theme-toggle")
    if btn.count() > 0 and btn.is_visible():
        btn.evaluate("el => { el.textContent = 'Dark Theme'; }")


def login_ui(page, email: str, password: str) -> None:
    page.fill('#login-form input[name="email"]', email)
    page.fill('#login-form input[name="password"]', password)
    page.click('#login-form button[type="submit"]')
    page.wait_for_selector("#app-view:not([hidden])", timeout=10000)
    ensure_light_theme(page)


def logout_ui(page) -> None:
    page.click("#logout-btn")
    page.wait_for_selector("#login-view:not([hidden])", timeout=10000)
    ensure_light_theme(page)


def shot(page, name: str) -> None:
    page.wait_for_timeout(250)
    page.screenshot(path=str(OUT_DIR / name))


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "scripts" / "pg-local.ps1")],
        cwd=str(ROOT),
        check=True,
    )

    env = os.environ.copy()
    env["PORT"] = str(PORT)
    server = subprocess.Popen(["node", "src/server.js"], cwd=str(ROOT), env=env)

    try:
        wait_health()
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1280, "height": 780}, device_scale_factor=2)
            page.on("dialog", lambda d: d.accept())

            page.goto(BASE_URL, wait_until="networkidle")
            page.wait_for_selector("#login-view:not([hidden])", timeout=10000)
            ensure_light_theme(page)

            # 1. Wrong password denied (TC-03)
            page.fill('#login-form input[name="email"]', "admin@dsc.test")
            page.fill('#login-form input[name="password"]', "WrongPass!99")
            page.click('#login-form button[type="submit"]')
            page.wait_for_selector("#login-error:not([hidden])", timeout=5000)
            shot(page, "fig_01_login_wrong_pass.png")

            # 2. Lead creates task and opens modal with Delete Permanently (TC-01 / TC-DEL-01)
            login_ui(page, "lead@dsc.test", "LeadPass#2026")
            page.click('[data-nav="tasks"]')
            page.wait_for_selector("#new-task-btn", timeout=5000)
            page.click("#new-task-btn")
            page.fill('#create-task-form input[name="title"]', "CS213 Live Demo Task")
            page.click('#create-task-form button[type="submit"]')
            page.wait_for_selector("text=CS213 Live Demo Task", timeout=5000)
            page.locator('tr[data-task-id]:has-text("CS213 Live Demo Task")').click()
            page.wait_for_selector("#delete-task", timeout=5000)
            shot(page, "fig_02_lead_tasks_crud.png")
            page.click("#delete-task")
            page.wait_for_selector("#modal-backdrop[hidden]", state="attached", timeout=5000)
            logout_ui(page)

            # 3 & 4. Member (Accepted Event Director) creates Event task & views in Tasks (TC-05)
            login_ui(page, "member@dsc.test", "MemberPass#2026")
            page.click('[data-nav="events"]')
            page.locator('[data-event-id]:has-text("Demo Git & SQL Workshop")').click()
            page.wait_for_selector("#new-ev-task", timeout=5000)
            page.click("#new-ev-task")
            page.fill('#evt-task-form input[name="title"]', "Prepare PostgreSQL Lab Sheet")
            page.click('#evt-task-form button[type="submit"]')
            page.wait_for_selector("text=Prepare PostgreSQL Lab Sheet", timeout=5000)
            shot(page, "fig_03_member_event_director.png")
            page.click("#modal-close")
            page.click('[data-nav="tasks"]')
            page.wait_for_selector("text=Prepare PostgreSQL Lab Sheet", timeout=5000)
            shot(page, "fig_04_tasks_cross_view.png")
            logout_ui(page)

            # 5-8. Admin: Departments SoD, Detailed & Summary, Exceptions, Data Mart Refresh (TC-04, TC-08..TC-11)
            login_ui(page, "admin@dsc.test", "AdminPass#2026")
            page.click('[data-nav="departments"]')
            page.wait_for_selector("#new-dept-btn", timeout=5000)
            shot(page, "fig_05_admin_sod_departments.png")

            page.click('[data-nav="reports"]')
            page.wait_for_selector('[data-rtab="summary"]', timeout=5000)
            page.click('[data-rtab="summary"]')
            page.wait_for_selector("#open-detailed-modal", timeout=5000)
            shot(page, "fig_06_reports_detailed_summary.png")

            page.click('[data-rtab="exceptions"]')
            page.wait_for_selector("#card-overdue", timeout=5000)
            shot(page, "fig_07_reports_exceptions.png")

            page.click('[data-rtab="datamart"]')
            page.wait_for_selector("#refresh-dm-btn", timeout=5000)
            page.click("#refresh-dm-btn")
            page.wait_for_selector('[data-dm-reconciled="true"]', timeout=5000)
            shot(page, "fig_08_reports_datamart.png")
            logout_ui(page)

            # 9 & 10. Adviser: Read-Only Data Mart & Audit Log (TC-ADVISER-RO, TC-12)
            login_ui(page, "adviser@dsc.test", "AdviserPass#2026")
            page.wait_for_selector("#readonly-pill:not([hidden])", timeout=5000)
            page.click('[data-nav="reports"]')
            page.click('[data-rtab="datamart"]')
            page.wait_for_selector('[data-dm-reconciled="true"]', timeout=5000)
            shot(page, "fig_09_adviser_readonly.png")

            page.click('[data-nav="audit"]')
            page.wait_for_selector("[data-aidx]", timeout=5000)
            shot(page, "fig_10_audit_log.png")

            browser.close()
        print("Captured 10 execution-evidence screenshots in", OUT_DIR)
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
