# plan: INVOICES-001
# case: Mark an invoice as paid

import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")
TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")
CLIENT_NAME = f"QA Paid Client {TEST_TIMESTAMP}"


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

        # -> Open the Clients page and create a new client named "QA Paid Client <timestamp>", and save it
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('link', name=re.compile(r'^Clients$', re.I))","desc":"Open the Clients page and create a new client named \"QA Paid Client <timestamp>\", and save it","input":null}
        await page.goto(BASE_URL, wait_until="domcontentloaded")
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_label(re.compile(r"^Name$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME)

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Open the Invoices page, create a new invoice for "QA Paid Client <timestamp>" with one line item "QA Item", unit cost "150", quantity "1", and save it
        # @@ts-step {"i":1,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'New Invoice', re.I))","desc":"Open the Invoices page, create a new invoice for \"QA Paid Client <timestamp>\" with one line item \"QA Item\", unit cost \"150\", quantity \"1\", and save it","input":null}
        elem = page.get_by_role("link", name=re.compile(r"^Invoices$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Invoice", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("combobox", name=re.compile(r"Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)
        await elem.fill(CLIENT_NAME)
        await elem.press("Enter")

        elem = page.get_by_role("textbox", name=re.compile(r"^Item$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("QA Item")

        elem = page.get_by_role("textbox", name=re.compile(r"Unit Cost", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("150")

        elem = page.get_by_role("textbox", name=re.compile(r"^Quantity$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("1")

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Open the invoice's actions menu and choose Mark Paid
        # @@ts-step {"i":2,"type":"action","action":"click","selector":"get_by_text(re.compile(r'^Mark Paid$', re.I))","desc":"Open the invoice's actions menu and choose Mark Paid","input":null}
        elem = page.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_text(re.compile(r"^Mark Paid$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the invoice was marked as paid
        # @@ts-step {"i":3,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'marked as paid', re.I))","desc":"A success message says the invoice was marked as paid","input":null}
        await expect(
            page.get_by_text(re.compile(r"marked as paid", re.I))
        ).to_be_visible(timeout=15_000)

        # -> Open the Invoices page, clear the filter box and type "QA Paid Client <timestamp>"
        # @@ts-step {"i":4,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Search', re.I))","desc":"Open the Invoices page, clear the filter box and type \"QA Paid Client <timestamp>\"","input":"QA Paid Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Invoices$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        # -> The invoice shows status Paid, amount $ 150.00 and balance $ 0.00
        # @@ts-step {"i":5,"type":"assertion","action":"expect_visible","selector":"get_by_role('row').filter(has_text=CLIENT_NAME)","desc":"The invoice shows status Paid, amount $ 150.00 and balance $ 0.00","input":null}
        invoice_row = page.get_by_role("row").filter(has_text=CLIENT_NAME)
        await expect(invoice_row).to_have_count(1, timeout=15_000)
        await expect(
            invoice_row.get_by_text(re.compile(r"^Paid$", re.I))
        ).to_be_visible(timeout=15_000)
        await expect(
            invoice_row.get_by_text(re.compile(r"\$\s?150\.00"))
        ).to_be_visible(timeout=15_000)
        await expect(
            invoice_row.get_by_text(re.compile(r"\$\s?0\.00"))
        ).to_be_visible(timeout=15_000)

        # -> Open the Payments page, clear the filter box and type "QA Paid Client <timestamp>"
        # @@ts-step {"i":6,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Search', re.I))","desc":"Open the Payments page, clear the filter box and type \"QA Paid Client <timestamp>\"","input":"QA Paid Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Payments$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        # -> One completed payment of $ 150.00 for this client is listed
        # @@ts-step {"i":7,"type":"assertion","action":"expect_visible","selector":"get_by_role('row').filter(has_text=CLIENT_NAME)","desc":"One completed payment of $ 150.00 for this client is listed","input":null}
        payment_row = page.get_by_role("row").filter(has_text=CLIENT_NAME)
        await expect(payment_row).to_have_count(1, timeout=15_000)
        await expect(
            payment_row.get_by_text(re.compile(r"\$\s?150\.00"))
        ).to_be_visible(timeout=15_000)
        await expect(
            payment_row.get_by_text(re.compile(r"Completed", re.I))
        ).to_be_visible(timeout=15_000)

        # -> Open the Clients page and search for "QA Paid Client <timestamp>"
        # @@ts-step {"i":8,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Search', re.I))","desc":"Open the Clients page and search for \"QA Paid Client <timestamp>\"","input":"QA Paid Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        # -> The client row shows balance $ 0.00 and paid to date $ 150.00
        # @@ts-step {"i":9,"type":"assertion","action":"expect_visible","selector":"get_by_role('row').filter(has_text=CLIENT_NAME)","desc":"The client row shows balance $ 0.00 and paid to date $ 150.00","input":null}
        client_row = page.get_by_role("row").filter(has_text=CLIENT_NAME)
        await expect(client_row).to_have_count(1, timeout=15_000)
        await expect(
            client_row.get_by_text(re.compile(r"\$\s?0\.00"))
        ).to_be_visible(timeout=15_000)
        await expect(
            client_row.get_by_text(re.compile(r"\$\s?150\.00"))
        ).to_be_visible(timeout=15_000)

        # -> Open that row's actions menu and choose Delete
        # @@ts-step {"i":10,"type":"action","action":"click","selector":"client_row.get_by_role('button', name=re.compile(r'Actions', re.I))","desc":"Open that row's actions menu and choose Delete","input":null}
        elem = client_row.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"^Delete$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("dialog").get_by_role(
            "button", name=re.compile(r"Delete", re.I)
        )
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> The client is no longer listed
        # @@ts-step {"i":11,"type":"assertion","action":"expect_visible","selector":"get_by_role('row').filter(has_text=CLIENT_NAME)","desc":"The client is no longer listed","input":null}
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