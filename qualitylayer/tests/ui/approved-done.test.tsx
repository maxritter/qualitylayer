// An approved task reads as done (App Model: Home, Approved reads as done; Workflow model: review.html,
// After your approval). The moment the final approval is saved the task leaves Needs you, its row
// carries the done mark and its pull request's chip, and the Review header shows Approved in place
// of the button, with one line that says what the agents had checked when it was given mid-recheck.

import { afterAll, afterEach, expect, test } from "bun:test"
import type { PullRequestLife } from "../../src/core/ship/pr-words.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate, summary } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { doneWords } = await import("../../src/ui/home-rows.ts")
const { Home } = await import("../../src/ui/Home.tsx")
const { shellGroups } = await import("../../src/ui/shell/model.ts")
const { forYouIn, groupTasks, needsYou, notices } = await import("../../src/ui/model.ts")
const {
  finalApproved,
  landingLine,
  landingWaits,
  openWaits,
  pullRequestChip,
  pushWaits,
  sinceOutsidePullRequest,
} = await import("../../src/ui/shell/lines.ts")
const { recheckLine } = await import("../../src/ui/steps/verify/approval-line.ts")
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { api } = await import("../../src/ui/api.ts")

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const H = 3_600_000
const NOW = 1_000 * H

/** The final approval as the gate keeps it until it is applied. */
const approvedGate = { ...pendingGate("final"), decision: "approved", by: "cockpit" }

/** A session whose agent stopped long ago: nothing will pick the approval up. */
const gone = {
  agent: "claude-code",
  phase: "verify",
  state: "waiting",
  heartbeat: NOW - 5 * H,
  since: NOW - 6 * H,
  checkout: "/repo",
} as const

const NOTHING = {
  threads: 0,
  threadIds: [],
  failing: 0,
  changes: false,
  fixReady: false,
  left: false,
  since: null,
}

const pullRequest = (patch: Partial<PullRequestLife> = {}): PullRequestLife => ({
  url: "https://github.com/acme/web/pull/248",
  number: 248,
  state: "open",
  head: "abc",
  base: "main",
  branch: "feature/machines",
  checks: [],
  threads: [],
  changesRequested: false,
  reviewers: [],
  stats: null,
  readAt: NOW,
  followed: true,
  waiting: NOTHING,
  ...patch,
})

test("a saved final approval leaves Needs you, with or without an agent to apply it", () => {
  for (const session of [null, gone]) {
    // Verify turned to the person, and Verify still rechecking: the approval saves in both.
    for (const mode of ["yours", "rechecking"] as const) {
      const task = summary({
        id: `p~${mode}`,
        title: "Machines in the App",
        stage: "verify",
        verifyMode: mode,
        session,
        gate: approvedGate,
        progress: { total: 4, checked: 4, slices: 2 },
      })
      expect(finalApproved(task)).toBe(true)
      expect(needsYou(task, NOW)).toBe(false)
      expect(groupTasks([task], "", "", NOW).you).toEqual([])
      expect(notices([task])).toEqual([])
      const home = forYouIn({ tasks: [task], project: "", agent: "", now: NOW })
      expect(home.items).toEqual([])
      expect(home.shell.you).toEqual([])
    }
  }
})

test("a pending Verify review and an approved Plan still wait as before", () => {
  const pending = summary({
    stage: "verify",
    verifyMode: "yours",
    action: "final",
    gate: pendingGate("final"),
  })
  expect(finalApproved(pending)).toBe(false)
  expect(needsYou(pending, NOW)).toBe(true)
  const plan = summary({
    stage: "plan",
    gate: { ...pendingGate("01-plan.md"), decision: "approved" },
  })
  expect(finalApproved(plan)).toBe(false)
  expect(needsYou(plan, NOW)).toBe(false)
  // An approval applied long ago on a task that was reopened is not this review's approval.
  const reopened = summary({ stage: "implement", gate: { ...approvedGate, settled: true } })
  expect(finalApproved(reopened)).toBe(false)
})

const landing = {
  state: "landing" as const,
  base: "main",
  branch: "feat/machines",
  approvedHead: "7d2c1e0b",
  since: [] as { sha: string; subject: string; files: number; added: number; removed: number }[],
}

