// The one live status in each of its seven states, from the task and the agent's signs of life:
// what the pill says (wide and narrow), what a click opens, and the sidebar's row in miniature.

import { describe, expect, test } from "bun:test"
import type { LiveSignals } from "../../src/core/live/liveness.ts"
import type { Need } from "../../src/core/need/need.ts"
import type { LiveReport, TaskSummary } from "../../src/server/api.ts"
import { shortNeed, statusNeedsYou, statusOf } from "../../src/ui/live-status.ts"
import { pendingGate, summary } from "../helpers/uiFixtures.ts"

const NOW = 1_800_000_000_000
const MIN = 60_000

function signals(patch: Partial<LiveSignals> = {}): LiveSignals {
  return {
    agent: "codex",
    hook: { at: NOW - 40_000, event: "PreToolUse", words: "bun test started" },
    tool: null,
    transcript: NOW - 3_000,
    cli: { at: NOW - 60_000, command: "next" },
    question: null,
    process: "alive",
    end: null,
    agents: [],
    ...patch,
  }
}

function live(patch: Partial<LiveReport> = {}): LiveReport {
  return { signals: signals(), progress: null, needs: [], refusal: null, question: null, ...patch }
}

const session = (agent = "codex", minutesAgo = 14) => ({
  agent,
  phase: "implement",
  state: "busy" as const,
  heartbeat: NOW - 60_000,
  since: NOW - minutesAgo * MIN,
  checkout: "/repo",
})

function task(patch: Partial<TaskSummary> = {}): TaskSummary {
  return summary({ stage: "implement", session: session(), live: live(), ...patch })
}

for (const answers of ["app", "terminal"] as const)
  test(`gate-tied status follows approvals from both summary and detail when answers are in ${answers}`, () => {
    const approvals = answers === "app" ? "terminal" : "app"
    const base = task({ stage: "plan", answers, approvals })
    const quoted = { settles: ["plan:decision:d1"] }
    const compact = {
      number: 2,
      text: "Use the task ledger?",
      ahead: null,
      gate: null,
      front: false,
      stopped: null,
      ...quoted,
    }
    const detail = {
      id: "gate-call",
      number: 2,
      question: compact.text,
      choices: [{ label: "Yes" }],
      recommended: 0,
      asked: NOW,
      ...quoted,
    }
    for (const value of [
      { ...base, live: live({ question: compact }) },
      { ...base, question: detail },
    ])
      expect(statusOf(value, NOW).outside === true).toBe(approvals === "terminal")
  })

test("a live question waiter cannot hide a confirmed dead owner", () => {
  expect(
    statusOf(
      task({
        live: live({
          signals: signals({
            process: "gone",
            question: NOW,
            ask: { at: NOW, waiting: true, alive: true },
          }),
        }),
      }),
      NOW,
    ).state,
  ).toBe("stopped")
})

test("Codex status works with only its session heartbeat and changes with its native hooks", () => {
  const t = task({
    stage: "plan",
    session: { ...session(), phase: "plan", heartbeat: NOW },
    live: live({ signals: null }),
  })
  expect(statusOf(t, NOW)).toMatchObject({ state: "working", agent: "Codex" })
  expect(statusOf(t, NOW + 5 * MIN)).toMatchObject({
    state: "quiet",
    text: "No news from Codex for 5 min",
  })
  t.live = live({
    signals: signals({
      hook: { at: NOW, event: "Stop", words: "turn ended" },
      transcript: null,
      cli: null,
      end: { at: NOW, kind: "turn-end" },
    }),
  })
  expect(statusOf(t, NOW)).toMatchObject({
    state: "your-move",
    text: "Codex waits for you in its window",
  })
  t.live = live({
    signals: signals({
      hook: { at: NOW, event: "SessionEnd", words: "session ended" },
      transcript: null,
      cli: null,
      end: { at: NOW, kind: "session-end" },
      process: "gone",
    }),
  })
  expect(statusOf(t, NOW)).toMatchObject({ state: "stopped", lead: "Codex's session ended" })
})

