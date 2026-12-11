# plan: QUOTES-001
# case: Quote approval confirmation is spelled correctly

import asyncio
import os
import re
from datetime import datetime

from playwright import async_api
from playwright.async_api import expect

BASE_URL = os.getenv("BASE_URL", "https://react.invoicing.co/demo")
TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")
CLIENT_NAME = f"QA Approve Client {TEST_TIMESTAMP}"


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

        # -> Open the Clients page and create a new client named "QA Approve Client <timestamp>", and save it
        # @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('link', name=re.compile(r'^Clients$', re.I))","desc":"Open the Clients page and create a new client named \"QA Approve Client <timestamp>\", and save it","input":null}
        await page.goto(BASE_URL, wait_until="domcontentloaded")
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_label(re.compile(r"^Name\b", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME)

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Open the Quotes page, create a new quote for "QA Approve Client <timestamp>" with one line item "QA Item", unit cost "50", and save it
        # @@ts-step {"i":1,"type":"action","action":"click","selector":"get_by_role('link', name=re.compile(r'^Quotes$', re.I))","desc":"Open the Quotes page, create a new quote for \"QA Approve Client <timestamp>\" with one line item \"QA Item\", unit cost \"50\", and save it","input":null}
        elem = page.get_by_role("link", name=re.compile(r"^Quotes$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("button", name=re.compile(r"New Quote", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("combobox", name=re.compile(r"Client", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)
        await elem.fill(CLIENT_NAME)
        await elem.press("Enter")

        elem = page.get_by_placeholder(re.compile(r"^Item$", re.I)).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("QA Item")

        elem = page.get_by_placeholder(re.compile(r"Unit ?Cost", re.I)).first
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill("50")

        elem = page.get_by_role("button", name=re.compile(r"^Save$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> Open the quote's actions menu and choose Approve
        # @@ts-step {"i":2,"type":"action","action":"click","selector":"get_by_role('button', name=re.compile(r'Actions', re.I))","desc":"Open the quote's actions menu and choose Approve","input":null}
        elem = page.get_by_role("button", name=re.compile(r"Actions", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_role("menuitem", name=re.compile(r"^Approve$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        # -> The confirmation message that appears reads "Successfully approved quote" (the word "approved" spelled correctly)
        # @@ts-step {"i":3,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'Successfully approved quote', re.I))","desc":"The confirmation message that appears reads \"Successfully approved quote\" (the word \"approved\" spelled correctly)","input":null}
        await expect(
            page.get_by_text(re.compile(r"Successfully approved quote", re.I))
        ).to_be_visible(timeout=15_000)

        # -> The quote shows an Approved status
        # @@ts-step {"i":4,"type":"assertion","action":"expect_visible","selector":"get_by_text(re.compile(r'^Approved$', re.I)).first","desc":"The quote shows an Approved status","input":null}
        await expect(
            page.get_by_text(re.compile(r"^Approved$", re.I)).first
        ).to_be_visible(timeout=15_000)

        # -> Open the Clients page, search for "QA Approve Client <timestamp>", open its actions menu and choose Delete
        # @@ts-step {"i":5,"type":"action","action":"click","selector":"get_by_role('link', name=re.compile(r'^Clients$', re.I))","desc":"Open the Clients page, search for \"QA Approve Client <timestamp>\", open its actions menu and choose Delete","input":null}
        elem = page.get_by_role("link", name=re.compile(r"^Clients$", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.click(timeout=10_000)

        elem = page.get_by_placeholder(re.compile(r"Search", re.I))
        await elem.wait_for(state="visible", timeout=10_000)
        await elem.fill(CLIENT_NAME)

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

        # -> The client is no longer listed
        # @@ts-step {"i":6,"type":"assertion","action":"expect_count","selector":"get_by_role('row', name=re.compile(re.escape(CLIENT_NAME)))","desc":"The client is no longer listed","input":null}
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