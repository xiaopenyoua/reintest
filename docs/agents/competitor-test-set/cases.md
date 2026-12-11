# TestSprite 竞品用例集（自然语言 → Playwright Python）

来源：TestSprite 项目 `Invoice Ninja Demo`，12 个公开演示用例。用于回测本仓库的 `playwright-python-test-scripts` Skill。

> 只保存了测试用例与公开生成的脚本；不包含凭据、Cookie、Token 或工作区 API 信息。

## CLIENTS-003 · Edit a client's name and phone

- 优先级：Medium
- 目标：Create a client, then change its name and phone. The new values are shown on the details page and in the list, also after a reload. Cleanup: delete the client.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Clients page and create a new client named "QA Edit Client <timestamp>" with contact first name "Ana", and save it |
| 1 | assertion | The client's details page shows the name "QA Edit Client <timestamp>" |
| 2 | action | Click Edit, change the company name to "QA Edited Client <timestamp>" and the company phone to "+1 555 0100", then click Save |
| 3 | assertion | A success message says the client was updated and the details page shows the name "QA Edited Client <timestamp>" |
| 4 | action | Reload the page and click Edit |
| 5 | assertion | The name field holds "QA Edited Client <timestamp>" and the phone field holds "+1 555 0100" |
| 6 | action | Open the Clients page, clear the filter box and type "QA Edited Client <timestamp>" |
| 7 | assertion | One row is listed with the name "QA Edited Client <timestamp>" |
| 8 | action | Clear the filter box and type "QA Edit Client <timestamp>" |
| 9 | assertion | No row with the old name "QA Edit Client <timestamp>" is listed |
| 10 | action | Search for "QA Edited Client <timestamp>" again, open that row's actions menu and choose Delete |
| 11 | assertion | The client is no longer listed |

竞品脚本：`scripts/CLIENTS-003.py`

## CLIENTS-001 · Archive and restore a client

- 优先级：Medium
- 目标：Create a client and archive it: it leaves the active clients list and appears under archived. Restoring it brings it back to active. Cleanup: delete the client.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Clients page and create a new client named "QA Archive Client <timestamp>", and save it |
| 1 | action | Open the client's actions menu and choose Archive |
| 2 | assertion | A success message says the client was archived and the client shows an archived status |
| 3 | action | Open the Clients page with the lifecycle filter on Active, clear the filter box and type "QA Archive Client <timestamp>" |
| 4 | assertion | No records are listed |
| 5 | action | Change the lifecycle filter to show Archived clients |
| 6 | assertion | "QA Archive Client <timestamp>" is listed |
| 7 | action | Open that row's actions menu and choose Restore |
| 8 | assertion | A success message says the client was restored |
| 9 | action | Set the lifecycle filter back to Active only and search for "QA Archive Client <timestamp>" |
| 10 | assertion | "QA Archive Client <timestamp>" is listed as an active client |
| 11 | action | Open that row's actions menu and choose Delete |
| 12 | assertion | The client is no longer listed among active clients |

竞品脚本：`scripts/CLIENTS-001.py`

## CLIENTS-002 · Create a client with contact and address

- 优先级：High
- 目标：Create a client with a company name, one contact and a billing address. The client's details page and the clients list show what was entered, and it stays after a reload. Cleanup: delete the client.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Clients page and click the button that creates a new client |
| 1 | action | Enter the company name "QA Client <timestamp>" |
| 2 | action | In the contact, enter first name "Ana", last name "Tester" and email "ana.qa<timestamp>@example.com" |
| 3 | action | In the billing address, enter street "Main Street 1" and city "Berlin" |
| 4 | action | Click Save |
| 5 | assertion | A success message says the client was created and the client's details page shows the name "QA Client <timestamp>" |
| 6 | assertion | The details page shows the contact Ana Tester with email ana.qa<timestamp>@example.com, the address with Main Street 1 and Berlin, and the standing shows paid to date and outstanding of $ 0.00 |
| 7 | action | Reload the page |
| 8 | assertion | The name, contact, email and address are still shown as entered |
| 9 | action | Open the Clients page, clear the filter box and type "QA Client <timestamp>" |
| 10 | assertion | One row is listed with the name "QA Client <timestamp>" and contact email ana.qa<timestamp>@example.com |
| 11 | action | Open that row's actions menu and choose Delete |
| 12 | assertion | A success message says the client was deleted and the filtered list shows no records |

竞品脚本：`scripts/CLIENTS-002.py`

## EXPENSES-001 · Log an expense for a client

