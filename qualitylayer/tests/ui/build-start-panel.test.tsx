// Approve & start: the agent's first prompt is brought to the person wherever the start took them, and a
// decision that did not reach the App is said once, in the dialog they pressed it in.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskDetail } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const toasts: string[] = []
mock.module("sonner", () => ({
  toast: Object.assign(() => undefined, {
    error: (words: string) => toasts.push(words),
    success: () => undefined,
  }),
}))
const rtl = await mountDom()
const { useTaskApproval } = await import("../../src/ui/task-view/useTaskApproval.ts")
const { call } = await import("../../src/ui/http.ts")
const { unreachable } = await import("../../src/ui/Trouble.tsx")

const realFetch = globalThis.fetch
afterEach(() => {
  toasts.length = 0
  globalThis.fetch = realFetch
  rtl.cleanup()
})
afterAll(() => unmountDom(rtl))

const task = {
  id: "shop~version",
  stage: "plan",
  gate: { id: "g1", target: "01-plan.md", decision: "pending", opened: 1 },
  items: [],
} as unknown as TaskDetail
const inTheApp = { agent: "claude-code", model: "opus", effort: "high", runWhere: "app" } as never

function approval(gate: () => Promise<unknown>) {
  const foreground = { current: { task: task.id, view: "01-plan.md", reader: false } }
  const showBuild = mock(() => undefined)
  const { result } = rtl.renderHook(() =>
    useTaskApproval({
      api: { gate } as never,
      task,
      view: "01-plan.md",
      answers: {},
      flush: async () => undefined,
      clear: () => undefined,
      reload: () => undefined,
      foreground,
      mounted: { current: true },
      openStart: () => undefined,
      showBuild,
    }),
  )
  rtl.act(() => result.current.openBuildChoice())
  const start = (movedTo: string) =>
    result.current.confirmBuildStart(async () => {
      foreground.current = { task: task.id, view: movedTo, reader: false }
    }, inTheApp)
  return { result, showBuild, start }
}

test("a started build shows its session on Implement, before and after the build runs", async () => {
  for (const [view, shown] of [
    ["implement", 1],
    ["checkpoint", 1],
    ["artifact:usage.html", 0],
  ] as const) {
    const { showBuild, start } = approval(async () => ({ decision: "approved" }))
    await rtl.act(() => start(view))
    expect(showBuild).toHaveBeenCalledTimes(shown)
  }
})

test("an approval the App's server did not hear is said once, in the dialog, in the App's words", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("Failed to fetch")
  }) as unknown as typeof fetch
  const { result, start } = approval(() => call("/api/tasks/x/gate", { method: "POST" }))
  let said = ""
  await rtl.act(async () => {
    await start("implement").catch((cause: Error) => {
      said = cause.message
    })
  })
  expect(said).toBe("The App cannot reach QualityLayer on this computer. Try again in a moment.")
  expect(toasts).toEqual([])
  expect(result.current.decisionError).toBeNull()
  // The page above still knows this state and asks again by itself.
  expect(
    unreachable(
      await call("/api/tasks").then(
        () => null,
        (cause: Error) => cause,
      ),
    ),
  ).toBe(true)
})
