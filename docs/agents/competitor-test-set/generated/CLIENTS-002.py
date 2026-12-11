# plan: CLIENTS-002
# case: Create a client with contact and address

import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")
TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")
CLIENT_NAME = f"QA Client {TEST_TIMESTAMP}"
CONTACT_EMAIL = f"ana.qa{TEST_TIMESTAMP}@example.com"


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

        # -> Open the Clients page and click the button that creates a new client
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'New Client', re.I))","desc":"Open the Clients page and click the button that creates a new client","input":null}
        await page.goto(BASE_URL, wait_until="domcontentloaded")
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)
        elem = page.get_by_role("button", name=re.compile(r"New Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Enter the company name "QA Client <timestamp>"
        # @@ts-step {"i":1,"type":"action","action":"fill","selector":"get_by_label(re.compile(r'^Name', re.I))","desc":"Enter the company name \"QA Client <timestamp>\"","input":"QA Client <timestamp>"}
        elem = page.get_by_label(re.compile(r"^Name", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        # -> In the contact, enter first name "Ana", last name "Tester" and email "ana.qa<timestamp>@example.com"
        # @@ts-step {"i":2,"type":"action","action":"fill","selector":"get_by_label(re.compile(r'First Name', re.I))","desc":"In the contact, enter first name \"Ana\", last name \"Tester\" and email \"ana.qa<timestamp>@example.com\"","input":"Ana"}
        elem = page.get_by_label(re.compile(r"First Name", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("Ana", timeout=10_000)
        elem = page.get_by_label(re.compile(r"Last Name", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("Tester", timeout=10_000)
        elem = page.get_by_label(re.compile(r"^Email", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CONTACT_EMAIL, timeout=10_000)

        # -> In the billing address, enter street "Main Street 1" and city "Berlin"
        # @@ts-step {"i":3,"type":"action","action":"fill","selector":"get_by_label(re.compile(r'Address 1', re.I))","desc":"In the billing address, enter street \"Main Street 1\" and city \"Berlin\"","input":"Main Street 1"}
        elem = page.get_by_label(re.compile(r"Address 1", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("Main Street 1", timeout=10_000)
        elem = page.get_by_label(re.compile(r"^City", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("Berlin", timeout=10_000)

        # -> Click Save
        # @@ts-step {"i":4,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'^Save$', re.I))","desc":"Click Save","input":null}
        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the client was created and the client's details page shows the name "QA Client <timestamp>"
        # @@ts-step {"i":5,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'Successfully created client', re.I))","desc":"A success message says the client was created and the client's details page shows the name \"QA Client <timestamp>\"","input":null}
        await expect(
            page.get_by_text(re.compile(r"Successfully created client", re.I))
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_role("heading", name=re.compile(re.escape(CLIENT_NAME)))
        ).to_be_visible(timeout=15_000)

        # -> The details page shows the contact Ana Tester with email ana.qa<timestamp>@example.com, the address with Main Street 1 and Berlin, and the standing shows paid to date and outstanding of $ 0.00
        # @@ts-step {"i":6,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'Ana\\s+Tester', re.I))","desc":"The details page shows the contact Ana Tester with email ana.qa<timestamp>@example.com, the address with Main Street 1 and Berlin, and the standing shows paid to date and outstanding of $ 0.00","input":null}
        await expect(
            page.get_by_text(re.compile(r"Ana\s+Tester", re.I))
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text(CONTACT_EMAIL, exact=True)
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text("Main Street 1", exact=True)
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text("Berlin", exact=True)
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text(re.compile(r"Paid to Date", re.I))
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text(re.compile(r"Outstanding", re.I))
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text(re.compile(r"\$\s?0\.00")).first
        ).to_be_visible(timeout=15_000)

        # -> Reload the page
        # @@ts-step {"i":7,"type":"action","action":"navigate","selector":"page.reload(wait_until='domcontentloaded')","desc":"Reload the page","input":null}
        await page.reload(wait_until="domcontentloaded")

        # -> The name, contact, email and address are still shown as entered
        # @@ts-step {"i":8,"type":"assertion","action":"expect_visible","selector":"get_by_role('heading', name=re.compile(re.escape(CLIENT_NAME)))","desc":"The name, contact, email and address are still shown as entered","input":null}
        await expect(
            page.get_by_role("heading", name=re.compile(re.escape(CLIENT_NAME)))
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text(re.compile(r"Ana\s+Tester", re.I))
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text(CONTACT_EMAIL, exact=True)
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text("Main Street 1", exact=True)
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text("Berlin", exact=True)
        ).to_be_visible(timeout=15_000)

        # -> Open the Clients page, clear the filter box and type "QA Client <timestamp>"
        # @@ts-step {"i":9,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Filter', re.I))","desc":"Open the Clients page, clear the filter box and type \"QA Client <timestamp>\"","input":"QA Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)
        elem = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        # -> One row is listed with the name "QA Client <timestamp>" and contact email ana.qa<timestamp>@example.com
        # @@ts-step {"i":10,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=re.compile(re.escape(CLIENT_NAME)))","desc":"One row is listed with the name \"QA Client <timestamp>\" and contact email ana.qa<timestamp>@example.com","input":null}
        row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(row).to_be_visible(timeout=15_000)
        await expect(row).to_have_count(1, timeout=15_000)
        await expect(
            row.get_by_text(re.compile(re.escape(CONTACT_EMAIL)))
        ).to_be_visible(timeout=15_000)

        # -> Open that row's actions menu and choose Delete
        # @@ts-step {"i":11,"type":"action","action":"click","selector":"row.get_by_role('button', name=re.compile(r'Actions', re.I))","desc":"Open that row's actions menu and choose Delete","input":null}
        elem = row.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)
        elem = page.get_by_role("menuitem", name=re.compile(r"Delete", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)
        dialog = page.get_by_role("dialog")
        await expect(dialog).to_be_visible(timeout=15_000)
        elem = dialog.get_by_role("button", name=re.compile(r"^Delete$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the client was deleted and the filtered list shows no records
        # @@ts-step {"i":12,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'Successfully deleted client', re.I))","desc":"A success message says the client was deleted and the filtered list shows no records","input":null}
        await expect(
            page.get_by_text(re.compile(r"Successfully deleted client", re.I))
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text(re.compile(r"No Records", re.I))
        ).to_be_visible(timeout=15_000)

    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()


asyncio.run(run_test())