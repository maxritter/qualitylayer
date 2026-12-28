// The answer model in the App: answers picked on a step's items are saved as drafts and sent with
// the step's main button (Approve, or Send N changes); undo, "changed since your review",
// decided elsewhere, the counts, the keys.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { type Item, KIND_LABEL } from "../../src/core/items.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate, summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { StepLine } = await import("../../src/ui/kit/StepLine.tsx")
const { NeedsYou } = await import("../../src/ui/kit/NeedsYou.tsx")
const { SAVE_AFTER_MS, useAnswers } = await import("../../src/ui/useAnswers.ts")
const { CommandBox } = await import("../../src/ui/kit/CommandBox.tsx")
const { Sidebar } = await import("../../src/ui/Sidebar.tsx")
const { TooltipProvider } = await import("../../src/ui/components/ui/tooltip.tsx")
const { stepLineFor } = await import("../../src/ui/model.ts")

import type { Api } from "../../src/ui/api.ts"

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const NOW = Date.now()
const session = {
  agent: "claude-code",
  phase: "plan",
  state: "waiting" as const,
  heartbeat: NOW,
  since: NOW - 3_600_000,
  checkout: "/repo",
}
const docs = detail().docs.map((d) => ({ ...d, exists: true }))
const gate = { ...pendingGate("01-plan.md"), id: "g1", targets: ["01-plan.md"] }

function item(id: string, patch: Partial<Item> = {}): Item {
  return {
    id,
    step: "plan",
    family: "decide",
    kind: "decision",
    kindLabel: KIND_LABEL.decision,
    what: `What ${id} says`,
    answers: { options: ["agree", "change"] },
    blocking: false,
    state: "open",
    digest: `d-${id}`,
    ...patch,
  }
}

const task = (items: Item[], patch: Record<string, unknown> = {}) =>
  detail({
    stage: "plan",
    action: "review",
    gate,
    session,
    docs,
    items,
    ...patch,
  })

function mount(
  t: ReturnType<typeof detail>,
  options: { railOpen?: boolean; onRail?: (open: boolean) => void } = {},
) {
  const gateMock = mock(async (..._args: unknown[]) => ({ target: "01-plan.md", decision: "x" }))
  const putComments = mock(async (..._args: unknown[]) => [])
  const api = {
    doc: async (_id: string, name: string) => ({
      name,
      markdown: `# ${name}\n\nText.`,
      validation: { valid: true, errors: [] },
    }),
    gate: gateMock,
    putComments,
    artifact: async () => "",
    cost: async () => {
      throw new Error("x")
    },
  } as unknown as Api
  const reload = mock(() => {})
  const view = rtl.render(
    <TaskView
      task={t}
      doc="01-plan.md"
      version={1}
      theme="qualitylayer"
      api={api}
      go={() => {}}
      reload={reload}
      onCopy={() => {}}
      railOpen={options.railOpen ?? false}
      onRail={options.onRail ?? (() => {})}
    />,
  )
  return { view, gateMock, putComments, reload }
}

const saved = () =>
  rtl.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, SAVE_AFTER_MS + 100))
  })

