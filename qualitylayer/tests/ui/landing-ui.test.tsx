// After the approval the chat stays open: a shipped task is landing (not merged yet) until its change
// reached the base. What the lists say, who waits on whom, and the header's one line and one button for
// each state, with Mark as merged in the More menu. The server and Git side is tested in core/landing.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { LandingState } from "../../src/core/ship/landing.ts"
import type { PullRequestLife } from "../../src/core/ship/pr-words.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { groupTasks, needsYou, nextStep } = await import("../../src/ui/model.ts")
const { shellGroups } = await import("../../src/ui/shell/model.ts")
const { landingHeader, landingLine, openLine, statusWords } = await import(
  "../../src/ui/shell/lines.ts"
)
const { shellStatus } = await import("../../src/core/interaction-shell/status.ts")
const { TaskActions } = await import("../../src/ui/shell/TaskActions.tsx")
const { LandingActions, landingActionsShow } = await import(
  "../../src/ui/steps/verify/LandingActions.tsx"
)
const { onFollowUp, followUpRequest } = await import("../../src/ui/follow-up.ts")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const NOW = Date.now()

const commit = (sha: string, subject = "Empty state says “No usage yet”") => ({
  sha,
  subject,
  files: 1,
  added: 2,
  removed: 2,
})

const landing = (patch: Partial<LandingState> = {}): LandingState => ({
  scope: "viewed-approval-scope",
  state: "landing",
  base: "main",
  branch: "feat/usage-billing",
  approvedHead: "7d2c1e0b4a9f3c58e1d62a07b9c4f8e3d5a1b2c6",
  since: [],
  ...patch,
})

const open: PullRequestLife = {
  url: "https://github.com/acme/web/pull/412",
  number: 412,
  state: "open",
  head: "abc",
  base: "main",
  branch: "feat/usage-billing",
  checks: [],
  threads: [],
  changesRequested: false,
  reviewers: [],
  waiting: { threads: 0, failing: 0, changes: false, left: false, threadIds: [], since: null },
} as unknown as PullRequestLife

const shipped = (patch: Partial<Parameters<typeof summary>[0]> = {}) =>
  summary({
    id: "p~billing",
    title: "Usage-based billing",
    stage: "shipped",
    action: null,
    closing: { shipped: "2026-11-03", slices: 2, firstPass: true, touched: [], how: "approved" },
    session: null,
    landing: landing(),
    ...patch,
  })

test("an approved task is under Shipped from the click on, landed or not: nothing runs", () => {
  const groups = groupTasks(
    [
      shipped(),
      shipped({ id: "p~done", landing: landing({ state: "landed", how: "contains", at: NOW }) }),
    ],
    "",
  )
  expect(groups.progress).toEqual([])
  expect(groups.shipped.map((t) => t.id)).toEqual(["p~billing", "p~done"])
  expect(groups.you).toEqual([])
  const shell = shellGroups([shipped()], "", "", NOW)
  expect(shell.running).toEqual([])
  expect(shell.shipped.map((t) => t.id)).toEqual(["p~billing"])
})

test("a task with no landing record (older, or the server gave none) stays shipped", () => {
  expect(groupTasks([shipped({ landing: undefined })], "").shipped).toHaveLength(1)
  expect(groupTasks([shipped({ landing: null })], "").progress).toEqual([])
})

test("changes since the approval need you; with the pull request open they do not", () => {
  const changed = shipped({ landing: landing({ since: [commit("3f2a1c0d")] }) })
  expect(needsYou(changed, NOW)).toBe(true)
  expect(groupTasks([changed], "").you.map((t) => t.id)).toEqual(["p~billing"])
  expect(shellGroups([changed], "", "", NOW).you.map((t) => t.id)).toEqual(["p~billing"])
  expect(needsYou(shipped(), NOW)).toBe(false)
  const withPullRequest = shipped({
    landing: landing({ since: [commit("3f2a1c0d")] }),
    pullRequest: open,
  })
  expect(needsYou(withPullRequest, NOW)).toBe(false)
  expect(groupTasks([withPullRequest], "").shipped).toHaveLength(1)
  expect(shellGroups([withPullRequest], "", "", NOW).shipped).toHaveLength(1)
})