- 优先级：Medium
- 目标：Log a $75.25 expense for a new client. It appears in the expenses list and on the client's Expenses tab with the right amount. Cleanup: delete the expense and the client.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Clients page and create a new client named "QA Expense Client <timestamp>", and save it |
| 1 | action | Open the Expenses page and click the button that creates a new expense |
| 2 | action | Select the client "QA Expense Client <timestamp>", enter amount "75.25" and public notes "QA expense <timestamp>", and click Save |
| 3 | assertion | A success message says the expense was created; the client field shows "QA Expense Client <timestamp>" and the amount is 75.25 |
| 4 | action | Reload the page |
| 5 | assertion | The client, amount 75.25 and notes are still shown |
| 6 | action | Open the Expenses page, clear the filter box and type "QA Expense Client <timestamp>" |
| 7 | assertion | One expense for "QA Expense Client <timestamp>" with amount $ 75.25 is listed |
| 8 | action | Open the client "QA Expense Client <timestamp>" and its Expenses tab |
| 9 | assertion | The expense of $ 75.25 is listed there |
| 10 | action | Open the expense's actions menu and choose Delete, then delete the client "QA Expense Client <timestamp>" from the Clients page |
| 11 | assertion | Neither the expense nor the client is listed any more |

竞品脚本：无（运行失败，未导出脚本）

## INVOICES-003 · Invoice line items and discount add up correctly

- 优先级：High
- 目标：Create an invoice with two line items and a fixed-amount discount. The line totals, subtotal, discount and total are exact to the cent, and stay so after saving and reloading. Cleanup: delete the client, which removes the invoice.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Clients page and create a new client named "QA Invoice Client <timestamp>", and save it |
| 1 | action | Open the Invoices page and click the button that creates a new invoice |
| 2 | action | Select the client "QA Invoice Client <timestamp>" in the client field |
| 3 | action | Click Add Item and enter item "QA Widget", unit cost "100", quantity "2" |
| 4 | action | Click Add Item again and enter item "QA Service", unit cost "50.50", quantity "3" |
| 5 | assertion | The first line total is $ 200.00 and the second is $ 151.50; the subtotal and total are $ 351.50 |
| 6 | action | Enter "10" in the Discount field with the discount type left on Amount |
| 7 | assertion | The discount shows $ 10.00, the subtotal stays $ 351.50, and the total and balance are $ 341.50 |
| 8 | action | Click Save |
| 9 | assertion | A success message says the invoice was created and it shows a Draft status with an invoice number |
| 10 | action | Reload the page |
| 11 | assertion | Both line items are still there with their quantities and unit costs, and subtotal $ 351.50, discount $ 10.00 and total $ 341.50 are shown |
| 12 | action | Open the Invoices page, clear the filter box and type "QA Invoice Client <timestamp>" |
| 13 | assertion | One invoice for "QA Invoice Client <timestamp>" is listed with amount $ 341.50 |
| 14 | action | Open the Clients page, search for "QA Invoice Client <timestamp>", open its actions menu and choose Delete |
| 15 | assertion | The client is no longer listed, and searching the Invoices page for "QA Invoice Client <timestamp>" shows no records |

竞品脚本：`scripts/INVOICES-003.py`

## INVOICES-002 · Line item tax is added to the invoice total

- 优先级：High
- 目标：Create a 10% tax rate in the tax settings and apply it to a $100.00 line item. The invoice shows $10.00 tax and a $110.00 total, also after a reload. Cleanup: delete the client and the tax rate.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open Settings, go to Tax Settings and click the button that creates a new tax rate |
| 1 | action | Enter name "QA VAT <timestamp>" and rate "10", and save |
| 2 | assertion | "QA VAT <timestamp>" is listed among the tax rates with rate 10 |
| 3 | action | Open the Clients page and create a new client named "QA Tax Client <timestamp>", and save it |
| 4 | action | Open the Invoices page, create a new invoice for "QA Tax Client <timestamp>", click Add Item and enter item "QA Taxed Item", unit cost "100", quantity "1" |
| 5 | action | In the line item's tax rate field select "QA VAT <timestamp>" |
| 6 | assertion | The totals show subtotal $ 100.00, a tax line of $ 10.00 and total $ 110.00 |
| 7 | action | Click Save, then reload the page |
| 8 | assertion | The line item still has the tax "QA VAT <timestamp>" and the total is $ 110.00 |
| 9 | action | Open the Clients page, search for "QA Tax Client <timestamp>", open its actions menu and choose Delete |
| 10 | assertion | The client is no longer listed |
| 11 | action | Open Settings, Tax Settings, find "QA VAT <timestamp>" and delete it from its actions menu |
| 12 | assertion | "QA VAT <timestamp>" is no longer listed among active tax rates |