test("an approved task stands with the finished ones, not under Running; what needs you brings it back", () => {
  const saved = summary({
    id: "p~saved",
    stage: "verify",
    verifyMode: "yours",
    session: gone,
    gate: approvedGate,
  })
  const opening = summary({
    id: "p~opening",
    stage: "shipped",
    pullRequest: pullRequest({ url: "", number: null, readAt: 0 }),
  })
  const open = summary({
    id: "p~open",
    stage: "shipped",
    session: gone,
    pullRequest: pullRequest(),
  })
  const unlanded = summary({ id: "p~unlanded", stage: "shipped", landing })
  const threads = summary({
    id: "p~threads",
    stage: "shipped",
    pullRequest: pullRequest({
      waiting: { ...NOTHING, threads: 2, threadIds: ["a", "b"], since: NOW - H },
    }),
  })
  const changed = summary({
    id: "p~changed",
    stage: "shipped",
    landing: {
      ...landing,
      since: [{ sha: "abc1234", subject: "tweak", files: 1, added: 1, removed: 0 }],
    },
  })
  const tasks = [saved, opening, open, unlanded, threads, changed]
  const ids = (list: { id: string }[]) => list.map((task) => task.id).sort()
  const shell = shellGroups(tasks, "", "", NOW)
  expect(ids(shell.shipped)).toEqual(["p~open", "p~opening", "p~saved", "p~unlanded"])
  expect(shell.running).toEqual([])
  expect(ids(shell.you)).toEqual(["p~changed", "p~threads"])
  const home = forYouIn({ tasks, project: "", agent: "", now: NOW })
  expect(home.shell.running).toEqual([])
  expect(ids(home.items.flatMap((item) => (item.own ? [item.own.task] : [])))).toEqual([
    "p~changed",
    "p~threads",
  ])
  const groups = groupTasks(tasks, "", "", NOW)
  expect(groups.progress).toEqual([])
  expect(ids(groups.shipped)).toEqual(["p~open", "p~opening", "p~saved", "p~unlanded"])
})

test("a commit after the approved one that the open pull request does not carry needs you, clean pull request or not", () => {
  const later = {
    sha: "b0b0b0b1",
    subject: "fix: after the approval",
    files: 1,
    added: 2,
    removed: 0,
  }
  const older = { sha: "c0c0c0c2", subject: "fix: pushed since", files: 1, added: 1, removed: 0 }
  // The pull request was opened with the approved commit alone; the task committed once more.
  const behind = summary({
    id: "p~behind",
    stage: "shipped",
    pullRequest: pullRequest({ head: landing.approvedHead }),
    landing: { ...landing, since: [later] },
  })
  // Its record was not read yet (just opened): it holds what was approved, nothing after it.
  const unread = summary({
    id: "p~unread",
    stage: "shipped",
    pullRequest: pullRequest({ url: "", number: null, readAt: 0, head: "" }),
    landing: { ...landing, since: [later] },
  })
  // One commit was pushed since the approval and one was not.
  const partly = summary({
    id: "p~partly",
    stage: "shipped",
    pullRequest: pullRequest({ head: older.sha }),
    landing: { ...landing, since: [later, older] },
  })
  // Everything since the approval is in the pull request: the merge accepts it.
  const carried = summary({
    id: "p~carried",
    stage: "shipped",
    pullRequest: pullRequest({ head: later.sha }),
    landing: { ...landing, since: [later, older] },
  })
  for (const task of [behind, unread, partly]) {
    // The move is Push the fix (the pull request's), not Approve change (a task without one).
    expect(pushWaits(task)).toBe(true)
    expect(landingWaits(task)).toBe(false)
    expect(openWaits(task)).toBe(true)
    expect(sinceOutsidePullRequest(task).map((commit) => commit.sha)).toEqual([later.sha])
    expect(landingLine(task)).toBe("1 change since your approval")
  }
  expect(pushWaits(carried)).toBe(false)
  expect(openWaits(carried)).toBe(false)
  expect(landingLine(carried)).toBe("Approved · not merged yet")
  const tasks = [behind, unread, partly, carried]
  const ids = (list: { id: string }[]) => list.map((task) => task.id).sort()
  const shell = shellGroups(tasks, "", "", NOW)
  expect(ids(shell.you)).toEqual(["p~behind", "p~partly", "p~unread"])
  expect(ids(shell.shipped)).toEqual(["p~carried"])
  const home = forYouIn({ tasks, project: "", agent: "", now: NOW })
  expect(ids(home.items.flatMap((item) => (item.own ? [item.own.task] : [])))).toEqual([
    "p~behind",
    "p~partly",
    "p~unread",
  ])
  expect(ids(groupTasks(tasks, "", "", NOW).shipped)).toEqual(["p~carried"])
})

