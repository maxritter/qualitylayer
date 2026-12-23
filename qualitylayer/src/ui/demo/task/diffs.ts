// The code of the demo task ("Usage-based billing"), file by file and step by step: what
// the review workspace lists and draws. Each file carries its own diff, and its row's additions and
// deletions are counted from that diff, so the list, the totals and the viewer agree. The generated
// files are the rate tables the invoices read; the workspace folds them by their `generated/` folder.
// Illustrative content only.

import type { WalkFile } from "../../../core/review/walkthrough.ts"
import { hasCap } from "./told.ts"

/** The first step's meter, whose diff the walkthrough opens with. */
export const METER_PATH = "services/gateway/src/meter.ts"

/**
 * One hunk: the line it starts at on each side, then its lines marked " " (unchanged), "-" or "+".
 * An empty line is an unchanged empty line.
 */
type Hunk = { at: [number, number]; lines: string }
export type Change = { path: string; tasks: string[] } & (
  | { added: string }
  | { deleted: string }
  | { hunks: Hunk[] }
)

const SLICE_CHANGES: Record<number, Change[]> = {
  1: [
    {
      path: "services/gateway/src/middleware.ts",
      tasks: ["T1"],
      hunks: [
        {
          at: [3, 3],
          lines: `
 import type { Handler, Routes } from "./http.ts"
 import { log } from "./log.ts"
+import { meter } from "./meter.ts"
 import type { Plans } from "./plans.ts"
`,
        },
        {
          at: [18, 19],
          lines: `
     const response = await routes.handle(request, plan)
     log.access(request, response)
+    // Metered once the response is on its way, so the meter never delays the customer.
+    if (response.ok) {
+      queueMicrotask(() => meter(request, plan))
+    }
+    response.headers.set("x-request-id", request.id)
     return response
   }
 }
`,
        },
      ],
    },
    {
      path: "services/aggregator/src/window.ts",
      tasks: ["T2"],
      added: `
// Usage windows: five minutes of one account's events on one meter and region, closed on the clock.
import type { MeterEvent } from "@acme/gateway"

export const WINDOW_MS = 5 * 60 * 1000

export type UsageWindow = {
  account: string
  meter: string
  region: string
  start: number
  units: number
  state: "open" | "closed" | "invoiced"
}

/** The start of the five-minute window an event falls in. */
export const windowStart = (at: number): number => at - (at % WINDOW_MS)

export function add(windows: Map<string, UsageWindow>, event: MeterEvent, region: string): void {
  const start = windowStart(event.at)
  const key = [event.account, event.meter, region, start].join(":")
  const open = windows.get(key)
  if (open !== undefined) open.units += 1
  else windows.set(key, { account: event.account, meter: event.meter, region, start, units: 1, state: "open" })
}
`,
    },
    {
      path: "services/ledger/src/usage-entry.ts",
      tasks: ["T3"],
      added: `
// A closed usage window as a ledger entry, stored through the write-once path.
import type { UsageWindow } from "@acme/aggregator"
import { writeOnce } from "./write-once.ts"

export type UsageEntry = {
  key: string
  account: string
  meter: string
  units: number
  windowStart: string
}

export async function storeUsage(window: UsageWindow): Promise<UsageEntry> {
  const key = ["usage", window.account, window.meter, window.start].join(":")
  return writeOnce<UsageEntry>(key, {
    key,
    account: window.account,
    meter: window.meter,
    units: window.units,
    windowStart: new Date(window.start).toISOString(),
  })
}
`,
    },
    {
      path: "tests/gateway/meter.test.ts",
      tasks: ["T1"],
      added: `
import { describe, expect, test } from "vitest"
import { meter } from "../../services/gateway/src/meter.ts"
import { fakePlan, fakeRequest } from "../fixtures/gateway.ts"

describe("meter", () => {
  test("a billable request makes one meter event", () => {
    const event = meter(fakeRequest({ route: "POST /v1/messages" }), fakePlan("api"))
    expect(event).toMatchObject({ account: "acct_42", meter: "POST /v1/messages" })
  })

  test("a health check is not billed", () => {
    expect(meter(fakeRequest({ route: "GET /health" }), fakePlan("api"))).toBeNull()
  })
})
`,
    },
    {
      path: "tests/aggregator/window.test.ts",
      tasks: ["T2"],
      added: `
import { expect, test } from "vitest"
import { add, closeDue, WINDOW_MS, windowStart } from "../../services/aggregator/src/window.ts"

const at = Date.parse("2026-10-07T09:03:12Z")
const event = { key: "req_1", account: "acct_42", meter: "requests", at }

test("an event falls in the window that starts on the five minutes", () => {
  expect(new Date(windowStart(at)).toISOString()).toBe("2026-10-07T09:00:00.000Z")
})

test("a window closes once its five minutes have passed", () => {
  const windows = new Map()
  add(windows, event, "eu-west-1")
  expect(closeDue(windows, windowStart(at) + WINDOW_MS - 1)).toHaveLength(0)
  expect(closeDue(windows, windowStart(at) + WINDOW_MS)).toHaveLength(1)
})
`,
    },
    {
      path: "tests/ledger/usage-entry.test.ts",
      tasks: ["T3"],
      added: `
import { beforeEach, expect, test } from "vitest"
import { storeUsage } from "../../services/ledger/src/usage-entry.ts"
import { ledger, resetLedger } from "../fixtures/ledger.ts"

const window = {
  account: "acct_42",
  meter: "requests",
  region: "eu-west-1",
  start: Date.parse("2026-10-07T09:00:00Z"),
  units: 120,
  state: "closed" as const,
}

beforeEach(resetLedger)

test("a closed window becomes one usage entry", async () => {
  await storeUsage(window)
  expect(await ledger.entries("acct_42")).toEqual([
    expect.objectContaining({ meter: "requests", units: 120, windowStart: "2026-10-07T09:00:00.000Z" }),
  ])
})
`,
    },
    {
      path: METER_PATH,
      tasks: ["T4"],
      hunks: [
        {
          at: [1, 1],
          lines: `
 // One meter event per billable request, sent after the response.
 export function meter(request: Request, plan: Plan): MeterEvent | null {
   if (!plan.billable(request.route)) return null
-  const key = request.id
-  return { key, account: plan.account, meter: request.route, at: Date.now() }
+  // A retry carries the client's request id, so it is counted once.
+  const key = request.headers.get("x-request-id") ?? request.id
+  const event = { key, account: plan.account, meter: request.route, at: Date.now() }
+  if (!broker.healthy()) {
+    // Kafka is down: keep the event on disk and answer the customer anyway.
+    outageBuffer.append(event)
+    return event
+  }
+  broker.send(event)
+  return event
 }
`,
        },
      ],
    },
    {
      path: "services/aggregator/src/dedupe.ts",
      tasks: ["T5"],
      added: `
// Drops a meter event whose request id the aggregator has already counted. The ids live in the
// aggregator's own state store for 24 hours, longer than any client keeps retrying.
import type { MeterEvent } from "@acme/gateway"
import type { StateStore } from "./state.ts"

const KEEP_MS = 24 * 60 * 60 * 1000

export class Dedupe {
  constructor(private readonly seen: StateStore) {}

  /** Whether the event is the first with its request id; a later one is a retry. */
  async first(event: MeterEvent): Promise<boolean> {
    return this.seen.putIfAbsent("dedupe:" + event.key, event.at, KEEP_MS)
  }

  /** Forgets the ids older than a day; runs once per window close. */
  async sweep(now: number): Promise<number> {
    return this.seen.deleteOlderThan("dedupe:", now - KEEP_MS)
  }
}
`,
    },
    {
      path: "services/aggregator/src/consumer.ts",
      tasks: ["T5", "T6"],
      hunks: [
        {
          at: [12, 12],
          lines: `
 import type { KafkaMessage } from "kafkajs"
 import { decodeMeterEvent } from "./decode.ts"
+import type { Dedupe } from "./dedupe.ts"
 import { add } from "./window.ts"
+
+/** Kafka keeps events for seven days; an older one corrects the next invoice instead. */
+const LATE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000
`,
        },
        {
          at: [41, 45],
          lines: `
   async handle(message: KafkaMessage): Promise<void> {
     const event = decodeMeterEvent(message.value)
+    if (!(await this.dedupe.first(event))) {
+      // A retry the aggregator already counted: acknowledge it and move on.
+      return this.commit(message)
+    }
+    if (event.at < this.clock.now() - LATE_LIMIT_MS) {
+      // Older than seven days: the correction queue puts it on the next invoice.
+      await this.corrections.enqueue(event)
+      return this.commit(message)
+    }
     add(this.windows, event, message.headers.region)
     await this.commit(message)
   }
`,
        },
      ],
    },
    {
      path: "services/ledger/src/write-once.ts",
      tasks: ["T6"],
      hunks: [
        {
          at: [133, 133],
          lines: `
   const existing = await tx.get(key)
-  if (existing !== undefined) {
-    log.warn("ledger key written twice", { key })
-    return existing
-  }
+  // A second write with the same key returns the first entry and changes nothing.
+  if (existing !== undefined) return existing
   await tx.put(key, entry)
   return entry
 }
+
+/** A usage window's key: account, meter, region and start, kept with the window. */
+export function windowKey(window: UsageWindow): string {
+  return [window.account, window.meter, window.region, window.start].join(":")
+}
+
+/** Writes a closed window once; a replay or a second close of the same window is a no-op. */
+export async function writeWindow(window: UsageWindow): Promise<LedgerEntry> {
+  if (window.state !== "closed") throw new Error("Only a closed usage window is written.")
+  return writeOnce(windowKey(window), toEntry(window))
+}
`,
        },
      ],
    },
    {
      path: "services/gateway/src/outage-buffer.ts",
      tasks: ["T7"],
      added: `
// Meter events kept on local disk while Kafka is down, sent oldest first once it is back. The
// gateway answers the customer either way; a full buffer pages the on-call before anything is lost.
import { appendFile, readFile, rm, stat } from "node:fs/promises"
import type { MeterEvent } from "./meter.ts"
import { page } from "./ops.ts"

const FILE = "/var/lib/gateway/meter-buffer.ndjson"
const LIMIT_BYTES = 512 * 1024 * 1024

export const outageBuffer = {
  async append(event: MeterEvent): Promise<void> {
    const size = await stat(FILE).then((s) => s.size, () => 0)
    if (size > LIMIT_BYTES) page("The gateway's meter buffer is full.")
    await appendFile(FILE, JSON.stringify(event) + "\\n")
  },

  /** Sends every buffered event; the aggregator drops any it has already counted. */
  async drain(send: (event: MeterEvent) => Promise<void>): Promise<number> {
    const lines = (await readFile(FILE, "utf8").catch(() => "")).split("\\n").filter(Boolean)
    for (const line of lines) await send(JSON.parse(line) as MeterEvent)
    await rm(FILE, { force: true })
    return lines.length
  },
}
`,
    },
    {
      path: "services/aggregator/tests/dedupe.test.ts",
      tasks: ["T5"],
      added: `
import { expect, test } from "vitest"
import { Dedupe } from "../src/dedupe.ts"
import { memoryStore } from "./memory-store.ts"

const at = Date.parse("2026-10-07T09:03:12Z")
const event = { key: "req_8f2a", account: "acct_42", meter: "requests", at }

test("the first event with a request id counts; its retries do not", async () => {
  const dedupe = new Dedupe(memoryStore())
  expect(await dedupe.first(event)).toBe(true)
  for (let i = 1; i < 10; i++) expect(await dedupe.first({ ...event, at: at + i })).toBe(false)
})

test("an id is forgotten after a day, not before", async () => {
  const dedupe = new Dedupe(memoryStore())
  await dedupe.first(event)
  expect(await dedupe.sweep(at + 23 * 3_600_000)).toBe(0)
  expect(await dedupe.sweep(at + 25 * 3_600_000)).toBe(1)
})
`,
    },
    {
      path: "tests/aggregator/late-event.test.ts",
      tasks: ["T6"],
      added: `
import { expect, test } from "vitest"
import { consumerWith, meterMessage } from "../fixtures/aggregator.ts"

const DAY = 24 * 60 * 60 * 1000
const midnight = Date.parse("2026-10-08T00:00:00Z")

test("an event eight days late goes to the correction queue", async () => {
  const { consumer, corrections, windows } = consumerWith({ now: midnight })
  await consumer.handle(meterMessage({ key: "req_old", at: midnight - 8 * DAY }))
  expect(corrections.items).toHaveLength(1)
  expect(windows.size).toBe(0)
})

test("a window closed at midnight UTC is written once", async () => {
  const { consumer, ledger } = consumerWith({ now: midnight })
  await consumer.handle(meterMessage({ key: "req_mid", at: midnight - 1 }))
  await consumer.closeDue(midnight + 5 * 60 * 1000)
  await consumer.closeDue(midnight + 5 * 60 * 1000)
  expect(ledger.writes).toHaveLength(1)
})
`,
    },
    {
      path: "tests/integration/retries.test.ts",
      tasks: ["T4", "T7"],
      added: `
import { expect, test } from "vitest"
import { stack } from "./stack.ts"

const send = (s: Stack, id: string) =>
  s.gateway.post("/v1/messages", { headers: { "x-request-id": id } })

test("ten retries with one request id bill one request", async () => {
  const s = await stack.start()
  for (let i = 0; i < 10; i++) await send(s, "req_8f2a")
  await s.clock.advance("5m")
  expect(await s.ledger.entries("acct_42")).toEqual([expect.objectContaining({ units: 1 })])
})

test("a Kafka outage never fails a request or changes the count", async () => {
  const s = await stack.start()
  await s.kafka.stop()
  const answers = await Promise.all(["req_a", "req_b", "req_c"].map((id) => send(s, id)))
  expect(answers.map((a) => a.status)).toEqual([200, 200, 200])
  await s.kafka.start()
  await s.clock.advance("5m")
  expect(await s.ledger.units("acct_42")).toBe(3)
})
`,
    },
    {
      path: "services/gateway/src/plan-cache.ts",
      tasks: ["T8"],
      added: `
// Each account's plan, kept for 60 seconds at the gateway so metering never waits on the billing
// service. A plan change reaches the meter within a minute.
import type { Plan } from "./plans.ts"

const TTL_MS = 60_000

type Cached = { plan: Plan; until: number }

export class PlanCache {
  private readonly plans = new Map<string, Cached>()

  constructor(
    private readonly load: (account: string) => Promise<Plan>,
    private readonly now: () => number = Date.now,
  ) {}

  async of(account: string): Promise<Plan> {
    const hit = this.plans.get(account)
    if (hit !== undefined && hit.until > this.now()) return hit.plan
    const plan = await this.load(account)
    this.plans.set(account, { plan, until: this.now() + TTL_MS })
    return plan
  }
}
`,
    },
    {
      path: "services/gateway/src/plans.ts",
      tasks: ["T8"],
      hunks: [
        {
          at: [1, 1],
          lines: `
 import { billing } from "./clients.ts"
+import { PlanCache } from "./plan-cache.ts"

 export type Plan = { account: string; id: string; billable(route: string): boolean }

-export const plans = {
-  of: (account: string): Promise<Plan> => billing.planOf(account),
-}
+// The meter reads the plan on every request; the billing service answers once a minute.
+const cache = new PlanCache((account) => billing.planOf(account))
+
+export const plans = {
+  of: (account: string): Promise<Plan> => cache.of(account),
+}
`,
        },
      ],
    },
    {
      path: "services/gateway/bench/meter.bench.ts",
      tasks: ["T9"],
      added: `
// Metering's cost per request on one gateway core. CI fails the run when p99 reaches two
// milliseconds (bench/thresholds.json), the limit Done means sets.
import { bench, describe } from "vitest"
import { fakePlan, fakeRequest } from "../../../tests/fixtures/gateway.ts"
import { meter } from "../src/meter.ts"
import { PlanCache } from "../src/plan-cache.ts"

const cache = new PlanCache(async () => fakePlan("api"))

describe("meter", () => {
  bench(
    "a billable request with a cached plan",
    async () => {
      meter(fakeRequest({ route: "POST /v1/messages" }), await cache.of("acct_42"))
    },
    { iterations: 50_000, warmupIterations: 5_000 },
  )
})
`,
    },
    {
      path: "tests/gateway/plan-cache.test.ts",
      tasks: ["T8"],
      added: `
import { expect, test, vi } from "vitest"
import { PlanCache } from "../../services/gateway/src/plan-cache.ts"
import { fakePlan } from "../fixtures/gateway.ts"

test("a plan is loaded once a minute, not once a request", async () => {
  let now = 0
  const load = vi.fn(async () => fakePlan("api"))
  const cache = new PlanCache(load, () => now)
  for (let i = 0; i < 100; i++) await cache.of("acct_42")
  expect(load).toHaveBeenCalledTimes(1)
  now = 60_001
  await cache.of("acct_42")
  expect(load).toHaveBeenCalledTimes(2)
})
`,
    },
  ],
  2: [
    {
      path: "warehouse/src/backfill.ts",
      tasks: ["T10"],
      added: `
// Rebuilds ninety days of usage windows from the access logs, one day per batch so the warehouse
// stays responsive. Every window goes through the ledger's write-once path, so a rerun is a no-op.
import { windowsOf } from "@acme/aggregator"
import { writeWindow } from "@acme/ledger"
import { readDay } from "./access-logs.ts"

const DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000

export async function backfill(until: Date, progress: (day: string, windows: number) => void) {
  const last = Date.UTC(until.getUTCFullYear(), until.getUTCMonth(), until.getUTCDate())
  for (let n = DAYS; n >= 1; n--) {
    const day = new Date(last - n * DAY_MS).toISOString().slice(0, 10)
    const windows = windowsOf(await readDay(day))
    for (const window of windows) await writeWindow({ ...window, state: "closed" })
    progress(day, windows.length)
  }
}
`,
    },
    {
      path: "warehouse/src/access-logs.ts",
      tasks: ["T10"],
      added: `
// One day of billable requests from the access logs, as meter events. Each line carries the request
// id, so a retry logged twice is one event and the replay keys windows as the live meter does.
import type { MeterEvent } from "@acme/gateway"
import { warehouse } from "./client.ts"

export async function readDay(day: string): Promise<MeterEvent[]> {
  const rows = await warehouse.query<AccessLogRow>(
    "select distinct on (request_id) request_id, account_id, route, region, started_at" +
      " from access_log where log_date = $1 and billable and status < 500",
    [day],
  )
  return rows.map((row) => ({
    key: row.request_id,
    account: row.account_id,
    meter: row.route,
    region: row.region,
    at: Date.parse(row.started_at),
  }))
}
`,
    },
    {
      path: "warehouse/src/parity.ts",
      tasks: ["T12"],
      added: `
// The counted-again days against what was really invoiced: per account and meter, the units the access
// logs give against the units behind the sent invoice. The comparison passes within 0.1 %.
import { windowsOf } from "@acme/aggregator"
import { invoiced } from "@acme/invoicing"
import { readDay } from "./access-logs.ts"

export type ParityRow = { account: string; meter: string; live: number; replayed: number; drift: number }

function unitsBy(windows: { account: string; meter: string; units: number }[]): Map<string, number> {
  const units = new Map<string, number>()
  for (const w of windows) units.set(w.account + "/" + w.meter, (units.get(w.account + "/" + w.meter) ?? 0) + w.units)
  return units
}

export async function parityOn(day: string): Promise<ParityRow[]> {
  const live = unitsBy(await invoiced.unitsOn(day))
  const replayed = unitsBy(windowsOf(await readDay(day)))
  return [...live].map(([key, units]) => {
    const [account = "", meter = ""] = key.split("/")
    const again = replayed.get(key) ?? 0
    return { account, meter, live: units, replayed: again, drift: Math.abs(again - units) / units }
  })
}

export const passes = (rows: ParityRow[]): boolean => rows.every((row) => row.drift <= 0.001)
`,
    },
    {
      path: "tests/warehouse/backfill.test.ts",
      tasks: ["T10"],
      added: `
import { beforeEach, expect, test } from "vitest"
import { backfill } from "../../warehouse/src/backfill.ts"
import { ledger, logsFor, resetAll } from "../fixtures/warehouse.ts"

const today = new Date("2026-10-07T12:00:00Z")

beforeEach(resetAll)

test("the backfill reads ninety days, one day per batch", async () => {
  const days: string[] = []
  await backfill(today, (day) => days.push(day))
  expect(days).toHaveLength(90)
  expect([days[0], days.at(-1)]).toEqual(["2026-07-09", "2026-10-06"])
})

test("running the backfill twice writes each window once", async () => {
  logsFor("2026-10-06", [{ request_id: "req_1", account_id: "acct_42", route: "requests" }])
  await backfill(today, () => {})
  await backfill(today, () => {})
  expect(ledger.writes()).toHaveLength(1)
})
`,
    },
    {
      path: "tests/billing/parity.test.ts",
      tasks: ["T11", "T12"],
      added: `
import { expect, test } from "vitest"
import { parityOn, passes } from "../../warehouse/src/parity.ts"
import { seedDay } from "../fixtures/warehouse.ts"

test("a replayed day within 0.1 % of the real invoice passes", async () => {
  seedDay("2026-10-06", { live: 1_000_000, logged: 1_000_700 })
  expect(passes(await parityOn("2026-10-06"))).toBe(true)
})

test("a replayed day 0.2 % off fails", async () => {
  seedDay("2026-10-06", { live: 1_000_000, logged: 998_000 })
  expect(passes(await parityOn("2026-10-06"))).toBe(false)
})
`,
    },
  ],
  3: [
    {
      path: "services/billing/src/usage-api.ts",
      tasks: ["T13", "T15"],
      added: `
// The customer's usage API: use this cycle per meter against the plan limit, and the limits they save.
import type { Router } from "./http.ts"
import { usageThisCycle } from "./ledger-client.ts"
import { limitOf, overagePrice, saveLimit } from "./limits.ts"

export function usageRoutes(router: Router): void {
  router.get("/v1/usage", async (req) => {
    const account = req.auth.account
    const used = await usageThisCycle(account.id)
    const meters = Object.entries(used).map(([meter, units]) => {
      const limit = limitOf(account, meter)
      const share = limit === null ? null : units / limit
      return { meter, used: units, limit, share, overagePrice: overagePrice(account, meter) }
    })
    return { cycle: account.cycle.id, meters }
  })

  router.put("/v1/limits/:meter", async (req) => {
    await saveLimit(req.auth.account, req.params.meter, req.body.units, Date.now())
    return { saved: true }
  })
}
`,
    },
    {
      path: "services/billing/src/limits.ts",
      tasks: ["T15"],
      hunks: [
        {
          at: [1, 1],
          lines: `
 import type { Account } from "./accounts.ts"
+import { OVERAGE_CENTS_PER_THOUSAND, PLAN_LIMITS } from "./generated/plan-limits.ts"
+import { WINDOW_MS, windowStart } from "./windows.ts"

-export function remaining(account: Account) {
-  return account.limit
+/** The account's limit on a meter: its saved one once it applies, else its plan's; null for none. */
+export function limitOf(account: Account, meter: string, now = Date.now()): number | null {
+  const saved = account.limits[meter]
+  if (saved !== undefined && saved.from <= now) return saved.units
+  return PLAN_LIMITS[account.plan]?.[meter] ?? null
 }
+
+/** A limit saved mid-window applies from the next window, so no window is judged by two limits. */
+export const limitFrom = (savedAt: number): number => windowStart(savedAt) + WINDOW_MS
+
+export const overagePrice = (account: Account, meter: string): number | null =>
+  OVERAGE_CENTS_PER_THOUSAND[account.plan]?.[meter] ?? null
`,
        },
      ],
    },
    {
      path: "apps/web/src/pages/PlanAndLimits.tsx",
      tasks: ["T14"],
      added: `
import { useState } from "react"
import { saveLimit, useUsage } from "../api/limits.ts"
import { UsageBar } from "../components/UsageBar.tsx"

export function PlanAndLimits() {
  const usage = useUsage()
  const [draft, setDraft] = useState<Record<string, string>>({})
  if (usage.data === undefined) return <p>Loading your usage…</p>
  return (
    <section aria-labelledby="limits-title">
      <h1 id="limits-title">Plan and limits</h1>
      {usage.data.meters.map((m) => (
        <form key={m.meter} onSubmit={(e) => (e.preventDefault(), void saveLimit(m.meter, Number(draft[m.meter])))}>
          <UsageBar usage={m} />
          <label>
            Monthly limit
            <input inputMode="numeric" value={draft[m.meter] ?? String(m.limit ?? "")} onChange={(e) => setDraft({ ...draft, [m.meter]: e.target.value })} />
          </label>
          <button type="submit">Save limit</button>
          <p className="hint">A new limit applies from the next five-minute window.</p>
        </form>
      ))}
    </section>
  )
}
`,
    },
    {
      path: "tests/web/plan-and-limits.test.tsx",
      tasks: ["T14"],
      added: `
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, test } from "vitest"
import { PlanAndLimits } from "../../apps/web/src/pages/PlanAndLimits.tsx"
import { requests, withUsage } from "../fixtures/web.tsx"

const requestsUsed = { meter: "requests", used: 121_604, limit: 150_000, share: 0.81, overagePrice: 800 }

test("the page shows use per meter against the limit", async () => {
  render(withUsage(<PlanAndLimits />, [requestsUsed]))
  expect(await screen.findByText("121,604 of 150,000 requests")).toBeTruthy()
})

test("saving a limit sends it for that meter", async () => {
  render(withUsage(<PlanAndLimits />, [requestsUsed]))
  fireEvent.change(await screen.findByLabelText("Monthly limit"), { target: { value: "200000" } })
  fireEvent.click(screen.getByRole("button", { name: "Save limit" }))
  expect(requests.last()).toEqual({ method: "PUT", path: "/v1/limits/requests", body: { units: 200_000 } })
})
`,
    },
    {
      path: "apps/web/src/api/limits.ts",
      tasks: ["T14"],
      added: `
import { useQuery } from "@tanstack/react-query"
import { api } from "./client.ts"

export type MeterUsage = {
  meter: string
  used: number
  limit: number | null
  share: number | null
  overagePrice: number | null
}

export const useUsage = () =>
  useQuery({
    queryKey: ["usage"],
    queryFn: () => api.get<{ cycle: string; meters: MeterUsage[] }>("/v1/usage"),
    refetchInterval: 60_000,
  })

export async function saveLimit(meter: string, units: number): Promise<void> {
  if (!Number.isInteger(units) || units <= 0) throw new Error("A limit is a whole number above zero.")
  await api.put("/v1/limits/" + encodeURIComponent(meter), { units })
}
`,
    },
    {
      path: "services/billing/src/generated/plan-limits.ts",
      tasks: ["T13"],
      added: `
// Generated by scripts/rates.ts from finance/plan-limits.csv. Do not edit by hand.
// The monthly limit per plan and meter (null: no limit), and the overage price past it.

export const PLAN_LIMITS: Record<string, Record<string, number | null>> = {
  starter: { requests: 10_000 },
  growth: { requests: 150_000 },
  scale: { requests: null },
}

export const OVERAGE_CENTS_PER_THOUSAND: Record<string, Record<string, number>> = {
  starter: { requests: 950 },
  growth: { requests: 800 },
  scale: { requests: 640 },
}
`,
    },
    {
      path: "tests/billing/limits.test.ts",
      tasks: ["T15"],
      added: `
import { expect, test } from "vitest"
import { limitFrom, limitOf } from "../../services/billing/src/limits.ts"
import { accountOn } from "../fixtures/accounts.ts"

const savedAt = Date.parse("2026-10-07T09:02:00Z")

test("without a saved limit the plan's limit applies", () => {
  expect(limitOf(accountOn("growth"), "requests", savedAt)).toBe(150_000)
})

test("a limit saved mid-window applies from the next window", () => {
  const account = accountOn("growth", { requests: { units: 200_000, from: limitFrom(savedAt) } })
  expect(limitOf(account, "requests", savedAt + 60_000)).toBe(150_000)
  expect(limitOf(account, "requests", Date.parse("2026-10-07T09:05:00Z"))).toBe(200_000)
})
`,
    },
    {
      path: "services/billing/src/alerts.ts",
      tasks: ["T16"],
      added: `
// Limit alerts at 80 % and at 100 % of a meter's limit, each at most once per billing cycle. The
// 100 % alert names the overage price, so the customer knows what further use costs.
import type { Account } from "./accounts.ts"
import { alertEmail } from "./alert-email.ts"
import { limitOf, overagePrice } from "./limits.ts"
import { mailer } from "./mailer.ts"

export const THRESHOLDS = [0.8, 1] as const

export type SentAlerts = { claim(key: string): Promise<boolean> }

export async function checkAlerts(account: Account, meter: string, used: number, sent: SentAlerts) {
  const limit = limitOf(account, meter)
  if (limit === null) return
  for (const threshold of THRESHOLDS) {
    if (used < limit * threshold) continue
    // The key holds the cycle, so a threshold alerts once per cycle however often it is crossed.
    if (!(await sent.claim([account.id, meter, account.cycle.id, threshold].join(":")))) continue
    const overage = threshold === 1 ? overagePrice(account, meter) : null
    await mailer.send(alertEmail({ account, meter, used, limit, threshold, overage }))
  }
}
`,
    },
    {
      path: "services/billing/src/alert-email.ts",
      tasks: ["T16"],
      added: `
import type { Account } from "./accounts.ts"
import { formatCents, formatUnits } from "./format.ts"

type Alert = {
  account: Account
  meter: string
  used: number
  limit: number
  threshold: number
  overage: number | null
}

export function alertEmail(a: Alert): Email {
  const subject = "You have used " + Math.round(a.threshold * 100) + " % of your " + a.meter + " limit"
  const used = formatUnits(a.used) + " of " + formatUnits(a.limit) + " " + a.meter
  const next =
    a.overage === null
      ? "You can raise the limit on the Plan and limits page."
      : "Further use is billed at " + formatCents(a.overage) + " per thousand " + a.meter + "."
  const text = ["Your account " + a.account.name + " has used " + used + " this cycle.", next]
  return { to: a.account.billingContact, subject, text: text.join("\\n\\n") }
}
`,
    },
    {
      path: "apps/web/src/components/LimitAlert.tsx",
      tasks: ["T17"],
      added: `
import type { MeterUsage } from "../api/limits.ts"
import { formatCents } from "../format.ts"

/** The alert above a meter at 80 % or at 100 % of its limit; nothing below 80 %. */
export function LimitAlert({ usage }: { usage: MeterUsage }) {
  if (usage.share === null || usage.share < 0.8) return null
  if (usage.share < 1)
    return (
      <p role="status" className="alert">
        You have used {Math.floor(usage.share * 100)} % of your {usage.meter} limit.
      </p>
    )
  return (
    <p role="status" className="alert alert-full">
      You have reached your {usage.meter} limit.
      {usage.overagePrice === null
        ? null
        : " Further use costs " + formatCents(usage.overagePrice) + " per thousand."}
    </p>
  )
}
`,
    },
    {
      path: "apps/web/src/components/UsageBar.tsx",
      tasks: ["T17"],
      hunks: [
        {
          at: [1, 1],
          lines: `
 import type { MeterUsage } from "../api/limits.ts"
 import { formatUnits } from "../format.ts"
+import { LimitAlert } from "./LimitAlert.tsx"

 export function UsageBar({ usage }: { usage: MeterUsage }) {
   const { meter, used, limit } = usage
+  const near = usage.share !== null && usage.share >= 0.8
   return (
-    <div className="usage-bar">
+    <div className={near ? "usage-bar usage-bar-near" : "usage-bar"}>
+      <LimitAlert usage={usage} />
       <span>
         {formatUnits(used)} of {limit === null ? "no limit" : formatUnits(limit)} {meter}
       </span>
-      <meter min={0} max={limit ?? used} value={used} />
+      <meter min={0} max={limit ?? used} value={used} high={limit === null ? undefined : limit * 0.8} />
     </div>
   )
 }
`,
        },
      ],
    },
    {
      path: "tests/billing/alerts.test.ts",
      tasks: ["T16"],
      added: `
import { beforeEach, expect, test } from "vitest"
import { checkAlerts } from "../../services/billing/src/alerts.ts"
import { accountOn, mailbox, memorySent } from "../fixtures/accounts.ts"

const account = accountOn("growth", { requests: { units: 150_000, from: 0 } })

beforeEach(mailbox.clear)

test("crossing 80 % sends one alert per cycle", async () => {
  const sent = memorySent()
  await checkAlerts(account, "requests", 121_604, sent)
  await checkAlerts(account, "requests", 130_000, sent)
  expect(mailbox.subjects()).toEqual(["You have used 80 % of your requests limit"])
})

test("the 100 % alert names the overage price", async () => {
  await checkAlerts(account, "requests", 150_000, memorySent())
  expect(mailbox.last()?.text).toContain("Further use is billed at $8.00 per thousand requests.")
})
`,
    },
    {
      path: "services/gateway/src/request-cap.ts",
      tasks: ["T18"],
      added: `
// The end of the extra: 50 % above an account's limit the gateway answers 429 until the month ends.
// The count is the last five-minute total, so no request waits for a lookup.
import type { Usage } from "./usage-cache.ts"

const EXTRA = 1.5

export function overCap(usage: Usage): boolean {
  return usage.limit !== null && usage.used >= usage.limit * EXTRA
}

export const refused = (usage: Usage): Response =>
  Response.json(
    { error: "too_many_requests", limit: usage.limit, used: usage.used, resets: usage.monthEnds },
    { status: 429, headers: { "retry-after": String(usage.secondsLeft) } },
  )
`,
    },
    {
      path: "services/ledger/src/invoice-lines.ts",
      tasks: ["T19"],
      hunks: [
        {
          at: [12, 12],
          lines: `
 export type UsageLine = {
   kind: "usage"
   meter: string
   units: number
+  /** The ledger keys of the usage windows this line bills. */
+  windows: string[]
 }
`,
        },
        {
          at: [40, 42],
          lines: `
 /** Turns a cycle's usage entries into invoice lines, one per meter. */
 export function usageLinesOf(entries: UsageEntry[]): UsageLine[] {
-  const units = new Map<string, number>()
-  for (const e of entries) units.set(e.meter, (units.get(e.meter) ?? 0) + e.units)
-  return [...units].map(([meter, total]) => ({ kind: "usage", meter, units: total }))
+  const byMeter = new Map<string, UsageLine>()
+  for (const e of entries) {
+    const line = byMeter.get(e.meter) ?? { kind: "usage", meter: e.meter, units: 0, windows: [] }
+    line.units += e.units
+    // The line keeps the key of every window it bills, so it traces back to them.
+    line.windows.push(e.key)
+    byMeter.set(e.meter, line)
+  }
+  return [...byMeter.values()]
 }
`,
        },
      ],
    },
    {
      path: "apps/admin/src/invoices/InvoiceLine.tsx",
      tasks: ["T20"],
      hunks: [
        {
          at: [1, 1],
          lines: `
 import type { InvoiceLine } from "@acme/billing"
+import { useState } from "react"
 import { formatCents } from "../format.ts"
+import { LineWindows } from "./LineWindows.tsx"
`,
        },
        {
          at: [9, 11],
          lines: `
 export function InvoiceLineRow({ line }: { line: InvoiceLine }) {
+  const [open, setOpen] = useState(false)
   return (
-    <tr>
-      <td>{line.description}</td>
-      <td className="num">{formatCents(line.amount)}</td>
-    </tr>
+    <>
+      <tr>
+        <td>{line.description}</td>
+        <td className="num">{formatCents(line.amount)}</td>
+        <td>
+          {line.kind === "usage" ? (
+            <button type="button" onClick={() => setOpen(!open)}>
+              {open ? "Hide windows" : "Show windows"}
+            </button>
+          ) : null}
+        </td>
+      </tr>
+      {open && line.kind === "usage" ? <LineWindows windows={line.windows} /> : null}
+    </>
   )
 }
`,
        },
      ],
    },
    {
      path: "apps/admin/src/invoices/LineWindows.tsx",
      tasks: ["T20"],
      added: `
import { useQuery } from "@tanstack/react-query"
import { api } from "../api.ts"
import { formatUnits } from "../format.ts"

/** The usage windows behind one invoice line: start, region and units, as the ledger wrote them. */
export function LineWindows({ windows }: { windows: string[] }) {
  const rows = useQuery({ queryKey: ["windows", windows], queryFn: () => api.ledgerWindows(windows) })
  if (rows.data === undefined) return <tr><td colSpan={3}>Loading {windows.length} windows…</td></tr>
  return (
    <tr className="line-windows">
      <td colSpan={3}>
        <table aria-label="Usage windows behind this line">
          <thead>
            <tr><th>Window start (UTC)</th><th>Region</th><th className="num">Units</th></tr>
          </thead>
          <tbody>
            {rows.data.map((w) => (
              <tr key={w.key}><td>{w.start}</td><td>{w.region}</td><td className="num">{formatUnits(w.units)}</td></tr>
            ))}
          </tbody>
        </table>
      </td>
    </tr>
  )
}
`,
    },
    {
      path: "tests/ledger/invoice-lines.test.ts",
      tasks: ["T19"],
      added: `
import { expect, test } from "vitest"
import { usageLinesOf } from "../../services/ledger/src/invoice-lines.ts"

const nine = "acct_42:requests:eu-west-1:1791363600000"
const nineFive = "acct_42:requests:eu-west-1:1791363900000"
const embed = "acct_42:storage:eu-west-1:1791363600000"
const entry = (key: string, units: number) =>
  ({ key, account: "acct_42", meter: key.split(":")[1] ?? "", units, windowStart: "" })

test("each invoice line lists the windows it bills", () => {
  const lines = usageLinesOf([entry(nine, 120), entry(nineFive, 80), entry(embed, 40)])
  expect(lines).toEqual([
    { kind: "usage", meter: "requests", units: 200, windows: [nine, nineFive] },
    { kind: "usage", meter: "storage", units: 40, windows: [embed] },
  ])
})
`,
    },
    {
      path: "tests/admin/line-windows.test.tsx",
      tasks: ["T20"],
      added: `
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, test } from "vitest"
import { InvoiceLineRow } from "../../apps/admin/src/invoices/InvoiceLine.tsx"
import { inTable, withLedger } from "../fixtures/admin.tsx"

const usage = { kind: "usage" as const, description: "Requests, October", amount: 110_656, meter: "requests", units: 138_320, windows: ["w1", "w2"] }
const seats = { kind: "seats" as const, description: "12 seats", amount: 36_000 }

test("Show windows lists the windows behind a usage line", async () => {
  render(withLedger(inTable(<InvoiceLineRow line={usage} />)))
  fireEvent.click(screen.getByRole("button", { name: "Show windows" }))
  const table = await screen.findByRole("table", { name: "Usage windows behind this line" })
  expect(table.querySelectorAll("tbody tr")).toHaveLength(2)
})

test("a seat line has no windows to show", () => {
  render(withLedger(inTable(<InvoiceLineRow line={seats} />)))
  expect(screen.queryByRole("button", { name: "Show windows" })).toBeNull()
})
`,
    },
  ],
  4: [
    {
      path: "services/billing/src/pricing.ts",
      tasks: ["T21"],
      hunks: [
        {
          at: [1, 1],
          lines: `
 import type { Account, Plan } from "./accounts.ts"
+import { USAGE_RATES } from "./generated/usage-rates.ts"
 import type { Cents, InvoiceLine } from "./invoice.ts"
`,
        },
        {
          at: [86, 87],
          lines: `
   return lines
 }
+
+/** Prices a cycle's usage on one meter at the published tiers, after the plan's free allowance. */
+export function priceUsage(units: number, meter: string, plan: Plan): Cents {
+  const tiers = USAGE_RATES[plan.id]?.[meter]
+  if (tiers === undefined) throw new Error("No usage rates for " + plan.id + " / " + meter)
+  let left = Math.max(0, units - plan.allowance(meter))
+  let cents = 0
+  for (const tier of tiers) {
+    const inTier = Math.min(left, tier.upTo - tier.from)
+    cents += (inTier * tier.centsPerThousand) / 1000
+    left -= inTier
+  }
+  return cents
+}
`,
        },
      ],
    },
    {
      path: "services/billing/src/generated/usage-rates.ts",
      tasks: ["T21"],
      added: `
// Generated by scripts/rates.ts from finance/usage-rates.csv. Do not edit by hand.
// Tiers in cents per thousand units, per plan and meter.

export type UsageTier = { from: number; upTo: number; centsPerThousand: number }

export const USAGE_RATES: Record<string, Record<string, UsageTier[]>> = {
  growth: {
    requests: [
      { from: 0, upTo: 1_000_000, centsPerThousand: 800 },
      { from: 1_000_000, upTo: Number.POSITIVE_INFINITY, centsPerThousand: 640 },
    ],
  },
  scale: {
    requests: [{ from: 0, upTo: Number.POSITIVE_INFINITY, centsPerThousand: 640 }],
  },
}
`,
    },
    {
      path: "services/billing/src/outbox.ts",
      tasks: ["T22"],
      hunks: [
        {
          at: [52, 52],
          lines: `
 /** Queues an invoice for Stripe; the worker sends it once, with the invoice id as idempotency key. */
 export async function enqueue(tx: Tx, invoice: Invoice): Promise<void> {
-  await tx.insert("invoice_outbox", { id: invoice.id, body: toStripe(invoice), state: "pending" })
+  await tx.insert("invoice_outbox", {
+    id: invoice.id,
+    body: toStripe(invoice),
+    state: "pending",
+    // Usage lines ride on the invoice's own row, so an invoice and its usage reach Stripe together.
+    usageLines: invoice.lines.filter((line) => line.kind === "usage").length,
+  })
 }
+
+export const usageLineToStripe = (line: UsageLine): StripeLineItem => ({
+  price: line.stripePrice,
+  quantity: line.units,
+  metadata: { meter: line.meter, period: line.period },
+})
`,
        },
      ],
    },
    {
      path: "services/invoicing/src/proration.ts",
      tasks: ["T23"],
      hunks: [
        {
          at: [20, 20],
          lines: `
 /** The share of a cycle a plan was active, in days. */
 export const activeShare = (from: Date, to: Date, cycle: Cycle): number =>
   daysBetween(from, to) / cycle.days

-export function prorate(line: InvoiceLine, share: number): InvoiceLine {
-  return { ...line, amount: line.amount * share }
-}
+/**
+ * A mid-cycle plan change: each period is priced at its own plan's tiers, with the free allowance
+ * prorated, and rounded to the cent per line, half up, as the seat invoices are.
+ */
+export function prorateUsage(periods: PlanPeriod[], cycle: Cycle): UsageLine[] {
+  return periods.map((period) => {
+    const plan = withAllowanceShare(period.plan, activeShare(period.from, period.to, cycle))
+    const cents = priceUsage(period.units, period.meter, plan)
+    return { kind: "usage", meter: period.meter, units: period.units, amount: roundHalfUpToCent(cents) }
+  })
+}
`,
        },
      ],
    },
    {
      path: "tests/billing/pricing.test.ts",
      tasks: ["T21"],
      added: `
import { expect, test } from "vitest"
import { priceUsage } from "../../services/billing/src/pricing.ts"
import { growthPlan } from "../fixtures/plans.ts"

// The expected amounts are worked out by hand from the published tiers, not read from the table.
test("usage inside the free allowance costs nothing", () => {
  expect(priceUsage(10_000, "requests", growthPlan({ allowance: 10_000 }))).toBe(0)
})

test("usage across a tier boundary is priced in both tiers", () => {
  // 1,000,000 at $8.00 per thousand, then 500,000 at $6.40 per thousand
  expect(priceUsage(1_500_000, "requests", growthPlan({ allowance: 0 }))).toBe(1_120_000)
})
`,
    },
    {
      path: "tests/invoicing/proration.test.ts",
      tasks: ["T23"],
      added: `
import { expect, test } from "vitest"
import { prorateUsage } from "../../services/invoicing/src/proration.ts"
import { october, period } from "../fixtures/cycles.ts"

test("a mid-cycle upgrade bills each period at its own plan's tiers", () => {
  const lines = prorateUsage(
    [
      period("growth", "2026-10-01", "2026-10-16", 600_000),
      period("scale", "2026-10-16", "2026-11-01", 900_000),
    ],
    october,
  )
  expect(lines.map((line) => line.amount)).toEqual([24_000, 27_000])
})

test("each line is rounded to the cent", () => {
  const [line] = prorateUsage([period("growth", "2026-10-01", "2026-10-02", 1_234)], october)
  expect(line?.amount).toBe(49)
})
`,
    },
    {
      path: "services/invoicing/src/build-invoice.ts",
      tasks: ["T25"],
      hunks: [
        {
          at: [31, 31],
          lines: `
 export async function buildInvoice(account: Account, cycle: Cycle): Promise<Invoice> {
-  const lines = [...seatLines(account, cycle), ...(await usageLines(account, cycle))]
-  return { account: account.id, cycle: cycle.id, lines }
+  const seats = seatLines(account, cycle)
+  // Seat accounts never take the usage path: their invoice stays the one they know, line for line.
+  if (account.billingMode === "seats") return invoiceOf(account, cycle, seats)
+  return invoiceOf(account, cycle, [...seats, ...(await usageLines(account, cycle))])
 }
+
+const invoiceOf = (account: Account, cycle: Cycle, lines: InvoiceLine[]): Invoice => ({
+  account: account.id,
+  cycle: cycle.id,
+  lines,
+})
`,
        },
      ],
    },
    {
      path: "services/billing/src/accounts.ts",
      tasks: ["T25"],
      hunks: [
        {
          at: [8, 8],
          lines: `
 export type Account = {
   id: string
   name: string
   plan: PlanId
   seats: number
+  /** How the account pays. Every account stays on seats until Finance moves it at renewal. */
+  billingMode: BillingMode
 }
+
+export type BillingMode = "seats" | "usage"

 export function accountFrom(row: AccountRow): Account {
-  return { id: row.id, name: row.name, plan: row.plan_id, seats: row.seats }
+  return {
+    id: row.id,
+    name: row.name,
+    plan: row.plan_id,
+    seats: row.seats,
+    billingMode: row.billing_mode ?? "seats",
+  }
 }
`,
        },
      ],
    },
    {
      path: "tests/invoicing/seat-invoices.test.ts",
      tasks: ["T24"],
      added: `
import { readFile } from "node:fs/promises"
import { expect, test } from "vitest"
import { buildInvoice } from "../../services/invoicing/src/build-invoice.ts"
import { renderInvoiceText } from "../../services/invoicing/src/render.ts"
import { seatAccounts, september, spyOnLedger } from "../fixtures/seat-accounts.ts"

// Last month's seat invoices, as Stripe received them, are the reference: byte for byte.
for (const account of seatAccounts) {
  test("the seat invoice of " + account.name + " is unchanged", async () => {
    const invoice = await buildInvoice(account, september)
    const reference = await readFile("tests/fixtures/invoices/" + account.id + "-2026-09.txt", "utf8")
    expect(renderInvoiceText(invoice)).toBe(reference)
  })
}

test("a seat account never reads the usage ledger", async () => {
  const ledger = spyOnLedger()
  await buildInvoice(seatAccounts[0], september)
  expect(ledger.reads).toBe(0)
})
`,
    },
    {
      path: "tests/fixtures/seat-accounts.ts",
      tasks: ["T24"],
      added: `
// Three seat accounts as production holds them, and September, the cycle their reference invoices
// were sent for. The references live next to this file, as Stripe received them.
import type { Account } from "../../services/billing/src/accounts.ts"
import { ledgerClient } from "../../services/invoicing/src/ledger-client.ts"
import { cycleOf } from "./cycles.ts"

const seatAccount = (id: string, name: string, seats: number): Account =>
  ({ id, name, plan: "team", seats, billingMode: "seats" }) as Account

export const seatAccounts = [
  seatAccount("acct_11", "Northwind Studio", 12),
  seatAccount("acct_27", "Harbor Analytics", 48),
  seatAccount("acct_63", "Juniper Health", 230),
] as const

export const september = cycleOf("2026-09-01", "2026-10-01")

/** Counts the usage ledger's reads while a test runs. */
export function spyOnLedger(): { reads: number } {
  const spy = { reads: 0 }
  const read = ledgerClient.usageFor
  ledgerClient.usageFor = (...args) => (spy.reads++, read(...args))
  return spy
}
`,
    },
    {
      path: "apps/admin/src/accounts/billing-mode.ts",
      tasks: ["T26", "T28"],
      hunks: [
        {
          at: [1, 1],
          lines: `
-import type { Account, BillingMode } from "@acme/billing"
+import { type Account, type BillingMode, audit } from "@acme/billing"
 import { accounts } from "../api.ts"
+import { requireRole, type User } from "../auth.ts"

-export async function changeMode(account: Account, mode: BillingMode) {
-  await accounts.update(account.id, { mode })
+/** Finance moves an account between seats and usage; the switch applies at the next renewal. */
+export async function changeMode(actor: User, account: Account, mode: BillingMode): Promise<void> {
+  requireRole(actor, "finance")
+  if (account.billingMode === mode) return
+  const effectiveAt = account.nextRenewal
+  // One transaction: no switch is scheduled without its audit entry.
+  await accounts.transaction(async (tx) => {
+    await accounts.schedule(tx, account.id, { billingMode: mode, effectiveAt })
+    await audit.write(tx, {
+      actor: actor.id,
+      action: "billing-mode.switch",
+      account: account.id,
+      from: account.billingMode,
+      to: mode,
+      effectiveAt,
+    })
+  })
 }
`,
        },
      ],
    },
    {
      path: "apps/admin/src/accounts/BillingMode.tsx",
      tasks: ["T27"],
      added: `
import type { Account, BillingMode as Mode } from "@acme/billing"
import { useState } from "react"
import { switchMode } from "../api.ts"
import { useMe } from "../auth.ts"
import { InvoicePreview } from "./InvoicePreview.tsx"

export function BillingMode({ account }: { account: Account }) {
  const finance = useMe().roles.includes("finance")
  const [next, setNext] = useState<Mode>(account.scheduledMode ?? account.billingMode)
  return (
    <fieldset className="billing-mode" disabled={!finance}>
      <legend>Account billing</legend>
      <p>Current billing: {account.billingMode === "seats" ? "Seats" : "Usage"}</p>
      <label>
        Next billing cycle
        <select value={next} onChange={(e) => setNext(e.target.value as Mode)}>
          <option value="seats">Seats</option>
          <option value="usage">Usage</option>
        </select>
      </label>
      <InvoicePreview account={account} />
      <button type="button" onClick={() => void switchMode(account.id, next)}>Switch at renewal</button>
    </fieldset>
  )
}
`,
    },
    {
      path: "apps/admin/src/accounts/InvoicePreview.tsx",
      tasks: ["T27"],
      added: `
import type { Account } from "@acme/billing"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { api } from "../api.ts"
import { formatCents } from "../format.ts"

/** The next cycle's seat and usage invoices side by side, so Finance sees what a switch changes. */
export function InvoicePreview({ account }: { account: Account }) {
  const [open, setOpen] = useState(false)
  const previews = useQuery({
    queryKey: ["invoice-preview", account.id],
    queryFn: () => api.previewInvoices(account.id),
    enabled: open,
  })
  if (!open) return <button type="button" onClick={() => setOpen(true)}>Preview invoices</button>
  return (
    <div className="invoice-preview" aria-busy={previews.data === undefined}>
      {previews.data?.map((p) => (
        <section key={p.mode} aria-label={p.mode === "seats" ? "Seat invoice" : "Usage invoice"}>
          <h3>{p.mode === "seats" ? "Seats" : "Usage"}: {formatCents(p.total)}</h3>
        </section>
      ))}
    </div>
  )
}
`,
    },
    {
      path: "apps/admin/src/accounts/AccountPage.tsx",
      tasks: ["T27"],
      hunks: [
        {
          at: [4, 4],
          lines: `
 import { BillingContact } from "./BillingContact.tsx"
+import { BillingMode } from "./BillingMode.tsx"
 import { CurrentPlan } from "./CurrentPlan.tsx"
`,
        },
        {
          at: [27, 28],
          lines: `
 export function AccountPage({ id }: { id: string }) {
-  const account = useAccount(id)
+  // The scheduled mode comes with the account, so the field shows the next cycle's mode.
+  const account = useAccount(id, { include: ["scheduledMode", "nextRenewal"] })
   if (account === undefined) return <Loading />
`,
        },
        {
          at: [38, 40],
          lines: `
       <CurrentPlan account={account} />
+      {/* Finance switches the billing mode here; the switch applies at the next cycle. */}
+      <BillingMode account={account} />
       <BillingContact account={account} />
`,
        },
      ],
    },
    {
      path: "services/invoicing/src/preview.ts",
      tasks: ["T27"],
      added: `
// Both invoices of an account's next cycle, seats and usage, priced from the current cycle's
// ledger. Nothing is written and nothing reaches the outbox.
import type { Account, BillingMode } from "@acme/billing"
import { buildInvoice } from "./build-invoice.ts"
import { nextCycleOf } from "./cycles.ts"

export type InvoicePreview = { mode: BillingMode; total: number; lines: InvoiceLine[] }

export async function previewBoth(account: Account): Promise<InvoicePreview[]> {
  const cycle = nextCycleOf(account)
  const priced = async (mode: BillingMode): Promise<InvoicePreview> => {
    const invoice = await buildInvoice({ ...account, billingMode: mode }, cycle)
    const total = invoice.lines.reduce((sum, line) => sum + line.amount, 0)
    return { mode, total, lines: invoice.lines }
  }
  return Promise.all([priced("seats"), priced("usage")])
}
`,
    },
    {
      path: "services/billing/src/audit.ts",
      tasks: ["T28"],
      hunks: [
        {
          at: [10, 10],
          lines: `
 export type AuditAction =
   | "plan.change"
   | "seats.change"
+  | "billing-mode.switch"

-export async function write(entry: AuditEntry): Promise<void> {
-  await db.insert("audit_log", entry)
+/** Writes an audit entry in the transaction of the change it records. */
+export async function write(tx: Tx, entry: AuditEntry): Promise<void> {
+  if (entry.action === "billing-mode.switch" && entry.from === entry.to) {
+    throw new Error("A billing-mode switch changes the mode.")
+  }
+  await tx.insert("audit_log", { ...entry, at: new Date().toISOString() })
 }
`,
        },
      ],
    },
    {
      path: "tests/admin/billing-mode.test.ts",
      tasks: ["T26", "T28"],
      added: `
import { expect, test } from "vitest"
import { changeMode } from "../../apps/admin/src/accounts/billing-mode.ts"
import { auditLog, scheduled, seatAccount, user } from "../fixtures/admin.ts"

test("Finance moves a seat account to usage at the next renewal", async () => {
  await changeMode(user("finance"), seatAccount, "usage")
  expect(scheduled(seatAccount.id)).toEqual({ billingMode: "usage", effectiveAt: seatAccount.nextRenewal })
})

test("every switch leaves an audit entry", async () => {
  await changeMode(user("finance"), seatAccount, "usage")
  expect(auditLog.last()).toMatchObject({ action: "billing-mode.switch", from: "seats", to: "usage" })
})

test("a support login cannot switch the billing mode", async () => {
  await expect(changeMode(user("support"), seatAccount, "usage")).rejects.toThrow("finance")
  expect(scheduled(seatAccount.id)).toBeUndefined()
  expect(auditLog.last()).toBeUndefined()
})
`,
    },
    {
      path: "services/gateway/src/publish.ts",
      tasks: ["T29"],
      hunks: [
        {
          at: [1, 1],
          lines: `
 import { producer } from "./kafka.ts"
-import type { MeterEvent } from "./meter.ts"
`,
        },
        {
          at: [22, 21],
          lines: `
 export function publish(topic: string, message: Message): void {
   producer.send({ topic, messages: [message] })
 }
-
-/** Sends a meter event straight to Kafka. meter() now sends it, and buffers it through an outage. */
-export function publishUsage(event: MeterEvent): void {
-  publish("meter-events", {
-    key: event.account,
-    value: JSON.stringify(event),
-    headers: { "x-request-id": event.key },
-  })
-}
`,
        },
      ],
    },
    {
      path: "services/invoicing/src/generated/flat-rates.ts",
      tasks: ["T29"],
      deleted: `
// Generated by scripts/rates.ts from finance/flat-rates.csv. Do not edit by hand.

export const FLAT_RATES: Record<string, number> = {
  requests: 0.8,
  storage: 0.05,
}
`,
    },
    {
      path: "services/invoicing/src/flat-rate.ts",
      tasks: ["T29"],
      deleted: `
// Usage at one flat rate per meter, for the API pilot accounts. The tiers replace it.
import { FLAT_RATES } from "./generated/flat-rates.ts"
import type { UsageWindow } from "./types.ts"

export function charge(window: UsageWindow): number {
  return window.units * (FLAT_RATES[window.meter] ?? 0)
}
`,
    },
    {
      path: "services/billing/src/index.ts",
      tasks: ["T29"],
      hunks: [
        {
          at: [1, 1],
          lines: `
 export * from "./accounts.ts"
+export * from "./alerts.ts"
 export * from "./audit.ts"
 export * from "./limits.ts"
 export * from "./outbox.ts"
-export { priceUsage } from "./pricing.ts"
-export { priceSeats } from "./pricing.ts"
-export { charge } from "./flat-rate-bridge.ts"
+export { priceSeats, priceUsage } from "./pricing.ts"
+export { usageRoutes } from "./usage-api.ts"
`,
        },
      ],
    },
    {
      path: "tests/invoicing/flat-rate.test.ts",
      tasks: ["T29"],
      deleted: `
import { expect, test } from "vitest"
import { charge } from "../../services/invoicing/src/flat-rate.ts"

test("a window is charged at its meter's flat rate", () => {
  expect(charge({ meter: "requests", units: 1_000 })).toBe(800)
})
`,
    },
    {
      path: "tests/integration/billing.test.ts",
      tasks: ["T29"],
      hunks: [
        {
          at: [18, 18],
          lines: `
 describe("billing end to end", () => {
-  test("a pilot account is charged the flat rate", async () => {
-    const s = await stack.start({ account: pilotAccount })
-    await s.gateway.post("/v1/messages")
-    await s.clock.advance("5m")
-    expect(await s.invoices.draft(pilotAccount.id)).toMatchObject({ total: 40 })
-  })
+  test("a request is metered, windowed, written once and billed on the draft invoice", async () => {
+    const s = await stack.start({ account: usageAccount })
+    await s.gateway.post("/v1/messages", { headers: { "x-request-id": "req_e2e" } })
+    await s.clock.advance("5m")
+    const draft = await s.invoices.draft(usageAccount.id)
+    const [line] = draft.lines.filter((l) => l.kind === "usage")
+    expect(line).toMatchObject({ meter: "POST /v1/messages", units: 1 })
+    expect(line?.windows).toHaveLength(1)
+  })

   test("a seat account's draft invoice has no usage lines", async () => {
`,
        },
      ],
    },
  ],
}

