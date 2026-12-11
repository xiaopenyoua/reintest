# plan: PAYMENTS-002
# case: Deleting a payment restores the invoice balance

import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")
TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")
CLIENT_NAME = f"QA Refund Client {TEST_TIMESTAMP}"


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

        # -> Open the Clients page and create a new client named "QA Refund Client <timestamp>", and save it
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('link', name='Clients')","desc":"Open the Clients page and create a new client named \"QA Refund Client <timestamp>\", and save it","input":null}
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

        # -> Open the Invoices page, create a new invoice for "QA Refund Client <timestamp>" with one line item "QA Item", unit cost "200", quantity "1", and save it
        # @@ts-step {"i":1,"type":"action","action":"click","selector":"get_by_role('button', name='New Invoice')","desc":"Open the Invoices page, create a new invoice for \"QA Refund Client <timestamp>\" with one line item \"QA Item\", unit cost \"200\", quantity \"1\", and save it","input":null}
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

        elem = page.get_by_role("option", name=re.compile(re.escape(CLIENT_NAME)))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"^Item$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("QA Item")

        elem = page.get_by_placeholder(re.compile(r"Unit Cost", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("200")

        elem = page.get_by_placeholder(re.compile(r"^Quantity$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("1")

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Open the invoice's actions menu and choose Enter Payment; keep the full amount, choose payment type "Cash", turn off the option that emails the client, and click Save
        # @@ts-step {"i":2,"type":"action","action":"click","selector":"get_by_role('menuitem', name='Enter Payment')","desc":"Open the invoice's actions menu and choose Enter Payment; keep the full amount, choose payment type \"Cash\", turn off the option that emails the client, and click Save","input":null}
        elem = page.get_by_role("link", name=re.compile(r"^Invoices$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        invoice_row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await invoice_row.wait_for(state="visible", timeout=10_000)

        elem = invoice_row.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"Enter Payment", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("combobox", name=re.compile(r"Payment Type", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("option", name=re.compile(r"^Cash$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("checkbox", name=re.compile(r"Email", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.uncheck(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the payment was created
        # @@ts-step {"i":3,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'(created|saved).{0,30}payment', re.I))","desc":"A success message says the payment was created","input":null}
        await expect(
            page.get_by_text(
                re.compile(r"(created|saved).{0,30}payment|payment.{0,30}(created|saved)", re.I)
            )
        ).to_be_visible(timeout=15_000)

        # -> Open the Invoices page, clear the filter box and type "QA Refund Client <timestamp>"
        # @@ts-step {"i":4,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Filter', re.I))","desc":"Open the Invoices page, clear the filter box and type \"QA Refund Client <timestamp>\"","input":"QA Refund Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Invoices$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        # -> The invoice shows status Paid and balance $ 0.00
        # @@ts-step {"i":5,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=CLIENT_NAME).get_by_text(re.compile(r'0.00'))","desc":"The invoice shows status Paid and balance $ 0.00","input":null}
        invoice_row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(invoice_row).to_be_visible(timeout=15_000)
        await expect(
            invoice_row.get_by_text(re.compile(r"^Paid$", re.I))
        ).to_be_visible(timeout=15_000)
        await expect(
            invoice_row.get_by_text(re.compile(r"\$\s*0\.00"))
        ).to_be_visible(timeout=15_000)

        # -> Open the Payments page, clear the filter box and type "QA Refund Client <timestamp>", open the payment's actions menu and choose Delete
        # @@ts-step {"i":6,"type":"action","action":"click","selector":"get_by_role('menuitem', name='Delete')","desc":"Open the Payments page, clear the filter box and type \"QA Refund Client <timestamp>\", open the payment's actions menu and choose Delete","input":"QA Refund Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Payments$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        payment_row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await payment_row.wait_for(state="visible", timeout=10_000)

        elem = payment_row.get_by_role("button", name=re.compile(r"Actions", re.I))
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

        # -> A success message says the payment was deleted and it is no longer listed
        # @@ts-step {"i":7,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'(deleted|removed).{0,30}payment', re.I))","desc":"A success message says the payment was deleted and it is no longer listed","input":null}
        await expect(
            page.get_by_text(
                re.compile(r"(deleted|removed).{0,30}payment|payment.{0,30}(deleted|removed)", re.I)
            )
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        ).to_have_count(0, timeout=15_000)

        # -> Open the Invoices page and search for "QA Refund Client <timestamp>"
        # @@ts-step {"i":8,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Filter', re.I))","desc":"Open the Invoices page and search for \"QA Refund Client <timestamp>\"","input":"QA Refund Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Invoices$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        # -> The invoice is no longer Paid: its balance is $ 200.00
        # @@ts-step {"i":9,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=CLIENT_NAME).get_by_text(re.compile(r'200.00'))","desc":"The invoice is no longer Paid: its balance is $ 200.00","input":null}
        invoice_row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(invoice_row).to_be_visible(timeout=15_000)
        await expect(
            invoice_row.get_by_text(re.compile(r"\$\s*200\.00"))
        ).to_be_visible(timeout=15_000)
        await expect(
            invoice_row.get_by_text(re.compile(r"^Paid$", re.I))
        ).to_have_count(0, timeout=15_000)

        # -> Open the Clients page and search for "QA Refund Client <timestamp>"
        # @@ts-step {"i":10,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Filter', re.I))","desc":"Open the Clients page and search for \"QA Refund Client <timestamp>\"","input":"QA Refund Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        # -> The client row shows balance $ 200.00 and paid to date $ 0.00
        # @@ts-step {"i":11,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=CLIENT_NAME).get_by_text(re.compile(r'200.00'))","desc":"The client row shows balance $ 200.00 and paid to date $ 0.00","input":null}
        client_row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(client_row).to_be_visible(timeout=15_000)
        await expect(
            client_row.get_by_text(re.compile(r"\$\s*200\.00"))
        ).to_be_visible(timeout=15_000)
        await expect(
            client_row.get_by_text(re.compile(r"\$\s*0\.00"))
        ).to_be_visible(timeout=15_000)

        # -> Open that row's actions menu and choose Delete
        # @@ts-step {"i":12,"type":"action","action":"click","selector":"get_by_role('menuitem', name='Delete')","desc":"Open that row's actions menu and choose Delete","input":null}
        elem = client_row.get_by_role("button", name=re.compile(r"Actions", re.I))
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

        # -> The client is no longer listed
        # @@ts-step {"i":13,"type":"assertion","action":"expect_count","selector":"get_by_role('row', name=CLIENT_NAME)","desc":"The client is no longer listed","input":null}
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