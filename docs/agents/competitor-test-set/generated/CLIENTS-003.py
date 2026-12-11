# plan: CLIENTS-003
# case: Edit a client's name and phone

import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")
TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")

CLIENT_NAME = f"QA Edit Client {TEST_TIMESTAMP}"
EDITED_NAME = f"QA Edited Client {TEST_TIMESTAMP}"
CLIENT_PHONE = "+1 555 0100"
CONTACT_FIRST_NAME = "Ana"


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

        # -> Open the Clients page and create a new client named "QA Edit Client <timestamp>" with contact first name "Ana", and save it
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'^Save$', re.I))","desc":"Open the Clients page and create a new client named \"QA Edit Client <timestamp>\" with contact first name \"Ana\", and save it","input":null}
        await page.goto(BASE_URL, wait_until="domcontentloaded")

        clients_link = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await clients_link.wait_for(state="visible", timeout=10_000)
        await clients_link.click(timeout=10_000)

        new_client_button = page.get_by_role("button", name=re.compile(r"New Client", re.I))
        await new_client_button.wait_for(state="visible", timeout=10_000)
        await new_client_button.click(timeout=10_000)

        name_field = page.get_by_label("Name", exact=True)
        await name_field.wait_for(state="visible", timeout=10_000)
        await name_field.fill(CLIENT_NAME)

        first_name_field = page.get_by_label(re.compile(r"First Name", re.I))
        await first_name_field.wait_for(state="visible", timeout=10_000)
        await first_name_field.fill(CONTACT_FIRST_NAME)

        save_button = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await save_button.wait_for(state="visible", timeout=10_000)
        await save_button.click(timeout=10_000)

        # -> The client's details page shows the name "QA Edit Client <timestamp>"
        # @@ts-step {"i":1,"type":"assertion","action":"expect_visible","selector":"get_by_text(CLIENT_NAME, exact=True).first","desc":"The client's details page shows the name \"QA Edit Client <timestamp>\"","input":null}
        await expect(
            page.get_by_text(CLIENT_NAME, exact=True).first
        ).to_be_visible(timeout=15_000)

        # -> Click Edit, change the company name to "QA Edited Client <timestamp>" and the company phone to "+1 555 0100", then click Save
        # @@ts-step {"i":2,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'^Save$', re.I))","desc":"Click Edit, change the company name to \"QA Edited Client <timestamp>\" and the company phone to \"+1 555 0100\", then click Save","input":null}
        edit_button = page.get_by_role("button", name=re.compile(r"^Edit$", re.I))
        await edit_button.wait_for(state="visible", timeout=10_000)
        await edit_button.click(timeout=10_000)

        edit_name_field = page.get_by_label("Name", exact=True)
        await edit_name_field.wait_for(state="visible", timeout=10_000)
        await edit_name_field.fill(EDITED_NAME)

        phone_field = page.get_by_label(re.compile(r"^Phone$", re.I)).first
        await phone_field.wait_for(state="visible", timeout=10_000)
        await phone_field.fill(CLIENT_PHONE)

        save_button = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await save_button.wait_for(state="visible", timeout=10_000)
        await save_button.click(timeout=10_000)

        # -> A success message says the client was updated and the details page shows the name "QA Edited Client <timestamp>"
        # @@ts-step {"i":3,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'Successfully updated', re.I))","desc":"A success message says the client was updated and the details page shows the name \"QA Edited Client <timestamp>\"","input":null}
        await expect(
            page.get_by_text(re.compile(r"Successfully updated", re.I))
        ).to_be_visible(timeout=15_000)

        await expect(
            page.get_by_text(EDITED_NAME, exact=True).first
        ).to_be_visible(timeout=15_000)

        # -> Reload the page and click Edit
        # @@ts-step {"i":4,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'^Edit$', re.I))","desc":"Reload the page and click Edit","input":null}
        await page.reload(wait_until="domcontentloaded")

        edit_button = page.get_by_role("button", name=re.compile(r"^Edit$", re.I))
        await edit_button.wait_for(state="visible", timeout=10_000)
        await edit_button.click(timeout=10_000)

        # -> The name field holds "QA Edited Client <timestamp>" and the phone field holds "+1 555 0100"
        # @@ts-step {"i":5,"type":"assertion","action":"expect_value","selector":"get_by_label('Name', exact=True)","desc":"The name field holds \"QA Edited Client <timestamp>\" and the phone field holds \"+1 555 0100\"","input":null}
        await expect(
            page.get_by_label("Name", exact=True)
        ).to_have_value(EDITED_NAME, timeout=15_000)

        await expect(
            page.get_by_label(re.compile(r"^Phone$", re.I)).first
        ).to_have_value(CLIENT_PHONE, timeout=15_000)

        # -> Open the Clients page, clear the filter box and type "QA Edited Client <timestamp>"
        # @@ts-step {"i":6,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Filter', re.I))","desc":"Open the Clients page, clear the filter box and type \"QA Edited Client <timestamp>\"","input":"QA Edited Client <timestamp>"}
        clients_link = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await clients_link.wait_for(state="visible", timeout=10_000)
        await clients_link.click(timeout=10_000)

        filter_box = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await filter_box.wait_for(state="visible", timeout=10_000)
        await filter_box.fill("")
        await filter_box.fill(EDITED_NAME)

        # -> One row is listed with the name "QA Edited Client <timestamp>"
        # @@ts-step {"i":7,"type":"assertion","action":"expect_count","selector":"get_by_role('row').filter(has_text=EDITED_NAME)","desc":"One row is listed with the name \"QA Edited Client <timestamp>\"","input":null}
        edited_rows = page.get_by_role("row").filter(has_text=EDITED_NAME)
        await expect(edited_rows).to_have_count(1, timeout=15_000)

        # -> Clear the filter box and type "QA Edit Client <timestamp>"
        # @@ts-step {"i":8,"type":"action","action":"fill","selector":"get_by_placeholder(re.compile(r'Filter', re.I))","desc":"Clear the filter box and type \"QA Edit Client <timestamp>\"","input":"QA Edit Client <timestamp>"}
        filter_box = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await filter_box.wait_for(state="visible", timeout=10_000)
        await filter_box.fill("")
        await filter_box.fill(CLIENT_NAME)

        # -> No row with the old name "QA Edit Client <timestamp>" is listed
        # @@ts-step {"i":9,"type":"assertion","action":"expect_count","selector":"get_by_role('row').filter(has_text=CLIENT_NAME)","desc":"No row with the old name \"QA Edit Client <timestamp>\" is listed","input":null}
        old_rows = page.get_by_role("row").filter(has_text=CLIENT_NAME)
        await expect(old_rows).to_have_count(0, timeout=15_000)

        # -> Search for "QA Edited Client <timestamp>" again, open that row's actions menu and choose Delete
        # @@ts-step {"i":10,"type":"action","action":"click","selector":"get_by_role('row').filter(has_text=EDITED_NAME).get_by_role('button', name=re.compile(r'Actions', re.I))","desc":"Search for \"QA Edited Client <timestamp>\" again, open that row's actions menu and choose Delete","input":null}
        filter_box = page.get_by_placeholder(re.compile(r"Filter", re.I))
        await filter_box.wait_for(state="visible", timeout=10_000)
        await filter_box.fill("")
        await filter_box.fill(EDITED_NAME)

        target_row = page.get_by_role("row").filter(has_text=EDITED_NAME)
        await target_row.wait_for(state="visible", timeout=10_000)

        actions_button = target_row.get_by_role("button", name=re.compile(r"Actions", re.I))
        await actions_button.wait_for(state="visible", timeout=10_000)
        await actions_button.click(timeout=10_000)

        delete_item = page.get_by_role("menuitem", name=re.compile(r"Delete", re.I))
        await delete_item.wait_for(state="visible", timeout=10_000)
        await delete_item.click(timeout=10_000)

        confirm_delete_button = page.get_by_role("dialog").get_by_role(
            "button", name=re.compile(r"^Delete$", re.I)
        )
        await confirm_delete_button.wait_for(state="visible", timeout=10_000)
        await confirm_delete_button.click(timeout=10_000)

        # -> The client is no longer listed
        # @@ts-step {"i":11,"type":"assertion","action":"expect_count","selector":"get_by_role('row').filter(has_text=EDITED_NAME)","desc":"The client is no longer listed","input":null}
        await expect(
            page.get_by_role("row").filter(has_text=EDITED_NAME)
        ).to_have_count(0, timeout=15_000)

    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()


asyncio.run(run_test())