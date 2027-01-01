# DOC-12 · StorePilot in English

[Architecture guide](README.md) · [Account access](#account-access) · [Sales and returns](#sales-and-returns) · [Inventory and purchasing](#inventory-and-purchasing) · [Operations and finance](#operations-and-finance) · [Reporting](#reporting)

These are 12 original Playwright PNGs from [StorePilot CI run 46](https://github.com/darklordemperor/StorePilot/actions/runs/53124265952), commit `d9f648c`. They show synthetic test records in separate scenarios. Mobile views use a 390 × 900 viewport. The desktop tests use a 1440 × 980 viewport. A full-page capture may be taller, and the confirmation is a dialog capture. Open any image at its original resolution.

## Account access

| 01 · Email confirmation | 02 · Password recovery |
| --- | --- |
| <a href="screenshots/login-unconfirmed-mobile.png"><img src="screenshots/login-unconfirmed-mobile.png" width="300" alt="Login form requiring email confirmation and offering to resend the email"></a> | <a href="screenshots/forgot-password-mobile.png"><img src="screenshots/forgot-password-mobile.png" width="300" alt="Forgot password form after a link request with a thirty-minute window"></a> |
| The account is awaiting confirmation. Resending the link leaves the user on the login screen. | The response says what happens if the account exists. It does not confirm account ownership. |

See [authentication and permissions](README.md#doc-07--authentication-and-permissions) before treating an access problem as a password problem.

## Sales and returns

| 03 · Staff order entry | 04 · Manager line refund |
| --- | --- |
| <a href="screenshots/staff-create-mobile.png"><img src="screenshots/staff-create-mobile.png" width="300" alt="Staff order form showing a quantity of two, available stock, total and cart actions"></a> | <a href="screenshots/partial-refund-manager-mobile.png"><img src="screenshots/partial-refund-manager-mobile.png" width="300" alt="Manager selecting one of three Cold Brew Coffee units with a refund estimate of $4.50"></a> |
| The draft form shows a $15.50 total. Creating an order and parking a cart are separate actions. | One coffee is selected. The pastry stays at zero. Check the $4.50 estimate and whether store credit is selected before recording. |

### 05 · Full refund confirmation

[![Confirmation for a $20.00 refund with Cancel focused and Record refund available](screenshots/manager-refund-dialog.png)](screenshots/manager-refund-dialog.png)

The dialog identifies the order and amount before submission. Cancel has keyboard focus. This is a different order from the line-refund example. [Follow the stock changes](README.md#doc-08--sales-inventory-and-refunds).

## Inventory and purchasing

### 06 · Review a physical count

[![Manager comparing expected and counted quantities with a review decision and reason](screenshots/stock-count-manager-review.png)](screenshots/stock-count-manager-review.png)

Read the variance for each product before choosing a review outcome. The reason field contains “Shelf and backroom verified”. The decision has not yet been submitted.

### 07 · Prepare a purchase order

[![Purchase order editor with supplier, branch, selected lines, quantities and unit costs](screenshots/purchasing-manager-create-order.png)](screenshots/purchasing-manager-create-order.png)

Check the receiving branch and supplier first. The last line has quantity 2 and unit cost 5.50. Creating a purchase order and receiving its stock are separate steps.

## Operations and finance

### 08 · Investigate a cash difference

[![Cash shift totals beside the review form with a note about incorrect change](screenshots/cash-shift-review.png)](screenshots/cash-shift-review.png)

The reviewer entered “Wrong change” before submitting the decision. Compare the recorded difference with the shift totals before marking it reviewed.

### 09 · Verify a reconciliation review

[![Reconciliation finding with supporting evidence and the saved review history](screenshots/finance-review.png)](screenshots/finance-review.png)

This capture follows a successful review submission. Look for the recorded decision in the review history. The history preserves what the reviewer decided.

### 10 · Filter activity by actor

[![Activity history with filters and two matching timeline entries](screenshots/owner-activity-desktop.png)](screenshots/owner-activity-desktop.png)

The filtered timeline contains two matching events. Use the actor and time range to reconstruct business actions. For latency or HTTP errors, switch to the [observability guide](README.md#doc-10--observability).

## Reporting

### 11 · Compare branch results

[![Branch performance report with date range, store selection, sales and comparison bars](screenshots/branch-performance-desktop.png)](screenshots/branch-performance-desktop.png)

Confirm the store and reporting period before comparing branches. The totals describe the selected scope. A comparison bar only makes sense within that scope.

### 12 · Review the executive overview

[![Executive overview with branch filters, sales totals, stock plan and profitability information](screenshots/executive-desktop.png)](screenshots/executive-desktop.png)

Check the branch selection, then compare sales with the stock plan and profitability panels. These are test values. They are independent of the [HTTP performance measurements](README.md#doc-11--performance-before-and-after).

## Refresh the images

Follow the [isolated browser setup](../api-onboarding.md). Before starting the browser tests set `$env:STOREPILOT_BROWSER_ARTIFACTS = 'output/playwright-en'`. The [browser scenarios](../../nextjsfrontend/test/storepilot.browser.test.mjs) name each capture. Check the language, visible records and state of each screen. Exclude loading placeholders, personal information and credentials. Copy only reviewed images into this directory's screenshots folder and record the source revision. Recheck captions whenever labels or values change.
