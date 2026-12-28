// The one request beside a task's name (src/ui/shell/TaskAsk.tsx): a permission answered in place, and a
// wake-up that did not arrive.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ApprovalAnswer, PendingApproval } from "../../src/core/conversation/types.ts"
import type { TaskAttention } from "../../src/interaction/contracts.ts"
import type { RunWindow } from "../../src/ui/run-context.tsx"
import type { BannerPendingApproval } from "../../src/ui/shell/PermissionAnswer.tsx"
import type { TaskAsks } from "../../src/ui/shell/TaskAsk.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { TaskAsk } = await import("../../src/ui/shell/TaskAsk.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const fakeRun = {
  id: "run-1",
  generation: 1,
  agent: "claude-code",
  cwd: "/repo",
  status: "running",
  startedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  purpose: { kind: "task", phase: "building", task: "p~demo" },
  title: "Live screens P04",
  resumeLine: "claude --resume s1",
} as unknown as RunWindow

const fakeApproval: PendingApproval = {
  id: "a".repeat(32),
  agent: "claude-code",
  tool: "shell",
  name: "Bash",
  target: "bun run scripts/capture.ts --theme both",
  cwd: "/repo/web",
  canAllowSession: true,
  unanswered: "asks",
  remembers: ["bun run scripts/capture.ts:*"],
  createdAt: new Date().toISOString(),
}

const nothing = { viewed: null, stage: null, approving: false }
const asked = (asks: Partial<TaskAsks>) =>
  rtl.render(
    <TaskAsk
      asks={{ attention: null, onAction: () => {}, waking: false, pendingApproval: null, ...asks }}
      reads={nothing}
      tabs={[]}
    />,
  )

function permission(over: Partial<BannerPendingApproval> = {}) {
  const sent: ApprovalAnswer[] = []
  const pendingApproval: BannerPendingApproval = {
    run: fakeRun,
    approval: fakeApproval,
    answer: async (_approval, decision) => {
      sent.push(decision)
    },
    ...over,
  }
  const view = asked({ pendingApproval })
  const open = async () => {
    rtl.fireEvent.click(view.getByRole("button", { name: "Answer…" }))
    return rtl.within(await rtl.screen.findByRole("dialog", { name: "Answer the permission" }))
  }
  return { view, sent, open }
}

test("a permission says what it wants in the row and shows the whole command before any answer", async () => {
  const focused = mock(() => {})
  const { view, sent, open } = permission({ onFocusTerminal: focused })
  expect(view.getByRole("status").textContent).toContain(
    "Asks to run bun run scripts/capture.ts --theme both",
  )
  // No answer stands in the row, beside the decision: it is given where the command can be read.
  expect(view.queryByRole("button", { name: "Allow" })).toBeNull()
  const box = await open()
  expect(box.getByText("Claude Code wants to run a command")).toBeTruthy()
  expect(box.getByText("bun run scripts/capture.ts --theme both").tagName).toBe("PRE")
  expect(box.getByText("/repo/web").parentElement?.textContent).toBe("In /repo/web")
  rtl.fireEvent.click(
    box.getByRole("button", { name: "Allow bun run scripts/capture.ts:* for this session" }),
  )
  await rtl.waitFor(() => expect(sent).toEqual([{ behavior: "allow", scope: "session" }]))

  rtl.fireEvent.click(box.getByRole("button", { name: "Open terminal" }))
  expect(focused).toHaveBeenCalledTimes(1)
})

test("a command that was cut is read in the terminal: it can be denied here and never allowed", async () => {
  const focused = mock(() => {})
  const cut = { ...fakeApproval, target: `rm ${"x".repeat(19_997)}`, cut: true }
  const { view, sent, open } = permission({ approval: cut, onFocusTerminal: focused })
  expect(view.getByRole("status").textContent).toBe("Asks to run a commandPermission")
  const box = await open()
  expect(
    box.getByText("This command is too long to show here. Read it in the terminal."),
  ).toBeTruthy()
  expect(box.queryByText(/^rm x/)).toBeNull()
  expect(box.queryByRole("button", { name: /^Allow/ })).toBeNull()
  expect(box.getByRole("button", { name: "Deny…" })).toBeTruthy()
  // Handed back, the request is asked again by the agent itself, in the window that opens.
  rtl.fireEvent.click(box.getByRole("button", { name: "Open terminal" }))
  await rtl.waitFor(() => expect(focused).toHaveBeenCalledTimes(1))
  expect(sent).toEqual([{ behavior: "terminal" }])
})