竞品脚本：`scripts/INVOICES-002.py`

## INVOICES-001 · Mark an invoice as paid

- 优先级：High
- 目标：Create a $150.00 invoice and mark it paid. The invoice is Paid with no balance, a $150.00 payment is recorded, and the client's paid-to-date is $150.00. Cleanup: delete the client, which removes its invoice and payment.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Clients page and create a new client named "QA Paid Client <timestamp>", and save it |
| 1 | action | Open the Invoices page, create a new invoice for "QA Paid Client <timestamp>" with one line item "QA Item", unit cost "150", quantity "1", and save it |
| 2 | action | Open the invoice's actions menu and choose Mark Paid |
| 3 | assertion | A success message says the invoice was marked as paid |
| 4 | action | Open the Invoices page, clear the filter box and type "QA Paid Client <timestamp>" |
| 5 | assertion | The invoice shows status Paid, amount $ 150.00 and balance $ 0.00 |
| 6 | action | Open the Payments page, clear the filter box and type "QA Paid Client <timestamp>" |
| 7 | assertion | One completed payment of $ 150.00 for this client is listed |
| 8 | action | Open the Clients page and search for "QA Paid Client <timestamp>" |
| 9 | assertion | The client row shows balance $ 0.00 and paid to date $ 150.00 |
| 10 | action | Open that row's actions menu and choose Delete |
| 11 | assertion | The client is no longer listed |

竞品脚本：`scripts/INVOICES-001.py`

## PAYMENTS-002 · Deleting a payment restores the invoice balance

- 优先级：High
- 目标：Pay a $200.00 invoice in full, then delete the payment. The invoice goes back to unpaid with a $200.00 balance and the client's balance is $200.00 again. Cleanup: delete the client.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Clients page and create a new client named "QA Refund Client <timestamp>", and save it |
| 1 | action | Open the Invoices page, create a new invoice for "QA Refund Client <timestamp>" with one line item "QA Item", unit cost "200", quantity "1", and save it |
| 2 | action | Open the invoice's actions menu and choose Enter Payment; keep the full amount, choose payment type "Cash", turn off the option that emails the client, and click Save |
| 3 | assertion | A success message says the payment was created |
| 4 | action | Open the Invoices page, clear the filter box and type "QA Refund Client <timestamp>" |
| 5 | assertion | The invoice shows status Paid and balance $ 0.00 |
| 6 | action | Open the Payments page, clear the filter box and type "QA Refund Client <timestamp>", open the payment's actions menu and choose Delete |
| 7 | assertion | A success message says the payment was deleted and it is no longer listed |
| 8 | action | Open the Invoices page and search for "QA Refund Client <timestamp>" |
| 9 | assertion | The invoice is no longer Paid: its balance is $ 200.00 |
| 10 | action | Open the Clients page and search for "QA Refund Client <timestamp>" |
| 11 | assertion | The client row shows balance $ 200.00 and paid to date $ 0.00 |
| 12 | action | Open that row's actions menu and choose Delete |
| 13 | assertion | The client is no longer listed |

竞品脚本：`scripts/PAYMENTS-002.py`

## PAYMENTS-001 · Partial payment lowers the invoice and client balance

- 优先级：High
- 目标：Create a $300.00 invoice and enter a $100.00 cash payment against it. The invoice becomes partially paid with $200.00 left, and the client's balance and paid-to-date agree. Cleanup: delete the client, which removes its invoice and payment.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Clients page and create a new client named "QA Payment Client <timestamp>", and save it |
| 1 | action | Open the Invoices page, create a new invoice for "QA Payment Client <timestamp>" with one line item "QA Item", unit cost "300", quantity "1", and save it |
| 2 | assertion | The invoice is saved with total $ 300.00 |
| 3 | action | Open the invoice's actions menu and choose Enter Payment |
| 4 | action | In the payment form, set the amount received for this invoice to "100", choose payment type "Cash", turn off the option that emails the client, and click Save |
| 5 | assertion | A success message says the payment was created and the payment shows amount $ 100.00 applied to the invoice |
| 6 | action | Open the Invoices page, clear the filter box and type "QA Payment Client <timestamp>" |
| 7 | assertion | The invoice shows a partially paid status, amount $ 300.00 and balance $ 200.00 |
| 8 | action | Open the Clients page and search for "QA Payment Client <timestamp>" |
| 9 | assertion | The client row shows balance $ 200.00 and paid to date $ 100.00 |
| 10 | action | Open the Payments page, clear the filter box and type "QA Payment Client <timestamp>" |
| 11 | assertion | One payment of $ 100.00 of type Cash for this client is listed |
| 12 | action | Open the Clients page, search for "QA Payment Client <timestamp>", open its actions menu and choose Delete |
| 13 | assertion | The client is no longer listed |

