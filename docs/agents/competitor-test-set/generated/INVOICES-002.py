# plan: INVOICES-002
# case: Line item tax is added to the invoice total

import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")

TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")
TAX_NAME = f"QA VAT {TEST_TIMESTAMP}"
CLIENT_NAME = f"QA Tax Client {TEST_TIMESTAMP}"
ITEM_NAME = "QA Taxed Item"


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

        # -> Open Settings, go to Tax Settings and click the button that creates a new tax rate
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'Add Tax Rate', re.I))","desc":"Open Settings, go to Tax Settings and click the button that creates a new tax rate","input":null}
        await page.goto(BASE_URL, wait_until="domcontentloaded")
        settings_nav = page.get_by_role("link", name=re.compile(r"^Settings$", re.I))
        await settings_nav.wait_for(state="visible", timeout=10_000)
        await settings_nav.click(timeout=10_000)
        tax_settings_nav = page.get_by_role("link", name=re.compile(r"Tax Settings", re.I))
        await tax_settings_nav.wait_for(state="visible", timeout=10_000)
        await tax_settings_nav.click(timeout=10_000)
        add_tax_rate = page.get_by_role("button", name=re.compile(r"Add Tax Rate", re.I))
        await add_tax_rate.wait_for(state="visible", timeout=10_000)
        await add_tax_rate.click(timeout=10_000)

        # -> Enter name "QA VAT <timestamp>" and rate "10", and save
        # @@ts-step {"i":1,"type":"action","action":"fill","selector":"get_by_label(re.compile(r'^Name', re.I))","desc":"Enter name \"QA VAT <timestamp>\" and rate \"10\", and save","input":"QA VAT <timestamp>"}
        tax_name_input = page.get_by_label(re.compile(r"^Name", re.I))
        await tax_name_input.wait_for(state="visible", timeout=10_000)
        await tax_name_input.fill(TAX_NAME, timeout=10_000)
        tax_rate_input = page.get_by_label(re.compile(r"^Rate", re.I))
        await tax_rate_input.wait_for(state="visible", timeout=10_000)
        await tax_rate_input.fill("10", timeout=10_000)
        save_tax_rate = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await save_tax_rate.wait_for(state="visible", timeout=10_000)
        await save_tax_rate.click(timeout=10_000)

        # -> "QA VAT <timestamp>" is listed among the tax rates with rate 10
        # @@ts-step {"i":2,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=re.compile(re.escape(TAX_NAME)))","desc":"\"QA VAT <timestamp>\" is listed among the tax rates with rate 10","input":null}
        tax_rate_row = page.get_by_role("row", name=re.compile(re.escape(TAX_NAME)))
        await expect(tax_rate_row).to_be_visible(timeout=15_000)
        await expect(tax_rate_row).to_contain_text(
            re.compile(r"10(\.0+)?\s*%?"), timeout=15_000
        )

        # -> Open the Clients page and create a new client named "QA Tax Client <timestamp>", and save it
        # @@ts-step {"i":3,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'New Client', re.I))","desc":"Open the Clients page and create a new client named \"QA Tax Client <timestamp>\", and save it","input":"QA Tax Client <timestamp>"}
        clients_nav = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await clients_nav.wait_for(state="visible", timeout=10_000)
        await clients_nav.click(timeout=10_000)
        new_client = page.get_by_role("button", name=re.compile(r"New Client", re.I))
        await new_client.wait_for(state="visible", timeout=10_000)
        await new_client.click(timeout=10_000)
        client_name_input = page.get_by_label(re.compile(r"^Name", re.I))
        await client_name_input.wait_for(state="visible", timeout=10_000)
        await client_name_input.fill(CLIENT_NAME, timeout=10_000)
        save_client = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await save_client.wait_for(state="visible", timeout=10_000)
        await save_client.click(timeout=10_000)

        # -> Open the Invoices page, create a new invoice for "QA Tax Client <timestamp>", click Add Item and enter item "QA Taxed Item", unit cost "100", quantity "1"
        # @@ts-step {"i":4,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'Add Item', re.I))","desc":"Open the Invoices page, create a new invoice for \"QA Tax Client <timestamp>\", click Add Item and enter item \"QA Taxed Item\", unit cost \"100\", quantity \"1\"","input":"QA Taxed Item / 100 / 1"}
        invoices_nav = page.get_by_role("link", name=re.compile(r"^Invoices$", re.I))
        await invoices_nav.wait_for(state="visible", timeout=10_000)
        await invoices_nav.click(timeout=10_000)
        new_invoice = page.get_by_role("button", name=re.compile(r"New Invoice", re.I))
        await new_invoice.wait_for(state="visible", timeout=10_000)
        await new_invoice.click(timeout=10_000)
        invoice_client_select = page.get_by_role(
            "combobox", name=re.compile(r"Client", re.I)
        )
        await invoice_client_select.wait_for(state="visible", timeout=10_000)
        await invoice_client_select.click(timeout=10_000)
        invoice_client_option = page.get_by_role(
            "option", name=re.compile(re.escape(CLIENT_NAME))
        )
        await invoice_client_option.wait_for(state="visible", timeout=10_000)
        await invoice_client_option.click(timeout=10_000)
        save_new_invoice = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await save_new_invoice.wait_for(state="visible", timeout=10_000)
        await save_new_invoice.click(timeout=10_000)
        add_item = page.get_by_role("button", name=re.compile(r"Add Item", re.I))
        await add_item.wait_for(state="visible", timeout=10_000)
        await add_item.click(timeout=10_000)
        item_name_input = page.get_by_placeholder(re.compile(r"^Item", re.I))
        await item_name_input.wait_for(state="visible", timeout=10_000)
        await item_name_input.fill(ITEM_NAME, timeout=10_000)
        unit_cost_input = page.get_by_placeholder(re.compile(r"Unit Cost", re.I))
        await unit_cost_input.wait_for(state="visible", timeout=10_000)
        await unit_cost_input.fill("100", timeout=10_000)
        quantity_input = page.get_by_placeholder(re.compile(r"Quantity", re.I))
        await quantity_input.wait_for(state="visible", timeout=10_000)
        await quantity_input.fill("1", timeout=10_000)

        # -> In the line item's tax rate field select "QA VAT <timestamp>"
        # @@ts-step {"i":5,"type":"action","action":"select","selector":"get_by_role('combobox', name=re.compile(r'Tax', re.I))","desc":"In the line item's tax rate field select \"QA VAT <timestamp>\"","input":"QA VAT <timestamp>"}
        line_item_tax_select = page.get_by_role(
            "combobox", name=re.compile(r"Tax", re.I)
        )
        await line_item_tax_select.wait_for(state="visible", timeout=10_000)
        await line_item_tax_select.click(timeout=10_000)
        line_item_tax_option = page.get_by_role(
            "option", name=re.compile(re.escape(TAX_NAME))
        )
        await line_item_tax_option.wait_for(state="visible", timeout=10_000)
        await line_item_tax_option.click(timeout=10_000)

        # -> The totals show subtotal $ 100.00, a tax line of $ 10.00 and total $ 110.00
        # @@ts-step {"i":6,"type":"assertion","action":"expect_text","selector":"get_by_role('row', name=re.compile(r'^Total'))","desc":"The totals show subtotal $ 100.00, a tax line of $ 10.00 and total $ 110.00","input":null}
        subtotal_row = page.get_by_role("row", name=re.compile(r"^Subtotal", re.I))
        await expect(subtotal_row).to_contain_text(
            re.compile(r"\$\s?100\.00"), timeout=15_000
        )
        tax_total_row = page.get_by_role("row", name=re.compile(r"^Tax", re.I))
        await expect(tax_total_row).to_contain_text(
            re.compile(r"\$\s?10\.00"), timeout=15_000
        )
        grand_total_row = page.get_by_role("row", name=re.compile(r"^Total", re.I))
        await expect(grand_total_row).to_contain_text(
            re.compile(r"\$\s?110\.00"), timeout=15_000
        )

        # -> Click Save, then reload the page
        # @@ts-step {"i":7,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'^Save$', re.I))","desc":"Click Save, then reload the page","input":null}
        save_invoice = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await save_invoice.wait_for(state="visible", timeout=10_000)
        await save_invoice.click(timeout=10_000)
        await page.reload(wait_until="domcontentloaded")

        # -> The line item still has the tax "QA VAT <timestamp>" and the total is $ 110.00
        # @@ts-step {"i":8,"type":"assertion","action":"expect_text","selector":"get_by_role('row', name=re.compile(re.escape(ITEM_NAME)))","desc":"The line item still has the tax \"QA VAT <timestamp>\" and the total is $ 110.00","input":null}
        persisted_item_row = page.get_by_role(
            "row", name=re.compile(re.escape(ITEM_NAME))
        )
        await expect(persisted_item_row).to_be_visible(timeout=15_000)
        await expect(persisted_item_row).to_contain_text(
            re.compile(re.escape(TAX_NAME)), timeout=15_000
        )
        persisted_total_row = page.get_by_role("row", name=re.compile(r"^Total", re.I))
        await expect(persisted_total_row).to_contain_text(
            re.compile(r"\$\s?110\.00"), timeout=15_000
        )

        # -> Open the Clients page, search for "QA Tax Client <timestamp>", open its actions menu and choose Delete
        # @@ts-step {"i":9,"type":"action","action":"click","selector":"get_by_role('row', name=re.compile(re.escape(CLIENT_NAME))).get_by_role('button', name=re.compile(r'Actions', re.I))","desc":"Open the Clients page, search for \"QA Tax Client <timestamp>\", open its actions menu and choose Delete","input":"QA Tax Client <timestamp>"}
        clients_nav_cleanup = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await clients_nav_cleanup.wait_for(state="visible", timeout=10_000)
        await clients_nav_cleanup.click(timeout=10_000)
        client_search = page.get_by_placeholder(re.compile(r"Search", re.I))
        await client_search.wait_for(state="visible", timeout=10_000)
        await client_search.fill(CLIENT_NAME, timeout=10_000)
        client_row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        await expect(client_row).to_be_visible(timeout=15_000)
        client_actions = client_row.get_by_role(
            "button", name=re.compile(r"Actions", re.I)
        )
        await client_actions.wait_for(state="visible", timeout=10_000)
        await client_actions.click(timeout=10_000)
        client_delete_option = page.get_by_role(
            "button", name=re.compile(r"^Delete$", re.I)
        )
        await client_delete_option.wait_for(state="visible", timeout=10_000)
        await client_delete_option.click(timeout=10_000)
        client_delete_confirm = page.get_by_role("dialog").get_by_role(
            "button", name=re.compile(r"^Delete$", re.I)
        )
        await client_delete_confirm.wait_for(state="visible", timeout=10_000)
        await client_delete_confirm.click(timeout=10_000)

        # -> The client is no longer listed
        # @@ts-step {"i":10,"type":"assertion","action":"expect_count","selector":"get_by_role('row', name=re.compile(re.escape(CLIENT_NAME)))","desc":"The client is no longer listed","input":null}
        await expect(
            page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME)))
        ).to_have_count(0, timeout=15_000)

        # -> Open Settings, Tax Settings, find "QA VAT <timestamp>" and delete it from its actions menu
        # @@ts-step {"i":11,"type":"action","action":"click","selector":"get_by_role('row', name=re.compile(re.escape(TAX_NAME))).get_by_role('button', name=re.compile(r'Actions', re.I))","desc":"Open Settings, Tax Settings, find \"QA VAT <timestamp>\" and delete it from its actions menu","input":"QA VAT <timestamp>"}
        settings_nav_cleanup = page.get_by_role("link", name=re.compile(r"^Settings$", re.I))
        await settings_nav_cleanup.wait_for(state="visible", timeout=10_000)
        await settings_nav_cleanup.click(timeout=10_000)
        tax_settings_nav_cleanup = page.get_by_role(
            "link", name=re.compile(r"Tax Settings", re.I)
        )
        await tax_settings_nav_cleanup.wait_for(state="visible", timeout=10_000)
        await tax_settings_nav_cleanup.click(timeout=10_000)
        tax_rate_row_cleanup = page.get_by_role(
            "row", name=re.compile(re.escape(TAX_NAME))
        )
        await expect(tax_rate_row_cleanup).to_be_visible(timeout=15_000)
        tax_rate_actions = tax_rate_row_cleanup.get_by_role(
            "button", name=re.compile(r"Actions", re.I)
        )
        await tax_rate_actions.wait_for(state="visible", timeout=10_000)
        await tax_rate_actions.click(timeout=10_000)
        tax_rate_delete_option = page.get_by_role(
            "button", name=re.compile(r"^Delete$", re.I)
        )
        await tax_rate_delete_option.wait_for(state="visible", timeout=10_000)
        await tax_rate_delete_option.click(timeout=10_000)
        tax_rate_delete_confirm = page.get_by_role("dialog").get_by_role(
            "button", name=re.compile(r"^Delete$", re.I)
        )
        await tax_rate_delete_confirm.wait_for(state="visible", timeout=10_000)
        await tax_rate_delete_confirm.click(timeout=10_000)

        # -> "QA VAT <timestamp>" is no longer listed among active tax rates
        # @@ts-step {"i":12,"type":"assertion","action":"expect_count","selector":"get_by_role('row', name=re.compile(re.escape(TAX_NAME)))","desc":"\"QA VAT <timestamp>\" is no longer listed among active tax rates","input":null}
        await expect(
            page.get_by_role("row", name=re.compile(re.escape(TAX_NAME)))
        ).to_have_count(0, timeout=15_000)

    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()


asyncio.run(run_test())