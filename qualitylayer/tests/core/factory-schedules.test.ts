// When a factory's schedules are due by the clocks of its own time zone, and how that reads.

import { expect, test } from "bun:test"
import { nextOccurrence } from "../../src/core/factory-runtime/cron.ts"
import { dueSlots } from "../../src/core/factory-runtime/due-slots.ts"
import { scheduleWords } from "../../src/core/factory-runtime/schedule-words.ts"
import { startOf } from "../../src/core/factory-runtime/trigger-rows.ts"
import type { FactorySpec } from "../../src/factory-contracts.ts"

const HOUR = 3_600_000
const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString().slice(0, 16))

test("schedules follow the factory's clock: a skipped time comes at the next moment, a doubled one once", () => {
  const times = (crons: string[], timezone: string, from: string, hours: number) => {
    const found: (string | null)[] = []
    let last = Date.parse(`${from}Z`)
    const end = last + hours * HOUR
    for (let now = last; now <= end; now += HOUR / 4) {
      const schedules = { crons, timezone }
      const slot = dueSlots({ schedules, lastWatermarkUtcMs: last, nowMs: now, missed: "coalesce" })
      if (slot.shouldFire) found.push(iso(slot.dueSlotUtcMs))
      last = now
    }
    return found
  }
  // Berlin skips 02:00 to 03:00, which is 01:00 UTC; the two schedules meet there and start one.
  expect(times(["30 2 * * *", "0 3 * * *"], "Europe/Berlin", "2027-03-27T12:00", 40)).toEqual([
    "2027-03-28T01:00",
    "2027-03-29T00:30",
    "2027-03-29T01:00",
  ])
  // And shows 02:30 twice in October.
  expect(times(["30 2 * * *"], "Europe/Berlin", "2027-10-30T12:00", 40)).toEqual([
    "2027-10-31T00:30",
    "2027-11-01T01:30",
  ])
  // Half an hour and midnight are skipped too, each elsewhere.
  expect(times(["15 2 * * *"], "Australia/Lord_Howe", "2027-10-02T00:00", 24)).toEqual([
    "2027-10-02T15:30",
  ])
  expect(times(["@daily"], "America/Santiago", "2027-09-04T12:00", 24)).toEqual([
    "2027-09-05T04:00",
  ])
  // Slept through both: one start. A clock that went back: none.
  const slept = { schedules: { crons: ["@hourly", "5 * * * *"], timezone: "UTC" } }
  const now = Date.parse("2027-01-02T10:30Z")
  const missed = "coalesce" as const
  expect(
    dueSlots({ ...slept, missed, lastWatermarkUtcMs: now - 2 * HOUR, nowMs: now }),
  ).toMatchObject({ shouldFire: true, coalescedCount: 3 })
  expect(
    dueSlots({ ...slept, missed, lastWatermarkUtcMs: now, nowMs: now - 2 * HOUR }),
  ).toMatchObject({ shouldFire: false, clockRollback: true })
  // One that waited for a change to be closed starts late, but no later than its file allows.
  const waited = { schedules: { crons: ["0 7 * * 1"], timezone: "UTC" }, missed, nowMs: now }
  const waits = now - 25 * HOUR
  expect(dueSlots({ ...waited, lastWatermarkUtcMs: now - 1, waits })).toMatchObject({
    ...{ shouldFire: true, dueSlotUtcMs: waits, coalescedCount: 0 },
  })
  expect(
    dueSlots({ ...waited, lastWatermarkUtcMs: now - 1, waits, maxLatenessSeconds: 120 }),
  ).toMatchObject({ shouldFire: false, expiredSkipped: 1 })

  // Ten days, and most of a year: a rare schedule is still caught up, and a busy one counts its last week.
  const longSleep = (crons: string[], last: string, until: string) => {
    const [lastWatermarkUtcMs, nowMs] = [Date.parse(last), Date.parse(until)]
    const due = dueSlots({
      schedules: { crons, timezone: "UTC" },
      ...{ missed, lastWatermarkUtcMs, nowMs },
    })
    return [iso(due.dueSlotUtcMs), due.coalescedCount]
  }
  const [jan, feb] = ["2027-01-31T23:59Z", "2027-02-10T00:00Z"]
  expect(longSleep(["@monthly"], jan, feb)).toEqual(["2027-02-01T00:00", 0])
  expect(longSleep(["@yearly"], "2026-12-31T00:00Z", "2027-12-01T00:00Z")).toEqual([
    "2027-01-01T00:00",
    0,
  ])
  expect(longSleep(["* * * 1 *"], "2027-01-01T00:00Z", "2027-12-01T00:00Z")[0]).toBe(
    "2027-01-31T23:59",
  )
  expect(longSleep(["@monthly"], "2027-02-01T00:00Z", feb)).toEqual([null, 0])

  const from = Date.parse("2027-01-01T00:00Z")
  expect(iso(nextOccurrence("0 0 29 2 *", "UTC", from))).toBe("2028-02-29T00:00")
  expect(iso(nextOccurrence("0 0 */2 * 1", "UTC", from))).toBe("2027-01-11T00:00")
  expect(nextOccurrence("0 0 31 2 *", "UTC", from)).toBeNull()

  for (const [cron, zone, words] of [
    ["0 15 * * 5", "Europe/Berlin", "Fridays at 15:00, Berlin time"],
    ["0 9,15 * * 1-5", "America/New_York", "Weekdays at 09:00 and 15:00, New York time"],
    ["@monthly", "UTC", "On the 1st of every month at 00:00, UTC"],
    ["13 * * * *", "UTC", "Hourly at :13, UTC"],
    ["*/5 * * * *", "Europe/Berlin", "Every 5 minutes"],
    ["0 9 1 * 5", "Europe/Berlin", "0 9 1 * 5, Berlin time"],
    // Both of these are due every day.
    ["0 9 1-31 * 1", "UTC", "0 9 1-31 * 1, UTC"],
    ["0 9 1 * 0-6", "UTC", "0 9 1 * 0-6, UTC"],
  ] as const)
    expect(scheduleWords(cron, zone)).toBe(words)

  // A card and `factory list` say what starts a factory in few words.
  const at = (cron: string) => ({ provider: "schedule", event: "cron_fired", schedule: { cron } })
  const on = (event: string, filter?: Record<string, string[]>) => ({
    ...{ provider: "github", event },
    ...(filter ? { filter } : {}),
  })
  const sorting = on("issue.labeled", { labels: ["needs-sorting"] })
  const starts = (triggers: object[], more = {}) =>
    startOf({ automations: { a: { triggers } }, ...more } as unknown as FactorySpec)
  expect(starts([])).toEqual({ triggerSummary: "By hand" })
  expect(starts([], { background: true })).toEqual({ triggerSummary: "By your agent" })
  for (const [triggers, triggerSummary, startedBy] of [
    [[at("0 7 * * 1")], "Mondays, 07:00", "schedule"],
    [[at("13 * * * *")], "Hourly at :13", "schedule"],
    [[sorting], "Issue labelled needs-sorting", "event"],
    [[on("pull_request.checks_failed")], "Pull request checks fail", "event"],
    [[on("push")], "Push to the main branch", "event"],
    [[at("0 7 * * 1"), sorting], "2 triggers", "event"],
  ] as const)
    expect(starts([...triggers])).toEqual({ triggerSummary, startedBy })
})
