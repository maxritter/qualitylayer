// What the live status tells the person in the background: each moment once, the first question
// after /ql left to the CLI (which brings the App forward) and the later ones notified without
// stealing focus, agent progress never notified, and the window title counting the open questions.

import { describe, expect, test } from "bun:test"
import type { LiveSignals } from "../../src/core/live/liveness.ts"
import type { Need } from "../../src/core/need/need.ts"
import type { LiveReport, TaskSummary } from "../../src/server/api.ts"
import { parseRoute } from "../../src/ui/hooks-route.ts"
import {
  confirmedQuestions,
  liveNoticesFor,
  noticeWakeAt,
  runLiveNoticeOf,
  windowTitle,
} from "../../src/ui/live-notify.ts"
import { summary } from "../helpers/uiFixtures.ts"

const NOW = 1_800_000_000_000
const MIN = 60_000

const signals = (patch: Partial<LiveSignals> = {}): LiveSignals => ({
  agent: "claude-code",
  session: "s1",
  hook: { at: NOW - 5_000, event: "PostToolUse", words: "" },
  tool: null,
  transcript: NOW - 2_000,
  cli: { at: NOW - 5_000, command: "next" },
  question: null,
  process: "alive",
  end: null,
  agents: [],
  ...patch,
})

const live = (patch: Partial<LiveReport> = {}): LiveReport => ({
  signals: signals(),
  progress: null,
  needs: [],
  refusal: null,
  question: null,
  ...patch,
})

const task = (id: string, patch: Partial<TaskSummary> = {}): TaskSummary =>
  summary({
    id,
    title: `Task ${id}`,
    stage: "plan",
    session: {
      agent: "claude-code",
      phase: "plan",
      state: "busy",
      heartbeat: NOW,
      since: NOW - 10 * MIN,
      checkout: "/repo",
    },
    live: live(),
    ...patch,
  })

const asking = (id: string, number: number, front = false) =>
  task(id, {
    openItems: 1,
    live: live({
      signals: {
        ...signals(),
        ask: { at: NOW - 5_000, waiting: true, alive: true },
      },
      question: {
        number,
        text: `Question text ${number}`,
        ahead: 3,
        gate: null,
        front,
        stopped: null,
      },
    }),
  })

