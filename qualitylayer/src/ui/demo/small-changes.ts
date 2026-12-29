// The code of the demo's smaller stories, for the Code side of their stops: the export bug's fix and the usage
// export under review. Illustrative content only.

import { lineTotal } from "../../core/review/line-counts.ts"
import type { Walkthrough } from "../../core/review/walkthrough.ts"
import type { Changes } from "../api.ts"
import { type Change, changeDiff, changeRows } from "./task/diffs.ts"

/** The Bugfix story, in the order it was written: the export reads its orders in blocks and sends each one at once. */
export const EXPORT_FIX: Change[] = [
  {
    path: "tests/export/large-export.test.ts",
    added: `
import { expect, test } from "vitest"
import { orders, request } from "../fixtures/harbor-supply.ts"

test("a 120,000-order export downloads completely", async () => {
  await orders.create(120_000)
  const file = await request("/orders/export.csv")
  expect(file.lines).toBe(120_001)
})

test("a small export has the same columns in the same order", async () => {
  await orders.create(50)
  const file = await request("/orders/export.csv")
  expect(file.header).toBe("Order,Date,Customer,Total")
})
`,
  },
  {
    path: "src/export/read-orders.ts",
    hunks: [
      {
        at: [1, 1],
        lines: `
 import { db } from "../db.ts"
 import type { Order } from "../orders/types.ts"

-export const readOrder = (id: string): Promise<Order> =>
-  db.one("select * from orders where id = $1", [id])
+/** How many orders one question asks for. */
+export const BLOCK = 1_000
+
+export function* blocksOf(ids: readonly string[], size = BLOCK): Generator<string[]> {
+  for (let at = 0; at < ids.length; at += size) yield ids.slice(at, at + size)
+}
+
+/** The orders of one block, in the order they were asked for: the file keeps its lines where they were. */
+export async function readOrders(ids: readonly string[]): Promise<Order[]> {
+  const rows = await db.many<Order>("select * from orders where id = any($1)", [ids])
+  const byId = new Map(rows.map((row) => [row.id, row]))
+  return ids.flatMap((id) => byId.get(id) ?? [])
+}
`,
      },
    ],
  },
  {
    path: "src/export/csv.ts",
    hunks: [
      {
        at: [12, 12],
        lines: `
 export async function exportCsv(orderIds: string[], send: (part: string) => Promise<void>) {
   await send(HEADER)
-  const rows: Order[] = []
-  for (const id of orderIds) rows.push(await readOrder(id))
-  await send(rows.map(line).join(""))
+  // Each block goes out at once, so the connection never waits in silence.
+  for (const ids of blocksOf(orderIds)) {
+    const orders = await readOrders(ids)
+    await send(orders.map(line).join(""))
+  }
 }
`,
      },
    ],
  },
]

/** The small change: an invoice carries the date of the customer's own time zone. */
const INVOICE_DATES: Change[] = [
  {
    path: "services/invoicing/src/dates.ts",
    added: `
import type { Account } from "@acme/billing"

const SHORT = { day: "numeric", month: "short", year: "numeric" } as const

/** The day an invoice was made, where the customer is. Without a time zone it stays in UTC and says so. */
export function invoiceDate(made: Date, account: Pick<Account, "timeZone">): string {
  const day = made.toLocaleDateString("en-GB", { ...SHORT, timeZone: account.timeZone ?? "UTC" })
  return account.timeZone ? day : day + " (UTC)"
}
`,
  },
  {
    path: "services/invoicing/src/pdf/header.ts",
    hunks: [
      {
        at: [14, 14],
        lines: `
   page.text(invoice.number, RIGHT)
-  page.text(formatDate(invoice.made), RIGHT)
+  page.text(invoiceDate(invoice.made, invoice.account), RIGHT)
   page.text(invoice.account.name, LEFT)
`,
      },
    ],
  },
  {
    path: "apps/web/src/invoices/InvoicePage.tsx",
    hunks: [
      {
        at: [31, 31],
        lines: `
       <dt>Date</dt>
-      <dd>{formatDate(invoice.made)}</dd>
+      <dd>{invoiceDate(invoice.made, invoice.account)}</dd>
       <dt>Total</dt>
`,
      },
    ],
  },
  {
    path: "tests/invoicing/dates.test.ts",
    added: `
import { expect, test } from "vitest"
import { invoiceDate } from "../../services/invoicing/src/dates.ts"

const made = new Date("2026-10-31T20:00:00Z")

test("an invoice made at 20:00 UTC says the next day in Tokyo", () => {
  expect(invoiceDate(made, { timeZone: "Asia/Tokyo" })).toBe("1 Nov 2026")
  expect(invoiceDate(made, { timeZone: "Europe/Berlin" })).toBe("31 Oct 2026")
})

test("without a time zone the date stays in UTC and says so", () => {
  expect(invoiceDate(made, {})).toBe("31 Oct 2026 (UTC)")
})
`,
  },
]

