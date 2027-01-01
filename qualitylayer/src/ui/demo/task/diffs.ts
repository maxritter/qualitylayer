// The code of the demo task ("No double charges"), file by file: what
// the review workspace lists and draws. Each file carries its own diff, and its row's additions and
// deletions are counted from that diff, so the list, the totals and the viewer agree. The generated
// files are the bank's and the database's types; the workspace folds them by their `generated/` folder.
// Illustrative content only.

import type { WalkFile } from "../../../core/review/walkthrough.ts"
import { hasWaitLimit } from "./told.ts"

/** The heart of the change, whose diff the code opens with. */
export const CHARGE_PATH = "services/payments/src/charge.ts"

/** The wait limit and its test, in a Plan with it and in one without. */
const WAIT_LIMIT_PATHS: readonly string[] = [
  "services/payments/src/wait-limit.ts",
  "tests/payments/wait-limit.test.ts",
]
export const waitingPaths = (): readonly string[] =>
  hasWaitLimit() ? WAIT_LIMIT_PATHS : LONG_WAITS.map(({ path }) => path)

/**
 * One hunk: the line it starts at on each side, then its lines marked " " (unchanged), "-" or "+".
 * An empty line is an unchanged empty line.
 */
type Hunk = { at: [number, number]; lines: string }
export type Change = { path: string } & ({ added: string } | { hunks: Hunk[] })