describe("live notifications", () => {
  for (const answers of ["app", "terminal"] as const)
    for (const tied of [false, true])
      test(`${tied ? "gate-tied" : "ordinary"} live questions keep their own side when answers are in ${answers}`, () => {
        const approvals = answers === "app" ? "terminal" : "app"
        const id = `mixed-${answers}-${tied}`
        const before = task(id, { stage: "plan", answers, approvals })
        const question = {
          number: 2,
          text: "Use the task ledger?",
          ahead: null,
          gate: null,
          front: false,
          stopped: null,
          ...(tied ? { settles: ["plan:decision:d1"] } : {}),
        }
        const after = {
          ...before,
          openItems: 1,
          live: live({
            signals: {
              ...signals(),
              ask: { at: NOW - 5_000, waiting: true, alive: true },
            },
            question,
          }),
        }
        const initial = liveNoticesFor(null, [before], NOW)
        const here = (tied ? approvals : answers) === "app"
        expect(
          liveNoticesFor(initial.seen, [after], NOW, new Map([[id, "gate-batch"]])).notices,
        ).toHaveLength(here ? 1 : 0)
        expect(windowTitle([after], undefined, NOW).badge).toBe(here ? 1 : 0)
      })
  test("a batch keeps one moment while its first question and projection change", () => {
    const batches = new Map([["a", "b1"]])
    const initial = liveNoticesFor(null, [task("a")], NOW, new Map())
    const opened = liveNoticesFor(initial.seen, [asking("a", 2)], NOW, batches)
    expect(opened.notices.map((n) => n.key)).toEqual(["a|batch|b1"])
    const labelled = liveNoticesFor(
      initial.seen,
      [task("a")],
      NOW,
      batches,
      new Set(),
      new Map([["a", "Task a · Choose output"]]),
    )
    expect(labelled.notices[0]?.body).toBe("Choose output\nTask a")
    expect(liveNoticesFor(opened.seen, [asking("a", 3)], NOW, batches).notices).toEqual([])
  })
  test("a newer task question waits for its shell identity before notifying", () => {
    const initial = liveNoticesFor(null, [task("a")], NOW, new Map(), new Set())
    const ahead = liveNoticesFor(initial.seen, [asking("a", 2)], NOW, new Map(), new Set())
    expect(ahead.notices).toEqual([])
    expect(
      liveNoticesFor(
        ahead.seen,
        [asking("a", 2)],
        NOW,
        new Map([["a", "b1"]]),
        new Set(),
      ).notices.map((n) => n.key),
    ).toEqual(["a|batch|b1"])
  })
  test("an approval has a stable moment", () => {
    const initial = liveNoticesFor(null, [task("a")], NOW)
    const approval = task("a", {
      gate: { target: "01-plan.md", opened: NOW - 3_000, decision: "pending", settled: false },
    })
    const look = liveNoticesFor(initial.seen, [approval], NOW)
    expect(look.notices).toHaveLength(1)
    expect(look.notices[0]?.title).toContain("Plan ready")
    expect(liveNoticesFor(look.seen, [approval], NOW).notices).toEqual([])
  })
  test("a split task notifies only its App side: the Plan when approvals are here, not when they are in the agent", () => {
    const gate = {
      target: "01-plan.md",
      opened: NOW - 3_000,
      decision: "pending" as const,
      settled: false,
    }
    const approvalsHere = task("a", { answers: "terminal", approvals: "app", gate })
    const initial = liveNoticesFor(
      null,
      [task("a", { answers: "terminal", approvals: "app" })],
      NOW,
    )
    const here = liveNoticesFor(initial.seen, [approvalsHere], NOW)
    expect(here.notices.map((n) => n.title)).toEqual(["Task a: Plan ready"])
    const approvalsThere = task("b", { answers: "app", approvals: "terminal", gate })
    const before = liveNoticesFor(null, [task("b", { answers: "app", approvals: "terminal" })], NOW)
    expect(liveNoticesFor(before.seen, [approvalsThere], NOW).notices).toEqual([])
    const bothThere = task("c", { answers: "terminal", approvals: "terminal", gate })
    // The badge counts a split task as an App task when what waits is on the App's side.
    const appTask = windowTitle([task("d", { gate })], undefined, NOW).badge
    expect(windowTitle([approvalsHere], undefined, NOW).badge).toBe(appTask)
    expect(windowTitle([approvalsThere, bothThere], undefined, NOW).badge).toBe(0)
  })

  test("a question notifies once; the first after /ql is the CLI's, the later ones notify here", () => {
    // The first look learns what is there and tells nothing.
    let look = liveNoticesFor(null, [task("a")], NOW)
    expect(look.notices).toEqual([])
    // `question ask` brought the App forward and told question 1 itself: no second notice.
    look = liveNoticesFor(look.seen, [asking("a", 1, true)], NOW)
    expect(look.notices).toEqual([])
    // Question 2 notifies, once; the notice has no way to steal focus.
    look = liveNoticesFor(look.seen, [asking("a", 2)], NOW)
    expect(look.notices).toEqual([
      {
        key: "a|question|2",
        title: "Question 2 for you",
        body: "Question text 2\nTask a",
        route: "#/task/a?focus=plan",
      },
    ])
    look = liveNoticesFor(look.seen, [asking("a", 2)], NOW)
    expect(look.notices).toEqual([])
    look = liveNoticesFor(look.seen, [task("a")], NOW)
    expect(liveNoticesFor(look.seen, [asking("a", 2)], NOW).notices).toEqual([])
  })

  test("the shell lists a waiting question as its own row or, in Plan, as the Plan item: either confirms it", () => {
    const row = (state: string, itemId: string, batch: string | null = null) =>
      ({ state, batch, target: { taskId: "a", itemId } }) as never
    expect(
      confirmedQuestions([
        row("open", "question:2"),
        row("open", "plan:question:3"),
        // Not a question's confirmation: answered, a batch's own rows, other items.
        row("settled", "question:4"),
        row("open", "q1", "a|b1"),
        row("open", "plan:decision:d1"),
        row("open", "plan:question:x"),
      ]),
    ).toEqual(new Set(["a|question|2", "a|question|3"]))
    // The first question of a task: the CLI's launcher tells it on this computer, so the page keeps
    // quiet; its Plan item still confirms it where a page does tell it (a machine's, framed).
    const confirmed = confirmedQuestions([row("open", "plan:question:1")])
    const before = liveNoticesFor(null, [task("a")], NOW, new Map(), confirmed)
    expect(
      liveNoticesFor(before.seen, [asking("a", 1, true)], NOW, new Map(), confirmed).notices,
    ).toEqual([])
    // A later question confirmed by its Plan item notifies, once.
    const later = confirmedQuestions([row("open", "plan:question:2")])
    const told = liveNoticesFor(before.seen, [asking("a", 2)], NOW, new Map(), later)
    expect(told.notices.map((n) => n.key)).toEqual(["a|question|2"])
    expect(liveNoticesFor(told.seen, [asking("a", 2)], NOW, new Map(), later).notices).toEqual([])
    // Without the shell's row it still waits for its identity.
    expect(
      liveNoticesFor(before.seen, [asking("a", 2)], NOW, new Map(), new Set()).notices,
    ).toEqual([])
  })

  test("a permission prompt, a stopped agent and a need each notify; work going on never does", () => {
    let look = liveNoticesFor(null, [task("a"), task("b"), task("c")], NOW)
    look = liveNoticesFor(look.seen, [task("a"), task("b"), task("c")], NOW + MIN)
    expect(look.notices).toEqual([])
    const need: Need = {
      for: "T14",
      what: "A Stripe test key for slice 4",
      why: "",
      kind: "secret",
      check: null,
      steps: [],
      place: null,
      ignored: false,
      state: "open",
      opened: NOW,
      waiting: null,
      set: null,
      reopened: null,
      resolved: null,
      told: false,
    }
    look = liveNoticesFor(
      look.seen,
      [
        task("a", {
          live: live({
            signals: signals({
              end: { at: NOW, kind: "permission" },
              hook: { at: NOW, event: "Notification", words: "" },
              transcript: NOW,
            }),
          }),
        }),
        task("b", { live: live({ signals: signals({ process: "gone" }) }) }),
        task("c", { stage: "implement", live: live({ needs: [need] }) }),
      ],
      NOW + MIN,
    )
    expect(look.notices.map((n) => n.title)).toEqual([
      "Claude Code asks for permission",
      "Claude Code quit unexpectedly",
      "The build needs you",
    ])
    expect(look.notices[1]?.body).toBe("Continue using QualityLayer.\nTask b")
  })

  test("an ask that stopped waiting notifies that the answer is kept", () => {
    const waiting = asking("a", 4)
    const stopped = task("a", {
      live: live({
        question: {
          number: 4,
          text: "Question text 4",
          ahead: null,
          gate: null,
          front: false,
          stopped: NOW,
        },
      }),
    })
    const look = liveNoticesFor(liveNoticesFor(null, [waiting], NOW).seen, [stopped], NOW + MIN)
    expect(look.notices).toHaveLength(1)
    expect(look.notices[0]).toMatchObject({
      title: "Claude Code stopped waiting",
      body: "Question 4 is still open. Your answer is kept.\nTask a",
    })
  })

  test("the window title counts open questions without naming an unrelated task", () => {
    expect(windowTitle([task("a"), task("b")])).toEqual({ title: "QualityLayer", badge: 0 })
    expect(windowTitle([asking("a", 3), asking("b", 7), task("c")])).toEqual({
      title: "(2) Needs you · QualityLayer",
      badge: 2,
    })
    expect(windowTitle([asking("a", 2), asking("b", 26)], "a")).toEqual({
      title: "(2) Question 2 · Task a",
      badge: 2,
    })
    expect(windowTitle([task("a"), asking("b", 26)], "a").title).toBe("(1) Task a · QualityLayer")
  })
})

