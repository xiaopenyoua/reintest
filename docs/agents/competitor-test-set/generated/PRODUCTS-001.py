# plan: PRODUCTS-001
# case: A saved product fills an invoice line item

import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")
TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")

PRODUCT_NAME = f"QA Product {TEST_TIMESTAMP}"
PRODUCT_DESCRIPTION = "QA product description"
PRODUCT_PRICE = "19.99"
CLIENT_NAME = f"QA Product Client {TEST_TIMESTAMP}"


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

        # -> Open the Products page and click the button that creates a new product
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('link', name=/^Products$/i) -> get_by_role('button', name=/New Product/i)","desc":"Open the Products page and click the button that creates a new product","input":null}
        await page.goto(BASE_URL, wait_until="domcontentloaded")

        elem = page.get_by_role("link", name=re.compile(r"^Products$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Product", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Enter item "QA Product <timestamp>", description "QA product description", price "19.99", and click Save
        # @@ts-step {"i":1,"type":"action","action":"fill","selector":"get_by_label(/^Item$/i), get_by_label(/Description/i), get_by_label(/^Price$/i), get_by_role('button', name=/^Save$/i)","desc":"Enter item \"QA Product <timestamp>\", description \"QA product description\", price \"19.99\", and click Save","input":"QA Product <timestamp>"}
        elem = page.get_by_label(re.compile(r"^Item$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(PRODUCT_NAME, timeout=10_000)

        elem = page.get_by_label(re.compile(r"Description", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(PRODUCT_DESCRIPTION, timeout=10_000)

        elem = page.get_by_label(re.compile(r"^Price$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(PRODUCT_PRICE, timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the product was created and the saved price is 19.99
        # @@ts-step {"i":2,"type":"assertion","action":"expect_visible","selector":"get_by_text(/Successfully created product/i); get_by_role('row', name=/QA Product/).get_by_text(/19.99/)","desc":"A success message says the product was created and the saved price is 19.99","input":null}
        await expect(
            page.get_by_text(re.compile(r"Successfully created product", re.I))
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_role("row", name=re.compile(re.escape(PRODUCT_NAME))).get_by_text(
                re.compile(r"19\.99")
            )
        ).to_be_visible(timeout=15_000)

        # -> Open the Clients page and create a new client named "QA Product Client <timestamp>", and save it
        # @@ts-step {"i":3,"type":"action","action":"click","selector":"get_by_role('link', name=/^Clients$/i) -> get_by_role('button', name=/New Client/i) -> get_by_label(/^Name$/i) -> get_by_role('button', name=/^Save$/i)","desc":"Open the Clients page and create a new client named \"QA Product Client <timestamp>\", and save it","input":"QA Product Client <timestamp>"}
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

        # -> Open the Invoices page, create a new invoice for "QA Product Client <timestamp>", click Add Item and choose the product "QA Product <timestamp>" in the item field
        # @@ts-step {"i":4,"type":"action","action":"click","selector":"get_by_role('link', name=/^Invoices$/i) -> get_by_role('button', name=/New Invoice/i) -> get_by_role('combobox', name=/Client/i) -> get_by_role('option', name=/QA Product Client/) -> get_by_role('button', name=/Add Item/i) -> get_by_role('textbox', name=/^Item$/i).last -> get_by_role('option', name=/QA Product/)","desc":"Open the Invoices page, create a new invoice for \"QA Product Client <timestamp>\", click Add Item and choose the product \"QA Product <timestamp>\" in the item field","input":"QA Product <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Invoices$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Invoice", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("combobox", name=re.compile(r"Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)

        elem = page.get_by_role("option", name=re.compile(re.escape(CLIENT_NAME)))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"Add Item", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("textbox", name=re.compile(r"^Item$", re.I)).last
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(PRODUCT_NAME, timeout=10_000)

        elem = page.get_by_role("option", name=re.compile(re.escape(PRODUCT_NAME)))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> The line item shows description "QA product description", unit cost 19.99, quantity 1 and line total $ 19.99; the invoice total is $ 19.99
        # @@ts-step {"i":5,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=/QA Product/).get_by_text(/QA product description/i); get_by_role('row', name=/QA Product/).get_by_text(/19.99/); get_by_role('row', name=/QA Product/).get_by_role('textbox', name=/Quantity/i) value 1; get_by_role('row', name=/^Total/).get_by_text(/19.99/)","desc":"The line item shows description \"QA product description\", unit cost 19.99, quantity 1 and line total $ 19.99; the invoice total is $ 19.99","input":null}
        line_row = page.get_by_role("row", name=re.compile(re.escape(PRODUCT_NAME)))

        await expect(
            line_row.get_by_text(re.compile(r"QA product description", re.I))
        ).to_be_visible(timeout=15_000)

        await expect(
            line_row.get_by_text(re.compile(r"19\.99"))
        ).to_be_visible(timeout=15_000)

        await expect(
            line_row.get_by_role("textbox", name=re.compile(r"Quantity", re.I))
        ).to_have_value("1", timeout=15_000)

        await expect(
            page.get_by_role("row", name=re.compile(r"^\s*Total\b", re.I)).get_by_text(
                re.compile(r"19\.99")
            )
        ).to_be_visible(timeout=15_000)

        # -> Change the quantity to "3"
        # @@ts-step {"i":6,"type":"action","action":"fill","selector":"get_by_role('row', name=/QA Product/).get_by_role('textbox', name=/Quantity/i)","desc":"Change the quantity to \"3\"","input":"3"}
        elem = page.get_by_role("row", name=re.compile(re.escape(PRODUCT_NAME))).get_by_role(
            "textbox", name=re.compile(r"Quantity", re.I)
        )
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("3", timeout=10_000)
        await elem.press("Tab", timeout=10_000)

        # -> The line total and invoice total are $ 59.97
        # @@ts-step {"i":7,"type":"assertion","action":"expect_visible","selector":"get_by_role('row', name=/QA Product/).get_by_text(/59.97/); get_by_role('row', name=/^Total/).get_by_text(/59.97/)","desc":"The line total and invoice total are $ 59.97","input":null}
        await expect(
            page.get_by_role("row", name=re.compile(re.escape(PRODUCT_NAME))).get_by_text(
                re.compile(r"59\.97")
            )
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_role("row", name=re.compile(r"^\s*Total\b", re.I)).get_by_text(
                re.compile(r"59\.97")
            )
        ).to_be_visible(timeout=15_000)

        # -> Click Save
        # @@ts-step {"i":8,"type":"action","action":"click","selector":"get_by_role('button', name=/^Save$/i)","desc":"Click Save","input":null}
        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> A success message says the invoice was created and the total is $ 59.97
        # @@ts-step {"i":9,"type":"assertion","action":"expect_visible","selector":"get_by_text(/Successfully created invoice/i); get_by_role('row', name=/^Total/).get_by_text(/59.97/)","desc":"A success message says the invoice was created and the total is $ 59.97","input":null}
        await expect(
            page.get_by_text(re.compile(r"Successfully created invoice", re.I))
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_role("row", name=re.compile(r"^\s*Total\b", re.I)).get_by_text(
                re.compile(r"59\.97")
            )
        ).to_be_visible(timeout=15_000)

        # -> Open the Clients page, search for "QA Product Client <timestamp>", open its actions menu and choose Delete
        # @@ts-step {"i":10,"type":"action","action":"click","selector":"get_by_role('link', name=/^Clients$/i) -> get_by_placeholder(/Search/i) -> get_by_role('row', name=/QA Product Client/).get_by_role('button').last -> get_by_role('menuitem', name=/^Delete$/i) -> get_by_role('dialog').get_by_role('button', name=/Delete/i)","desc":"Open the Clients page, search for \"QA Product Client <timestamp>\", open its actions menu and choose Delete","input":"QA Product Client <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)
        await elem.press("Enter", timeout=10_000)

        elem = page.get_by_role("row", name=re.compile(re.escape(CLIENT_NAME))).get_by_role(
            "button"
        ).last
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"^Delete$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("dialog").get_by_role("button", name=re.compile(r"Delete", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Open the Products page, search for "QA Product <timestamp>", open its actions menu and choose Delete
        # @@ts-step {"i":11,"type":"action","action":"click","selector":"get_by_role('link', name=/^Products$/i) -> get_by_placeholder(/Search/i) -> get_by_role('row', name=/QA Product/).get_by_role('button').last -> get_by_role('menuitem', name=/^Delete$/i) -> get_by_role('dialog').get_by_role('button', name=/Delete/i)","desc":"Open the Products page, search for \"QA Product <timestamp>\", open its actions menu and choose Delete","input":"QA Product <timestamp>"}
        elem = page.get_by_role("link", name=re.compile(r"^Products$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(PRODUCT_NAME, timeout=10_000)
        await elem.press("Enter", timeout=10_000)

        elem = page.get_by_role("row", name=re.compile(re.escape(PRODUCT_NAME))).get_by_role(
            "button"
        ).last
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"^Delete$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("dialog").get_by_role("button", name=re.compile(r"Delete", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Neither the client nor the product is listed any more
        # @@ts-step {"i":12,"type":"assertion","action":"expect_count","selector":"get_by_role('row', name=/QA Product/).to_have_count(0); get_by_role('row', name=/QA Product Client/).to_have_count(0)","desc":"Neither the client nor the product is listed any more","input":null}
        await expect(
            page.get_by_role("row", name=re.compile(re.escape(PRODUCT_NAME)))
        ).to_have_count(0, timeout=15_000)

        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME, timeout=10_000)
        await elem.press("Enter", timeout=10_000)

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