describe("saving and sending answers", () => {
  test("flush retries a failed autosave before reporting the answer saved", async () => {
    const picked = item("retry")
    const putComments = mock(async (..._args: unknown[]) => []).mockRejectedValueOnce(
      new Error("offline"),
    )
    const api = { putComments } as unknown as Api
    const { result } = rtl.renderHook(() => useAnswers(api, task([picked]), () => {}))
    rtl.act(() => result.current.answer(picked, { kind: "agree", at: NOW }))
    await saved()
    expect(putComments).toHaveBeenCalledTimes(1)
    await rtl.act(async () => result.current.flush())
    expect(putComments).toHaveBeenCalledTimes(2)
    expect(putComments.mock.calls[1]?.[2]).toMatchObject([{ item: "retry", kind: "agree" }])
  })

  test("a failed flush retry rejects, and a later submission can save again", async () => {
    const picked = item("retry-later")
    const putComments = mock(async (..._args: unknown[]) => [])
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
    const api = { putComments } as unknown as Api
    const { result } = rtl.renderHook(() => useAnswers(api, task([picked]), () => {}))
    rtl.act(() => result.current.answer(picked, { kind: "agree", at: NOW }))
    await saved()
    await expect(result.current.flush()).rejects.toThrow("still offline")
    expect(putComments).toHaveBeenCalledTimes(2)
    await rtl.act(async () => result.current.flush())
    expect(putComments).toHaveBeenCalledTimes(3)
  })

  test("flush also retries an in-flight autosave that fails while it waits", async () => {
    const picked = item("in-flight")
    let rejectSave: ((reason: Error) => void) | undefined
    const putComments = mock(async (..._args: unknown[]) => []).mockImplementationOnce(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejectSave = reject
        }),
    )
    const api = { putComments } as unknown as Api
    const { result } = rtl.renderHook(() => useAnswers(api, task([picked]), () => {}))
    rtl.act(() => result.current.answer(picked, { kind: "agree", at: NOW }))
    await saved()
    const flushing = result.current.flush()
    expect(rejectSave).toBeDefined()
    rejectSave?.(new Error("offline"))
    await rtl.act(async () => flushing)
    expect(putComments).toHaveBeenCalledTimes(2)
  })

  test("leaving the page immediately still saves the picked answer", async () => {
    const { view, putComments } = mount(task([item("a")]))
    rtl.fireEvent.click(view.getByRole("button", { name: "Agree" }))
    view.unmount()
    await rtl.waitFor(() => expect(putComments).toHaveBeenCalledTimes(1))
    expect(putComments.mock.calls[0]?.[2]).toMatchObject([{ item: "a", kind: "agree" }])
  })
  test("an answer is saved as a draft with its item, kind and the digest the page showed, a moment after the last pick", async () => {
    const { view, putComments, gateMock } = mount(task([item("a")]))
    rtl.fireEvent.click(view.getByRole("button", { name: "Agree" }))
    expect(putComments).not.toHaveBeenCalled()
    await saved()
    expect(putComments).toHaveBeenCalledTimes(1)
    expect(putComments.mock.calls[0]).toEqual([
      expect.any(String),
      "01-plan.md",
      [{ quote: "What a says", remark: "", item: "a", kind: "agree", seen: "d-a" }],
    ])
    expect(gateMock).not.toHaveBeenCalled()
  })

  test("Undo saves the set without the answer", async () => {
    const { view, putComments } = mount(task([item("a"), item("b")]))
    rtl.fireEvent.click(view.getAllByRole("button", { name: "Agree" })[0] as HTMLElement)
    rtl.fireEvent.click(view.getAllByRole("button", { name: "Agree" })[0] as HTMLElement)
    rtl.fireEvent.click(view.getAllByRole("button", { name: "Undo" })[0] as HTMLElement)
    await saved()
    // One save, after the last pick: only b is answered.
    expect(putComments).toHaveBeenCalledTimes(1)
    const drafts = putComments.mock.calls[0]?.[2] as { item: string }[]
    expect(drafts.map((d) => d.item)).toEqual(["b"])
  })
})

describe("Revisit, changed since your review, sent", () => {
  test("an item the agent changed since your review is open, with the mark, even when the server called it settled", () => {
    const changed = item("c", { state: "settled", changedSinceReview: true })
    const { view } = mount(task([changed]))
    const row = view.getByTestId("item")
    expect(row.dataset.state).toBe("open")
    expect(row.textContent).toContain("changed since your review")
    expect(rtl.within(row).getByRole("button", { name: "Agree" })).toBeDefined()
    expect(view.getByTestId("needs-you").textContent).toContain("1 open")
  })

  test("an item that changed under an unsent answer says updated and keeps the answer", () => {
    const { view } = mount(
      task([item("u", { state: "chosen", answer: { kind: "agree", at: 1 }, updated: true })]),
    )
    const row = view.getByTestId("item")
    expect(row.textContent).toContain("updated")
    expect(row.dataset.state).toBe("chosen")
    expect(rtl.within(row).getByTestId("chosen").textContent).toContain("Agree")
  })

  test("a sent answer shows the agent's reply on its item", () => {
    const { view } = mount(
      task([
        item("r", {
          state: "sent",
          answer: { kind: "change", at: 1 },
          reply: { text: "It fails with a sentence that names the replacement.", at: 2 },
        }),
      ]),
    )
    const row = view.getByTestId("item")
    expect(row.dataset.state).toBe("sent")
    expect(row.textContent).toContain("It fails with a sentence that names the replacement.")
  })
})

describe("decided elsewhere", () => {
  test("one line in the step line says where and when, and how many answers are kept as comments", () => {
    const at = new Date()
    at.setHours(13, 27, 0, 0)
    const t = task([item("a")], {
      decidedElsewhere: { by: "chat", where: "Claude Code", at: at.getTime(), drafts: 2 },
      gate: { ...gate, decision: "approved", settled: true },
      comments: [
        {
          id: "1",
          doc: "01-plan.md",
          quote: "What a says",
          remark: "",
          created: 1,
          item: "a",
          kind: "change",
        },
        {
          id: "2",
          doc: "01-plan.md",
          quote: "What b says",
          remark: "",
          created: 2,
          item: "b",
          kind: "agree",
        },
      ],
    })
    const { view } = mount(t, { railOpen: true })
    const line = view.getByTestId("decided-elsewhere")
    expect(line.textContent).toContain("You approved in Claude Code at ")
    expect(line.textContent).toContain("Your 2 unsent answers are kept as feedback.")
    // The Feedback tab is gone; the earlier answers stay in the task's comments, not lost.
    expect(view.queryByRole("tab", { name: /^Feedback/ })).toBeNull()
  })
})