test("a landing task's own agent shows as it is: working, asking permission, stopped; none or landed is done", () => {
  const signals = (patch: Record<string, unknown>) => ({
    agent: "claude-code",
    sessionId: "s1",
    hook: { at: NOW - 1000, event: "PostToolUse" },
    tool: null,
    transcript: NOW - 1000,
    cli: null,
    question: null,
    process: "alive",
    end: null,
    agents: [],
    ...patch,
  })
  const withAgent = (live: Record<string, unknown>) =>
    shipped({ live: { signals: signals(live), needs: [], question: null } as never })
  // The agent pushes on the person's word and its own permission prompt waits: that is Needs you.
  const asking = withAgent({ end: { kind: "permission", at: NOW - 500 } })
  expect(shellStatus(asking as never, NOW).state).toBe("waits-for-you")
  expect(shellGroups([asking], "", "", NOW).you).toHaveLength(1)
  const working = withAgent({})
  expect(shellStatus(working as never, NOW).state).toBe("working")
  // Its agent may go on in the chat, but the task is approved: it is not listed under Running.
  expect(shellGroups([working], "", "", NOW).running).toEqual([])
  expect(shellGroups([working], "", "", NOW).shipped).toHaveLength(1)
  const stopped = withAgent({ process: "gone", end: { kind: "session-end", at: NOW - 500 } })
  expect(shellStatus(stopped as never, NOW).state).toBe("stopped")
  // No agent attached: the conversation is kept but nothing runs; the row says Approved · not merged yet.
  expect(shellStatus(shipped() as never, NOW).state).toBe("step-done")
  const landed = shipped({
    live: { signals: signals({}), needs: [], question: null } as never,
    landing: landing({ state: "landed", how: "contains", at: NOW }),
  })
  expect(shellStatus(landed as never, NOW).state).toBe("step-done")
  expect(shellGroups([landed], "", "", NOW).shipped).toHaveLength(1)
})

test("the row says Approved · not merged yet, or how many changes wait", () => {
  expect(landingLine(shipped())).toBe("Approved · not merged yet")
  const one = shipped({ landing: landing({ since: [commit("a1")] }) })
  const two = shipped({ landing: landing({ since: [commit("a1"), commit("b2")] }) })
  expect(landingLine(one)).toBe("1 change since your approval")
  expect(landingLine(two)).toBe("2 changes since your approval")
  expect(statusWords(two, shellStatus(two, NOW))).toBe("2 changes since your approval")
  expect(
    landingLine(shipped({ landing: landing({ state: "landed", how: "person", at: NOW }) })),
  ).toBeNull()
  // The pull request's own words stand while it is open: the commits ride on it.
  const onPull = shipped({ landing: landing({ since: [commit("a1")] }), pullRequest: open })
  expect(openLine(onPull)).not.toContain("since your approval")
})

const approved = (patch: Parameters<typeof detail>[0]) => detail({ stage: "shipped", ...patch })

