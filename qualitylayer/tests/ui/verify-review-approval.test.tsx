import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { ReviewApproval } = await import("../../src/ui/steps/verify/ReviewApproval.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

function surface() {
  const decision = mock(async () => true)
  const feedback = mock()
  const gate = mock(async () => ({}))
  const task = detail({
    stage: "verify",
    verifyMode: "yours",
    session: null,
    gate: { ...pendingGate("final"), id: "final-1", revision: "current-revision" },
    items: [
      {
        id: "unconfirmed",
        step: "verify",
        kind: "confirm",
        kindLabel: "Confirm",
        what: "Sign in to the live account",
        state: "open",
        blocking: true,
        digest: "fixture",
      } as never,
    ],
  })
  return {
    decision,
    feedback,
    gate,
    props: {
      task,
      api: { currentTurnLayout: true, gate },
      live: { busy: false },
      view: "verify",
      onSidebar: feedback,
      onReviewDecision: decision,
      reload: mock(),
    } as unknown as TaskSurfaceProps,
  }
}

test("stopped or absent agent and unconfirmed outcomes do not add consent controls or lock approval", async () => {
  const { props, decision } = surface()
  const view = rtl.render(<ReviewApproval surface={props} />)
  expect(view.queryAllByRole("checkbox")).toHaveLength(0)
  expect(view.getAllByRole("button", { name: "Approve result" })).toHaveLength(1)
  expect(view.getByRole("button", { name: "Approve result" }).hasAttribute("disabled")).toBe(false)
  expect(view.queryByRole("button", { name: "Give feedback" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
  await rtl.waitFor(() => expect(decision).toHaveBeenCalledWith("approved", undefined, "only"))
  expect(view.queryByRole("textbox")).toBeNull()
})

test("only a comment that still waits asks before the approval, never an answered or resolved one", async () => {
  const { props, decision } = surface()
  const line = (id: string, over: object) => ({
    id,
    doc: "final",
    quote: "",
    remark: id,
    created: 1,
    anchor: { file: "src/a.ts", side: "new", line: 1 },
    ...over,
  })
  const settled = [
    line("answered", { ask: "question", answer: "Because.", delivered: true }),
    line("resolved", { ask: "change", resolved: 2 }),
  ]
  const at = (comments: object[]) => (
    <ReviewApproval surface={{ ...props, task: { ...props.task, comments: comments as never } }} />
  )
  const view = rtl.render(at([...settled, line("waits", { ask: "change" })]))
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
  expect(view.getByText("Unsent review feedback")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Back" }))
  expect(decision).not.toHaveBeenCalled()
  view.rerender(at(settled))
  await rtl.waitFor(() => expect(view.queryByText("Unsent review feedback")).toBeNull())
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
  await rtl.waitFor(() => expect(decision).toHaveBeenCalledTimes(1))
})

test("a waiting comment goes back instead of the approval, or is removed before it", async () => {
  const { props } = surface()
  const calls: unknown[][] = []
  const answers = [false, true, true]
  const comments = [
    {
      id: "waits",
      doc: "final",
      quote: "",
      remark: "waits",
      created: 1,
      ask: "change",
      anchor: { file: "src/a.ts", side: "new", line: 1 },
    },
  ]
  const held = {
    ...props,
    task: { ...props.task, comments },
    api: { putComments: async (...args: unknown[]) => void calls.push(["put", ...args.slice(1)]) },
    onReviewDecision: async (...args: unknown[]) => {
      calls.push(args)
      return answers.shift()
    },
  } as unknown as TaskSurfaceProps
  const view = rtl.render(<ReviewApproval surface={held} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
  const send = view.getByRole("button", { name: "Send feedback instead" })
  rtl.fireEvent.click(send)
  await view.findByText("Could not send review comments.")
  expect(held.reload).not.toHaveBeenCalled()
  rtl.fireEvent.click(send)
  await rtl.waitFor(() => expect(view.queryByText("Unsent review feedback")).toBeNull())
  expect(held.reload).toHaveBeenCalledTimes(1)
  expect(calls).toEqual([
    ["changes", undefined],
    ["changes", undefined],
  ])
  calls.length = 0
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Discard notes and approve" }))
  await view.findByRole("button", { name: "Approved" })
  expect(calls).toEqual([
    ["put", "final", []],
    ["approved", undefined, "only"],
  ])
})

test("failed decision retains an enabled retry and sends approval again", async () => {
  const { props } = surface()
  const decision = mock(async () => false)
  const view = rtl.render(<ReviewApproval surface={{ ...props, onReviewDecision: decision }} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
  await view.findByText("Not saved. Your review is kept.")
  const retry = view.getByRole("button", { name: "Try again" })
  expect(retry.hasAttribute("disabled")).toBe(false)
  rtl.fireEvent.click(retry)
  await rtl.waitFor(() => expect(decision).toHaveBeenCalledTimes(2))
})

test("Approve is plain and never pushes, even where the server could open a pull request", async () => {
  const { props, decision } = surface()
  props.task.review = {
    approve: { branch: "feat/billing", pullRequest: { ok: true, reason: null } },
  } as never
  const view = rtl.render(<ReviewApproval surface={props} />)
  // Max, 11 Nov 2026: no options menu and no Approve and create PR; the Pull request button does that.
  expect(view.queryByRole("button", { name: "Approval options" })).toBeNull()
  expect(view.queryByText(/Approve and create PR/)).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
  await rtl.waitFor(() => expect(decision).toHaveBeenCalledWith("approved", undefined, "only"))
})

test("a thrown approval error retains its cause and the kept-review retry", async () => {
  const { props } = surface()
  let attempts = 0
  const decision = mock(async () => {
    if (++attempts === 1) throw new Error(`Connection interrupted${".!?".repeat(20_000)}`)
    return true
  })
  const view = rtl.render(<ReviewApproval surface={{ ...props, onReviewDecision: decision }} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
  await view.findByText("Not saved. Your review is kept.")
  expect(view.queryByText(/Connection interrupted/)).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Approval error details" }))
  await view.findByText("Connection interrupted. Your review is kept. Try again.")
  rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
  await rtl.waitFor(() => expect(decision).toHaveBeenCalledTimes(2))
})

test("direct API approval preserves the displayed revision without a checklist", async () => {
  const { props, gate } = surface()
  const view = rtl.render(<ReviewApproval surface={{ ...props, onReviewDecision: undefined }} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
  await rtl.waitFor(() =>
    expect(gate).toHaveBeenCalledWith(props.task.id, "approved", undefined, "final-1", "only", {
      revision: "current-revision",
    }),
  )
})

test("Request changes stands without comments, and asks what should change before it sends", async () => {
  const { props, decision } = surface()
  const view = rtl.render(<ReviewApproval surface={props} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Request changes" }))
  const note = await view.findByLabelText("What should change in the result?")
  const send = view.getByRole("button", { name: "Send" })
  expect(send.hasAttribute("disabled")).toBe(true)
  rtl.fireEvent.change(note, { target: { value: "Say how late the email may be" } })
  rtl.fireEvent.click(send)
  await rtl.waitFor(() =>
    expect(decision).toHaveBeenCalledWith("changes", "Say how late the email may be"),
  )
})