test("the finished row's chip names the pull request, and the line says what it does", () => {
  const opening = summary({
    stage: "shipped",
    pullRequest: pullRequest({ url: "", number: null, readAt: 0 }),
  })
  expect(pullRequestChip(opening)).toBe("Opening pull request")
  expect(doneWords(opening, "approved")).toEqual({ chip: "Opening pull request", state: "" })
  const running = summary({
    stage: "shipped",
    pullRequest: pullRequest({ checks: [{ name: "CI", result: "running", detail: "" }] }),
  })
  expect(doneWords(running, "PR #248")).toEqual({
    chip: "Pull request #248",
    state: "Checks running",
  })
  expect(doneWords(summary({ stage: "shipped", pullRequest: pullRequest() }), "PR #248")).toEqual({
    chip: "Pull request #248",
    state: "",
  })
  // No pull request: approved and not merged yet; once landed, the closing record's own word.
  expect(doneWords(summary({ stage: "shipped", landing }), "approved")).toEqual({
    chip: null,
    state: "Approved · not merged yet",
  })
  expect(doneWords(summary({ stage: "shipped" }), "approved")).toEqual({
    chip: null,
    state: "approved",
  })
  expect(
    doneWords(summary({ stage: "verify", verifyMode: "yours", gate: approvedGate }), "shipped"),
  ).toEqual({
    chip: null,
    state: "Approved",
  })
  const merged = summary({ stage: "shipped", pullRequest: pullRequest({ state: "merged" }) })
  expect(doneWords(merged, "merged · PR #248")).toEqual({ chip: null, state: "merged · PR #248" })
  expect(pullRequestChip(summary({ stage: "shipped" }))).toBeNull()
})

test("Home lists the approved task under Recently finished with its pull request chip", () => {
  const open = summary({
    id: "p~open",
    title: "Machines in the App",
    stage: "shipped",
    pullRequest: pullRequest({ checks: [{ name: "CI", result: "running", detail: "" }] }),
  })
  const view = rtl.render(
    <Home
      api={{} as never}
      tasks={[open]}
      project=""
      agent=""
      need=""
      onNeed={() => {}}
      go={() => {}}
      onCopy={() => {}}
      reload={() => {}}
      now={NOW}
    />,
  )
  expect(view.queryByTestId("run-line")).toBeNull()
  expect(view.queryByTestId("home-task")).toBeNull()
  const row = view.getByTestId("shipped-row")
  expect(row.textContent).toContain("Machines in the App")
  expect(view.getByTestId("shipped-pr").textContent).toBe("Pull request #248")
  expect(row.textContent).toContain("Checks running")
})

test("the Review header's line is built from the closing record's field, each part only when true", () => {
  // Everything was checked, or no closing record: no line of its own.
  expect(recheckLine(undefined)).toBeNull()
  expect(recheckLine({ stands: true, commit: null, after: 0 })).toBeNull()
  expect(recheckLine({ stands: false, commit: "3f2a91c00d", after: 2 })).toBe(
    "checked up to 3f2a91c · 2 commits after it not rechecked",
  )
  expect(recheckLine({ stands: false, commit: "3f2a91c", after: 1 })).toBe(
    "checked up to 3f2a91c · 1 commit after it not rechecked",
  )
  // The Plan or its review moved, no commit followed: no count is claimed.
  expect(recheckLine({ stands: false, commit: "3f2a91c", after: 0 })).toBe("checked up to 3f2a91c")
  // No commit was recorded for the passes.
  expect(recheckLine({ stands: false, commit: null, after: 0 })).toBe(
    "not rechecked after the last change",
  )
})

test("an approved task offers no Approve button and no Your turn pill", () => {
  const task = detail({
    stage: "verify",
    verifyMode: "yours",
    action: null,
    openItems: 2,
    session: null,
    gate: approvedGate,
  })
  const props = {
    task,
    view: "verify",
    api,
    version: 1,
    tabs: [],
    onCopy: () => {},
    reload: () => {},
    onSidebar: () => {},
    live: { busy: false },
  } as unknown as TaskSurfaceProps
  const view = rtl.render(
    <TaskTopBar {...props}>
      <div data-testid="task-head" />
    </TaskTopBar>,
  )
  expect(view.queryByRole("button", { name: /Approve/ })).toBeNull()
  expect(view.queryByRole("button", { name: /Your turn/ })).toBeNull()
  expect(view.queryByTestId("review-approval-actions")).toBeNull()
})