test("the header has one line for each state, and offers a request only where there is one to make", () => {
  const files = ["src/calc.py", "tests/test_calc.py"]
  const at = (patch: Partial<LandingState>) => approved({ landing: landing(patch) })
  const landed = (how: LandingState["how"], patch: Partial<LandingState> = {}) =>
    at({ state: "landed", how, at: NOW, ...patch })
  const pull = (patch: object) =>
    approved({ pullRequest: { ...open, ...patch } as PullRequestLife })
  for (const [task, line, button] of [
    [at({ uncommitted: { files, gone: false } }), "Approved. Ready for a pull request.", "Create"],
    [at({}), "Approved. Not merged yet.", "Create"],
    [at({ branch: "main", pushTo: "origin/main" }), "Approved. Not pushed yet.", null],
    [at({ uncommitted: { files, gone: true } }), "Approved. The approved files are gone.", null],
    [at({ unchanged: true }), "Approved. Nothing to merge.", null],
    [
      at({ since: [commit("a1"), commit("b2")] }),
      "2 changes since your approval",
      "Approve change",
    ],
    [at({ rewritten: true, tip: "beef" }), "Rewritten since your approval", "Approve change"],
    [landed("contains"), "Merged into main", "Start a follow-up"],
    [landed("contains", { branch: "main" }), "Committed to main", "Start a follow-up"],
    [landed("person"), "Marked as merged", "Start a follow-up"],
    [pull({}), "Pull request #412 · open", "Open on GitHub"],
    [
      pull({ checks: [{ name: "test", result: "running", detail: "" }] }),
      "Pull request #412 · checks running",
      "Open on GitHub",
    ],
    [pull({ number: null, url: "" }), "Opening the pull request", null],
    [pull({ state: "merged" }), "Merged into main", "Start a follow-up"],
  ] as const) {
    expect(landingHeader(task)?.line).toBe(line)
    const view = rtl.render(<LandingActions surface={surface(task)} />)
    expect(view.getByTestId("landing-line").textContent).toBe(line)
    const names = [...view.container.querySelectorAll("button, a.inline-flex, [role=button]")].map(
      (each) => each.textContent ?? "",
    )
    expect(names.filter((name) => name !== "View the change").map((name) => name.trim())).toEqual(
      button === null ? [] : [expect.stringContaining(button)],
    )
    view.unmount()
  }
})

test("the line's tooltip names the way out where Git alone does not show it", () => {
  // Git is read, never fetched: a merge made on the web shows once the base is pulled.
  expect(landingHeader(approved({ landing: landing() }))?.hint).toBe(
    "Merged on the web? Pull main first.",
  )
  const push = landing({ branch: "main", pushTo: "origin/main" })
  expect(landingHeader(approved({ landing: push }))?.hint).toBe(
    "Ends when origin/main contains 7d2c1e0.",
  )
})

test("nothing stands in the header before the approval, for an old task or for a review", () => {
  const legacy = landing({ state: "landed", how: "legacy" })
  for (const task of [
    detail({ stage: "verify", gate: null }),
    approved({ landing: legacy }),
    approved({ landing: null }),
    approved({ landing: landing(), archived: true }),
    approved({ landing: landing(), factory: { kind: "review" } as never }),
  ])
    expect(landingActionsShow(task)).toBe(false)
})

/** The More menu of a task's header, opened. */
async function menu(task: ReturnType<typeof detail>, calls = api(), reload = mock()) {
  const view = rtl.render(
    <TaskActions
      task={task}
      api={calls as never}
      reload={reload}
      onCopy={mock()}
      version={0}
      planning={undefined as never}
    />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "More" }))
  await rtl.waitFor(() => expect(rtl.screen.getByRole("menu")).toBeTruthy())
  return () => rtl.screen.queryByRole("menuitem", { name: "Mark as merged" })
}

test("Mark as merged waits in the menu while a merge would not show in Git", async () => {
  const task = approved({ landing: landing() })
  const calls = api()
  const reload = mock()
  const item = await menu(task, calls, reload)
  rtl.fireEvent.click(item() as HTMLElement)
  await rtl.waitFor(() =>
    expect(calls.markMerged).toHaveBeenCalledWith(task.id, "viewed-approval-scope"),
  )
  await rtl.waitFor(() => expect(reload).toHaveBeenCalled())
  rtl.cleanup()
  // With a pull request open GitHub says when it merged; a landed task is merged already.
  const done = landing({ state: "landed", how: "contains", at: NOW })
  for (const other of [
    approved({ landing: landing(), pullRequest: open }),
    approved({ landing: done }),
  ]) {
    expect((await menu(other))()).toBeNull()
    rtl.cleanup()
  }
})

test("approved files that changed again before a commit wait for Approve change", async () => {
  const uncommitted = { files: ["a.py"], gone: false, changed: ["a.py"], now: "files:abc" }
  const task = detail({ stage: "shipped", landing: landing({ uncommitted }) })
  expect(landingLine(task)).toBe("1 change since your approval")
  const approveChange = mock(async () => landing())
  const header = rtl.render(
    <LandingActions surface={{ task, api: { approveChange }, reload: mock() } as never} />,
  )
  expect(header.queryByTestId("open-create-pr-sheet")).toBeNull()
  rtl.fireEvent.click(header.getByTestId("approve-change"))
  await rtl.waitFor(() =>
    expect(approveChange).toHaveBeenCalledWith(task.id, "files:abc", "viewed-approval-scope"),
  )
})