const need = (patch: Partial<Need> = {}): Need => ({
  for: "T14",
  what: "A Stripe test key for slice 4",
  why: "Slice 4 charges a test card.",
  kind: "secret",
  check: "STRIPE_TEST_SECRET_KEY",
  steps: [],
  place: ".env.local",
  ignored: true,
  state: "open",
  opened: NOW - 10 * MIN,
  waiting: null,
  set: null,
  reopened: null,
  resolved: null,
  told: false,
  ...patch,
})

const PROGRESS = {
  activeSlices: [2],
  slices: 5,
  slice: { n: 2, at: 2 },
  task: { id: "T5", at: 2, of: 3 },
  checkpointsAhead: [],
  finished: [],
  done: 3,
  total: 12,
  underWay: 0,
  leftMs: null,
  words: { place: "step 2 of 5 · task 2 of 3 (T5)", left: "", checkpoints: "", finished: "" },
}

describe("the live status", () => {
  test("unfinished position does not claim active slice work", () => {
    const t = task({ live: live({ progress: { ...PROGRESS, activeSlices: [] } }) })
    expect(statusOf(t, NOW)).toMatchObject({ state: "working", short: "Building", icon: "spin" })
    expect(statusOf(t, NOW).row.words).toBe("Building")
    expect(
      statusOf(task({ live: live({ progress: { ...PROGRESS, activeSlices: [3, 4] } }) }), NOW)
        .short,
    ).toBe("Building steps 3, 4")
  })

  test("slice activity cannot override stopped, quiet or need states", () => {
    expect(
      statusOf(
        task({ live: live({ progress: PROGRESS, signals: signals({ process: "gone" }) }) }),
        NOW,
      ).state,
    ).toBe("stopped")
    expect(
      statusOf(
        task({
          live: live({
            progress: PROGRESS,
            signals: signals({ hook: null, transcript: NOW - 6 * MIN, cli: null }),
          }),
        }),
        NOW,
      ).state,
    ).toBe("quiet")
    expect(statusOf(task({ live: live({ progress: PROGRESS, needs: [need()] }) }), NOW).state).toBe(
      "needs-you",
    )
  })

  test("stale and finished helpers are not counted at work", () => {
    const t = task({
      helpers: [
        { id: "old", line: "working", state: "running", at: NOW - 10 * MIN },
        { id: "done", line: "done", state: "done", at: NOW },
        { id: "fresh", line: "working", state: "running", at: NOW },
      ],
    })
    expect(statusOf(t, NOW).meta).toBe("1 agent · 14 min")
  })

  test("working: the agent, what it does, its agents and the time in the step", () => {
    const s = statusOf(
      task({
        live: live({
          progress: PROGRESS,
          signals: signals({
            agents: [
              { id: "a", words: "Slice 3", started: NOW - 6 * MIN, stopped: null },
              { id: "b", words: "Slice 4", started: NOW - 2 * MIN, stopped: null },
              { id: "c", words: "Tests", started: NOW - 9 * MIN, stopped: NOW - 7 * MIN },
            ],
          }),
        }),
      }),
      NOW,
    )
    expect(s).toMatchObject({
      state: "working",
      kind: "work",
      icon: "spin",
      agent: "Codex",
      text: "building step 2 of 5",
      short: "Building step 2 of 5",
      meta: "2 agents · 14 min",
      shortMeta: "14 min",
    })
    expect(s.row).toEqual({
      mark: "agent",
      words: "Building step 2 of 5 · 2 agents",
      tone: null,
      group: "running",
    })
    expect(
      statusOf(task({ stage: "plan", session: session("claude-code", 6) }), NOW),
    ).toMatchObject({
      agent: "Claude Code",
      text: "writing the Plan",
    })
  })

  test("a busy agent is never quiet: a command running for 10 minutes is still working", () => {
    const s = statusOf(
      task({
        live: live({
          signals: signals({
            hook: { at: NOW - 10 * MIN, event: "PreToolUse", words: "bun test started" },
            tool: { at: NOW - 10 * MIN, words: "Running bun test" },
            transcript: NOW - 10 * MIN,
            cli: { at: NOW - 10 * MIN, command: "next" },
          }),
        }),
      }),
      NOW,
    )
    expect(s.state).toBe("working")
  })

  test("needs you: a question, the Plan review, the final approval, a check that failed twice", () => {
    const asked = { number: 7, text: "Keep sessions?", ahead: 5, gate: null, front: false }
    const question = statusOf(
      task({ stage: "plan", live: live({ question: { ...asked, stopped: null } }) }),
      NOW,
    )
    expect(question).toMatchObject({
      kind: "you",
      text: "Needs you · question 7",
      target: { kind: "question" },
    })
    expect(question.row).toMatchObject({ words: "Q7 · about 5 to come", group: "you" })
    // Esc on the waiting `ask`: the agent stopped waiting, the answer given now is kept.
    const stopped = statusOf(
      task({ stage: "plan", live: live({ question: { ...asked, stopped: NOW - MIN } }) }),
      NOW,
    )
    expect(stopped).toMatchObject({
      state: "stopped",
      lead: "Codex stopped waiting",
      text: "your answer is kept",
      target: { kind: "question" },
    })
    expect(stopped.row).toMatchObject({ words: "Q7 · Codex stopped waiting", group: "you" })
    // Tell me more went to the agent: it works on the question, the card waits for what it finds.
    const looking = statusOf(
      task({
        stage: "plan",
        live: live({ question: { ...asked, stopped: null, looking: true } }),
      }),
      NOW,
    )
    expect(looking).toMatchObject({ state: "working", text: "looking into question 7" })
    expect(looking.row).toMatchObject({ words: "Looking into Q7", group: "running" })
    const plan = statusOf(
      task({ stage: "plan", gate: pendingGate("01-plan.md"), openItems: 3 }),
      NOW,
    )
    expect(plan).toMatchObject({ text: "Needs you · review the Plan", meta: "3 decisions" })
    const final = statusOf(
      task({ stage: "verify", verifyMode: "yours", gate: pendingGate("final"), openItems: 2 }),
      NOW,
    )
    expect(final).toMatchObject({ text: "Needs you · approve the result", meta: "2 items" })
  })

  test("your move outside the App: start the build, a permission prompt, the agent's turn ended", () => {
    const start = statusOf(task({ action: "implement" }), NOW)
    expect(start).toMatchObject({
      kind: "move",
      lead: "Your move",
      text: "start the build in a new session",
      short: "start the build",
    })
    expect(start.command).toContain("implement")
    expect(start.row.group).toBe("you")
    const permission = statusOf(
      task({
        session: session("claude-code"),
        live: live({
          signals: signals({
            agent: "claude-code",
            end: { at: NOW - 30_000, kind: "permission" },
            hook: { at: NOW - 30_000, event: "Notification", words: "" },
            transcript: NOW - 30_000,
          }),
        }),
      }),
      NOW,
    )
    expect(permission).toMatchObject({
      kind: "move",
      text: "Claude Code asks for permission in its window",
    })
    expect(permission.row.words).toBe("Allow it in Claude Code")
    const turn = statusOf(
      task({
        live: live({
          signals: signals({
            end: { at: NOW - 30_000, kind: "turn-end" },
            hook: { at: NOW - 30_000, event: "Stop", words: "" },
            transcript: NOW - 30_000,
          }),
        }),
      }),
      NOW,
    )
    expect(turn.text).toBe("Codex waits for you in its window")
  })

  test("quiet after 4 minutes of nothing, alive; after 20 it is your move", () => {
    const quietFor = (m: number) =>
      statusOf(
        task({
          live: live({
            signals: signals({
              hook: { at: NOW - m * MIN, event: "PostToolUse", words: "" },
              transcript: NOW - m * MIN,
              cli: { at: NOW - m * MIN, command: "next" },
            }),
          }),
        }),
        NOW,
      )
    expect(quietFor(3).state).toBe("working")
    expect(quietFor(6)).toMatchObject({
      state: "quiet",
      kind: "quiet",
      text: "No news from Codex for 6 min",
      meta: "it may still be thinking",
    })
    expect(quietFor(6).row).toMatchObject({
      mark: "quiet",
      words: "No news for 6 min",
      group: "running",
    })
    expect(quietFor(22)).toMatchObject({
      state: "your-move",
      kind: "move",
      icon: "hour",
      lead: "No news for 22 min",
      text: "check Codex's window",
    })
    expect(quietFor(22).row).toMatchObject({
      mark: "stop",
      words: "No news for 22 min",
      group: "you",
    })
  })

  test("stopped: the session ended, Esc, the process is gone", () => {
    const stopped = (patch: Partial<LiveSignals>) =>
      statusOf(task({ live: live({ signals: signals(patch) }) }), NOW)
    expect(
      stopped({
        end: { at: NOW - MIN, kind: "session-end" },
        hook: { at: NOW - MIN, event: "SessionEnd", words: "" },
        transcript: NOW - MIN,
        process: "gone",
      }),
    ).toMatchObject({
      state: "stopped",
      lead: "Codex's session ended",
      text: "continue using QualityLayer",
      short: "Session ended · continue with QL",
    })
    expect(
      stopped({
        end: { at: NOW - MIN, kind: "interrupted" },
        hook: { at: NOW - 2 * MIN, event: "PreToolUse", words: "" },
        transcript: NOW - MIN,
      }),
    ).toMatchObject({
      lead: "You stopped Codex",
      text: "type anything there to go on",
    })
    const crashed = stopped({ process: "gone" })
    expect(crashed).toMatchObject({
      lead: "Codex quit unexpectedly",
      short: "Codex quit · continue with QL",
    })
    expect(crashed.row).toMatchObject({ mark: "stop", group: "you" })
  })

  test("error: a refusal is being fixed; the same refusal twice moves to Needs you", () => {
    const once = statusOf(
      task({
        stage: "plan",
        live: live({
          refusal: {
            lead: "Plan refused",
            words: "two slices change the same file",
            count: 1,
            at: NOW,
            since: NOW,
          },
        }),
      }),
      NOW,
    )
    expect(once).toMatchObject({
      state: "error",
      kind: "err",
      lead: "Plan refused",
      text: "two slices change the same file",
      meta: "being fixed",
    })
    expect(once.row).toMatchObject({ mark: "err", tone: "red", group: "running" })
    const twice = statusOf(
      task({
        stage: "plan",
        live: live({
          refusal: { lead: "Plan refused", words: "x", count: 2, at: NOW, since: NOW },
        }),
      }),
      NOW,
    )
    expect(twice).toMatchObject({
      state: "needs-you",
      text: "Needs you · the Plan was refused twice",
    })
    expect(twice.row.words).toBe("Refused twice · your call")
  })

  test("a need: open while the build goes on, then the build waits for it", () => {
    const open = statusOf(task({ live: live({ needs: [need()] }) }), NOW)
    expect(open).toMatchObject({
      kind: "you",
      text: "Needs you · a Stripe test key for slice 4",
      meta: "the build goes on",
      short: "Needs you · Stripe test key",
      shortMeta: "goes on",
      target: { kind: "need", for: "T14" },
    })
    expect(open.row.words).toBe("Stripe test key · build goes on")
    const waits = statusOf(task({ live: live({ needs: [need({ waiting: NOW - 9 * MIN })] }) }), NOW)
    expect(waits).toMatchObject({
      icon: "hour",
      text: "The build waits for you · a Stripe test key",
      meta: "9 min",
      short: "The build waits · Stripe test key",
    })
    expect(waits.row.words).toBe("The build waits · Stripe test key")
    // Resolved, it is a receipt: the pill is back to Working.
    expect(
      statusOf(task({ live: live({ needs: [need({ state: "resolved" })] }) }), NOW).state,
    ).toBe("working")
    expect(shortNeed("A GitHub login for task T3")).toBe("GitHub login")
    // A need written as sentences keeps its first one, cut at a word, never mid-word.
    expect(
      shortNeed(
        "Allow the session to commit slice 1 of the instructions build while another session's hunks sit in serve.ts. The agent cannot do it.",
      ),
    ).toBe("Allow the session to commit slice 1 of the…")
    expect(shortNeed("Docker running for the Linux suite. The agent cannot start it.")).toBe(
      "Docker running for the Linux suite",
    )
  })

  test("done: shipped with its time and pull request", () => {
    const at = new Date(2026, 9, 6, 15, 40).getTime()
    const s = statusOf(
      {
        ...task({ stage: "shipped" }),
        shipped: { approvedAt: at, pr: { number: 482, url: "" } } as never,
      },
      NOW,
    )
    expect(s).toMatchObject({
      state: "done",
      kind: "done",
      text: "Shipped · approved at 15:40",
      meta: "pull request #482",
      short: "Shipped · 15:40",
    })
    expect(s.row.group).toBe("shipped")
  })

  test("done: approved without a pull request says Approved, in the detail and in the list", () => {
    const at = new Date(2026, 9, 6, 15, 40).getTime()
    const detail = statusOf(
      {
        ...task({ stage: "shipped" }),
        shipped: { approvedAt: at, pr: null, choice: "only" } as never,
      },
      NOW,
    )
    expect(detail).toMatchObject({
      text: "Approved at 15:40",
      short: "Approved · 15:40",
      meta: null,
    })
    expect(detail.row.group).toBe("shipped")
    const row = statusOf(
      {
        ...task({ stage: "shipped" }),
        closing: {
          shipped: "2026-10-04",
          slices: 1,
          firstPass: true,
          touched: [],
          how: "approved",
        },
      },
      NOW,
    )
    expect(row.row.words).toMatch(/^Approved · /)
  })

  test("stopped beats a question; the approved Plan's start beats a planning session that ended", () => {
    const ended = signals({
      end: { at: NOW - MIN, kind: "session-end" },
      hook: { at: NOW - MIN, event: "SessionEnd", words: "" },
      transcript: NOW - MIN,
      process: "gone",
    })
    expect(
      statusOf(
        task({
          stage: "plan",
          live: live({
            signals: ended,
            question: {
              number: 7,
              text: "x",
              ahead: null,
              gate: null,
              front: false,
              stopped: null,
            },
          }),
        }),
        NOW,
      ).state,
    ).toBe("stopped")
    expect(statusOf(task({ action: "implement", live: live({ signals: ended }) }), NOW).text).toBe(
      "start the build in a new session",
    )
    expect(statusNeedsYou(task({ live: live({ signals: ended }) }), NOW)).toBe(true)
  })

  test("the approval beats an agent that ended: nothing was left for it to do", () => {
    const gone = live({ signals: signals({ process: "gone", stoppedAt: NOW - MIN }) })
    const final = pendingGate("final")
    expect(
      statusOf(task({ stage: "verify", action: "final", gate: final, live: gone }), NOW),
    ).toMatchObject({ state: "needs-you", row: { words: "Approve the result" } })
    expect(statusOf(task({ stage: "verify", live: gone }), NOW).state).toBe("stopped")
  })
})

