# The demo story

One task runs through the source demo (`qualitylayer/src/ui/demo/task/`), the website gallery
(`website-gallery.ts`), the guided tour (`docs/site/tools/demo/story.mjs`) and the pictures. The data is
`task/story-data.ts`; this page says what every surface must agree on. Never put QualityLayer's own releases,
betas, internal items or people's real names into it.

`npm run demo` in `docs/site` plays the story on the demo's story world (`?story`,
`qualitylayer/src/ui/demo/story-world.ts`): one ordinary day's tasks, so Home fits on one screen, and each
step's Claude Code session doing its work on the payments (`gallery-conversation.ts`). After changing the story, run
`npm run demo:check`. `?tasks=all` shows the full list of example tasks.

## The task

- **Title:** No double charges · slug `no-double-charges` · project `acme/platform` · branch `fix/double-charges` ·
  pull request #436
- **Request:** "Customers get charged twice when the bank is slow. Plan a fix that also survives a crash."
- **Why, in one sentence:** A bank that answers too late no longer charges a customer twice.
- **People:** you (Sam Rivera), Anna Keller, Ben Ortiz, Chen Wu, Dana Moore. In the product: Tom Becker (support),
  Lena Brandt (the customer of order 7731).
- **Agents:** Claude Code plans and builds; Codex gives the second opinion.
- It is early December 2026. The pictures are the ones of the newsletter for version 16; their words stay.

## What is wrong, and the fix

Checkout asks the payments service for €84.00, payments asks the bank. When the bank gives no answer for 10 seconds,
today's retry sends a second charge: the bank takes both, the customer pays €168.00. In November that hit 412
customers, 61 of them on Black Friday (27 November).

- **A key for every payment.** `order 7731` gets key `7731`. It is saved in the orders database, in the transaction of
  the order, before the bank hears of it. The bank takes the same key only once.
- **No answer means we ask.** `GET /v2/charges?key=7731`. Paid: done. Nothing paid: the same key is sent again. Still no
  answer: wait and ask again.
- **One open attempt for an order.** Table `payment_attempts` (`key` primary, `order_id`, `amount_cents`, `state`,
  `sent_at`, `settled_at`, `bank_charge_id`), with a unique index on `order_id` for open and paid attempts. A second tab
  finds the first attempt.
- **States:** `created` → `sent` → `paid` or `declined`. Without an answer `sent` → `unknown`, and asking leads on to
  `paid`, `declined` or back to `sent`. While the bank is down: `parked`. Only the wait limit leads to `cancelled`.
- **The bank's message** (`charge.succeeded`) may come before the answer, or twice. It takes the attempt's row lock; the
  first one closes the payment, the second finds it closed.
- **The bank is down:** after five failures in a row nothing is sent. Orders wait as "payment pending" and the bank is
  asked every 15 seconds whether it is back.