test("a session that would not ask in the terminal is never handed over: it says so and offers Deny", async () => {
  const focused = mock(() => {})
  const alone = { ...fakeApproval, unanswered: "denied" as const }
  const cut = await permission({
    approval: { ...alone, cut: true },
    onFocusTerminal: focused,
  }).open()
  expect(
    cut.getByText(
      "This command is too long to show here. This session would not ask you in the terminal, so you can only deny it.",
    ),
  ).toBeTruthy()
  expect(cut.getAllByRole("button").map((button) => button.textContent)).toEqual(["Deny…"])
  rtl.cleanup()
  const edit = { ...alone, tool: "edit" as const, name: "Edit", target: "src/a.ts" }
  const change = await permission({ approval: edit, onFocusTerminal: focused }).open()
  expect(change.getByText("The change itself is not shown here.")).toBeTruthy()
  expect(change.getByRole("button", { name: "Allow" })).toBeTruthy()
  expect(change.queryByRole("button", { name: "Open terminal" })).toBeNull()
  rtl.cleanup()
  const { unanswered: _unsaid, ...older } = fakeApproval
  const unknown = await permission({ approval: older, onFocusTerminal: focused }).open()
  expect(unknown.queryByRole("button", { name: "Open terminal" })).toBeNull()
})

test("a request the terminal did not get stays, says so and can be handed over again", async () => {
  const focused = mock(() => {})
  const sent: ApprovalAnswer[] = []
  const { open } = permission({
    approval: { ...fakeApproval, cut: true },
    onFocusTerminal: focused,
    answer: async (_approval, decision) => {
      sent.push(decision)
      if (sent.length === 1) throw new Error("The App did not answer")
    },
  })
  const box = await open()
  rtl.fireEvent.click(box.getByRole("button", { name: "Open terminal" }))
  expect((await box.findByRole("alert")).textContent).toContain(
    "The terminal did not get this request. The App did not answer",
  )
  expect(focused).not.toHaveBeenCalled()
  expect(box.getByRole("button", { name: "Deny…" })).toBeTruthy()
  rtl.fireEvent.click(box.getByRole("button", { name: "Try again" }))
  await rtl.waitFor(() => expect(focused).toHaveBeenCalledTimes(1))
  expect(sent).toEqual([{ behavior: "terminal" }, { behavior: "terminal" }])
})

test("a long command is shortened in the row and whole where it is answered", async () => {
  const target = `bun run ${"x".repeat(5_000)} --end`
  const { view, open } = permission({ approval: { ...fakeApproval, target, cut: false } })
  expect(view.getByRole("status").textContent?.length).toBeLessThan(260)
  const box = await open()
  expect(box.getByText(target).tagName).toBe("PRE")
  expect(box.getByRole("button", { name: "Allow" })).toBeTruthy()
})

test("a denial can carry its reason, and Back leaves the request unanswered", async () => {
  const { sent, open } = permission()
  const box = await open()
  rtl.fireEvent.click(box.getByRole("button", { name: "Deny…" }))
  rtl.fireEvent.click(box.getByRole("button", { name: "Back" }))
  expect(sent).toEqual([])
  rtl.fireEvent.click(box.getByRole("button", { name: "Deny…" }))
  rtl.fireEvent.change(box.getByLabelText(/Tell Claude Code why/), {
    target: { value: "Use the isolated fixture" },
  })
  rtl.fireEvent.click(box.getByRole("button", { name: "Deny" }))
  await rtl.waitFor(() =>
    expect(sent).toEqual([{ behavior: "deny", message: "Use the isolated fixture" }]),
  )
})