竞品脚本：`scripts/PAYMENTS-001.py`

## PRODUCTS-001 · A saved product fills an invoice line item

- 优先级：Medium
- 目标：Create a product with a price, then add it to a new invoice. The line item takes the product's name, description and price, and the total matches. Cleanup: delete the client and the product.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Products page and click the button that creates a new product |
| 1 | action | Enter item "QA Product <timestamp>", description "QA product description", price "19.99", and click Save |
| 2 | assertion | A success message says the product was created and the saved price is 19.99 |
| 3 | action | Open the Clients page and create a new client named "QA Product Client <timestamp>", and save it |
| 4 | action | Open the Invoices page, create a new invoice for "QA Product Client <timestamp>", click Add Item and choose the product "QA Product <timestamp>" in the item field |
| 5 | assertion | The line item shows description "QA product description", unit cost 19.99, quantity 1 and line total $ 19.99; the invoice total is $ 19.99 |
| 6 | action | Change the quantity to "3" |
| 7 | assertion | The line total and invoice total are $ 59.97 |
| 8 | action | Click Save |
| 9 | assertion | A success message says the invoice was created and the total is $ 59.97 |
| 10 | action | Open the Clients page, search for "QA Product Client <timestamp>", open its actions menu and choose Delete |
| 11 | action | Open the Products page, search for "QA Product <timestamp>", open its actions menu and choose Delete |
| 12 | assertion | Neither the client nor the product is listed any more |

竞品脚本：`scripts/PRODUCTS-001.py`

## QUOTES-002 · Approve a quote and convert it to an invoice

- 优先级：High
- 目标：Create a $250.00 quote, approve it and convert it to an invoice. The quote becomes Converted and an invoice for the same client and $250.00 exists. Cleanup: delete the client, which removes the quote and invoice.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Clients page and create a new client named "QA Quote Client <timestamp>", and save it |
| 1 | action | Open the Quotes page, click the button that creates a new quote, select "QA Quote Client <timestamp>", click Add Item and enter item "QA Quote Item", unit cost "250", quantity "1", and click Save |
| 2 | assertion | A success message says the quote was created; it shows a Draft status and total $ 250.00 |
| 3 | action | Open the quote's actions menu and choose Approve |
| 4 | assertion | The quote shows an Approved status |
| 5 | action | Open the quote's actions menu and choose Convert To, then Invoice |
| 6 | assertion | A success message says the quote was converted and the quote shows a Converted status |
| 7 | action | Open the Invoices page, clear the filter box and type "QA Quote Client <timestamp>" |
| 8 | assertion | One invoice for "QA Quote Client <timestamp>" is listed with amount $ 250.00 |
| 9 | action | Open that invoice |
| 10 | assertion | It has the line item "QA Quote Item" with unit cost 250 and quantity 1 |
| 11 | action | Open the Clients page, search for "QA Quote Client <timestamp>", open its actions menu and choose Delete |
| 12 | assertion | The client is no longer listed |

竞品脚本：`scripts/QUOTES-002.py`

## QUOTES-001 · Quote approval confirmation is spelled correctly

- 优先级：Low
- 目标：Create a quote and approve it. The confirmation message reads "Successfully approved quote" with correct spelling. Cleanup: delete the client, which removes the quote.

| # | 类型 | 步骤 |
| --- | --- | --- |
| 0 | action | Open the Clients page and create a new client named "QA Approve Client <timestamp>", and save it |
| 1 | action | Open the Quotes page, create a new quote for "QA Approve Client <timestamp>" with one line item "QA Item", unit cost "50", and save it |
| 2 | action | Open the quote's actions menu and choose Approve |
| 3 | assertion | The confirmation message that appears reads "Successfully approved quote" (the word "approved" spelled correctly) |
| 4 | assertion | The quote shows an Approved status |
| 5 | action | Open the Clients page, search for "QA Approve Client <timestamp>", open its actions menu and choose Delete |
| 6 | assertion | The client is no longer listed |

竞品脚本：无（运行失败，未导出脚本）