test("the status line is landing-aware", () => {
  const at = new Date(2026, 10, 3, 14, 32).getTime()
  const text = (patch: Partial<Parameters<typeof shipped>[0]>) =>
    nextStep(
      {
        ...detail({ stage: "shipped", session: null, ...patch }),
        shipped: { approvedAt: at, pr: null, choice: "only" } as never,
      },
      "verify",
      0,
      NOW,
    ).text
  expect(text({ landing: landing() })).toBe(
    "Approved at 14:32. Not merged yet; the chat stays open.",
  )
  expect(text({ landing: landing({ state: "landed", how: "contains", at: NOW }) })).toBe(
    "Approved at 14:32. Merged into main.",
  )
  expect(text({ landing: landing({ state: "landed", how: "person", at: NOW }) })).toBe(
    "Approved at 14:32. Marked as merged.",
  )
  expect(text({ landing: null })).toBe("Approved at 14:32.")
  expect(text({ landing: undefined })).not.toContain("What comes next")
})

const api = () => ({
  markMerged: mock(async () => landing({ state: "landed", how: "person", at: NOW })),
  approveChange: mock(async () => landing()),
})

test("View the change opens a dialog with the files and the patch since the approval", async () => {
  const since = [commit("3f2a1c0d8e7b6a5f")]
  const task = detail({ stage: "shipped", landing: landing({ since }) })
  const patch = [
    "diff --git a/terminal.txt b/terminal.txt",
    "--- a/terminal.txt",
    "+++ b/terminal.txt",
    "@@ -1,2 +1,2 @@",
    " kept line",
    "-old words",
    "+words from the terminal",
    "",
  ].join("\n")
  const landingDiff = mock(async () => ({
    from: "7d2c1e0b4a9f3c58e1d62a07b9c4f8e3d5a1b2c6",
    to: "3f2a1c0d8e7b6a5f0000000000000000000000aa",
    files: [{ path: "terminal.txt", added: 1, removed: 1 }],
    patch,
    truncated: false,
  }))
  const view = rtl.render(<LandingActions surface={surface(task, { ...api(), landingDiff })} />)
  expect(view.queryByRole("dialog")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "View the change" }))
  const dialog = await rtl.waitFor(() =>
    view.getByRole("dialog", { name: "Changes since your approval" }),
  )
  expect(landingDiff).toHaveBeenCalledWith(task.id)
  const inside = rtl.within(dialog)
  // Whose work the diff adds up.
  expect(inside.getByTestId("landing-since").textContent).toContain("3f2a1c0 Empty state says")
  await rtl.waitFor(() => expect(inside.getByText("+words from the terminal")).toBeTruthy())
  expect(inside.getByText("7d2c1e0..3f2a1c0")).toBeTruthy()
  expect(inside.getByTestId("landing-diff-files").textContent).toContain("terminal.txt")
  expect(inside.getByText("-old words").getAttribute("data-kind")).toBe("del")
  expect(inside.getByText("+words from the terminal").getAttribute("data-kind")).toBe("add")
  expect(inside.queryByText(/Showing the first/)).toBeNull()
})

test("a truncated patch says so, and a diff that cannot be read says so", async () => {
  const task = detail({ stage: "shipped", landing: landing({ since: [commit("3f2a1c0d")] }) })
  const cut = rtl.render(
    <LandingActions
      surface={surface(task, {
        ...api(),
        landingDiff: mock(async () => ({
          from: "7d2c1e0b",
          to: "3f2a1c0d",
          files: [{ path: "big.txt", added: 4000, removed: 0 }],
          patch: "diff --git a/big.txt b/big.txt\n+one\n",
          truncated: true,
        })),
      } as never)}
    />,
  )
  rtl.fireEvent.click(cut.getByRole("button", { name: "View the change" }))
  await rtl.waitFor(() => expect(cut.getByText("Showing the first 400 KB")).toBeTruthy())
  expect(cut.getByTestId("landing-diff-files").textContent).toContain("big.txt")
  rtl.fireEvent.keyDown(cut.getByRole("dialog"), { key: "Escape" })
  await rtl.waitFor(() => expect(cut.queryByRole("dialog")).toBeNull())
  cut.unmount()

  const failed = rtl.render(
    <LandingActions
      surface={surface(task, {
        ...api(),
        landingDiff: mock(async () => {
          throw new Error("Git cannot read 7d2c1e0b..3f2a1c0d.")
        }),
      } as never)}
    />,
  )
  rtl.fireEvent.click(failed.getByRole("button", { name: "View the change" }))
  await rtl.waitFor(() =>
    expect(failed.getByRole("alert").textContent).toContain("Git cannot read"),
  )
})