/** A template's lines, without the newline after its opening and before its closing backtick. */
const linesOf = (text: string): string[] => text.replace(/^\n/, "").replace(/\n$/, "").split("\n")

/** The marked lines of one hunk: an empty line is an unchanged empty line. */
const marked = (hunk: Hunk): string[] =>
  linesOf(hunk.lines).map((line) => (line === "" ? " " : line))

type Drawn = { status: "A" | "M" | "D"; headers: string[]; body: string[] }

function drawn(change: Change): Drawn {
  if ("added" in change) {
    const body = linesOf(change.added).map((line) => `+${line}`)
    return {
      status: "A",
      headers: ["new file mode 100644", "--- /dev/null", `+++ b/${change.path}`],
      body: [`@@ -0,0 +1,${body.length} @@`, ...body],
    }
  }
  if ("deleted" in change) {
    const body = linesOf(change.deleted).map((line) => `-${line}`)
    return {
      status: "D",
      headers: ["deleted file mode 100644", `--- a/${change.path}`, "+++ /dev/null"],
      body: [`@@ -1,${body.length} +0,0 @@`, ...body],
    }
  }
  const body = change.hunks.flatMap((hunk) => {
    const lines = marked(hunk)
    const before = lines.filter((line) => !line.startsWith("+")).length
    const after = lines.filter((line) => !line.startsWith("-")).length
    return [`@@ -${hunk.at[0]},${before} +${hunk.at[1]},${after} @@`, ...lines]
  })
  return { status: "M", headers: [`--- a/${change.path}`, `+++ b/${change.path}`], body }
}