- **The wait limit (the person's one change):** without it, parked orders wait until the bank is back. The comment says
  "An order cannot wait forever. Give up after two hours and tell the customer." With it: after two hours the order is
  cancelled, nothing is charged, and the customer gets an email.

Code: `services/payments/src/` holds `charge.ts` (the heart of it), `attempts.ts`, `ask-bank.ts`, `bank-message.ts`,
`bank-status.ts`, `worker.ts`, `rollout.ts`, `wait-limit.ts`; `services/payments/migrations/0142_payment_attempts.sql`;
`services/checkout/src/pay.ts`; `apps/web/src/checkout/PaymentPending.tsx`; `apps/admin/src/orders/PaymentSteps.tsx`.
Tests are in `tests/payments/`, `tests/checkout/`, `tests/web/` and `tests/admin/`.

## The pages

Each stop shows one drawn page from `qualitylayer/src/ui/demo/pages/` (written by `pages/source/build.ts`,
loaded only when a stop opens it). The App draws the proof rows under it and the facts above it.

| Stop | Page | Moments |
|---|---|---|
| Plan | `double-charges/page-plan` | `plan-findings`, `plan-approve` |
| Plan, drawn again with the wait limit | the same page, `wait-limit.ts` | `plan-revised`, `plan-changed`, everything after |
| Verify | `double-charges/page-verify` | `verify`, `verify-rechecking`, `approved…`, `pr-…` |
| Small change, Plan and Verify | `invoice-dates/…` | `plan-light`, `verify-light-ready` |
| Bugfix, Reproduce to Verify | `export-timeout/…` | `?state=bug`, `bug-cause`, `bug-fix`, `bug-verify` |
| Review of a pull request or branch | `usage-export/page-review` | `?review=pr`, `?review=branch` |
| Hourly report | `pull-requests/page-report` | the Pull request watcher's run |

**Plan:** "A bank timeout never charges a customer twice". The two sequences side by side (today €168.00, after this
€84.00), the three cases that make it hard, how it works with the code behind each part, a failure to pick and play, the
states of a payment, what the database keeps, the two screens (`#screen-order`: what support sees of order 7731;
`#screen-pending`: what the customer sees while the bank is silent), how it goes live.

**Verify:** "A bank timeout no longer charges a customer twice". Three numbers, double charges a day before and now, the
failures caused on purpose, what support sees now, the customer's page, how it works, measured, checked, where to look,
for the reviewer.

## The seven results

1. All of November replayed: nobody is charged twice
2. A worker killed right after the charge never charges again
3. A bank message that comes early or twice closes a payment once
4. The same order paid in two tabs is charged once
5. While the bank is down, orders wait and nobody pays again. With the wait limit: While the bank is down, orders wait
   up to two hours, then the customer is told
6. The slowest 5 % of checkouts stay under 700 ms
7. Support sees every step of a payment

## The four slices (12 tasks, 36 files and 2 generated)

1. Every payment gets a key first: Save the key before the charge · Use the same key on a retry · Refuse a second key
   for the same order
2. A timeout asks before it charges: Ask the bank about a key without an answer · Charge again only if nothing was
   paid · Park the order while the bank is down
3. The bank's messages settle payments: Close a payment from the bank's message · Handle a message that arrives before
   the answer · Drop the second message
4. Go live in steps: Show support every step of a payment · Send 5 % of the payments the new way · Stop by itself at the
   first double charge

While building (`now`): two slices done, the third under way at its second task, 40 minutes, 18 files
and 1 generated. The agent said
last: "The test for the early message fails as expected. Now the lock that fixes it." Its helper: "Find every place that
closes a payment". A few minutes in (`impl-first`): 4 files. One commit for each slice. Generated files are
never counted, as in Code: 36 files are 22 source files (+603 −32) and 14 test files (+424), together +1,027 −32;
without the wait limit +995 −32. The two generated ones add +24 −1. All of it is counted from `task/diffs.ts`, and the
pages repeat that count.

## The numbers

- Order 7731 · €84.00 · Lena Brandt · 27 November, 09:41:02 charge sent with key 7731 · 09:41:12 no answer after 10
  seconds · 09:41:14 asked the bank about key 7731: already paid · 09:41:14 order confirmed, no second charge.
- November: 1,204,118 payments ("1.2 million"), 9,406 of them without an answer in time. Charged twice: 412 before, 0
  now. Left open: 38 before, 0 now.
- Double charges a day, 1 to 30 November: 9, 7, 11, 8, 12, 10, 6, 9, 13, 8, 10, 12, 7, 9, 11, 14, 10, 8, 12, 9, 13, 15,
  11, 12, 16, 24, 61, 30, 18, 17 = 412.
- Slowest 5 % of checkouts: 640 ms before, 655 ms now, 700 ms agreed (400 checkouts a second for 10 minutes).
- Failures caused on purpose: worker killed right after the charge, 500 times · bank reports before it answers, 500
  times · same order paid in two tabs, 200 times · bank down for an hour, 2,140 orders. With the wait limit also: bank
  down for three hours, 2,140 orders cancelled after two hours and told, 4,260 paid once it was back.
- It goes live with 5 % of the payments, half after a day, all after three days, and stops by itself at the first double
  charge.

## Questions

Scope: (1) the bank does not answer, what does the customer see: "We are confirming your payment", then the result;
(2) the bank is down: keep taking orders and charge them when it is back; (3) a customer cancels while the answer is
still open: ask the bank first, refund if it was paid; (4) go live for everyone or a few first: 5 % first, and it stops
by itself at a double charge. From the code: (5) how do we learn what became of a charge without an answer: ask the bank
by key; (6) where is the key kept so that a crash cannot lose it: in the orders database, with the order; (7) replay
November or test with made-up payments: replay all of November. Last: (8) "The bank gives no answer. When may we charge
again?": only when the bank says nothing was paid, not after three silent tries.

Left out: Apple Pay and Google Pay, which use another provider · refunds for November, which support has already sent.

## Verify

The project's four checks pass, 372 test files. Security: one high finding fixed (a bank message was believed without
checking its signature, so anyone could have marked an order as paid), two minor ones listed. The independent review
found one race, and it is fixed: two workers could ask the bank about the same payment at once, and both charged again
(result 2). The second opinion has four findings, three taken: the key left out the currency, a worker with a wrong
clock parked orders too early, and one test only repeated the retry table. Kept: a silent payment is asked about every 2
seconds, because the bank allows 50 questions a second. One fix round. After the person's comment the email about a
cancelled order goes out at once instead of with the hourly ones. On the pull request, one check fails (a message at
midnight UTC was filed under the wrong day) and two threads wait.

The second opinion on the Plan had nine points: seven taken (among them the crash right after the charge), one kept, one
asked as question 8.

## The other stories

- **Small change:** "Show invoice dates in the customer's time zone", 1 step, 4 tasks, 4 files. Sakura Foods in
  Tokyo reads 1 Nov 2026 where the invoice said 31 Oct.
- **Bug:** Harbor Supply's export of 120,000 orders ends in an empty file after 30 s; the limit is near 107,000.
  100,000 orders took 28.1 s. After the fix 120,000 take 2.4 s.
- **Review:** pull request #431 by dana-k, "Usage export as CSV": 5 of 6 promises hold. An account without usage
  gets an error. With the server on UTC, an account in Auckland misses the first 13 hours of its month and gets
  13 hours of the next.
- **Report:** three open pull requests in `acme/payments`; #417 has Anna Keller's question.
