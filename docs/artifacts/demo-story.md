# The demo story

One task runs through the source demo (`qualitylayer/src/ui/demo/task/`), the website gallery
(`website-gallery.ts`), the guided tour (`docs/site/tools/demo/story.mjs`) and the pictures. The data is
`task/story-data.ts`; this page says what every surface must agree on. Never put QualityLayer's own releases,
betas, internal items or people's real names into it.

`npm run demo` in `docs/site` plays the story on the demo's story world (`?story`,
`qualitylayer/src/ui/demo/story-world.ts`): one ordinary day's tasks, so Home fits on one screen, and each
step's Claude Code session doing its billing work (`gallery-conversation.ts`). After changing the story, run
`npm run demo:check`. `?tasks=all` shows the full list of example tasks.

## The task

- **Title:** Usage-based billing · project `acme/platform` · branch `feat/usage-billing` · pull request #412
- **Request:** "Bill API customers for usage while keeping seat customers on the invoices they know, and keep
  the gateway fast."
- **People:** you (Sam Rivera), Anna Keller, Ben Ortiz, Chen Wu, Dana Moore. In the product: Priya Shah
  (Finance), Tom Becker (support), Lena Brandt.
- **Agents:** Claude Code plans and builds; Codex gives the second opinion.

## The pages

Each stop shows one drawn page from `qualitylayer/src/ui/demo/pages/` (written by `pages/source/build.ts`,
loaded only when a stop opens it). The App draws the proof rows under it and the facts above it.

| Stop | Page | Moments |
|---|---|---|
| Plan | `usage-billing/page-plan` | `plan-findings`, `plan-approve` |
| Plan, drawn again with the cap | the same page, `cap.ts` | `plan-capped`, `plan-changed`, everything after |
| Verify | `usage-billing/page-verify` | `verify`, `verify-rechecking`, `approved…`, `pr-…` |
| Small change, Plan and Verify | `invoice-dates/…` | `plan-light`, `verify-light-ready` |
| Bugfix, Reproduce to Verify | `export-timeout/…` | `?state=bug`, `bug-cause`, `bug-fix`, `bug-verify` |
| Review of a pull request or branch | `usage-export/page-review` | `?review=pr`, `?review=branch` |
| Hourly report | `pull-requests/page-report` | the Pull request watcher's run |

## The six results

1. The same request sent five times is billed once
2. Ninety days of logs give invoices within 0.1 % of the real ones
3. A seat invoice is the same, byte for byte
4. Counting adds less than 2 ms to a request
5. At 225,000 requests the API answers 429, and the customer got both emails. Before the person asks for a cap:
   Past the limit the API keeps answering, and the customer got both emails
6. Finance can switch an account, and support staff can't

## The four steps (29 tasks, 61 files and 3 generated ones)

1. Count every request once: 9 tasks, 18 files
2. Compare with ninety days of real invoices: 3 tasks, 5 files
3. Show usage to Finance and customers: 8 tasks
4. Switch on, account by account: 9 tasks

While building (`now`): two steps done, the third under way at its second task, 27 files. One commit for each step.

## The numbers

- Northwind Traders is account 42 on the Growth plan: 14 of 15 seats at $59 = $826.00.
- October: 138,320 billable requests; the first 10,000 are free. On usage: 138,320 × $0.0080 = $1,106.56 plus
  the platform fee of $77.84 = $1,184.40.
- November so far: 121,604 of 150,000 requests (81 %), 41 of 250 GB. Emails at 80 % and 100 %.
- December's example invoice: 140,000 × $0.0080 = $1,120.00, 12,400 past the limit = $99.20, a correction for
  28 November of $0.40, the platform fee: $1,297.44.
- The cap: 50 % above the limit, 225,000 requests, then 429 until the month ends.
- Measured: 1.4 ms of 2 ms, 3 min 56 s of 5 min, 0.04 % of 0.1 %.

## Questions

Scope: seat customers stay on seats until Finance moves them; every plan has free requests; a late request goes
on the next invoice; the customer's own currency is a later task. From the code: count at the gateway by request
id; close a total every five minutes; rebuild ninety days in this task. Last: past the limit keep serving, bill
the extra, and send an email at 80 % and at 100 %.

## Verify

The project's four checks pass, 372 test files. Security: one high finding fixed (support staff could switch the
billing mode), two medium ones listed. The second opinion has four findings, three taken. One fix round: the
email at 100 % waited for the next five-minute total. On the pull request, one check fails (a window closed at
midnight UTC was written twice) and two threads wait.

## The other stories

- **Small change:** "Show invoice dates in the customer's time zone", 1 step, 4 tasks, 4 files. Sakura Foods in
  Tokyo reads 1 Nov 2026 where the invoice said 31 Oct.
- **Bug:** Harbor Supply's export of 120,000 orders ends in an empty file after 30 s; the limit is near 107,000.
  100,000 orders took 28.1 s. After the fix 120,000 take 2.4 s.
- **Review:** pull request #431 by dana-k, "Usage export as CSV": 5 of 6 promises hold. An account without usage
  gets an error. With the server on UTC, an account in Auckland misses the first 13 hours of its month and gets
  13 hours of the next.
- **Report:** three open pull requests in `acme/payments`; #417 has Anna Keller's question.