/** The change under review: one account's usage for a month, as a CSV file. */
export const USAGE_EXPORT: Change[] = [
  {
    path: "src/billing/export/totals.ts",
    hunks: [
      {
        at: [38, 38],
        lines: `
 export const sumOf = (rows: UsageRow[]): number =>
   rows.reduce((sum, row) => sum + row.quantity, 0)

+export type Average = { meter: string; quantity: number; amount: number }
+
+/** The last line of the file: the average for a day. */
+export function averageOf(rows: UsageRow[], meter: string): Average {
+  const own = rows.filter((row) => row.meter === meter)
+  const amount = own.reduce((sum, row) => sum + row.amount, 0)
+  return { meter, quantity: Math.round(sumOf(own)), amount: divide(amount, rows.length) }
+}
`,
      },
    ],
  },
  {
    path: "src/billing/export/range.ts",
    hunks: [
      {
        at: [10, 10],
        lines: `
 export type Range = { from: Date; until: Date }

+/** The days of a billing month, from its first moment to the first of the next. */
+export function monthRange(month: string): Range {
+  const [year = 0, number = 1] = month.split("-").map(Number)
+  // Both ends are the server's midnight.
+  const from = new Date(year, number - 1, 1)
+  const until = new Date(year, number, 1)
+  return { from, until }
+}
`,
      },
    ],
  },
  {
    path: "src/billing/export/csv.ts",
    added: `
import { averageOf } from "./totals.ts"
import type { UsageRow } from "./rows.ts"

const HEADER = "day,meter,quantity,amount"

export function usageCsv(rows: UsageRow[]): string {
  const lines = rows.map((row) => [row.day, row.meter, row.quantity, row.amount.toFixed(2)].join(","))
  const average = averageOf(rows, "requests")
  return [HEADER, ...lines, "average,requests," + average.quantity + "," + average.amount.toFixed(2)].join("\\n")
}
`,
  },
  {
    path: "src/billing/export/route.ts",
    added: `
import { requireOwnerOrFinance } from "../../auth/roles.ts"
import { isOpenMonth, monthRange } from "./range.ts"
import { usageCsv } from "./csv.ts"
import { usageRows } from "./rows.ts"

export function exportRoutes(router: Router): void {
  router.get("/accounts/:id/usage.csv", requireOwnerOrFinance, async (req) => {
    if (isOpenMonth(req.query.month)) return refuse(409, "This month is still open. Export it after it ends.")
    const rows = await usageRows(req.params.id, monthRange(req.query.month))
    return csv(usageCsv(rows), "usage-" + req.params.id + "-" + req.query.month + ".csv")
  })
}
`,
  },
  {
    path: "apps/admin/src/accounts/ExportUsage.tsx",
    added: `
export function ExportUsage({ account, month }: { account: string; month: string }) {
  return (
    <a className="button" href={"/accounts/" + account + "/usage.csv?month=" + month} download>
      Export usage
    </a>
  )
}
`,
  },
  {
    path: "tests/billing/usage-export.test.ts",
    added: `
import { expect, test } from "vitest"
import { accountWith, exportOf } from "../fixtures/usage.ts"

test("the file has one line for each meter and day", async () => {
  const file = await exportOf(await accountWith({ days: 30, meters: 2 }), "2026-10")
  expect(file.lines).toHaveLength(62)
})

test("the amounts match the invoice to the cent", async () => {
  const account = await accountWith({ days: 30, meters: 2 })
  expect((await exportOf(account, "2026-10")).total).toBe(await account.invoiceTotal("2026-10"))
})
`,
  },
]

/** The bug's fix. */
export const exportFixWalkthrough = (): Walkthrough => ({ files: changeRows(EXPORT_FIX) })

/** The small change. */
export const invoiceDatesWalkthrough = (): Walkthrough => ({ files: changeRows(INVOICE_DATES) })

/** Somebody's change, or the person's own branch, as a review reads it. */
export const usageExportWalkthrough = (): Walkthrough => ({ files: changeRows(USAGE_EXPORT) })

export const usageExportStats = () => {
  const { files } = usageExportWalkthrough()
  return {
    commits: 4,
    files: files.length,
    additions: lineTotal(files, "additions") ?? 0,
    deletions: lineTotal(files, "deletions") ?? 0,
  }
}

export const smallDiff = (path: string): string | undefined =>
  changeDiff([...EXPORT_FIX, ...INVOICE_DATES, ...USAGE_EXPORT], path)

/** What the Code side lists, as the Files tab reads it: the tables a script wrote stay out of both. */
export const changesOf = (walk: Walkthrough): Changes => ({
  base: "demo-base",
  head: "demo-build",
  files: walk.files
    .filter((file) => !file.path.includes("/generated/"))
    .map(({ path, status, additions, deletions }) => ({ path, status, additions, deletions })),
  commits: [],
  uncommitted: [],
  diff: "",
  untracked: [],
  changeScope: { pending: [], workingFiles: [] },
})