/** In the order the build writes them, so a build under way has the first of them. */
const CHANGES: Change[] = [
  {
    path: "services/payments/migrations/0142_payment_attempts.sql",
    added: `
-- One row for every attempt to charge an order, written with the order and before the bank hears of it.
create table payment_attempts (
  key            text           primary key,
  order_id       bigint         not null references orders (id),
  amount_cents   integer        not null check (amount_cents > 0),
  state          text           not null default 'created'
    check (state in ('created', 'sent', 'unknown', 'parked', 'paid', 'declined', 'cancelled')),
  -- When we last turned to the bank about it, by the database's clock. Workers compare it, so it has
  -- the milliseconds a JavaScript date can hold and no more.
  sent_at        timestamptz(3) not null default now(),
  settled_at     timestamptz,
  bank_charge_id text           unique,
  check ((settled_at is null) = (state in ('created', 'sent', 'unknown', 'parked')))
);

-- One open or paid attempt for an order. Only a declined card allows another.
create unique index payment_attempts_one_per_order on payment_attempts (order_id)
  where state not in ('declined', 'cancelled');

-- What the worker reads every second: the open attempts, the longest silent one first.
create index payment_attempts_open on payment_attempts (sent_at) where settled_at is null;
`,
  },
  {
    path: "services/payments/src/attempts.ts",
    added: `
// The payment attempts in the orders database, and the only code that moves one from state to state.
import { type Sql, sql, type Tx } from "./db.ts"
import type { PaymentAttempt as Attempt } from "./generated/db.ts"
import { recordEvent } from "./order-events.ts"
import { type Order, orders } from "./orders.ts"

export type { Attempt }
export type Outcome = { state: "paid" | "declined"; id?: string; at?: Date }

/**
 * Saves the key in the transaction of the order. A second tab waits here for the first one to
 * commit, then finds its attempt: the unique index lets only one in.
 */
export async function attemptFor(tx: Tx, order: Order): Promise<Attempt> {
  const declined = await tx\`
    select 1 from payment_attempts where order_id = \${order.id} and state = 'declined'\`
  const key = declined.length === 0 ? \`\${order.id}\` : \`\${order.id}-\${declined.length + 1}\`
  await tx\`
    insert into payment_attempts (key, order_id, amount_cents)
    values (\${key}, \${order.id}, \${order.totalCents})
    on conflict do nothing\`
  const [attempt] = await tx<Attempt[]>\`
    select * from payment_attempts where order_id = \${order.id} and state <> 'declined'\`
  if (attempt === undefined) throw new Error(\`Order \${order.id} has no payment attempt.\`)
  return attempt
}

/** The attempt an order is paid with now, or its last declined one. */
export async function latest(db: Sql | Tx, orderId: number): Promise<Attempt | undefined> {
  const [attempt] = await db<Attempt[]>\`
    select * from payment_attempts where order_id = \${orderId}
    order by state = 'declined', sent_at desc limit 1\`
  return attempt
}

/** Before the bank hears of it. False when another worker has taken the attempt since it was read. */
export async function markSent({ key, orderId, sentAt }: Attempt): Promise<boolean> {
  const { count } = await sql\`
    update payment_attempts set state = 'sent', sent_at = now()
    where key = \${key} and sent_at = \${sentAt} and settled_at is null\`
  if (count === 1) await recordEvent(sql, orderId, "payment.sent", { key })
  return count === 1
}

/** No answer, or no bank. An attempt that the bank's message closed meanwhile stays closed. */
export async function leaveOpen({ key, orderId }: Attempt, state: "unknown" | "parked") {
  const { count } = await sql\`
    update payment_attempts set state = \${state}, sent_at = now()
    where key = \${key} and settled_at is null\`
  if (count === 1) await recordEvent(sql, orderId, \`payment.\${state}\`, { key })
}

/**
 * Takes attempts nobody has an answer for: silent ones after 2 seconds, and those of a worker that
 * died after 15. Two workers never get the same one, and a worker that was too slow finds \`sent_at\`
 * moved on and may not charge any more.
 */
export const claimOpen = (limit: number) => sql<Attempt[]>\`
  update payment_attempts set sent_at = now()
  where key in (
    select key from payment_attempts
    where settled_at is null and sent_at < now() -
      case when state in ('unknown', 'parked') then interval '2 seconds' else interval '15 seconds' end
    order by sent_at limit \${limit}
    for update skip locked)
  returning *\`

/**
 * Closes an attempt once. The bank's answer and its message may come in the same moment: the first
 * one locks the row and closes it, the second waits for the lock and finds it closed.
 */
export async function settle(key: string, { state, id, at }: Outcome): Promise<boolean> {
  return sql.begin(async (tx) => {
    const [attempt] = await tx<Attempt[]>\`
      select * from payment_attempts where key = \${key} for update\`
    if (attempt === undefined) throw new Error(\`No payment has the key \${key}.\`)
    if (attempt.settledAt !== null) return false
    await tx\`
      update payment_attempts
      set state = \${state}, bank_charge_id = \${id ?? null}, settled_at = coalesce(\${at ?? null}, now())
      where key = \${key}\`
    await recordEvent(tx, attempt.orderId, \`payment.\${state}\`, { key })
    const order = await orders.paymentSettled(tx, attempt.orderId, state)
    // The customer cancelled while the answer was open: what was paid goes back.
    if (order.cancelled && state === "paid") await orders.refund(tx, order.id)
    return true
  })
}
`,
  },
  {
    path: "tests/payments/charge.test.ts",
    added: `
import { beforeEach, expect, test } from "vitest"
import { attemptFor, settle } from "../../services/payments/src/attempts.ts"
import { charge } from "../../services/payments/src/charge.ts"
import { sql } from "../../services/payments/src/db.ts"
import { bank, resetBank } from "../fixtures/bank.ts"
import { attemptsOf, orderOver } from "../fixtures/orders.ts"

beforeEach(resetBank)

test("the key is in the database before the bank hears of it", async () => {
  const order = await orderOver(8_400)
  const attempt = await sql.begin((tx) => attemptFor(tx, order))
  bank.onCharge(async ({ key }) => {
    expect(await attemptsOf(order)).toMatchObject([{ key, state: "sent" }])
  })
  await charge(attempt, order)
  expect(bank.charges).toMatchObject([{ key: String(order.id), amount: 8_400, currency: "EUR" }])
})

test("a charge without an answer is not sent a second time", async () => {
  const order = await orderOver(8_400)
  const attempt = await sql.begin((tx) => attemptFor(tx, order))
  bank.takesTheMoneyButNeverAnswers()
  expect(await charge(attempt, order)).toBe("unknown")
  expect(bank.charges).toHaveLength(1)
})

test("a declined card may be tried again, with a key of its own", async () => {
  const order = await orderOver(8_400)
  const first = await sql.begin((tx) => attemptFor(tx, order))
  await settle(first.key, { state: "declined" })
  const second = await sql.begin((tx) => attemptFor(tx, order))
  expect(second.key).toBe(\`\${first.key}-2\`)
})
`,
  },
  {
    path: CHARGE_PATH,
    hunks: [
      {
        at: [1, 1],
        lines: `
 // Charges an order at the bank.
+import { type Attempt, leaveOpen, markSent, settle } from "./attempts.ts"
 import { bank, type Charge } from "./bank-client.ts"
-import { BankTimeout } from "./errors.ts"
+import { bankStatus } from "./bank-status.ts"
+import { NoAnswer } from "./errors.ts"
 import type { Order } from "./orders.ts"

-export async function charge(order: Order): Promise<Charge> {
+/** Sends a payment under the key saved with its order. Without an answer, the worker asks the bank. */
+export async function charge(attempt: Attempt, order: Order): Promise<Attempt["state"]> {
+  if (bankStatus.down) {
+    await leaveOpen(attempt, "parked")
+    return "parked"
+  }
+  // Another tab or worker was faster: the payment is in its hands.
+  if (!(await markSent(attempt))) return "sent"
+  try {
+    const answer = await bank.charge({
+      key: attempt.key,
+      amount: attempt.amountCents,
+      currency: order.currency,
+    })
+    bankStatus.answered()
+    await settle(attempt.key, answer)
+    return answer.state
+  } catch (error) {
+    if (!(error instanceof NoAnswer)) throw error
+    bankStatus.silent()
+    await leaveOpen(attempt, "unknown")
+    return "unknown"
+  }
+}
+
+/** The way without a key, whose retry can charge twice. It goes once every order pays with one. */
+export async function chargeWithoutKey(order: Order): Promise<Charge> {
   for (let tries = 1; ; tries++) {
     try {
       return await bank.charge({ amount: order.totalCents, currency: order.currency })
     } catch (error) {
-      if (!(error instanceof BankTimeout) || tries === 3) throw error
+      if (!(error instanceof NoAnswer) || tries === 3) throw error
     }
   }
 }
`,
      },
    ],
  },
  {
    path: "services/checkout/src/pay.ts",
    hunks: [
      {
        at: [1, 1],
        lines: `
-import { payments } from "@acme/payments"
+import { payments, paysWithKey, rollout } from "@acme/payments"
 import { sql } from "./db.ts"
 import { type Order, orders } from "./orders.ts"

-export async function pay(order: Order): Promise<PayResult> {
-  await orders.save(sql, order)
-  const { state } = await payments.charge(order)
-  return { order: order.id, state }
+/** Saves the order and the key of its payment together, then charges. */
+export async function pay(order: Order): Promise<PayResult> {
+  const attempt = await sql.begin(async (tx) => {
+    await orders.save(tx, order)
+    return paysWithKey(order.id, await rollout(tx)) ? payments.attemptFor(tx, order) : undefined
+  })
+  if (attempt === undefined) {
+    const { state } = await payments.chargeWithoutKey(order)
+    return { order: order.id, state }
+  }
+  // A second tab finds the payment of the first and shows how it stands.
+  const state = attempt.state === "created" ? await payments.charge(attempt, order) : attempt.state
+  return { order: order.id, state }
 }
`,
      },
    ],
  },
  {
    path: "tests/payments/attempts.test.ts",
    added: `
import { expect, test } from "vitest"
import { attemptFor, markSent, settle } from "../../services/payments/src/attempts.ts"
import { sql } from "../../services/payments/src/db.ts"
import { attemptsOf, orderOver } from "../fixtures/orders.ts"

test("an order that is not saved leaves no key behind", async () => {
  const order = await orderOver(8_400)
  const failed = sql.begin(async (tx) => {
    await attemptFor(tx, order)
    throw new Error("the stock is gone")
  })
  await expect(failed).rejects.toThrow("the stock is gone")
  expect(await attemptsOf(order)).toEqual([])
})

test("the database refuses a second open key for an order", async () => {
  const order = await orderOver(8_400)
  const { key } = await sql.begin((tx) => attemptFor(tx, order))
  const second = sql\`
    insert into payment_attempts (key, order_id, amount_cents)
    values (\${\`\${key}-again\`}, \${order.id}, 8400)\`
  await expect(second).rejects.toThrow("payment_attempts_one_per_order")
})

test("whoever read an attempt before it moved on may not charge", async () => {
  const order = await orderOver(8_400)
  const read = await sql.begin((tx) => attemptFor(tx, order))
  expect(await markSent(read)).toBe(true)
  expect(await markSent(read)).toBe(false)
})

test("a closed payment stays as it was closed", async () => {
  const order = await orderOver(8_400)
  const { key } = await sql.begin((tx) => attemptFor(tx, order))
  expect(await settle(key, { state: "paid", id: "ch_1" })).toBe(true)
  expect(await settle(key, { state: "declined" })).toBe(false)
  expect(await attemptsOf(order)).toMatchObject([{ state: "paid", bankChargeId: "ch_1" }])
})
`,
  },
  {
    path: "tests/checkout/two-tabs.test.ts",
    added: `
import { beforeEach, expect, test } from "vitest"
import { pay } from "../../services/checkout/src/pay.ts"
import { bank, resetBank } from "../fixtures/bank.ts"
import { attemptsOf, draftOrder } from "../fixtures/orders.ts"
import { everyOrderWithKey } from "../fixtures/rollout.ts"

beforeEach(async () => {
  resetBank()
  await everyOrderWithKey()
})

test("two tabs that pay at the same moment charge once", async () => {
  const order = draftOrder({ totalCents: 8_400 })
  await Promise.all([pay(order), pay(order)])
  expect(bank.charges).toHaveLength(1)
  expect(await attemptsOf(order)).toHaveLength(1)
})

test("a tab that comes later sees that the order is paid", async () => {
  const order = draftOrder({ totalCents: 8_400 })
  await pay(order)
  expect(await pay(order)).toEqual({ order: order.id, state: "paid" })
  expect(bank.charges).toHaveLength(1)
})
`,
  },
  {
    path: "services/payments/src/bank-client.ts",
    hunks: [
      {
        at: [1, 1],
        lines: `
-import { BankTimeout } from "./errors.ts"
-import type { Charge, ChargeRequest } from "./generated/bank-api.ts"
+import { NoAnswer } from "./errors.ts"
+import type { Charge, ChargeList, ChargeRequest } from "./generated/bank-api.ts"

 const BANK = process.env.BANK_URL
 const TIMEOUT_MS = 10_000
`,
      },
      {
        at: [14, 14],
        lines: `
 async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
-  const response = await fetch(BANK + path, request(method, body)).catch((error) => {
-    throw error.name === "TimeoutError" ? new BankTimeout() : error
-  })
+  // A timeout, a lost connection and a 5xx say the same: nobody knows whether the money moved.
+  const response = await fetch(BANK + path, request(method, body)).catch(() => undefined)
+  if (response === undefined || response.status >= 500) throw new NoAnswer()
   if (!response.ok) throw new BankRefused(response.status, await response.text())
   return response.json()
 }

 export const bank = {
-  charge: (body: ChargeRequest) => send<Charge>("POST", "/v1/charges", body),
+  charge: (body: ChargeRequest) => send<Charge>("POST", "/v2/charges", body),
+
+  /** The charge the bank took under a key; undefined when it never took one. */
+  async find(key: string): Promise<Charge | undefined> {
+    const list = await send<ChargeList>("GET", \`/v2/charges?key=\${encodeURIComponent(key)}\`)
+    return list.charges[0]
+  },
+
+  isUp: () =>
+    send("GET", "/v2/health").then(
+      () => true,
+      () => false,
+    ),
 }
`,
      },
    ],
  },
  {
    path: "services/payments/src/generated/bank-api.ts",
    hunks: [
      {
        at: [1, 1],
        lines: `
-// Generated from the bank's openapi.json, version 1. Do not edit by hand.
+// Generated from the bank's openapi.json, version 2. Do not edit by hand.

 export type Charge = {
   id: string
   state: "paid" | "declined"
   amount: number
   currency: string
+  key: string | null
 }

 export type ChargeRequest = {
   amount: number
   currency: string
+  /** A charge with a key the bank has already taken returns that charge and moves no money. */
+  key?: string
 }
+
+/** GET /v2/charges?key= */
+export type ChargeList = { charges: Charge[] }
+
+/** POST to our /bank/messages. Sent at least once, in any order. */
+export type BankMessage = {
+  type: "charge.succeeded" | "charge.declined"
+  created: number
+  data: Charge
+}
`,
      },
    ],
  },
  {
    path: "services/payments/src/ask-bank.ts",
    added: `
// A payment without an answer: ask the bank what became of its key, and charge again only if it
// says that nothing was paid.
import { type Attempt, leaveOpen, settle } from "./attempts.ts"
import { bank } from "./bank-client.ts"
import { bankStatus } from "./bank-status.ts"
import { charge } from "./charge.ts"
import { sql } from "./db.ts"
import { NoAnswer } from "./errors.ts"
import type { Charge } from "./generated/bank-api.ts"
import { recordEvent } from "./order-events.ts"
import { type Order, orders } from "./orders.ts"

export async function askBank(attempt: Attempt): Promise<void> {
  const { key, orderId } = attempt
  const order = await orders.read(orderId)
  try {
    const found = await bank.find(key)
    bankStatus.answered()
    await recordEvent(sql, orderId, "payment.asked", { key, found: found?.state ?? "nothing" })
    if (found !== undefined) {
      checkSameCharge(found, attempt, order)
      await settle(key, found)
    } else if (order.cancelled) {
      await settle(key, { state: "declined" })
    } else {
      // The same key again: if the first charge is still on its way, the bank takes only one of them.
      await charge(attempt, order)
    }
  } catch (error) {
    if (!(error instanceof NoAnswer)) throw error
    bankStatus.silent()
    await leaveOpen(attempt, bankStatus.down ? "parked" : "unknown")
  }
}

/** A key that stands for another amount or currency is a bug of ours, never a paid order. */
function checkSameCharge(found: Charge, { key, amountCents }: Attempt, { currency }: Order): void {
  if (found.amount === amountCents && found.currency === currency) return
  throw new Error(\`The bank has key \${key} for \${found.amount} \${found.currency}.\`)
}
`,
  },
  {
    path: "tests/payments/ask-bank.test.ts",
    added: `
import { beforeEach, expect, test } from "vitest"
import { askBank } from "../../services/payments/src/ask-bank.ts"
import { bank, resetBank } from "../fixtures/bank.ts"
import { attemptsOf, silentPayment } from "../fixtures/orders.ts"

beforeEach(resetBank)

test("a key the bank was paid for closes the payment without a charge", async () => {
  const { order, attempt } = await silentPayment()
  bank.hasTaken({ key: attempt.key, amount: 8_400, currency: "EUR" })
  await askBank(attempt)
  expect(await attemptsOf(order)).toMatchObject([{ state: "paid" }])
  expect(bank.charges).toHaveLength(0)
})

test("when nothing was paid, the same key is sent again", async () => {
  const { order, attempt } = await silentPayment()
  await askBank(attempt)
  expect(bank.charges).toMatchObject([{ key: attempt.key }])
  expect(await attemptsOf(order)).toMatchObject([{ state: "paid" }])
})

test("a bank that stays silent is never charged on a guess", async () => {
  const { order, attempt } = await silentPayment()
  bank.isSilent()
  await askBank(attempt)
  expect(bank.charges).toHaveLength(0)
  expect(await attemptsOf(order)).toMatchObject([{ state: "unknown" }])
})

test("a key with another currency is an error, not a paid order", async () => {
  const { attempt } = await silentPayment()
  bank.hasTaken({ key: attempt.key, amount: 8_400, currency: "SEK" })
  await expect(askBank(attempt)).rejects.toThrow("8400 SEK")
})
`,
  },
  {
    path: "services/payments/src/worker.ts",
    hunks: [
      {
        at: [1, 1],
        lines: `
-// Sends again what failed.
-import { charge } from "./charge.ts"
-import { orders } from "./orders.ts"
+// Looks after every payment the bank has not answered, also those of a worker that died.
+import { askBank } from "./ask-bank.ts"
+import { claimOpen } from "./attempts.ts"
+import { bankStatus } from "./bank-status.ts"
+import { chargeWithoutKey } from "./charge.ts"
+import { log } from "./log.ts"
+import { orders } from "./orders.ts"

+/** Two workers, one round a second: the bank allows 50 questions a second. */
+const ASKS_PER_ROUND = 25
+
 export async function tick(): Promise<void> {
-  for (const order of await orders.withoutPayment()) await charge(order)
+  for (const order of await orders.withoutPayment({ key: false })) await chargeWithoutKey(order)
+  if (bankStatus.down && !(await bankStatus.isBack())) return
+  const open = await claimOpen(ASKS_PER_ROUND)
+  const asked = await Promise.allSettled(open.map(askBank))
+  for (const one of asked) if (one.status === "rejected") log.error("payment.ask", one.reason)
 }
`,
      },
    ],
  },
  {
    path: "services/payments/src/bank-status.ts",
    added: `
// Whether the bank is there. After five failures in a row nothing is sent any more: orders wait as
// "payment pending", and every 15 seconds one request finds out whether the bank is back.
import { bank } from "./bank-client.ts"

const FAILURES = 5
const ASK_EVERY_MS = 15_000

export class BankStatus {
  private failures = 0
  private askedAt = Number.NEGATIVE_INFINITY

  constructor(
    private readonly isUp: () => Promise<boolean>,
    // Only ever moves forward, unlike the time of day.
    private readonly now: () => number = () => performance.now(),
  ) {}

  get down(): boolean {
    return this.failures >= FAILURES
  }

  answered(): void {
    this.failures = 0
  }

  silent(): void {
    this.failures += 1
  }

  /** Asks at most every 15 seconds; in between the answer is no. */
  async isBack(): Promise<boolean> {
    if (this.now() - this.askedAt < ASK_EVERY_MS) return false
    this.askedAt = this.now()
    if (await this.isUp()) this.answered()
    return !this.down
  }
}

export const bankStatus = new BankStatus(bank.isUp)
`,
  },
  {
    path: "tests/payments/bank-status.test.ts",
    added: `
import { expect, test, vi } from "vitest"
import { BankStatus } from "../../services/payments/src/bank-status.ts"

const silentFor = (status: BankStatus, times: number) => {
  for (let i = 0; i < times; i++) status.silent()
}

test("the bank is down after five failures in a row, not after five in all", () => {
  const status = new BankStatus(async () => true)
  silentFor(status, 4)
  status.answered()
  silentFor(status, 4)
  expect(status.down).toBe(false)
  status.silent()
  expect(status.down).toBe(true)
})

test("a bank that is down is asked every 15 seconds until it is back", async () => {
  let now = 0
  const isUp = vi.fn(async () => now >= 30_000)
  const status = new BankStatus(isUp, () => now)
  silentFor(status, 5)
  for (; now < 30_000; now += 1_000) expect(await status.isBack()).toBe(false)
  expect(isUp).toHaveBeenCalledTimes(2)
  expect(await status.isBack()).toBe(true)
  expect(status.down).toBe(false)
})
`,
  },
  {
    path: "apps/web/src/checkout/PaymentPending.tsx",
    added: `
import { useQuery } from "@tanstack/react-query"
import { api, type OrderStatus } from "../api/orders.ts"
import { formatMoney } from "../format.ts"
import { PaymentResult } from "./PaymentResult.tsx"

const WORDS = {
  confirming: {
    title: "We are confirming your payment",
    text: "Your bank is taking longer than usual. Please do not pay again.",
  },
  waiting: {
    title: "Your order is in, the payment is pending",
    text: "Your bank cannot be reached. We charge you once it is back.",
  },
}

/** What the customer sees while the bank is silent. It turns into the result by itself. */
export function PaymentPending({ order }: { order: number }) {
  const status = useQuery({
    queryKey: ["order-status", order],
    queryFn: () => api.get<OrderStatus>(\`/orders/\${order}/status\`),
    refetchInterval: ({ state }) => (state.data?.done ? false : 2_000),
  })
  const payment = status.data?.payment ?? "confirming"
  if (payment !== "confirming" && payment !== "waiting")
    return <PaymentResult order={order} payment={payment} />
  return (
    <section role="status" className="payment-pending">
      <h1>{WORDS[payment].title}</h1>
      <p>{WORDS[payment].text}</p>
      {status.data && (
        <p className="order-line">
          Order {order} · {formatMoney(status.data.totalCents, status.data.currency)}
        </p>
      )}
    </section>
  )
}
`,
  },
  {
    path: "apps/web/src/checkout/Checkout.tsx",
    hunks: [
      {
        at: [5, 5],
        lines: `
 import { Basket } from "./Basket.tsx"
 import { PayButton } from "./PayButton.tsx"
-import { PaymentResult } from "./PaymentResult.tsx"
+import { PaymentPending } from "./PaymentPending.tsx"
`,
      },
      {
        at: [21, 21],
        lines: `
   const pay = useMutation({ mutationFn: () => api.pay(basket.order) })
-  if (pay.isError) return <PayButton label="Try again" onClick={() => pay.mutate()} />
-  if (pay.data) return <PaymentResult order={basket.order} payment={pay.data.state} />
+  // No "Try again": a lost answer does not mean a lost payment, so this page asks how it stands.
+  if (pay.data || pay.isError) return <PaymentPending order={basket.order} />
   return (
`,
      },
    ],
  },
  {
    path: "services/checkout/src/order-status.ts",
    hunks: [
      {
        at: [1, 1],
        lines: `
+import { type Attempt, payments } from "@acme/payments"
+import { sql } from "./db.ts"
 import { orders } from "./orders.ts"

+/** A payment's state in the customer's words. */
+const shown = (state: Attempt["state"] | undefined) => {
+  if (state === "parked") return "waiting"
+  return state === "created" || state === "sent" || state === "unknown" ? "confirming" : state
+}
+
 export async function orderStatus(id: number) {
   const order = await orders.read(id)
-  return { order: id, payment: order.paidAt === null ? "declined" : "paid", done: true }
+  const attempt = await payments.latest(sql, id)
+  const paidBefore = order.paidAt === null ? "declined" : "paid"
+  return {
+    order: id,
+    totalCents: order.totalCents,
+    currency: order.currency,
+    payment: shown(attempt?.state) ?? paidBefore,
+    done: attempt === undefined || attempt.settledAt !== null,
+  }
 }
`,
      },
    ],
  },
  {
    path: "services/payments/src/bank-message.ts",
    hunks: [
      {
        at: [1, 1],
        lines: `
-// The bank's messages about charges.
-import { orders } from "./orders.ts"
+// The bank's messages about charges. One may come before the answer to the charge, or twice, and
+// settle() closes the payment once in every order.
+import { settle } from "./attempts.ts"
+import type { BankMessage } from "./generated/bank-api.ts"
+import { log } from "./log.ts"
+import { orders } from "./orders.ts"

-export async function onBankMessage(message: { type: string; data: { order: number } }) {
-  if (message.type === "charge.succeeded") await orders.markPaid(message.data.order)
+export async function onBankMessage({ type, created, data }: BankMessage): Promise<void> {
+  // Until every order pays with a key: a charge without one is matched by its bank id.
+  if (data.key === null) return orders.markPaidByCharge(data.id)
+  const first = await settle(data.key, {
+    state: type === "charge.succeeded" ? "paid" : "declined",
+    id: data.id,
+    // The day it was paid, not the day we heard of it: the accounts close at midnight.
+    at: new Date(created * 1000),
+  })
+  if (!first) log.info("payment.message-again", { key: data.key })
 }
`,
      },
    ],
  },
  {
    path: "tests/payments/bank-message.test.ts",
    added: `
import { beforeEach, expect, test } from "vitest"
import { onBankMessage } from "../../services/payments/src/bank-message.ts"
import { charge } from "../../services/payments/src/charge.ts"
import { bank, paidMessage, resetBank } from "../fixtures/bank.ts"
import { attemptsOf, confirmations, newPayment, silentPayment } from "../fixtures/orders.ts"

beforeEach(resetBank)

test("the message closes a payment that never got an answer", async () => {
  const { order, attempt } = await silentPayment()
  await onBankMessage(paidMessage(attempt))
  expect(await attemptsOf(order)).toMatchObject([{ state: "paid" }])
})

test("a message that overtakes the answer closes the payment once", async () => {
  const { order, attempt } = await newPayment()
  // The bank reports the charge while we still wait for the answer to it.
  bank.onCharge(() => onBankMessage(paidMessage(attempt)))
  expect(await charge(attempt, order)).toBe("paid")
  expect(await confirmations(order)).toHaveLength(1)
})

test("the second message finds the payment closed", async () => {
  const { order, attempt } = await silentPayment()
  const message = paidMessage(attempt)
  await Promise.all([onBankMessage(message), onBankMessage(message)])
  expect(await confirmations(order)).toHaveLength(1)
})

test("a message at midnight UTC counts for the day it was paid", async () => {
  const { order, attempt } = await silentPayment()
  const created = Date.parse("2026-11-30T23:59:59Z") / 1000
  await onBankMessage({ ...paidMessage(attempt), created })
  const [paid] = await attemptsOf(order)
  expect(paid?.settledAt?.toISOString()).toBe("2026-11-30T23:59:59.000Z")
})
`,
  },
  {
    path: "tests/payments/worker.test.ts",
    added: `
import { beforeEach, expect, test } from "vitest"
import { attemptFor, claimOpen, markSent } from "../../services/payments/src/attempts.ts"
import { sql } from "../../services/payments/src/db.ts"
import { tick } from "../../services/payments/src/worker.ts"
import { bank, resetBank } from "../fixtures/bank.ts"
import { attemptsOf, later, orderOver, silentPayment } from "../fixtures/orders.ts"

beforeEach(resetBank)

test("the next worker asks about the charge of one that died", async () => {
  const order = await orderOver(8_400)
  const attempt = await sql.begin((tx) => attemptFor(tx, order))
  await markSent(attempt)
  // The bank took the money, and the worker was killed before it could write that down.
  bank.hasTaken({ key: attempt.key, amount: 8_400, currency: "EUR" })
  await later("16 seconds")
  await tick()
  expect(bank.charges).toHaveLength(0)
  expect(await attemptsOf(order)).toMatchObject([{ state: "paid" }])
})

test("two workers never take the same payment", async () => {
  for (let i = 0; i < 20; i++) await silentPayment()
  await later("3 seconds")
  const [one, two] = await Promise.all([claimOpen(20), claimOpen(20)])
  const keys = [...one, ...two].map(({ key }) => key)
  expect(keys).toHaveLength(20)
  expect(new Set(keys).size).toBe(20)
})

test("a worker that was too slow may not charge any more", async () => {
  await silentPayment()
  await later("3 seconds")
  const [slow] = await claimOpen(1)
  await later("3 seconds")
  const [fast] = await claimOpen(1)
  expect(fast?.key).toBe(slow?.key)
  expect(slow && (await markSent(slow))).toBe(false)
})
`,
  },
  {
    path: "services/payments/src/routes.ts",
    hunks: [
      {
        at: [1, 1],
        lines: `
 import type { Router } from "./http.ts"
 import { onBankMessage } from "./bank-message.ts"
+import { askForSupport, paymentHistory } from "./payment-steps.ts"
+import { secrets } from "./secrets.ts"
+import { isFromBank } from "./signature.ts"
+import { requireRole } from "./staff.ts"

 export function paymentRoutes(router: Router): void {
   router.post("/bank/messages", async (req) => {
-    await onBankMessage(await req.json())
+    // The signature covers the bytes as they came, so they are read before they are parsed.
+    const body = await req.text()
+    if (!isFromBank(body, req.headers.get("bank-signature"), secrets.bankMessages))
+      return new Response("Unknown sender", { status: 401 })
+    await onBankMessage(JSON.parse(body))
     return new Response(null, { status: 204 })
   })
+
+  router.get("/orders/:id/payment", async (req) => {
+    requireRole(req, "support")
+    return Response.json(await paymentHistory(Number(req.params.id)))
+  })
+
+  router.post("/orders/:id/payment/ask", async (req) => {
+    requireRole(req, "support")
+    await askForSupport(Number(req.params.id))
+    return new Response(null, { status: 204 })
+  })
 }
`,
      },
    ],
  },
  {
    path: "services/payments/src/signature.ts",
    added: `
// Whether a message comes from the bank. Without this check anyone could mark an order as paid.
import { createHmac, timingSafeEqual } from "node:crypto"

const MAX_AGE_S = 300

/** The header reads \`t=<seconds>,v1=<hex>\`; the hex signs the time and the body with our secret. */
export function isFromBank(
  body: string,
  header: string | null,
  secret: string,
  now = Date.now() / 1000,
): boolean {
  const [, time, given] = /^t=(\\d+),v1=([\\da-f]{64})$/.exec(header ?? "") ?? []
  if (time === undefined || given === undefined) return false
  // An old message that somebody recorded must not work again.
  if (Math.abs(now - Number(time)) > MAX_AGE_S) return false
  const expected = createHmac("sha256", secret).update(\`\${time}.\${body}\`).digest()
  return timingSafeEqual(expected, Buffer.from(given, "hex"))
}
`,
  },
  {
    path: "tests/payments/signature.test.ts",
    added: `
import { createHmac } from "node:crypto"
import { expect, test } from "vitest"
import { isFromBank } from "../../services/payments/src/signature.ts"

const SECRET = "test-secret"
const NOW = 1_796_000_000
const BODY = '{"type":"charge.succeeded","data":{"key":"7731"}}'

const signed = (body: string, secret = SECRET) => {
  const hex = createHmac("sha256", secret).update(\`\${NOW}.\${body}\`).digest("hex")
  return \`t=\${NOW},v1=\${hex}\`
}

test("a message the bank signed is believed", () => {
  expect(isFromBank(BODY, signed(BODY), SECRET, NOW)).toBe(true)
})

test.each([
  ["no signature", BODY, null, NOW],
  ["somebody else's signature", BODY, signed(BODY, "guess"), NOW],
  ["another order in the body", BODY.replace("7731", "7732"), signed(BODY), NOW],
  ["a message from ten minutes ago", BODY, signed(BODY), NOW + 600],
])("%s is refused", (_, body, header, now) => {
  expect(isFromBank(body, header, SECRET, now)).toBe(false)
})
`,
  },
  {
    path: "services/payments/src/payment-steps.ts",
    added: `
// What happened to an order's payment, step by step, in the words support reads.
import { latest } from "./attempts.ts"
import { bank } from "./bank-client.ts"
import { sql } from "./db.ts"
import { NoAnswer } from "./errors.ts"
import { type OrderEvent, recordEvent } from "./order-events.ts"

export type PaymentStep = { at: string; text: string; trouble?: boolean }
export type PaymentHistory = { steps: PaymentStep[]; lastAsked: PaymentStep | undefined }

type Words = (data: OrderEvent["data"]) => Omit<PaymentStep, "at">

const FOUND: Record<string, string> = {
  paid: "already paid",
  declined: "declined",
  nothing: "nothing was paid",
  silent: "no answer",
}
const asked: Words = ({ key, found = "silent" }) => ({
  text: \`Asked the bank about key \${key}: \${FOUND[found]}\`,
  trouble: found === "silent",
})

const STEPS: Record<string, Words> = {
  "payment.sent": ({ key }) => ({ text: \`Charge sent to the bank with key \${key}\` }),
  "payment.unknown": () => ({ text: "No answer after 10 seconds", trouble: true }),
  "payment.asked": asked,
  "payment.parked": () => ({ text: "The bank is down, the order waits", trouble: true }),
  "payment.paid": () => ({ text: "Order confirmed, no second charge" }),
  "payment.declined": () => ({ text: "Nothing was paid", trouble: true }),
}

export async function paymentHistory(orderId: number): Promise<PaymentHistory> {
  const events = await sql<OrderEvent[]>\`
    select at, kind, data from order_events where order_id = \${orderId} order by at, id\`
  const last = events.findLast(({ kind }) => kind === "support.asked")
  return {
    steps: events.flatMap(({ at, kind, data }) => {
      const words = STEPS[kind]
      return words ? [{ at: at.toISOString(), ...words(data) }] : []
    }),
    lastAsked: last && { at: last.at.toISOString(), ...asked(last.data) },
  }
}

/** Support asks the bank again. It only reads: what follows from an answer stays the worker's. */
export async function askForSupport(orderId: number): Promise<void> {
  const attempt = await latest(sql, orderId)
  if (attempt === undefined) return
  const found = await bank.find(attempt.key).then(
    (charge) => charge?.state ?? "nothing",
    (error) => {
      if (error instanceof NoAnswer) return "silent"
      throw error
    },
  )
  await recordEvent(sql, orderId, "support.asked", { key: attempt.key, found })
}
`,
  },
  {
    path: "apps/admin/src/orders/PaymentSteps.tsx",
    added: `
import type { PaymentHistory } from "@acme/payments"
import { useMutation, useQuery } from "@tanstack/react-query"
import { api } from "../api.ts"
import { formatMoney, formatTime } from "../format.ts"
import type { Order } from "./types.ts"

const OUTCOME = { paid: "Paid once", pending: "Payment pending", unpaid: "Not paid" }

/** Every step of an order's payment, so support can say what happened without asking a developer. */
export function PaymentSteps({ order }: { order: Order }) {
  const path = \`/orders/\${order.id}/payment\`
  const history = useQuery({
    queryKey: ["payment", order.id],
    queryFn: () => api.get<PaymentHistory>(path),
  })
  const ask = useMutation({
    mutationFn: () => api.post(\`\${path}/ask\`),
    onSettled: () => history.refetch(),
  })
  const lastAsked = history.data?.lastAsked
  return (
    <section aria-labelledby="payment-steps" className="card">
      <header>
        <h2 id="payment-steps">
          Order {order.id} · {formatMoney(order.totalCents, order.currency)}
        </h2>
        <span className={\`outcome \${order.payment}\`}>{OUTCOME[order.payment]}</span>
      </header>
      <ol>
        {history.data?.steps.map(({ at, text, trouble }) => (
          <li key={at + text} className={trouble ? "trouble" : undefined}>
            <time dateTime={at}>{formatTime(at)}</time> {text}
          </li>
        ))}
      </ol>
      <button type="button" disabled={ask.isPending} onClick={() => ask.mutate()}>
        Ask the bank again
      </button>
      <small>Only asks, never charges</small>
      {lastAsked && (
        <p role="status">
          Last asked at {formatTime(lastAsked.at)}. {lastAsked.text}
        </p>
      )}
      {(history.isError || ask.isError) && (
        <p role="alert">The payment could not be read. Try again.</p>
      )}
    </section>
  )
}
`,
  },
  {
    path: "apps/admin/src/orders/OrderPage.tsx",
    hunks: [
      {
        at: [3, 3],
        lines: `
 import { Loading } from "../Loading.tsx"
 import { useOrder } from "../api.ts"
 import { OrderLines } from "./OrderLines.tsx"
+import { PaymentSteps } from "./PaymentSteps.tsx"
 import { Refunds } from "./Refunds.tsx"
`,
      },
      {
        at: [18, 19],
        lines: `
       <OrderLines order={order} />
-      <p>Payment: {order.paidAt ? "paid" : "not paid"}</p>
+      <PaymentSteps order={order} />
       <Refunds order={order} />
`,
      },
    ],
  },
  {
    path: "tests/admin/payment-steps.test.tsx",
    added: `
import { fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, expect, test } from "vitest"
import { PaymentSteps } from "../../apps/admin/src/orders/PaymentSteps.tsx"
import { paymentHistory } from "../../services/payments/src/payment-steps.ts"
import { onDay, signedInAs, withOrders } from "../fixtures/admin.tsx"
import { bank, resetBank } from "../fixtures/bank.ts"
import { attemptsOf, silentPayment } from "../fixtures/orders.ts"

const order = { id: 7731, totalCents: 8_400, currency: "EUR", payment: "paid" as const }

beforeEach(resetBank)

test("support reads what happened to order 7731", async () => {
  render(withOrders(<PaymentSteps order={order} />, await onDay("2026-11-27", order.id)))
  const list = await screen.findByRole("list")
  const steps = within(list).getAllByRole("listitem")
  expect(steps.map((step) => step.textContent)).toEqual([
    "09:41:02 Charge sent to the bank with key 7731",
    "09:41:12 No answer after 10 seconds",
    "09:41:14 Asked the bank about key 7731: already paid",
    "09:41:14 Order confirmed, no second charge",
  ])
  expect(screen.getByText("Paid once")).toBeTruthy()
})

test("the line under the button says what the bank answered support", async () => {
  render(withOrders(<PaymentSteps order={order} />, await onDay("2026-11-27", order.id)))
  fireEvent.click(await screen.findByRole("button", { name: "Ask the bank again" }))
  const line = await screen.findByRole("status")
  expect(line.textContent).toMatch(/^Last asked at .+ key 7731: already paid$/)
})

test("asking again never charges and leaves the payment to the worker", async () => {
  const silent = await silentPayment()
  const support = await signedInAs("support")
  expect((await support.post(\`/orders/\${silent.order.id}/payment/ask\`)).status).toBe(204)
  expect(bank.charges).toHaveLength(0)
  expect(await attemptsOf(silent.order)).toMatchObject([{ state: "unknown" }])
  const { lastAsked } = await paymentHistory(silent.order.id)
  expect(lastAsked?.text).toBe(\`Asked the bank about key \${silent.attempt.key}: nothing was paid\`)
})

test("only support may ask", async () => {
  const { order: silent } = await silentPayment()
  const customer = await signedInAs("customer")
  expect((await customer.post(\`/orders/\${silent.id}/payment/ask\`)).status).toBe(403)
})
`,
  },
  {
    path: "tests/web/payment-pending.test.tsx",
    added: `
import { render, screen } from "@testing-library/react"
import { expect, test } from "vitest"
import { PaymentPending } from "../../apps/web/src/checkout/PaymentPending.tsx"
import { withOrderStatus } from "../fixtures/web.tsx"

const status = { order: 7731, totalCents: 8_400, currency: "EUR", done: false }

test("a silent bank shows that the payment is being confirmed, then the result", async () => {
  const page = withOrderStatus(<PaymentPending order={7731} />, [
    { ...status, payment: "confirming" },
    { ...status, payment: "paid", done: true },
  ])
  render(page)
  expect(await screen.findByText("We are confirming your payment")).toBeTruthy()
  expect(screen.queryByRole("button")).toBeNull()
  const result = await screen.findByText("Thank you, your order is paid", {}, { timeout: 3_000 })
  expect(result).toBeTruthy()
})
`,
  },
  {
    path: "services/payments/src/rollout.ts",
    added: `
// Brings the keys to the shop in steps: 5 % of the orders at first, half after a day, all after three.
import { sql, type Tx } from "./db.ts"
import { page } from "./on-call.ts"

const STEPS = [
  { hours: 72, share: 100 },
  { hours: 24, share: 50 },
  { hours: 0, share: 5 },
]

export type Rollout = { startedAt: Date; stoppedAt: Date | null }

export async function rollout(tx: Tx): Promise<Rollout | undefined> {
  const [now] = await tx<Rollout[]>\`
    select started_at, stopped_at from rollouts where name = 'payment-keys'\`
  return now
}

/** An order decides once, when it is saved. After that its attempt says which way it goes. */
export function paysWithKey(orderId: number, now: Rollout | undefined, at = Date.now()): boolean {
  if (now === undefined || now.stoppedAt !== null) return false
  const hours = (at - now.startedAt.getTime()) / 3_600_000
  const share = STEPS.find((step) => hours >= step.hours)?.share ?? 0
  return orderId % 100 < share
}

/** Looks at what the bank really took. One order charged twice stops the rollout for all new ones. */
export async function stopAtDoubleCharge(): Promise<void> {
  const [twice] = await sql<{ orderId: number }[]>\`
    select a.order_id from payment_attempts a
    join bank_charges c on c.order_id = a.order_id and c.state = 'paid' and c.refunded_at is null
    group by a.order_id having count(distinct c.id) > 1
    limit 1\`
  if (twice === undefined) return
  const { count } = await sql\`
    update rollouts set stopped_at = now() where name = 'payment-keys' and stopped_at is null\`
  if (count === 1) await page(\`Order \${twice.orderId} was charged twice. Payment keys are off.\`)
}
`,
  },
  {
    path: "tests/payments/rollout.test.ts",
    added: `
import { expect, test } from "vitest"
import { sql } from "../../services/payments/src/db.ts"
import { paysWithKey, rollout, stopAtDoubleCharge } from "../../services/payments/src/rollout.ts"
import { paidOrder, reportCharge } from "../fixtures/orders.ts"
import { everyOrderWithKey } from "../fixtures/rollout.ts"

const startedAt = new Date("2026-12-07T09:00:00Z")
const orders = Array.from({ length: 1_000 }, (_, i) => 7_000 + i)
const withKey = (hours: number, stoppedAt: Date | null = null) =>
  orders.filter((id) =>
    paysWithKey(id, { startedAt, stoppedAt }, startedAt.getTime() + hours * 3_600_000),
  ).length

test("5 % pay with a key at first, half after a day, all after three days", () => {
  expect([0, 23, 24, 71, 72].map((hours) => withKey(hours))).toEqual([50, 50, 500, 500, 1_000])
})

test("a stopped rollout gives no new order a key", () => {
  expect(withKey(72, new Date("2026-12-08T09:00:00Z"))).toBe(0)
})

test("the first order charged twice stops it", async () => {
  await everyOrderWithKey()
  const order = await paidOrder()
  await stopAtDoubleCharge()
  expect((await sql.begin(rollout))?.stoppedAt).toBeNull()
  await reportCharge(order, { id: "ch_second", state: "paid" })
  await stopAtDoubleCharge()
  expect((await sql.begin(rollout))?.stoppedAt).not.toBeNull()
})
`,
  },
  {
    path: "services/payments/src/wait-limit.ts",
    added: `
// Ends the wait of an order the bank could not take for two hours: nothing is charged and the
// customer is told.
import { sql, type Tx } from "./db.ts"
import { orders } from "./orders.ts"
import { outbox } from "./outbox.ts"

export async function cancelLongWaits(): Promise<void> {
  while (await sql.begin(cancelOne));
}

/** One order in a transaction of its own, so an order that fails holds up no other. */
async function cancelOne(tx: Tx): Promise<boolean> {
  const [late] = await tx<{ key: string; orderId: number }[]>\`
    update payment_attempts set state = 'cancelled', settled_at = now()
    where key = (
      select a.key from payment_attempts a join orders o on o.id = a.order_id
      where a.state = 'parked' and o.placed_at < now() - interval '2 hours'
      order by o.placed_at limit 1
      for update of a skip locked)
    returning key, order_id\`
  if (late === undefined) return false
  await orders.cancel(tx, late.orderId, "The bank could not be reached for two hours.")
  // Leaves with this transaction, not with the hourly emails: the customer may want to buy elsewhere.
  await outbox.email(tx, "order-cancelled", late.orderId)
  // A charge sent just before the bank went down may have gone through. Ask once it is back, and
  // give the money back if so.
  await outbox.job(tx, "refund-if-paid", { key: late.key })
  return true
}
`,
  },
  {
    path: "tests/payments/wait-limit.test.ts",
    added: `
import { beforeEach, expect, test } from "vitest"
import { cancelLongWaits } from "../../services/payments/src/wait-limit.ts"
import { bank, resetBank } from "../fixtures/bank.ts"
import { mailbox, runJobs } from "../fixtures/outbox.ts"
import { attemptsOf, later, parkedPayment } from "../fixtures/orders.ts"

beforeEach(() => {
  resetBank()
  mailbox.clear()
})

test("an order waits two hours, not less", async () => {
  const { order } = await parkedPayment()
  await later("119 minutes")
  await cancelLongWaits()
  expect(await attemptsOf(order)).toMatchObject([{ state: "parked" }])
})

test("after two hours it is cancelled and the customer is told at once", async () => {
  const { order } = await parkedPayment()
  await later("121 minutes")
  await cancelLongWaits()
  await cancelLongWaits()
  expect(await attemptsOf(order)).toMatchObject([{ state: "cancelled" }])
  expect(bank.charges).toHaveLength(0)
  expect(mailbox.to(order.email)).toMatchObject([{ template: "order-cancelled" }])
})

test("money the bank took after all is given back", async () => {
  const { order, attempt } = await parkedPayment()
  await later("121 minutes")
  await cancelLongWaits()
  bank.hasTaken({ key: attempt.key, amount: order.totalCents, currency: "EUR" })
  await runJobs("refund-if-paid")
  expect(bank.refunds).toMatchObject([{ key: attempt.key }])
})
`,
  },
  {
    path: "services/checkout/src/cancel.ts",
    hunks: [
      {
        at: [1, 1],
        lines: `
+import { payments } from "@acme/payments"
 import { sql } from "./db.ts"
 import { orders } from "./orders.ts"

-export async function cancelOrder(id: number): Promise<void> {
-  await orders.cancel(sql, id, "The customer cancelled.")
+/** While the bank's answer is open nobody knows if there is money to give back, so we ask first. */
+export async function cancelOrder(id: number): Promise<"cancelled" | "asking-the-bank"> {
+  return sql.begin(async (tx) => {
+    // Locks the order first: a payment that closes right now waits, then sees the cancellation.
+    await orders.cancel(tx, id, "The customer cancelled.")
+    const attempt = await payments.latest(tx, id)
+    if (attempt?.state === "paid") await orders.refund(tx, id)
+    return attempt?.settledAt === null ? "asking-the-bank" : "cancelled"
+  })
 }
`,
      },
    ],
  },
  {
    path: "tests/checkout/cancel.test.ts",
    added: `
import { beforeEach, expect, test } from "vitest"
import { cancelOrder } from "../../services/checkout/src/cancel.ts"
import { askBank } from "../../services/payments/src/ask-bank.ts"
import { bank, resetBank } from "../fixtures/bank.ts"
import { refundsOf, silentPayment } from "../fixtures/orders.ts"

beforeEach(resetBank)

test("a cancelled order that turns out to be paid is refunded", async () => {
  const { order, attempt } = await silentPayment()
  expect(await cancelOrder(order.id)).toBe("asking-the-bank")
  bank.hasTaken({ key: attempt.key, amount: order.totalCents, currency: "EUR" })
  await askBank(attempt)
  expect(await refundsOf(order)).toHaveLength(1)
})

test("a cancelled order that was not paid is not charged any more", async () => {
  const { order, attempt } = await silentPayment()
  await cancelOrder(order.id)
  await askBank(attempt)
  expect(bank.charges).toHaveLength(0)
  expect(await refundsOf(order)).toHaveLength(0)
})
`,
  },
  {
    path: "services/payments/src/index.ts",
    hunks: [
      {
        at: [1, 1],
        lines: `
-import { charge } from "./charge.ts"
+import { attemptFor, latest } from "./attempts.ts"
+import { charge, chargeWithoutKey } from "./charge.ts"
 import { every } from "./every.ts"
+import { stopAtDoubleCharge } from "./rollout.ts"
+import { cancelLongWaits } from "./wait-limit.ts"
 import { tick } from "./worker.ts"

-export const payments = { charge }
+export const payments = { attemptFor, charge, chargeWithoutKey, latest }
+export type { Attempt } from "./attempts.ts"
+export type { PaymentHistory } from "./payment-steps.ts"
+export { paysWithKey, rollout } from "./rollout.ts"
 export { paymentRoutes } from "./routes.ts"

 export function startWorker(): void {
   every("1 second", tick)
+  every("1 minute", stopAtDoubleCharge)
+  every("1 minute", cancelLongWaits)
 }
`,
      },
    ],
  },
  {
    path: "services/payments/src/generated/db.ts",
    hunks: [
      {
        at: [41, 41],
        lines: `
 export type OrderEvent = {
   id: number
   orderId: number
   at: Date
   kind: string
   data: Record<string, string>
 }
+
+export type PaymentAttempt = {
+  key: string
+  orderId: number
+  amountCents: number
+  state: "created" | "sent" | "unknown" | "parked" | "paid" | "declined" | "cancelled"
+  sentAt: Date
+  settledAt: Date | null
+  bankChargeId: string | null
+}
`,
      },
    ],
  },
  {
    path: "scripts/replay-payments.ts",
    added: `
// Plays a recorded month again: every payment through the new code, against a bank that answers, stays
// silent and reports exactly when the real one did.
import { parseArgs } from "node:util"
import { payments } from "@acme/payments"
import { sql } from "../services/payments/src/db.ts"
import { RecordedBank } from "./replay/recorded-bank.ts"
import { readMonth } from "./replay/recordings.ts"

const { values } = parseArgs({ options: { month: { type: "string", default: "2026-11" } } })
const bank = new RecordedBank()
const count = { payments: 0, silent: 0, twice: 0, open: 0 }

for await (const recorded of readMonth(values.month)) {
  bank.play(recorded)
  count.payments += 1
  if (recorded.answeredAfterMs === null) count.silent += 1
  const attempt = await sql.begin((tx) => payments.attemptFor(tx, recorded.order))
  await payments.charge(attempt, recorded.order)
}
await bank.playToTheEnd()

// What counts is what the bank took, not what our own table says.
for (const taken of bank.chargesByOrder().values()) if (taken.length > 1) count.twice += 1
count.open = (await sql\`select 1 from payment_attempts where settled_at is null\`).length

console.table(count)
process.exitCode = count.twice === 0 && count.open === 0 ? 0 : 1
`,
  },
  {
    path: "tests/payments/replay.test.ts",
    added: `
import { expect, test } from "vitest"
import { RecordedBank } from "../../scripts/replay/recorded-bank.ts"
import { blackFriday } from "../fixtures/recordings.ts"

test("the recorded bank repeats what the real one did on Black Friday", async () => {
  const bank = new RecordedBank()
  for (const payment of blackFriday) bank.play(payment)
  await bank.playOldRetries()
  const twice = [...bank.chargesByOrder().values()].filter((taken) => taken.length > 1)
  // Without this the replay could pass against a bank that never goes silent.
  expect(twice).toHaveLength(61)
})
`,
  },
]

