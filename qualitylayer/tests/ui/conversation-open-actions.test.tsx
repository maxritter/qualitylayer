// A file, a commit or "View changes" in a task's Conversation: a task document opens in the Reader, any
// other file opens the Review workspace at that file (the task's page is shown first when the window
// belongs to another task), and a commit or "View changes" opens it at the first file.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { useEffect } from "react"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { taskConversationActions } = await import(
  "../../src/ui/agent-window/conversation/actions.ts"
)
const { closeCode, useOpenedCode } = await import("../../src/ui/review-workspace/open.ts")
afterEach(() => {
  rtl.cleanup()
  closeCode()
})
afterAll(() => unmountDom(rtl))

/** A task page holding the workspace, as the App's task view does: it records every file and step asked for. */
function pageOf(task: string) {
  const asked = mock((_file: string | null, _slice: number | null) => {})
  rtl.renderHook(() => {
    const opened = useOpenedCode(task)
    useEffect(() => {
      if (opened !== null) asked(opened.file, opened.slice)
    }, [opened])
  })
  return asked
}

describe("the Conversation's file chips", () => {
  test("a file of the change opens the workspace at that file, and the page does not move", () => {
    const go = mock(() => {})
    const asked = pageOf("t1")
    const actions = taskConversationActions(go, { view: "task", id: "t1", doc: "02-implement.md" })
    rtl.act(() => actions.openFile?.("t1", "src/billing/meter.ts"))
    expect(asked).toHaveBeenCalledWith("src/billing/meter.ts", null)
    expect(go).not.toHaveBeenCalled()
  })

  test("a task document opens in the Reader and asks for no workspace", () => {
    const go = mock(() => {})
    const asked = pageOf("t1")
    taskConversationActions(go, { view: "task", id: "t1", doc: null }).openFile?.(
      "t1",
      "01-plan.md",
    )
    expect(go).toHaveBeenCalledWith({ view: "task", id: "t1", doc: "01-plan.md" })
    expect(asked).not.toHaveBeenCalled()
  })

  test("a window of a task that is not in view shows its page first, then opens the file", () => {
    for (const route of [
      { view: "task", id: "t0", doc: null },
      { view: "home" },
      { view: "settings" },
    ] as const) {
      const go = mock(() => {})
      const asked = pageOf("t2")
      rtl.act(() => taskConversationActions(go, route).openFile?.("t2", "src/a.ts"))
      expect(go).toHaveBeenCalledWith({ view: "task", id: "t2", doc: null })
      expect(asked).toHaveBeenCalledWith("src/a.ts", null)
      rtl.cleanup()
    }
  })

  test("a commit and View changes open the workspace at the first file", () => {
    const go = mock(() => {})
    const asked = pageOf("t1")
    const actions = taskConversationActions(go, { view: "task", id: "t1", doc: null })
    rtl.act(() => actions.openCommit?.("t1", "7d2c1e0"))
    rtl.act(() => actions.viewChanges?.("t1"))
    expect(asked.mock.calls).toEqual([
      [null, null],
      [null, null],
    ])
    expect(go).not.toHaveBeenCalled()
  })
})