const surface = (task: ReturnType<typeof detail>, calls: object = api()) =>
  ({
    task,
    api: calls,
    live: { busy: false },
    onSidebar: mock(),
    reload: mock(),
  }) as never

test("the header offers Approve change for the newest commit", async () => {
  const task = detail({
    stage: "shipped",
    landing: landing({ since: [commit("newest0000"), commit("older11111")] }),
  })
  const calls = api()
  const props = surface(task, calls)
  expect(landingActionsShow(task)).toBe(true)
  const view = rtl.render(<LandingActions surface={props} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve change" }))
  await rtl.waitFor(() =>
    expect(calls.approveChange).toHaveBeenCalledWith(
      task.id,
      "newest0000",
      "viewed-approval-scope",
    ),
  )
  expect((props as { reload: ReturnType<typeof mock> }).reload).toHaveBeenCalled()
})

test("a branch rewritten after the approval is never hidden: it waits, says so and approves its head", async () => {
  const rewritten = landing({ rewritten: true, tip: "beefcafe0000", since: [] })
  expect(needsYou(shipped({ landing: rewritten }), NOW)).toBe(true)
  expect(landingLine(shipped({ landing: rewritten }))).toBe("Rewritten since your approval")
  const task = detail({ stage: "shipped", landing: rewritten })
  const calls = api()
  const header = rtl.render(<LandingActions surface={surface(task, calls)} />)
  rtl.fireEvent.click(header.getByRole("button", { name: "Approve change" }))
  await rtl.waitFor(() =>
    expect(calls.approveChange).toHaveBeenCalledWith(
      task.id,
      "beefcafe0000",
      "viewed-approval-scope",
    ),
  )
})

test("with the pull request open, or nothing after the approval, no Approve change", () => {
  const since = [commit("a1")]
  for (const task of [
    detail({ stage: "shipped", landing: landing({ since }), pullRequest: open }),
    detail({ stage: "shipped", landing: landing({ since }), archived: true }),
  ]) {
    const view = rtl.render(<LandingActions surface={surface(task)} />)
    expect(view.queryByRole("button", { name: "Approve change" })).toBeNull()
    view.unmount()
  }
  // Nothing after the approval and no pull request yet: the header offers Create pull request only.
  const unpublished = detail({ stage: "shipped", landing: landing() })
  expect(landingActionsShow(unpublished)).toBe(true)
  const view = rtl.render(<LandingActions surface={surface(unpublished)} />)
  expect(view.queryByRole("button", { name: "Approve change" })).toBeNull()
  expect(view.getByTestId("open-create-pr-sheet")).toBeTruthy()
  view.unmount()
})

test("a landed task's header starts a follow-up with the task named", () => {
  const task = detail({
    stage: "shipped",
    title: "Usage-based billing",
    landing: landing({ state: "landed", how: "contains", at: NOW }),
  })
  const asks: { project: string; request: string }[] = []
  const off = onFollowUp((ask) => asks.push(ask))
  const view = rtl.render(<LandingActions surface={surface(task)} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Start a follow-up" }))
  off()
  expect(asks).toEqual([{ project: task.project, request: followUpRequest(task) }])
  expect(asks[0]?.request).toBe(`Follow-up to Usage-based billing (${task.id}): `)
  expect(
    landingActionsShow(
      detail({ stage: "shipped", landing: landing({ state: "landed", how: "legacy" }) }),
    ),
  ).toBe(false)
})
