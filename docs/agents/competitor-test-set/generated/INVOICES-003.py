# plan: INVOICES-003
# case: Invoice line items and discount add up correctly
import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")
TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")
CLIENT_NAME = f"QA Invoice Client {TEST_TIMESTAMP}"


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

        # -> Open the Clients page and create a new client named "QA Invoice Client <timestamp>", and save it
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('link', name='Clients', exact=True)","desc":"Open the Clients page and create a new client named \"QA Invoice Client <timestamp>\", and save it","input":null}
        await page.goto(BASE_URL, wait_until="domcontentloaded")
        elem = page.get_by_role("link", name="Clients", exact=True).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        new_client = page.get_by_role("button", name=re.compile(r"New Client", re.I)).first
        await new_client.wait_for(state="visible", timeout=10_000)
        await new_client.click(timeout=10_000)

        name_field = page.get_by_label(re.compile(r"^Name$", re.I)).first
        await name_field.wait_for(state="visible", timeout=10_000)
        await name_field.fill(CLIENT_NAME)

        save_client = page.get_by_role("button", name=re.compile(r"^Save$", re.I)).first
        await save_client.wait_for(state="visible", timeout=10_000)
        await save_client.click(timeout=10_000)
        await expect(page).to_have_url(re.compile(r"/clients/(?!create)[A-Za-z0-9]{8,}"), timeout=15_000)

        # -> Open the Invoices page and click the button that creates a new invoice
        # @@ts-step {"i":1,"type":"action","action":"click","selector":"get_by_role('button', name='New Invoice')","desc":"Open the Invoices page and click the button that creates a new invoice","input":null}
        elem = page.get_by_role("link", name="Invoices", exact=True).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        new_invoice = page.get_by_role("button", name=re.compile(r"New Invoice", re.I)).first
        await new_invoice.wait_for(state="visible", timeout=10_000)
        await new_invoice.click(timeout=10_000)

        # -> Select the client "QA Invoice Client <timestamp>" in the client field
        # @@ts-step {"i":2,"type":"action","action":"click","selector":"get_by_role('combobox', name='Client')","desc":"Select the client \"QA Invoice Client <timestamp>\" in the client field","input":"QA Invoice Client <timestamp>"}
        client_combo = page.get_by_role("combobox", name=re.compile(r"Client", re.I)).first
        await client_combo.wait_for(state="visible", timeout=10_000)
        await client_combo.click(timeout=10_000)
        await client_combo.fill(CLIENT_NAME)

        client_option = page.get_by_role("option", name=re.compile(re.escape(CLIENT_NAME), re.I)).first
        await client_option.wait_for(state="visible", timeout=10_000)
        await client_option.click(timeout=10_000)

        # -> Click Add Item and enter item "QA Widget", unit cost "100", quantity "2"
        # @@ts-step {"i":3,"type":"action","action":"click","selector":"get_by_role('button', name='Add Item')","desc":"Click Add Item and enter item \"QA Widget\", unit cost \"100\", quantity \"2\"","input":null}
        add_item = page.get_by_role("button", name=re.compile(r"Add Item", re.I)).first
        await add_item.wait_for(state="visible", timeout=10_000)
        await add_item.click(timeout=10_000)

        item_field_1 = page.get_by_placeholder(re.compile(r"^Item$", re.I)).first
        await item_field_1.wait_for(state="visible", timeout=10_000)
        await item_field_1.fill("QA Widget")
        await item_field_1.press("Tab", timeout=10_000)

        cost_field_1 = page.get_by_placeholder(re.compile(r"Unit Cost", re.I)).first
        await cost_field_1.wait_for(state="visible", timeout=10_000)
        await cost_field_1.fill("100")

        qty_field_1 = page.get_by_placeholder(re.compile(r"Quantity", re.I)).first
        await qty_field_1.wait_for(state="visible", timeout=10_000)
        await qty_field_1.fill("2")

        # -> Click Add Item again and enter item "QA Service", unit cost "50.50", quantity "3"
        # @@ts-step {"i":4,"type":"action","action":"click","selector":"get_by_role('button', name='Add Item')","desc":"Click Add Item again and enter item \"QA Service\", unit cost \"50.50\", quantity \"3\"","input":null}
        add_item_2 = page.get_by_role("button", name=re.compile(r"Add Item", re.I)).first
        await add_item_2.wait_for(state="visible", timeout=10_000)
        await add_item_2.click(timeout=10_000)

        item_field_2 = page.get_by_placeholder(re.compile(r"^Item$", re.I)).nth(1)
        await item_field_2.wait_for(state="visible", timeout=10_000)
        await item_field_2.fill("QA Service")
        await item_field_2.press("Tab", timeout=10_000)

        cost_field_2 = page.get_by_placeholder(re.compile(r"Unit Cost", re.I)).nth(1)
        await cost_field_2.wait_for(state="visible", timeout=10_000)
        await cost_field_2.fill("50.50")

        qty_field_2 = page.get_by_placeholder(re.compile(r"Quantity", re.I)).nth(1)
        await qty_field_2.wait_for(state="visible", timeout=10_000)
        await qty_field_2.fill("3")

        # -> The first line total is $ 200.00 and the second is $ 151.50; the subtotal and total are $ 351.50
        # @@ts-step {"i":5,"type":"assertion","action":"expect_text","selector":"get_by_role('row', name='QA Widget')","desc":"The first line total is $ 200.00 and the second is $ 151.50; the subtotal and total are $ 351.50","input":null}
        widget_row = page.get_by_role("row", name=re.compile(r"QA Widget", re.I)).first
        await expect(widget_row).to_contain_text(re.compile(r"200\.00"), timeout=15_000)

        service_row = page.get_by_role("row", name=re.compile(r"QA Service", re.I)).first
        await expect(service_row).to_contain_text(re.compile(r"151\.50"), timeout=15_000)

        totals = (
            page.locator("div")
            .filter(has_text=re.compile(r"Subtotal", re.I))
            .filter(has_text=re.compile(r"Discount", re.I))
            .last
        )
        await expect(totals).to_contain_text(re.compile(r"351\.50"), timeout=15_000)

        # -> Enter "10" in the Discount field with the discount type left on Amount
        # @@ts-step {"i":6,"type":"action","action":"fill","selector":"get_by_label('Discount').last","desc":"Enter \"10\" in the Discount field with the discount type left on Amount","input":"10"}
        discount_field = page.get_by_label(re.compile(r"Discount", re.I)).last
        await discount_field.wait_for(state="visible", timeout=10_000)
        await discount_field.fill("10")

        # -> The discount shows $ 10.00, the subtotal stays $ 351.50, and the total and balance are $ 341.50
        # @@ts-step {"i":7,"type":"assertion","action":"expect_text","selector":"div filtered by Subtotal+Discount","desc":"The discount shows $ 10.00, the subtotal stays $ 351.50, and the total and balance are $ 341.50","input":null}
        totals = (
            page.locator("div")
            .filter(has_text=re.compile(r"Subtotal", re.I))
            .filter(has_text=re.compile(r"Discount", re.I))
            .last
        )
        await expect(totals).to_contain_text(re.compile(r"10\.00"), timeout=15_000)
        await expect(totals).to_contain_text(re.compile(r"351\.50"), timeout=15_000)
        await expect(totals).to_contain_text(re.compile(r"341\.50"), timeout=15_000)

        # -> Click Save
        # @@ts-step {"i":8,"type":"action","action":"click","selector":"get_by_role('button', name='Save')","desc":"Click Save","input":null}
        save_invoice = page.get_by_role("button", name=re.compile(r"^Save$", re.I)).first
        await save_invoice.wait_for(state="visible", timeout=10_000)
        await save_invoice.click(timeout=10_000)

        # -> A success message says the invoice was created and it shows a Draft status with an invoice number
        # @@ts-step {"i":9,"type":"assertion","action":"expect_visible","selector":"get_by_text('created invoice')","desc":"A success message says the invoice was created and it shows a Draft status with an invoice number","input":null}
        await expect(
            page.get_by_text(re.compile(r"created invoice", re.I)).first
        ).to_be_visible(timeout=15_000)
        await expect(page).to_have_url(re.compile(r"/invoices/[A-Za-z0-9]{8,}"), timeout=15_000)
        await expect(
            page.get_by_text(re.compile(r"^Draft$", re.I)).first
        ).to_be_visible(timeout=15_000)
        await expect(
            page.get_by_text(re.compile(r"^\s*#?\d{1,6}\s*$")).first
        ).to_be_visible(timeout=15_000)

        # -> Reload the page
        # @@ts-step {"i":10,"type":"action","action":"navigate","selector":"page.reload","desc":"Reload the page","input":null}
        await page.reload(wait_until="domcontentloaded")

        # -> Both line items are still there with their quantities and unit costs, and subtotal $ 351.50, discount $ 10.00 and total $ 341.50 are shown
        # @@ts-step {"i":11,"type":"assertion","action":"expect_text","selector":"get_by_role('row', name='QA Widget')","desc":"Both line items are still there with their quantities and unit costs, and subtotal $ 351.50, discount $ 10.00 and total $ 341.50 are shown","input":null}
        widget_row = page.get_by_role("row", name=re.compile(r"QA Widget", re.I)).first
        await expect(widget_row).to_contain_text(re.compile(r"100\.00"), timeout=15_000)
        await expect(widget_row).to_contain_text(re.compile(r"200\.00"), timeout=15_000)
        await expect(widget_row).to_contain_text(re.compile(r"\b2(?:\.0+)?\b"), timeout=15_000)

        service_row = page.get_by_role("row", name=re.compile(r"QA Service", re.I)).first
        await expect(service_row).to_contain_text(re.compile(r"50\.50"), timeout=15_000)
        await expect(service_row).to_contain_text(re.compile(r"151\.50"), timeout=15_000)
        await expect(service_row).to_contain_text(re.compile(r"\b3(?:\.0+)?\b"), timeout=15_000)

        totals = (
            page.locator("div")
            .filter(has_text=re.compile(r"Subtotal", re.I))
            .filter(has_text=re.compile(r"Discount", re.I))
            .last
        )
        await expect(totals).to_contain_text(re.compile(r"351\.50"), timeout=15_000)
        await expect(totals).to_contain_text(re.compile(r"10\.00"), timeout=15_000)
        await expect(totals).to_contain_text(re.compile(r"341\.50"), timeout=15_000)

        # -> Open the Invoices page, clear the filter box and type "QA Invoice Client <timestamp>"
        # @@ts-step {"i":12,"type":"action","action":"fill","selector":"get_by_placeholder('Search')","desc":"Open the Invoices page, clear the filter box and type \"QA Invoice Client <timestamp>\"","input":"QA Invoice Client <timestamp>"}
        elem = page.get_by_role("link", name="Invoices", exact=True).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        invoice_search = page.get_by_placeholder(re.compile(r"Search", re.I)).first
        await invoice_search.wait_for(state="visible", timeout=10_000)
        await invoice_search.fill("")
        await invoice_search.fill(CLIENT_NAME)

        # -> One invoice for "QA Invoice Client <timestamp>" is listed with amount $ 341.50
        # @@ts-step {"i":13,"type":"assertion","action":"expect_text","selector":"get_by_role('row', name='QA Invoice Client <timestamp>')","desc":"One invoice for \"QA Invoice Client <timestamp>\" is listed with amount $ 341.50","input":null}
        invoice_row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME), re.I))
        await expect(invoice_row).to_have_count(1, timeout=15_000)
        await expect(invoice_row.first).to_contain_text(re.compile(r"341\.50"), timeout=15_000)

        # -> Open the Clients page, search for "QA Invoice Client <timestamp>", open its actions menu and choose Delete
        # @@ts-step {"i":14,"type":"action","action":"click","selector":"get_by_role('menuitem', name='Delete')","desc":"Open the Clients page, search for \"QA Invoice Client <timestamp>\", open its actions menu and choose Delete","input":null}
        elem = page.get_by_role("link", name="Clients", exact=True).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        client_search = page.get_by_placeholder(re.compile(r"Search", re.I)).first
        await client_search.wait_for(state="visible", timeout=10_000)
        await client_search.fill(CLIENT_NAME)

        client_row = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME), re.I)).first
        await client_row.wait_for(state="visible", timeout=10_000)

        row_actions = client_row.get_by_role("button", name=re.compile(r"Actions", re.I)).first
        await row_actions.wait_for(state="visible", timeout=10_000)
        await row_actions.click(timeout=10_000)

        delete_item = page.get_by_role("menuitem", name=re.compile(r"Delete", re.I)).first
        await delete_item.wait_for(state="visible", timeout=10_000)
        await delete_item.click(timeout=10_000)

        confirm_delete = page.get_by_role("dialog").get_by_role(
            "button", name=re.compile(r"^Delete$", re.I)
        ).first
        await confirm_delete.wait_for(state="visible", timeout=10_000)
        await confirm_delete.click(timeout=10_000)

        # -> The client is no longer listed, and searching the Invoices page for "QA Invoice Client <timestamp>" shows no records
        # @@ts-step {"i":15,"type":"assertion","action":"expect_visible","selector":"get_by_text('No Records Found')","desc":"The client is no longer listed, and searching the Invoices page for \"QA Invoice Client <timestamp>\" shows no records","input":null}
        await expect(
            page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME), re.I))
        ).to_have_count(0, timeout=15_000)

        elem = page.get_by_role("link", name="Invoices", exact=True).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        invoice_search = page.get_by_placeholder(re.compile(r"Search", re.I)).first
        await invoice_search.wait_for(state="visible", timeout=10_000)
        await invoice_search.fill(CLIENT_NAME)

        await expect(
            page.get_by_text(re.compile(r"No\s+Records?\s+Found", re.I)).first
        ).to_be_visible(timeout=15_000)
    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()


asyncio.run(run_test())