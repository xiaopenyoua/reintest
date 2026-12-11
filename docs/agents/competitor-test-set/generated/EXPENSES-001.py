# plan: EXPENSES-001
# case: Log an expense for a client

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

CLIENT_NAME = f"QA Expense Client {TEST_TIMESTAMP}"
EXPENSE_NOTES = f"QA expense {TEST_TIMESTAMP}"
EXPENSE_AMOUNT = "75.25"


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

        # -> Open the Clients page and create a new client named "QA Expense Client <timestamp>", and save it
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('link', name=re.compile(r'^Clients$', re.I))","desc":"Open the Clients page and create a new client named \"QA Expense Client <timestamp>\", and save it","input":null}
        await page.goto(BASE_URL, wait_until="domcontentloaded")
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_label(re.compile(r"^Name$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Open the Expenses page and click the button that creates a new expense
        # @@ts-step {"i":1,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'New Expense', re.I))","desc":"Open the Expenses page and click the button that creates a new expense","input":null}
        elem = page.get_by_role("link", name=re.compile(r"^Expenses$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Expense", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Select the client "QA Expense Client <timestamp>", enter amount "75.25" and public notes "QA expense <timestamp>", and click Save
        # @@ts-step {"i":2,"type":"action","action":"fill","selector":"get_by_role('combobox', name=re.compile(r'Client', re.I))","desc":"Select the client \"QA Expense Client <timestamp>\", enter amount \"75.25\" and public notes \"QA expense <timestamp>\", and click Save","input":"QA Expense Client <timestamp>"}
        elem = page.get_by_role("combobox", name=re.compile(r"Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("option", name=re.compile(re.escape(CLIENT_NAME)))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_label(re.compile(r"^Amount$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(EXPENSE_AMOUNT, timeout=10_000)

        elem = page.get_by_label(re.compile(r"Public Notes", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(EXPENSE_NOTES, timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the expense was created; the client field shows "QA Expense Client <timestamp>" and the amount is 75.25
        # @@ts-step {"i":3,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'Successfully created expense', re.I))","desc":"A success message says the expense was created; the client field shows \"QA Expense Client <timestamp>\" and the amount is 75.25","input":null}
        await expect(
            page.get_by_text(re.compile(r"Successfully created expense", re.I))
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_text(re.compile(re.escape(CLIENT_NAME))).first
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_label(re.compile(r"^Amount$", re.I))
        ).to_have_value(EXPENSE_AMOUNT, timeout=15_000)

        # -> Reload the page
        # @@ts-step {"i":4,"type":"action","action":"navigate","selector":"page.reload","desc":"Reload the page","input":null}
        await page.reload(wait_until="domcontentloaded")

        # -> The client, amount 75.25 and notes are still shown
        # @@ts-step {"i":5,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(re.escape(CLIENT_NAME))).first","desc":"The client, amount 75.25 and notes are still shown","input":null}
        await expect(
            page.get_by_text(re.compile(re.escape(CLIENT_NAME))).first
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_label(re.compile(r"^Amount$", re.I))
        ).to_have_value(EXPENSE_AMOUNT, timeout=15_000)

        await expect(
            page.get_by_label(re.compile(r"Public Notes", re.I))
        ).to_have_value(EXPENSE_NOTES, timeout=15_000)

        # -> Open the Expenses page, clear the filter box and type "QA Expense Client <timestamp>"
        # @@ts-step {"i":6,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Filter|Search', re.I))","desc":"Open the Expenses page, clear the filter box and type \"QA Expense Client <timestamp>\"","input":"QA Expense Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Expenses$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter|Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        # -> One expense for "QA Expense Client <timestamp>" with amount $ 75.25 is listed
        # @@ts-step {"i":7,"type":"assertion","action":"expect_count","selector":"get_by_role('row', name=re.compile(re.escape(CLIENT_NAME)))","desc":"One expense for \"QA Expense Client <timestamp>\" with amount $ 75.25 is listed","input":null}
        row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(row).to_have_count(1, timeout=15_000)
        await expect(row).to_contain_text(re.compile(r"75\.25"), timeout=15_000)

        # -> Open the client "QA Expense Client <timestamp>" and its Expenses tab
        # @@ts-step {"i":8,"type":"action","action":"click","selector":"get_by_role('tab', name=re.compile(r'Expenses', re.I))","desc":"Open the client \"QA Expense Client <timestamp>\" and its Expenses tab","input":null}
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("link", name=re.compile(re.escape(CLIENT_NAME)))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("tab", name=re.compile(r"Expenses", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> The expense of $ 75.25 is listed there
        # @@ts-step {"i":9,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=re.compile(r'75\\.25')).first","desc":"The expense of $ 75.25 is listed there","input":null}
        await expect(
            page.get_by_role("row", name=re.compile(r"75\.25")).first
        ).to_be_visible(timeout=15_000)

        # -> Open the expense's actions menu and choose Delete, then delete the client "QA Expense Client <timestamp>" from the Clients page
        # @@ts-step {"i":10,"type":"action","action":"click","selector":"row.get_by_role('button', name=re.compile(r'Actions', re.I))","desc":"Open the expense's actions menu and choose Delete, then delete the client \"QA Expense Client <timestamp>\" from the Clients page","input":null}
        elem = page.get_by_role("link", name=re.compile(r"^Expenses$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter|Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        elem = row.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"^Delete$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("dialog").get_by_role(
            "button", name=re.compile(r"^Delete$", re.I)
        )
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter|Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        elem = row.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"^Delete$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("dialog").get_by_role(
            "button", name=re.compile(r"^Delete$", re.I)
        )
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Neither the expense nor the client is listed any more
        # @@ts-step {"i":11,"type":"assertion","action":"expect_count","selector":"get_by_role('row', name=re.compile(re.escape(CLIENT_NAME)))","desc":"Neither the expense nor the client is listed any more","input":null}
        await expect(
            page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        ).to_have_count(0, timeout=15_000)

        elem = page.get_by_role("link", name=re.compile(r"^Expenses$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter|Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        await expect(
            page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        ).to_have_count(0, timeout=15_000)

    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()


asyncio.run(run_test())