test("Allow for this session stands only where the agent can keep it", async () => {
  const { open } = permission({ approval: { ...fakeApproval, canAllowSession: false } })
  const box = await open()
  expect(box.getByRole("button", { name: "Allow" })).toBeTruthy()
  expect(box.queryByRole("button", { name: /session/ })).toBeNull()
})

test("a rule nobody can say is not offered, and OpenCode's lasts for the project", async () => {
  const { remembers: _unsaid, ...unknown } = fakeApproval
  const first = await permission({ approval: unknown }).open()
  expect(first.queryByRole("button", { name: /session/ })).toBeNull()
  rtl.cleanup()
  const second = await permission({
    approval: { ...fakeApproval, agent: "opencode", remembers: ["git push *", "ls *"] },
  }).open()
  expect(
    second.getByRole("button", { name: "Allow git push * and ls * always in this project" }),
  ).toBeTruthy()
})

test("an edit says that its change is not shown, and is handed to the terminal to be read", async () => {
  const focused = mock(() => {})
  const edit = { ...fakeApproval, tool: "edit" as const, name: "Edit", target: "src/a.ts" }
  const { sent, open } = permission({ approval: edit, onFocusTerminal: focused })
  const box = await open()
  expect(box.getByText(/^The change itself is not shown here/)).toBeTruthy()
  expect(box.getByRole("button", { name: "Allow" })).toBeTruthy()
  rtl.fireEvent.click(box.getByRole("button", { name: "Open terminal" }))
  await rtl.waitFor(() => expect(focused).toHaveBeenCalledTimes(1))
  expect(sent).toEqual([{ behavior: "terminal" }])
  rtl.cleanup()
  const whole = await permission({ approval: { ...edit, changeShown: true } }).open()
  expect(whole.queryByText(/not shown here/)).toBeNull()
})

test("an answer that did not go through says why and goes again the same way", async () => {
  const sent: ApprovalAnswer[] = []
  const { open } = permission({
    answer: async (_approval, decision) => {
      sent.push(decision)
      if (sent.length === 1) throw new Error("The session did not answer")
    },
  })
  const box = await open()
  rtl.fireEvent.click(box.getByRole("button", { name: "Allow" }))
  expect((await box.findByRole("alert")).textContent).toContain("The session did not answer")
  rtl.fireEvent.click(box.getByRole("button", { name: "Try again" }))
  await rtl.waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1]).toEqual(sent[0] as ApprovalAnswer)
  expect(box.queryByRole("alert")).toBeNull()
})

test("a wake-up that did not arrive offers to wake the agent once", () => {
  const onAction = mock(() => {})
  const attention: TaskAttention = {
    kind: "undelivered-wake",
    summary: "Plan approval delivery was not confirmed",
    actionLabel: "Wake agent",
    target: { surface: "wake" },
    urgent: "danger",
    since: Date.now() - 30_000,
  }
  const view = asked({ attention, onAction })
  expect(view.getByRole("status").textContent).toContain(attention.summary)
  rtl.fireEvent.click(view.getByRole("button", { name: "Wake agent" }))
  expect(onAction).toHaveBeenCalledTimes(1)
  view.unmount()

  const waking = asked({ attention, onAction, waking: true })
  const button = waking.getByRole("button", { name: "Waking…" }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
})

test("what still waits on the page is counted where the task itself asks for nothing", () => {
  const onShow = mock((_origin: HTMLElement) => {})
  const view = rtl.render(
    <TaskAsk
      asks={{ attention: null, onAction: () => {}, waking: false, pendingApproval: null }}
      reads={nothing}
      tabs={[]}
      left={{ count: 2, onShow }}
    />,
  )
  expect(view.getByRole("status").textContent).toContain("2 things for you")
  const show = view.getByRole("button", { name: "Show" })
  rtl.fireEvent.click(show)
  expect(onShow).toHaveBeenCalledWith(show)
})
