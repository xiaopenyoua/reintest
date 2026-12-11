# plan: CLIENTS-001
# case: Archive and restore a client
import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")
TEST_USERNAME = os.getenv("TEST_USERNAME")
TEST_PASSWORD = os.getenv("TEST_PASSWORD")
TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")
CLIENT_NAME = f"QA Archive Client {TEST_TIMESTAMP}"


async def run_test() -> None:
    pw = None
    browser = None
    context = None
    try:
        pw = await async_api.async_playwright().start()
        browser = await pw.chromium.launch(
            headless=True,
            args=[
                "--window-size=1920,1080",
                "--disable-dev-shm-usage",
                "--ipc=host",
                "--single-process",
            ],
        )
        context = await browser.new_context(
            viewport={"width": 1920, "height": 1080},
            screen={"width": 1920, "height": 1080},
            device_scale_factor=1.0,
            is_mobile=False,
            has_touch=False,
        )
        context.set_default_timeout(15_000)
        page = await context.new_page()

        # -> Open the Clients page and create a new client named "QA Archive Client <timestamp>", and save it
        # @@ts-step {"i":0,"type":"action","action":"navigate","selector":"page.goto(BASE_URL)","desc":"Open the Clients page and create a new client named \"QA Archive Client <timestamp>\", and save it","input":null}
        await page.goto(BASE_URL, wait_until="domcontentloaded")

        elem = page.get_by_role("link", name=re.compile(r"Clients", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_label(re.compile(r"^Name", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME)

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Open the client's actions menu and choose Archive
        # @@ts-step {"i":1,"type":"action","action":"click","selector":"row.get_by_role('button', name=re.compile('Actions', re.I))","desc":"Open the client's actions menu and choose Archive","input":null}
        row = page.get_by_role("row").filter(has_text=CLIENT_NAME)
        await expect(row).to_be_visible(timeout=15_000)

        elem = row.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"Archive", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the client was archived and the client shows an archived status
        # @@ts-step {"i":2,"type":"assertion","action":"expect_visible","selector":"get_by_role('alert').filter(has_text=re.compile('archived', re.I))","desc":"A success message says the client was archived and the client shows an archived status","input":null}
        await expect(
            page.get_by_role("alert").filter(has_text=re.compile(r"archived", re.I))
        ).to_be_visible(timeout=15_000)

        # -> Open the Clients page with the lifecycle filter on Active, clear the filter box and type "QA Archive Client <timestamp>"
        # @@ts-step {"i":3,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile('Search', re.I))","desc":"Open the Clients page with the lifecycle filter on Active, clear the filter box and type \"QA Archive Client <timestamp>\"","input":"CLIENT_NAME"}
        elem = page.get_by_role("link", name=re.compile(r"Clients", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_label(re.compile(r"Status", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.select_option(label="Active")

        elem = page.get_by_placeholder(re.compile(r"Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        # -> No records are listed
        # @@ts-step {"i":4,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile('No (records|results|clients)', re.I))","desc":"No records are listed","input":null}
        await expect(
            page.get_by_text(re.compile(r"No (records|results|clients)", re.I))
        ).to_be_visible(timeout=15_000)

        # -> Change the lifecycle filter to show Archived clients
        # @@ts-step {"i":5,"type":"action","action":"select","selector":"get_by_label(re.compile('Status', re.I))","desc":"Change the lifecycle filter to show Archived clients","input":"Archived"}
        elem = page.get_by_label(re.compile(r"Status", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.select_option(label="Archived")

        # -> "QA Archive Client <timestamp>" is listed
        # @@ts-step {"i":6,"type":"assertion","action":"expect_visible","selector":"get_by_role('row').filter(has_text=CLIENT_NAME)","desc":"\"QA Archive Client <timestamp>\" is listed","input":null}
        await expect(
            page.get_by_role("row").filter(has_text=CLIENT_NAME)
        ).to_be_visible(timeout=15_000)

        # -> Open that row's actions menu and choose Restore
        # @@ts-step {"i":7,"type":"action","action":"click","selector":"row.get_by_role('button', name=re.compile('Actions', re.I))","desc":"Open that row's actions menu and choose Restore","input":null}
        row = page.get_by_role("row").filter(has_text=CLIENT_NAME)
        await expect(row).to_be_visible(timeout=15_000)

        elem = row.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"Restore", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the client was restored
        # @@ts-step {"i":8,"type":"assertion","action":"expect_visible","selector":"get_by_role('alert').filter(has_text=re.compile('restored', re.I))","desc":"A success message says the client was restored","input":null}
        await expect(
            page.get_by_role("alert").filter(has_text=re.compile(r"restored", re.I))
        ).to_be_visible(timeout=15_000)

        # -> Set the lifecycle filter back to Active only and search for "QA Archive Client <timestamp>"
        # @@ts-step {"i":9,"type":"action","action":"select","selector":"get_by_label(re.compile('Status', re.I))","desc":"Set the lifecycle filter back to Active only and search for \"QA Archive Client <timestamp>\"","input":"Active"}
        elem = page.get_by_label(re.compile(r"Status", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.select_option(label="Active")

        elem = page.get_by_placeholder(re.compile(r"Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        # -> "QA Archive Client <timestamp>" is listed as an active client
        # @@ts-step {"i":10,"type":"assertion","action":"expect_visible","selector":"get_by_role('row').filter(has_text=CLIENT_NAME)","desc":"\"QA Archive Client <timestamp>\" is listed as an active client","input":null}
        await expect(
            page.get_by_role("row").filter(has_text=CLIENT_NAME)
        ).to_be_visible(timeout=15_000)

        # -> Open that row's actions menu and choose Delete
        # @@ts-step {"i":11,"type":"action","action":"click","selector":"row.get_by_role('button', name=re.compile('Actions', re.I))","desc":"Open that row's actions menu and choose Delete","input":null}
        row = page.get_by_role("row").filter(has_text=CLIENT_NAME)
        await expect(row).to_be_visible(timeout=15_000)

        elem = row.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"Delete", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("dialog").get_by_role("button", name=re.compile(r"Delete", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> The client is no longer listed among active clients
        # @@ts-step {"i":12,"type":"assertion","action":"expect_count","selector":"get_by_role('row').filter(has_text=CLIENT_NAME)","desc":"The client is no longer listed among active clients","input":null}
        await expect(
            page.get_by_role("row").filter(has_text=CLIENT_NAME)
        ).to_have_count(0, timeout=15_000)

    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()


asyncio.run(run_test())