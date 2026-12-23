// Verify's mode, read from the record: hand-written sequences and the three real tasks of 10 Nov 2026.

import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fixRoundsOf, type VerifyMode, verifyModeOf } from "../../src/core/task/stages.ts"

type Event = Record<string, unknown>

const failed = (budgeted = true): Event => ({ event: "verify_result", passed: false, budgeted })
const passed: Event = { event: "verify_result", passed: true }

describe("verifyModeOf", () => {
  const cases: [string, Event[], boolean, VerifyMode][] = [
    ["nothing yet", [], false, "checking"],
    ["a failed result with a round left", [failed()], false, "fixing"],
    [
      "three failed results without an exit still allow fixing",
      [failed(), failed(), failed()],
      false,
      "fixing",
    ],
    [
      "the exit question is open",
      [failed(), failed(), failed(), { event: "verify_exit" }],
      true,
      "asked",
    ],
    [
      "the person asked for one more round",
      [
        failed(),
        failed(),
        failed(),
        { event: "verify_exit" },
        { event: "fix_round_asked", by: "user" },
      ],
      false,
      "fixing",
    ],
    [
      "an environment block spends no round",
      [failed(false), failed(false), failed(false)],
      false,
      "fixing",
    ],
    [
      "an environment block with its question open",
      [failed(false), { event: "verify_exit" }],
      true,
      "asked",
    ],
    ["a pass stands", [failed(), passed], false, "yours"],
    [
      "a pass reopened by the person's comment",
      [passed, { event: "verify_reopened" }],
      false,
      "rechecking",
    ],
    ["a recheck that passes again", [passed, { event: "verify_reopened" }, passed], false, "yours"],
    ["a recheck that fails", [passed, { event: "verify_reopened" }, failed()], false, "fixing"],
    [
      "the person's request that an earlier stage took up",
      [
        passed,
        { event: "gate.decided", from: "verify", to: "implement" },
        { event: "gate_settled", target: "final", decision: "changes" },
      ],
      false,
      "checking",
    ],
    [
      "a pass the final full check withdrew",
      [passed, { event: "verify_withdrawn" }],
      false,
      "fixing",
    ],
    [
      "the person's amendment starts the check again",
      [failed(), failed(), { event: "plan_amended", by: "user" }],
      false,
      "checking",
    ],
    [
      "an agent's amendment changes nothing",
      [passed, { event: "plan_amended", by: "agent" }],
      false,
      "yours",
    ],
    [
      "a reopening without a pass changes nothing",
      [failed(), { event: "verify_reopened" }],
      false,
      "fixing",
    ],
  ]
  for (const [name, events, openExit, mode] of cases)
    test(name, () => expect(verifyModeOf(events, openExit)).toBe(mode))
})

// The real logs carry the seven-step names; replayed as the three steps record them.
function replay(name: string): Event[] {
  const text = readFileSync(
    join(import.meta.dir, "../fixtures/event-logs", `${name}.ndjson`),
    "utf8",
  )
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Event)
    .filter((event) => event.event !== "verify_passed" && event.event !== "verify_failed")
    .map((event) =>
      event.event === "review_invalidated"
        ? { ...event, event: "verify_reopened" }
        : event.event === "review_requested"
          ? { ...event, event: "verify_ready" }
          : event,
    )
}

/** An exit question is open from its writing until a round is asked, the person amends or a judgement runs. */
function openExitAt(events: readonly Event[]): boolean {
  let open = false
  for (const event of events) {
    if (event.event === "verify_exit") open = true
    else if (
      event.event === "fix_round_asked" ||
      event.event === "verify_result" ||
      (event.event === "plan_amended" && event.by === "user")
    )
      open = false
  }
  return open
}

function modes(events: readonly Event[]): VerifyMode[] {
  const out: VerifyMode[] = []
  for (let i = 1; i <= events.length; i++) {
    const head = events.slice(0, i)
    const kind = head[i - 1]?.event
    if (
      kind === "verify_result" ||
      kind === "verify_exit" ||
      kind === "verify_withdrawn" ||
      kind === "verify_reopened" ||
      kind === "fix_round_asked"
    )
      out.push(verifyModeOf(head, openExitAt(head)))
  }
  return out
}

describe("the three real tasks of 10 Nov, replayed", () => {
  test("the Review panel: ten judgements, two exits, a withdrawal, two reopenings, then yours", () => {
    const events = replay("review-panel")
    // Each entry into a mode once: the failing result and its exit record both read "asked".
    const seen = modes(events).filter((mode, i, all) => mode !== all[i - 1])
    expect(seen.at(-1)).toBe("yours")
    expect(seen.filter((mode) => mode === "asked")).toHaveLength(2)
    expect(seen.filter((mode) => mode === "rechecking")).toHaveLength(2)
    expect(verifyModeOf(events, openExitAt(events))).toBe("yours")
  })

  test("Machines: its exit question is still open", () => {
    const events = replay("machines")
    expect(verifyModeOf(events, openExitAt(events))).toBe("asked")
  })

  test("Customer API: shipped from a standing pass", () => {
    const events = replay("customer-api")
    expect(verifyModeOf(events, openExitAt(events))).toBe("yours")
  })

  test("fixRoundsOf reads the replayed logs as it read the originals", () => {
    for (const name of ["review-panel", "machines", "customer-api"]) {
      const original = readFileSync(
        join(import.meta.dir, "../fixtures/event-logs", `${name}.ndjson`),
        "utf8",
      )
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Event)
      expect(fixRoundsOf(replay(name))).toEqual(fixRoundsOf(original))
    }
  })
})