describe("a task whose agent runs in the terminal", () => {
  const asked = { number: 7, text: "Keep sessions?", ahead: 5, gate: null, front: false }
  const question = (answers: "app" | "terminal") =>
    statusOf(
      task({
        stage: "plan",
        answers,
        live: live({ question: { ...asked, stopped: null } }),
      }),
      NOW,
    )

  test("the sidebar words, the pill and the narrow header say it is answered in the terminal", () => {
    const outside = question("terminal")
    expect(outside.row.words).toBe("Q7 · about 5 to come · in your own agent")
    expect(outside.text).toBe("Needs you · question 7 · in your own agent")
    expect(outside.short).toBe("Needs you · question 7 · in your own agent")
    expect(outside).toMatchObject({ state: "needs-you", target: { kind: "question" } })
    expect(outside.row.group).toBe("you")
  })

  test("the Plan review and the final approval carry it too", () => {
    const plan = statusOf(
      task({ stage: "plan", answers: "terminal", gate: pendingGate("01-plan.md"), openItems: 3 }),
      NOW,
    )
    expect(plan.row.words).toBe("Review the Plan · in your own agent")
    const final = statusOf(
      task({
        stage: "verify",
        verifyMode: "yours",
        answers: "terminal",
        gate: pendingGate("final"),
        openItems: 2,
      }),
      NOW,
    )
    expect(final.row.words).toBe("Approve the result · in your own agent")
  })

  test("a task that runs in the App keeps its words, and so does a need the person meets elsewhere", () => {
    const inApp = question("app")
    expect(inApp.row.words).toBe("Q7 · about 5 to come")
    expect(inApp.text).toBe("Needs you · question 7")
    const need = statusOf(
      task({
        answers: "terminal",
        live: live({
          needs: [
            {
              for: "slice-4",
              what: "A Stripe test key for slice 4",
              state: "open",
              waiting: null,
            } as unknown as Need,
          ],
        }),
      }),
      NOW,
    )
    expect(need.row.words).not.toContain("in your own agent")
  })
})
