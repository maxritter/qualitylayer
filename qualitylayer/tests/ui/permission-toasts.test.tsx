// The message on screen about a permission: it goes with the answer, and does not come back over the agent's
// own dialog while the person answers there.

import { afterAll, afterEach, expect, spyOn, test } from "bun:test"
import type { RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { toast } = await import("sonner")
const { useRunNotifications } = await import("../../src/ui/run-context-notices.ts")
const { permissionAnswered } = await import("../../src/ui/permission-toasts.ts")
const dismissed = spyOn(toast, "dismiss")
afterEach(() => rtl.cleanup())
afterAll(() => {
  dismissed.mockRestore()
  unmountDom(rtl)
})

const waiting = (id: string, over: Partial<RunWindow> = {}): RunWindow =>
  ({
    id,
    generation: 1,
    agent: "codex",
    title: "Usage export",
    status: "running",
    attention: "waiting",
    waitSince: new Date(Date.now() - 10_000).toISOString(),
    task: "t",
    purpose: { kind: "task", task: "t" },
    settings: { answers: "app" },
    pendingApproval: { id: "a".repeat(32) },
    ...over,
  }) as unknown as RunWindow

function shown() {
  const selected: string[] = []
  const closed = new Set<string>()
  const select = (id: string) => void selected.push(id)
  const setRuns = () => {}
  const view = rtl.renderHook(
    ({ runs }: { runs: RunWindow[] }) => useRunNotifications(runs, closed, select, setRuns),
    { initialProps: { runs: [] as RunWindow[] } },
  )
  return { told: () => selected.length, now: (run: RunWindow) => view.rerender({ runs: [run] }) }
}

test("it goes the moment the request was answered", () => {
  const { now, told } = shown()
  now(waiting("r1"))
  expect(told()).toBe(1)
  permissionAnswered(waiting("r1"), { behavior: "allow" })
  expect(dismissed).toHaveBeenLastCalledWith("permission:r1:1")
})

test("after a handoff the agent's own dialog is not told about, the next request is", () => {
  const { now, told } = shown()
  now(waiting("r2"))
  permissionAnswered(waiting("r2"), { behavior: "terminal" })
  expect(dismissed).toHaveBeenLastCalledWith("permission:r2:1")
  // A moment without any wait, then the agent asks in its own window.
  now(waiting("r2", { attention: "clear", waitSince: undefined, pendingApproval: undefined }))
  const since = new Date(Date.now() - 5_000).toISOString()
  now(waiting("r2", { terminalPrompt: "permission", waitSince: since, pendingApproval: undefined }))
  expect(told()).toBe(1)
  now(waiting("r2", { waitSince: new Date(Date.now() - 3_000).toISOString() }))
  expect(told()).toBe(2)
})

test("a dialog the person did not go to themselves is told about", () => {
  const { now, told } = shown()
  now(waiting("r3", { terminalPrompt: "permission", pendingApproval: undefined }))
  expect(told()).toBe(1)
})
