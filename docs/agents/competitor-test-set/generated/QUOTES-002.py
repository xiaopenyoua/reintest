# plan: QUOTES-002
# case: Approve a quote and convert it to an invoice

import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")
TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")
CLIENT_NAME = f"QA Quote Client {TEST_TIMESTAMP}"
ITEM_NAME = "QA Quote Item"
AMOUNT = "250.00"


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

        # -> Open the Clients page and create a new client named "QA Quote Client <timestamp>", and save it
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('link', name='Clients', exact=True)","desc":"Open the Clients page and create a new client named \"QA Quote Client <timestamp>\", and save it","input":null}
        await page.goto(BASE_URL, wait_until="domcontentloaded")

        elem = page.get_by_role("link", name="Clients", exact=True)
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

        # -> Open the Quotes page, click the button that creates a new quote, select "QA Quote Client <timestamp>", click Add Item and enter item "QA Quote Item", unit cost "250", quantity "1", and click Save
        # @@ts-step {"i":1,"type":"action","action":"click","selector":"get_by_role('link', name='Quotes', exact=True)","desc":"Open the Quotes page, click the button that creates a new quote, select \"QA Quote Client <timestamp>\", click Add Item and enter item \"QA Quote Item\", unit cost \"250\", quantity \"1\", and click Save","input":null}
        elem = page.get_by_role("link", name="Quotes", exact=True)
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Quote", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("combobox", name=re.compile(r"Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)
        await elem.fill(CLIENT_NAME)

        elem = page.get_by_role("option", name=re.compile(re.escape(CLIENT_NAME)))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"Add Item", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # first line-item row of the quote
        elem = page.get_by_role("textbox", name=re.compile(r"^Item$", re.I)).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(ITEM_NAME)

        elem = page.get_by_role("textbox", name=re.compile(r"Unit ?Cost", re.I)).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("250")

        elem = page.get_by_role("textbox", name=re.compile(r"^Quantity$", re.I)).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("1")

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the quote was created; it shows a Draft status and total $ 250.00
        # @@ts-step {"i":2,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'(created|saved) successfully|success', re.I))","desc":"A success message says the quote was created; it shows a Draft status and total $ 250.00","input":null}
        await expect(
            page.get_by_text(re.compile(r"(created|saved) successfully|success", re.I)).first
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_text(re.compile(r"^Draft$", re.I)).first
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_text(re.compile(r"\$\s?250\.00")).first
        ).to_be_visible(timeout=15_000)

        # -> Open the quote's actions menu and choose Approve
        # @@ts-step {"i":3,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'Actions', re.I))","desc":"Open the quote's actions menu and choose Approve","input":null}
        elem = page.get_by_role("button", name=re.compile(r"Actions", re.I)).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"Approve", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> The quote shows an Approved status
        # @@ts-step {"i":4,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'^Approved$', re.I))","desc":"The quote shows an Approved status","input":null}
        await expect(
            page.get_by_text(re.compile(r"^Approved$", re.I)).first
        ).to_be_visible(timeout=15_000)

        # -> Open the quote's actions menu and choose Convert To, then Invoice
        # @@ts-step {"i":5,"type":"action","action":"click","selector":"get_by_role('menuitem', name=re.compile(r'Convert To', re.I))","desc":"Open the quote's actions menu and choose Convert To, then Invoice","input":null}
        elem = page.get_by_role("button", name=re.compile(r"Actions", re.I)).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"Convert To", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"^Invoice$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the quote was converted and the quote shows a Converted status
        # @@ts-step {"i":6,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'^Converted$', re.I))","desc":"A success message says the quote was converted and the quote shows a Converted status","input":null}
        await expect(
            page.get_by_text(re.compile(r"converted|success", re.I)).first
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_text(re.compile(r"^Converted$", re.I)).first
        ).to_be_visible(timeout=15_000)

        # -> Open the Invoices page, clear the filter box and type "QA Quote Client <timestamp>"
        # @@ts-step {"i":7,"type":"action","action":"fill","selector":"get_by_role('textbox', name=re.compile(r'Filter', re.I))","desc":"Open the Invoices page, clear the filter box and type \"QA Quote Client <timestamp>\"","input":"QA Quote Client <timestamp>"}
        elem = page.get_by_role("link", name="Invoices", exact=True)
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("textbox", name=re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        # -> One invoice for "QA Quote Client <timestamp>" is listed with amount $ 250.00
        # @@ts-step {"i":8,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=re.compile(CLIENT_NAME))","desc":"One invoice for \"QA Quote Client <timestamp>\" is listed with amount $ 250.00","input":null}
        invoice_row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(invoice_row).to_have_count(1, timeout=15_000)
        await expect(
            invoice_row.get_by_text(re.compile(r"\$\s?250\.00"))
        ).to_be_visible(timeout=15_000)

        # -> Open that invoice
        # @@ts-step {"i":9,"type":"action","action":"click","selector":"get_by_role('row', name=CLIENT_NAME).get_by_role('link', name=CLIENT_NAME)","desc":"Open that invoice","input":null}
        elem = invoice_row.get_by_role("link", name=re.compile(re.escape(CLIENT_NAME)))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> It has the line item "QA Quote Item" with unit cost 250 and quantity 1
        # @@ts-step {"i":10,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=re.compile('QA Quote Item'))","desc":"It has the line item \"QA Quote Item\" with unit cost 250 and quantity 1","input":null}
        item_row = page.get_by_role("row", name=re.compile(re.escape(ITEM_NAME)))
        await expect(item_row).to_be_visible(timeout=15_000)
        await expect(
            item_row.get_by_text(re.compile(r"\b250(\.00)?\b"))
        ).to_be_visible(timeout=15_000)
        await expect(
            item_row.get_by_text(re.compile(r"^\s*1\s*$"))
        ).to_be_visible(timeout=15_000)

        # -> Open the Clients page, search for "QA Quote Client <timestamp>", open its actions menu and choose Delete
        # @@ts-step {"i":11,"type":"action","action":"click","selector":"get_by_role('row', name=CLIENT_NAME).get_by_role('button', name=re.compile(r'Actions', re.I))","desc":"Open the Clients page, search for \"QA Quote Client <timestamp>\", open its actions menu and choose Delete","input":null}
        elem = page.get_by_role("link", name="Clients", exact=True)
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("textbox", name=re.compile(r"Filter", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("")
        await elem.fill(CLIENT_NAME)

        client_row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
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
        # @@ts-step {"i":12,"type":"assertion","action":"expect_count","selector":"get_by_role('row', name=re.compile(CLIENT_NAME))","desc":"The client is no longer listed","input":null}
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