// A Chat's live row decides what notifies (S7): Needs you after 1.5 s, Your turn and Stopped early;
// working, quiet and a stop the person chose never.
describe("a Chat's notifications", () => {
  const chat = (patch: Partial<LiveSignals> = {}, extra: Partial<TaskSummary> = {}): TaskSummary =>
    summary({
      id: "c",
      type: "chat",
      stage: "chat",
      title: "Usage export skips archived accounts",
      projectName: "platform",
      session: {
        agent: "claude-code",
        phase: "chat",
        state: "busy",
        heartbeat: NOW,
        since: NOW - 10 * MIN,
        checkout: "/repo",
      },
      live: live({ signals: signals(patch) }),
      ...extra,
    })
  const permission = (at: number) =>
    chat({
      end: { at, kind: "permission" },
      hook: { at, event: "Notification", words: "" },
      tool: { at: at - 500, words: "Running bun test services/reports" },
      transcript: at,
    })
  const first = (tasks: TaskSummary[], now = NOW) => liveNoticesFor(null, tasks, now)

  test("Needs you names the agent, the project, the Chat and the request after 2 s", () => {
    const look = liveNoticesFor(first([chat()]).seen, [permission(NOW - 2_000)], NOW)
    expect(look.notices).toEqual([
      {
        key: `c|chat-needs|${NOW - 2_000}`,
        title: "Claude Code needs you",
        body: "platform · Usage export skips archived accounts\nRun bun test services/reports?",
        route: "#/task/c?focus=conversation",
      },
    ])
    expect(liveNoticesFor(look.seen, [permission(NOW - 2_000)], NOW + MIN).notices).toEqual([])
  })

  test("a need that resolves inside the 2 s is dropped, and a held one is woken for", () => {
    const seen = first([chat()]).seen
    const held = permission(NOW - 1_000)
    expect(liveNoticesFor(seen, [held], NOW).notices).toEqual([])
    expect(noticeWakeAt([held], NOW)).toBe(NOW + 1_000)
    // The agent went on before the hold ended: nothing was ever told.
    const resolved = chat({ hook: { at: NOW + 200, event: "PostToolUse", words: "" } })
    expect(liveNoticesFor(seen, [resolved], NOW + 600).notices).toEqual([])
    expect(noticeWakeAt([resolved], NOW + 600)).toBeNull()
  })

  test("a question the agent waits on notifies as Needs you", () => {
    const asked = chat({ ask: { at: NOW, waiting: true, alive: true } }, { openItems: 1 })
    const look = liveNoticesFor(first([chat()]).seen, [asked], NOW)
    expect(look.notices.map((n) => [n.title, n.body])).toEqual([
      ["Claude Code needs you", "platform · Usage export skips archived accounts\nA question"],
    ])
  })

  test("Your turn notifies once the turn end has held, and Esc is not a turn to tell", () => {
    const seen = first([chat()]).seen
    const turn = chat({
      end: { at: NOW - 5_000, kind: "turn-end" },
      hook: { at: NOW - 5_000, event: "Stop", words: "" },
    })
    const look = liveNoticesFor(seen, [turn], NOW)
    expect(look.notices.map((n) => [n.title, n.body])).toEqual([
      [
        "Claude Code: your turn",
        "platform · Usage export skips archived accounts\nIt finished. Reply to go on.",
      ],
    ])
    // Held: the next step may follow within 2 s.
    const quick = chat({
      end: { at: NOW - 500, kind: "turn-end" },
      hook: { at: NOW - 500, event: "Stop", words: "" },
    })
    expect(liveNoticesFor(seen, [quick], NOW).notices).toEqual([])
    expect(noticeWakeAt([quick], NOW)).toBe(NOW + 1_500)
    const esc = chat({
      end: { at: NOW - 5_000, kind: "interrupted" },
      hook: { at: NOW - 5_000, event: "Stop", words: "" },
    })
    expect(liveNoticesFor(seen, [esc], NOW).notices).toEqual([])
  })

  test("Stopped early notifies; a session the person ended, working and quiet never do", () => {
    const seen = first([chat()]).seen
    const early = chat({ process: "gone", stoppedAt: NOW - MIN })
    expect(liveNoticesFor(seen, [early], NOW).notices.map((n) => [n.title, n.body])).toEqual([
      [
        "Claude Code stopped early",
        "platform · Usage export skips archived accounts\nIt ended while working. Continue from the Chat.",
      ],
    ])
    const ended = chat({ process: "gone", end: { at: NOW - MIN, kind: "session-end" } })
    const quiet = chat({
      hook: { at: NOW - 30 * MIN, event: "PostToolUse", words: "" },
      transcript: NOW - 30 * MIN,
      cli: null,
    })
    expect(liveNoticesFor(seen, [ended, chat(), quiet], NOW).notices).toEqual([])
  })

  test("a Chat answered in the terminal tells nothing", () => {
    const seen = first([chat()]).seen
    expect(
      liveNoticesFor(seen, [{ ...permission(NOW - 2_000), answers: "terminal" }], NOW).notices,
    ).toEqual([])
  })

  test("a question keeps one moment while later helper hooks move the last hook", () => {
    const asked = (hookAt: number) =>
      chat(
        {
          ask: { at: NOW, waiting: true, alive: true },
          hook: { at: hookAt, event: "PostToolUse", words: "" },
        },
        {
          openItems: 1,
          live: live({
            signals: signals({
              ask: { at: NOW, waiting: true, alive: true },
              hook: { at: hookAt, event: "PostToolUse", words: "" },
            }),
            question: {
              number: 3,
              text: "Which one?",
              ahead: null,
              gate: null,
              front: false,
              stopped: null,
            },
          }),
        },
      )
    const look = liveNoticesFor(first([chat()]).seen, [asked(NOW - 5_000)], NOW)
    expect(look.notices).toHaveLength(1)
    expect(liveNoticesFor(look.seen, [asked(NOW - 3_000)], NOW + 2_000).notices).toEqual([])
  })

  test("a factory agent's permission leads to its factory", () => {
    const run = {
      id: "f",
      generation: 1,
      agent: "claude-code",
      title: "Factory",
      status: "running",
      attention: "waiting",
      waitSince: new Date(NOW - 10_000).toISOString(),
      purpose: {
        kind: "factory",
        project: "web",
        checkout: "/w",
        factory: "team/review",
        request: "x",
      },
      settings: { answers: "app" },
    } as never
    const route = runLiveNoticeOf(run, NOW)?.route ?? ""
    expect(parseRoute(route)).toMatchObject({
      view: "factories",
      project: "web",
      factoryId: "team/review",
    })
  })

  test("a Chat the App started tells its permission once, from the Chat and not from the run", () => {
    const run = {
      id: "r",
      generation: 1,
      agent: "claude-code",
      title: "Usage export",
      status: "running",
      waitSince: new Date(NOW - 10_000).toISOString(),
      task: "c",
      purpose: { kind: "new-task", request: "x", type: "chat" },
      settings: undefined,
    } as never
    expect(runLiveNoticeOf(run, NOW)).toBeNull()
    expect(
      runLiveNoticeOf({ ...(run as object), terminalPrompt: "permission" } as never, NOW)?.title,
    ).toBe("Claude Code asks for permission")
    const lifecycle = {
      ...(run as object),
      purpose: { kind: "task", task: "c" },
      taskLifecycle: { stage: "chat", archived: false },
    } as never
    expect(runLiveNoticeOf(lifecycle, NOW)).toBeNull()
    const callback = { ...(lifecycle as object), attention: "waiting" } as never
    expect(runLiveNoticeOf(callback, NOW)?.title).toBe("Claude Code asks for permission")
    expect(
      runLiveNoticeOf({ ...(callback as object), settings: { answers: "terminal" } } as never, NOW),
    ).toBeNull()
    expect(
      runLiveNoticeOf({ ...(callback as object), settings: { answers: "app" } } as never, NOW)
        ?.title,
    ).toBe("Claude Code asks for permission")
    const task = {
      ...(run as object),
      attention: "waiting",
      purpose: { kind: "task", task: "t" },
    } as never
    expect(
      runLiveNoticeOf(
        {
          ...(callback as object),
          settings: { answers: "terminal" },
          terminalPrompt: "permission",
        } as never,
        NOW,
      )?.title,
    ).toBe("Claude Code asks for permission")
    expect(runLiveNoticeOf(task, NOW)?.title).toBe("Claude Code asks for permission")
  })

  test("the Dock count adds the Chats that need you or stopped early", () => {
    const early = { ...chat({ process: "gone", stoppedAt: NOW - MIN }), id: "e" }
    expect(windowTitle([permission(NOW - 2_000), early, chat()], undefined, NOW)).toEqual({
      title: "(2) Needs you · QualityLayer",
      badge: 2,
    })
    expect(windowTitle([chat()], undefined, NOW).badge).toBe(0)
  })
})