const count = (body: string[], mark: "+" | "-") =>
  body.filter((line) => line.startsWith(mark) && !line.startsWith("@@")).length

/** Changes as the code viewer lists them, sources first and the tests that prove them after. */
export const changeRows = (changes: readonly Change[]): WalkFile[] =>
  changes.map((change): WalkFile => {
    const { status, body } = drawn(change)
    return {
      path: change.path,
      status,
      additions: count(body, "+"),
      deletions: count(body, "-"),
      tasks: change.tasks,
    }
  })

/** The unified diff of one of these files, or undefined for a path they do not change. */
export function changeDiff(changes: readonly Change[], path: string): string | undefined {
  const change = changes.find((c) => c.path === path)
  if (change === undefined) return undefined
  const { headers, body } = drawn(change)
  return [`diff --git a/${path} b/${path}`, ...headers, ...body, ""].join("\n")
}

const CAP_PATH = "services/gateway/src/request-cap.ts"

/** The same task when nobody asked for a cap: past the limit the request is answered and billed as extra. */
const SERVING: Change = {
  path: "services/gateway/src/past-limit.ts",
  tasks: ["T18"],
  added: `
// Past an account's limit the gateway keeps answering and marks the request, so the invoice bills it as extra.
// The count is the last five-minute total, so no request waits for a lookup.
import type { Usage } from "./usage-cache.ts"

export function pastLimit(usage: Usage): boolean {
  return usage.limit !== null && usage.used >= usage.limit
}

export function markExtra(headers: Headers, usage: Usage): void {
  if (pastLimit(usage)) headers.set("x-usage-extra", String(usage.used - Number(usage.limit)))
}
`,
}

const changesOf = (n: number): Change[] =>
  (SLICE_CHANGES[n] ?? []).map((change) =>
    change.path === CAP_PATH && !hasCap() ? SERVING : change,
  )

/** The files a step of the billing task changed. */
export const demoSliceFiles = (n: number): WalkFile[] => changeRows(changesOf(n))

/** The diff of one of the billing task's files. */
export const demoCodeDiff = (path: string): string | undefined =>
  changeDiff(
    Object.keys(SLICE_CHANGES).flatMap((n) => changesOf(Number(n))),
    path,
  )
