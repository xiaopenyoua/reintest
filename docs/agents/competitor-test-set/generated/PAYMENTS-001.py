# plan: PAYMENTS-001
# case: Partial payment lowers the invoice and client balance
import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")
TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")
CLIENT_NAME = f"QA Payment Client {TEST_TIMESTAMP}"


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

        # -> Open the Clients page and create a new client named "QA Payment Client <timestamp>", and save it
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('link', name=re.compile(r'^Clients$', re.I))","desc":"Open the Clients page and create a new client named \"QA Payment Client <timestamp>\", and save it","input":null}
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

        # -> Open the Invoices page, create a new invoice for "QA Payment Client <timestamp>" with one line item "QA Item", unit cost "300", quantity "1", and save it
        # @@ts-step {"i":1,"type":"action","action":"click","selector":"get_by_role('link', name=re.compile(r'^Invoices$', re.I))","desc":"Open the Invoices page, create a new invoice for \"QA Payment Client <timestamp>\" with one line item \"QA Item\", unit cost \"300\", quantity \"1\", and save it","input":null}
        elem = page.get_by_role("link", name=re.compile(r"^Invoices$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Invoice", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("combobox", name=re.compile(r"Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        elem = page.get_by_role("option", name=CLIENT_NAME)
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("combobox", name=re.compile(r"Item", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("QA Item", timeout=10_000)

        elem = page.get_by_label(re.compile(r"Unit Cost", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("300", timeout=10_000)

        elem = page.get_by_label(re.compile(r"Quantity", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("1", timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> The invoice is saved with total $ 300.00
        # @@ts-step {"i":2,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'\\$\\s?300\\.00'))","desc":"The invoice is saved with total $ 300.00","input":null}
        await expect(
            page.get_by_text(re.compile(r"\$\s?300\.00")).first
        ).to_be_visible(timeout=15_000)

        # -> Open the invoice's actions menu and choose Enter Payment
        # @@ts-step {"i":3,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'Actions', re.I))","desc":"Open the invoice's actions menu and choose Enter Payment","input":null}
        elem = page.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"Enter Payment", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> In the payment form, set the amount received for this invoice to "100", choose payment type "Cash", turn off the option that emails the client, and click Save
        # @@ts-step {"i":4,"type":"action","action":"fill","selector":"get_by_label(re.compile(r'Amount', re.I))","desc":"In the payment form, set the amount received for this invoice to \"100\", choose payment type \"Cash\", turn off the option that emails the client, and click Save","input":"100"}
        elem = page.get_by_label(re.compile(r"Amount", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("100", timeout=10_000)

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

        # -> A success message says the payment was created and the payment shows amount $ 100.00 applied to the invoice
        # @@ts-step {"i":5,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'successfully', re.I))","desc":"A success message says the payment was created and the payment shows amount $ 100.00 applied to the invoice","input":null}
        await expect(
            page.get_by_text(re.compile(r"successfully", re.I)).first
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_text(re.compile(r"\$\s?100\.00")).first
        ).to_be_visible(timeout=15_000)

        # -> Open the Invoices page, clear the filter box and type "QA Payment Client <timestamp>"
        # @@ts-step {"i":6,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Filter', re.I))","desc":"Open the Invoices page, clear the filter box and type \"QA Payment Client <timestamp>\"","input":"QA Payment Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Invoices$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        # -> The invoice shows a partially paid status, amount $ 300.00 and balance $ 200.00
        # @@ts-step {"i":7,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=re.compile(re.escape(CLIENT_NAME)))","desc":"The invoice shows a partially paid status, amount $ 300.00 and balance $ 200.00","input":null}
        row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(row).to_be_visible(timeout=15_000)
        await expect(row.get_by_text(re.compile(r"Partial", re.I))).to_be_visible(timeout=15_000)
        await expect(row.get_by_text(re.compile(r"\$\s?300\.00"))).to_be_visible(timeout=15_000)
        await expect(row.get_by_text(re.compile(r"\$\s?200\.00"))).to_be_visible(timeout=15_000)

        # -> Open the Clients page and search for "QA Payment Client <timestamp>"
        # @@ts-step {"i":8,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Filter', re.I))","desc":"Open the Clients page and search for \"QA Payment Client <timestamp>\"","input":"QA Payment Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        # -> The client row shows balance $ 200.00 and paid to date $ 100.00
        # @@ts-step {"i":9,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=re.compile(re.escape(CLIENT_NAME)))","desc":"The client row shows balance $ 200.00 and paid to date $ 100.00","input":null}
        row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(row).to_be_visible(timeout=15_000)
        await expect(row.get_by_text(re.compile(r"\$\s?200\.00"))).to_be_visible(timeout=15_000)
        await expect(row.get_by_text(re.compile(r"\$\s?100\.00"))).to_be_visible(timeout=15_000)

        # -> Open the Payments page, clear the filter box and type "QA Payment Client <timestamp>"
        # @@ts-step {"i":10,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Filter', re.I))","desc":"Open the Payments page, clear the filter box and type \"QA Payment Client <timestamp>\"","input":"QA Payment Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Payments$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        # -> One payment of $ 100.00 of type Cash for this client is listed
        # @@ts-step {"i":11,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=re.compile(re.escape(CLIENT_NAME)))","desc":"One payment of $ 100.00 of type Cash for this client is listed","input":null}
        row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(row).to_have_count(1, timeout=15_000)
        await expect(row.get_by_text(re.compile(r"\$\s?100\.00"))).to_be_visible(timeout=15_000)
        await expect(row.get_by_text(re.compile(r"Cash", re.I))).to_be_visible(timeout=15_000)

        # -> Open the Clients page, search for "QA Payment Client <timestamp>", open its actions menu and choose Delete
        # @@ts-step {"i":12,"type":"action","action":"click","selector":"get_by_role('menuitem', name=re.compile(r'Delete', re.I))","desc":"Open the Clients page, search for \"QA Payment Client <timestamp>\", open its actions menu and choose Delete","input":null}
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(row).to_be_visible(timeout=15_000)

        elem = row.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"Delete", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        dialog = page.get_by_role("dialog")
        elem = dialog.get_by_role("button", name=re.compile(r"Delete", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> The client is no longer listed
        # @@ts-step {"i":13,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=re.compile(re.escape(CLIENT_NAME)))","desc":"The client is no longer listed","input":null}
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