/** A template's lines, without the newline after its opening and before its closing backtick. */
const linesOf = (text: string): string[] => text.replace(/^\n/, "").replace(/\n$/, "").split("\n")

/** The marked lines of one hunk: an empty line is an unchanged empty line. */
const marked = (hunk: Hunk): string[] =>
  linesOf(hunk.lines).map((line) => (line === "" ? " " : line))

type Drawn = { status: "A" | "M"; headers: string[]; body: string[] }

function drawn(change: Change): Drawn {
  if ("added" in change) {
    const body = linesOf(change.added).map((line) => `+${line}`)
    return {
      status: "A",
      headers: ["new file mode 100644", "--- /dev/null", `+++ b/${change.path}`],
      body: [`@@ -0,0 +1,${body.length} @@`, ...body],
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
    }
  })

/** The unified diff of one of these files, or undefined for a path they do not change. */
export function changeDiff(changes: readonly Change[], path: string): string | undefined {
  const change = changes.find((c) => c.path === path)
  if (change === undefined) return undefined
  const { headers, body } = drawn(change)
  return [`diff --git a/${path} b/${path}`, ...headers, ...body, ""].join("\n")
}

/** Without a wait limit an order stays open until the bank is back, and the on-call hears of a long outage. */
const LONG_WAITS: Change[] = [
  {
    path: "services/payments/src/long-waits.ts",
    added: `
// Tells the on-call when orders have waited for the bank for two hours. They stay open until it is back.
import { sql } from "./db.ts"
import { page } from "./on-call.ts"

export async function reportLongWaits(): Promise<void> {
  const [waiting] = await sql<{ orders: number; since: Date }[]>\`
    select count(*)::int as orders, min(o.placed_at) as since
    from payment_attempts a join orders o on o.id = a.order_id
    where a.state = 'parked' and o.placed_at < now() - interval '2 hours'
    having count(*) > 0\`
  if (waiting === undefined) return
  await page(\`\${waiting.orders} orders wait for the bank, the first since \${waiting.since}.\`, {
    // One page for one outage, however often this runs.
    once: waiting.since.toISOString(),
  })
}
`,
  },
  {
    path: "tests/payments/long-waits.test.ts",
    added: `
import { beforeEach, expect, test } from "vitest"
import { reportLongWaits } from "../../services/payments/src/long-waits.ts"
import { bank, resetBank } from "../fixtures/bank.ts"
import { pages } from "../fixtures/on-call.ts"
import { attemptsOf, later, parkedPayment } from "../fixtures/orders.ts"

beforeEach(resetBank)

test("an order that waits for two hours reaches the on-call once and stays open", async () => {
  const { order } = await parkedPayment()
  await later("121 minutes")
  await reportLongWaits()
  await reportLongWaits()
  expect(pages()).toHaveLength(1)
  expect(await attemptsOf(order)).toMatchObject([{ state: "parked" }])
  expect(bank.charges).toHaveLength(0)
})
`,
  },
]

/** What the other files say instead when no order is ever cancelled for waiting too long. */
const withoutWaitLimit = (text: string): string =>
  text
    .replaceAll(", 'cancelled'", "")
    .replace(' | "cancelled"', "")
    .replaceAll("cancelLongWaits", "reportLongWaits")
    .replace("./wait-limit.ts", "./long-waits.ts")

function unlimited(change: Change): Change {
  const at = WAIT_LIMIT_PATHS.indexOf(change.path)
  if (at >= 0) return LONG_WAITS[at] as Change
  if ("added" in change) return { ...change, added: withoutWaitLimit(change.added) }
  const hunks = change.hunks.map((hunk) => ({ ...hunk, lines: withoutWaitLimit(hunk.lines) }))
  return { ...change, hunks }
}

const changes = (): Change[] => (hasWaitLimit() ? CHANGES : CHANGES.map(unlimited))

/** The files of the payments task, in the order they were written. */
export const demoFiles = (): WalkFile[] => changeRows(changes())

/** The diff of one of the payments task's files. */
export const demoCodeDiff = (path: string): string | undefined => changeDiff(changes(), path)