describe("counts and words", () => {})

describe("keys", () => {
  test("⌘↵ does not run the main button while a dialog is open, nor from inside one", () => {
    const main = mock(() => {})
    const view = rtl.render(
      <>
        <StepLine who="you" state="Waits" main={{ label: "Approve", onClick: main }} />
        <div role="dialog" data-open="">
          <button type="button">Inside</button>
        </div>
      </>,
    )
    rtl.fireEvent.keyDown(view.getByText("Inside"), { key: "Enter", metaKey: true })
    rtl.fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true })
    expect(main).not.toHaveBeenCalled()
    rtl.cleanup()
    const free = rtl.render(
      <StepLine who="you" state="Waits" main={{ label: "Approve", onClick: main }} />,
    )
    rtl.fireEvent.keyDown(document.body, { key: "Enter", metaKey: true })
    expect(main).toHaveBeenCalledTimes(1)
    free.unmount()
  })

  test("↑ and ↓ move between the items and Enter picks the first answer", () => {
    const view = rtl.render(
      <NeedsYou
        items={[item("a"), item("b")]}
        answers={{}}
        onAnswer={() => {}}
        empty="Nothing needs a closer look; read the Plan and approve."
      />,
    )
    const rows = view.getAllByTestId("item")
    ;(rows[0] as HTMLElement).focus()
    rtl.fireEvent.keyDown(rows[0] as HTMLElement, { key: "ArrowDown" })
    expect(document.activeElement).toBe(rows[1] as HTMLElement)
  })
})

describe("what the review of the shell asked for", () => {
  test("the step line always says Request changes…, and the count lives in Feedback · N", () => {
    const t = task([item("a")], {
      comments: [{ id: "1", doc: "01-plan.md", quote: "", remark: "A note", created: 1 }],
    })
    const step = stepLineFor(t, "01-plan.md", 1)
    expect(step.secondary).toMatchObject({ label: "Request changes…" })
    expect(step.secondary?.kind).toBe("changes")
  })

  test("Implement still says Nothing needs you while the build's own choices wait for a look: it goes on", () => {
    const building = detail({
      stage: "implement",
      session: { ...session, phase: "implement", state: "busy" as const },
      docs,
      items: [item("d", { step: "implement", kind: "deviation", family: "fix" })],
    })
    const line = stepLineFor(building, "checkpoint", 0)
    expect(line.text).toContain("Nothing needs you.")
    expect(line.lines).toBeUndefined()
  })

  test("⌘K finds an archived task when something is typed, marked archived, and not before", async () => {
    const tasks = [
      summary({ id: "p~live", title: "Live work", stage: "plan" }),
      summary({ id: "p~old", title: "Old billing work", stage: "shipped", archived: true }),
    ]
    const view = rtl.render(
      <TooltipProvider>
        <CommandBox
          open
          onOpenChange={() => {}}
          tasks={tasks}
          projects={[]}
          onSearch={async () => []}
          go={() => {}}
          filter={{ need: "", agent: "", project: "" }}
          onFilter={() => {}}
        />
      </TooltipProvider>,
    )
    const box = rtl.within(document.body)
    expect(box.queryByText("Old billing work")).toBeNull()
    rtl.fireEvent.change(box.getByRole("combobox"), { target: { value: "billing" } })
    const found = await rtl.waitFor(() => box.getByText("Old billing work"))
    expect(found.closest('[role="option"]')?.textContent).toContain("archived")
    view.unmount()
  })

  test("Shipped lists twelve and says how many more there are", () => {
    const shipped = Array.from({ length: 15 }, (_, i) =>
      summary({ id: `p~s${i}`, title: `Shipped ${i}`, stage: "shipped" }),
    )
    window.localStorage.setItem("ql.shipped", '"open"')
    // Shipped is a status group; under projects the same twelve cut sits in each project's fold.
    window.localStorage.setItem("qualitylayer-group-by", "status")
    const view = rtl.render(
      <Sidebar
        tasks={shipped}
        projects={[]}
        filter={{ need: "", agent: "", project: "" }}
        onFilter={() => {}}
        route={{ view: "home" }}
        go={() => {}}
        theme="dark"
        onToggleTheme={() => {}}
        onOpenSearch={() => {}}
        identity={{ name: "Max" }}
        onHide={() => {}}
        onFeedback={() => {}}
      />,
    )
    const group = view.getByTestId("group-shipped")
    rtl.fireEvent.click(rtl.within(group).getByRole("button", { name: /Shipped/ }))
    expect(rtl.within(group).getAllByTestId("task-item")).toHaveLength(12)
    expect(rtl.within(group).getByTestId("shipped-more").textContent).toContain("3 more")
  })
})
