// Owner approval stays in the App even while its agent runs outside. Native gate transport
// questions never add a second approval form; genuine questions and gate locks remain binding.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Item } from "../../src/core/items.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { ApproveCard, isFinalApprovalQuestion } = await import("../../src/ui/turn/ApproveCard.tsx")
const { resetTurnProjection } = await import("../../src/ui/turn/projection.ts")

afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
})
afterAll(() => unmountDom(rtl))

const call = (n: number) =>
  ({
    id: `plan:decision:call-${n}`,
    step: "plan",
    family: "decide",
    kind: "decision",
    kindLabel: "Your call",
    what: `Choose behavior ${n}`,
    blocking: true,
    state: "open",
    digest: "fixture",
    answers: { options: ["agree", "change"] },
    call: { options: ["One", "Another"], recommended: 0 },
  }) as Item

const surfaceOf = (
  answers: "app" | "terminal",
  patch: Parameters<typeof detail>[0] = {},
  items: Item[] = [],
) => {
  const decide = mock(async () => true)
  const onSidebar = mock()
  const surface = {
    task: detail({
      id: `plan-${answers}`,
      stage: "plan",
      answers,
      gate: pendingGate("01-plan.md"),
      items,
      ...patch,
    }),
    live: { busy: false, decide },
    api: { gate: mock(async () => ({})) },
    reload: mock(),
    onSidebar,
  } as unknown as TaskSurfaceProps
  return { surface, decide, onSidebar }
}

test("only a matching gate transport question is superseded by owner App approval", () => {
  const task = detail({ stage: "verify", verifyMode: "yours", gate: pendingGate("final") })
  expect(isFinalApprovalQuestion(task, { gate: "final", gateId: task.gate?.id } as never)).toBe(
    true,
  )
  expect(isFinalApprovalQuestion(task, { gate: "final", gateId: "older-gate" } as never)).toBe(
    false,
  )
  expect(
    isFinalApprovalQuestion(task, {
      gate: "final",
      gateId: task.gate?.id,
      item: "human-question",
    } as never),
  ).toBe(false)
  expect(isFinalApprovalQuestion(task, { gate: "01-plan.md" } as never)).toBe(false)
})

test("the actual YourTurn consumer does not intercept a matching final gate question as an outside human question", async () => {
  const { spyOn } = await import("bun:test")
  const { YourTurn } = await import("../../src/ui/turn/YourTurn.tsx")
  const { ReviewApproval } = await import("../../src/ui/steps/verify/ReviewApproval.tsx")
  const { TaskWorkspace } = await import("../../src/ui/interaction/TaskWorkspace.tsx")
  const { api, interactionApi } = await import("../../src/ui/api.ts")
  const { publishServerTurn } = await import("../../src/ui/turn/projection.ts")
  const gate = { ...pendingGate("final"), id: "current-final" }
  const question = {
    id: "gate-question",
    question: "Approve the current change?",
    number: 1,
    asked: 2001,
    gate: "final",
    gateId: gate.id,
    recommended: 0,
    choices: [{ label: "Approve" }, { label: "Request changes" }],
  }
  const { surface, decide } = surfaceOf("terminal", {
    stage: "verify",
    verifyMode: "yours",
    gate,
    question,
  })
  const turn = {
    batch: null,
    questions: [question],
    answered: [],
    links: [],
    items: [],
    agreements: [],
    receipts: [],
  }
  const refresh = spyOn(interactionApi, "task").mockImplementation(async () => ({ turn }) as never)
  const props = {
    ...surface,
    onReviewDecision: decide,
    api,
    view: "verify",
    version: 0,
    theme: "light",
    onCopy: mock(),
    onOpen: mock(),
    onOpenDoc: mock(),
    step: {
      tone: "you",
      title: "Review",
      text: "",
      primary: { kind: "approve", label: "Approve" },
      secondary: null,
      command: null,
      progress: null,
    },
  } as unknown as TaskSurfaceProps
  try {
    publishServerTurn(surface.task.id, turn)
    const view = rtl.render(
      <>
        <ReviewApproval surface={props} />
        <TaskWorkspace now={<YourTurn {...props} />}>
          <article>The complete Review stays readable.</article>
        </TaskWorkspace>
      </>,
    )
    const approve = await view.findByRole("button", { name: "Approve result" })
    expect(view.getAllByRole("button", { name: "Approve result" })).toHaveLength(1)
    expect(view.queryByText(question.question)).toBeNull()
    expect(view.getByTestId("interaction-now").hidden).toBe(true)
    expect(view.getByText("The complete Review stays readable.")).toBeTruthy()
    expect(view.queryByText("Answer here instead")).toBeNull()
    rtl.fireEvent.click(approve)
    expect(decide).toHaveBeenCalledWith("approved", undefined, "only")
    view.unmount()
    const human = {
      ...question,
      id: "human-question",
      item: "required-call",
      question: "Which launch behavior should remain?",
    }
    publishServerTurn(surface.task.id, { ...turn, questions: [human] })
    const realProps = { ...props, task: { ...props.task, question: human } }
    const real = rtl.render(
      <>
        <ReviewApproval surface={realProps} />
        <TaskWorkspace now={<YourTurn {...realProps} />}>
          <article>The complete Review stays readable.</article>
        </TaskWorkspace>
      </>,
    )
    expect(await real.findByTestId("focus-card")).toBeTruthy()
    expect(real.getAllByTestId("focus-choice")).toHaveLength(human.choices.length)
    expect(real.queryByText("Answer here instead")).toBeNull()
    expect(real.getByTestId("interaction-now").hidden).toBe(false)
    expect(real.getAllByRole("button", { name: "Approve result" })).toHaveLength(1)
    expect(
      (real.getByRole("button", { name: "Approve result" }) as HTMLButtonElement).disabled,
    ).toBe(false)
    expect(real.queryByTestId("review-decision-queue")).toBeNull()
  } finally {
    refresh.mockRestore()
  }
})

for (const answers of ["app", "terminal"] as const)
  test(`YourTurn keeps a delayed same-gate final question hidden through decisions (${answers})`, async () => {
    const { spyOn } = await import("bun:test")
    const { YourTurn } = await import("../../src/ui/turn/YourTurn.tsx")
    const { api, interactionApi } = await import("../../src/ui/api.ts")
    const { publishServerTurn } = await import("../../src/ui/turn/projection.ts")
    const gate = { ...pendingGate("final"), id: "held-final" }
    const question = {
      id: "delayed-final-question",
      question: "Approve this exact final change?",
      number: 1,
      asked: 2001,
      gate: "final",
      gateId: gate.id,
      recommended: 0,
      choices: [{ label: "Approve" }, { label: "Request changes" }],
    }
    const { surface, decide } = surfaceOf(answers, {
      stage: "verify",
      verifyMode: "yours",
      gate,
      question,
    })
    const heldTurn = {
      batch: null,
      questions: [question],
      answered: [],
      links: [],
      items: [],
      agreements: [],
      receipts: [],
    }
    const refresh = spyOn(interactionApi, "task").mockImplementation(
      async () => ({ turn: heldTurn }) as never,
    )
    const props = {
      ...surface,
      api,
      view: "verify",
      version: 0,
      theme: "light",
      onCopy: mock(),
      onOpen: mock(),
      onOpenDoc: mock(),
      step: {
        tone: "you",
        title: "Review",
        text: "",
        primary: { kind: "approve", label: "Approve" },
        secondary: null,
        command: null,
      },
    } as unknown as TaskSurfaceProps
    try {
      publishServerTurn(surface.task.id, heldTurn)
      const view = rtl.render(<YourTurn {...props} />)
      // Hold both question channels while only the gate's authoritative decision changes.
      for (const state of [
        { decision: "pending", settled: false },
        { decision: "approved", settled: false },
        { decision: "changes", settled: false },
        { decision: "approved", settled: true },
      ] as const) {
        view.rerender(
          <YourTurn
            {...{
              ...props,
              task: { ...props.task, gate: { ...gate, ...state }, question },
              step: {
                ...props.step,
                primary:
                  state.decision === "pending" && !state.settled
                    ? { kind: "approve", label: "Approve" }
                    : null,
              },
            }}
          />,
        )
        expect(view.queryByText(question.question) === null).toBe(true)
        expect(view.queryByText("Answer here instead") === null).toBe(true)
        expect(view.queryByRole("button", { name: "Request changes" }) === null).toBe(true)
      }
      expect(decide).not.toHaveBeenCalled()
      for (const other of [
        { ...question, id: "other-gate", gateId: "earlier-final" },
        { ...question, id: "real-item", item: "human-only-point" },
      ]) {
        const visible = { ...other, question: `Keep the real question ${other.id} visible?` }
        rtl.act(() => publishServerTurn(surface.task.id, { ...heldTurn, questions: [visible] }))
        view.rerender(
          <YourTurn
            {...{
              ...props,
              task: { ...props.task, gate: { ...gate, decision: "approved" }, question: visible },
            }}
          />,
        )
        expect(await view.findByText(visible.question)).toBeTruthy()
        expect(view.getAllByTestId("focus-choice")).toHaveLength(visible.choices.length)
        expect(view.queryByText("Answer here instead")).toBeNull()
      }
      expect(decide).not.toHaveBeenCalled()
    } finally {
      refresh.mockRestore()
    }
  })

test("ready owner Plan can be approved in the App without verbose header banner or takeover", () => {
  const { surface, decide, onSidebar } = surfaceOf("terminal")
  const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
  expect(view.queryByTestId("plan-outside-context")).toBeNull()
  const approve = view.getByRole("button", { name: "Approve Plan" }) as HTMLButtonElement
  expect(approve.disabled).toBe(false)
  expect(view.queryByRole("button", { name: "Give feedback" })).toBeNull()
  expect(view.queryByRole("button", { name: "Continue in QualityLayer" })).toBeNull()
  rtl.fireEvent.click(approve)
  expect(decide).toHaveBeenCalledWith("approved")
  expect(onSidebar).not.toHaveBeenCalled()
})

test("open Plan calls remain required when the agent stays outside", () => {
  const one = surfaceOf("terminal", {}, [call(1)])
  const view = rtl.render(<ApproveCard items={[call(1)]} busy={false} surface={one.surface} />)
  expect(view.getByTestId("calls-left").textContent).toBe("1 call left")
  expect((view.getByRole("button", { name: "Approve Plan" }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
  expect(one.decide).not.toHaveBeenCalled()
})

test("a real gate lock remains binding outside the App", () => {
  const { surface, decide } = surfaceOf("terminal", {
    gate: { ...pendingGate("01-plan.md"), locked: "Wait for the Codex Plan review." },
  })
  const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
  const approve = view.getByRole("button", { name: "Approve Plan" }) as HTMLButtonElement
  expect(approve.disabled).toBe(true)
  rtl.fireEvent.click(approve)
  expect(decide).not.toHaveBeenCalled()
  expect(view.queryByRole("button", { name: "Continue in QualityLayer" })).toBeNull()
})

const terminalBuildHere = (available: boolean) => {
  const start = mock(async (_remark?: string, _options?: { compact?: boolean }) => true)
  return {
    start,
    buildHere: {
      available,
      ...(available ? {} : { reason: "Claude Code is no longer waiting" }),
      lead: "Claude Code",
      route: "terminal" as const,
      start,
    },
  }
}

test("a terminal planner waiting on the Plan leads the approval; the arrow holds the three ways to build", async () => {
  const { surface, decide } = surfaceOf("terminal")
  const { start, buildHere } = terminalBuildHere(true)
  const view = rtl.render(
    <ApproveCard items={[]} busy={false} surface={{ ...surface, buildHere }} />,
  )
  // Clicking the concise Approve Plan button starts building immediately without a manual compact step.
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledWith(undefined, undefined))
  expect(decide).not.toHaveBeenCalled()
  start.mockClear()
  rtl.fireEvent.click(view.getByRole("button", { name: "Ways to build" }))
  const items = await rtl.waitFor(() => {
    const found = view.baseElement.querySelectorAll('[role="menuitem"]')
    expect(found).toHaveLength(3)
    return [...found]
  })
  // The clean start first, keeping the conversation second, another session third; each leads with an icon.
  expect(items.map((item) => item.textContent)).toEqual([
    "Build here, from the PlanStarts building immediately; the Plan’s files carry everything",
    "Keep this conversationEvery build call reads the planning talk again",
    "Another session or agent…Any agent or model · prompt to paste",
  ])
  expect(items.map((item) => item.querySelector("svg") !== null)).toEqual([true, true, true])
  expect(items[0]?.querySelector("svg")?.getAttribute("class")).toContain("fold-vertical")
  // No conversation size is shown: QualityLayer does not read a terminal planner's conversation.
  expect(items.some((item) => /\d+K\b/.test(item.textContent ?? ""))).toBe(false)
  rtl.fireEvent.click(items[1] as Element)
  await rtl.waitFor(() => expect(start).toHaveBeenCalledWith(undefined, undefined))
  start.mockClear()
  rtl.fireEvent.click(view.getByRole("button", { name: "Ways to build" }))
  const again = await rtl.waitFor(() => {
    const found = view.baseElement.querySelectorAll('[role="menuitem"]')
    expect(found).toHaveLength(3)
    return [...found]
  })
  rtl.fireEvent.click(again[0] as Element)
  await rtl.waitFor(() => expect(start).toHaveBeenCalledWith(undefined, { compact: true }))
})

test("once the terminal planner stopped waiting, Approve Plan stays concise and the menu says why", async () => {
  const { surface } = surfaceOf("terminal")
  const { start, buildHere } = terminalBuildHere(false)
  const view = rtl.render(
    <ApproveCard items={[]} busy={false} surface={{ ...surface, buildHere }} />,
  )
  expect(view.getByRole("button", { name: "Approve Plan" })).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Ways to build" }))
  const items = await rtl.waitFor(() => {
    const found = view.baseElement.querySelectorAll('[role="menuitem"]')
    expect(found).toHaveLength(3)
    return [...found]
  })
  expect(items[0]?.textContent).toContain("Claude Code is no longer waiting")
  rtl.fireEvent.click(items[0] as Element)
  expect(start).not.toHaveBeenCalled()
})

test("the Approve card stays concise without verbose outside prose regardless of approval side", () => {
  const appApproval = surfaceOf("terminal", { approvals: "app" })
  const inApp = rtl.render(<ApproveCard items={[]} busy={false} surface={appApproval.surface} />)
  expect(inApp.queryByTestId("plan-outside-context")).toBeNull()
  expect(inApp.container.textContent).not.toContain("in your own agent")
  rtl.cleanup()
  const agentApproval = surfaceOf("app", { approvals: "terminal" })
  const outside = rtl.render(
    <ApproveCard items={[]} busy={false} surface={agentApproval.surface} />,
  )
  expect(outside.queryByTestId("plan-outside-context")).toBeNull()
  expect(outside.getByRole("button", { name: "Approve Plan" })).toBeTruthy()
})

test("a task that runs in the App shows Approve Plan without a feedback button", () => {
  const { surface, decide } = surfaceOf("app")
  const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
  expect(view.queryByRole("button", { name: "Give feedback" })).toBeNull()
  const approve = view.getByRole("button", { name: "Approve Plan" }) as HTMLButtonElement
  expect(approve.disabled).toBe(false)
  expect(view.queryByRole("button", { name: "Continue in QualityLayer" })).toBeNull()
  expect(view.container.textContent).not.toContain("in your own agent")
  rtl.fireEvent.click(approve)
  expect(decide).toHaveBeenCalledWith("approved")
})

test("the Plan's calls remain answerable in the App for both terminal and app tasks (dual-surface)", async () => {
  const { spyOn } = await import("bun:test")
  const { YourTurn } = await import("../../src/ui/turn/YourTurn.tsx")
  const { api, interactionApi } = await import("../../src/ui/api.ts")
  const { publishServerTurn } = await import("../../src/ui/turn/projection.ts")
  const items = [call(1)]
  const turn = {
    batch: null,
    questions: [],
    answered: [],
    links: [],
    items,
    agreements: [],
    receipts: [],
  }
  const refresh = spyOn(interactionApi, "task").mockImplementation(async () => ({ turn }) as never)
  try {
    for (const [answers, card] of [
      ["terminal", true],
      ["app", true],
    ] as const) {
      const { surface } = surfaceOf(answers, {}, items)
      publishServerTurn(surface.task.id, turn)
      const view = rtl.render(
        <YourTurn
          {...({
            ...surface,
            api,
            view: "01-plan.md",
            version: 0,
            theme: "light",
            onCopy: mock(),
            onOpen: mock(),
            step: {},
          } as unknown as TaskSurfaceProps)}
        />,
      )
      await rtl.waitFor(() => expect(view.queryByTestId("decision-card") !== null).toBe(card))
      view.unmount()
    }
  } finally {
    refresh.mockRestore()
  }
})

test("a ready owner Review can be approved in the App while the agent stays outside", async () => {
  const { StepTurn } = await import("../../src/ui/steps/StepTurn.tsx")
  const reviewSurface = (answers: "app" | "terminal") => {
    const onSidebar = mock()
    const props = {
      task: detail({
        id: `review-${answers}`,
        stage: "verify",
        verifyMode: "yours",
        answers,
        gate: pendingGate("final"),
        items: [],
        question: null,
      }),
      api: {},
      view: "verify",
      version: 0,
      theme: "light",
      live: { busy: false, decide: mock(async () => true) },
      step: {
        title: "Waits for your approval",
        text: "",
        primary: { kind: "approve", label: "Approve", title: "Approve the change" },
        secondary: null,
      },
      tabs: [],
      onOpen: mock(),
      onOpenDoc: mock(),
      onCopy: mock(),
      reload: mock(),
      onSidebar,
    } as unknown as TaskSurfaceProps
    return { props, onSidebar }
  }
  const outside = reviewSurface("terminal")
  const view = rtl.render(<StepTurn {...outside.props} />)
  const bar = view.getByTestId("review-approval-outside")
  expect(bar.textContent).toContain("without moving the agent")
  expect((view.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(false)
  expect(view.queryByRole("button", { name: /Request changes/ })).toBeNull()
  expect(view.queryByRole("button", { name: "Continue in QualityLayer" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve" }))
  expect(outside.props.live.decide).toHaveBeenCalledWith("approved")
  expect(outside.onSidebar).not.toHaveBeenCalled()
  view.unmount()
  const inApp = rtl.render(<StepTurn {...reviewSurface("app").props} />)
  expect(inApp.queryByTestId("review-approval-outside")).toBeNull()
  expect(inApp.getByRole("button", { name: "Approve" })).toBeTruthy()
})
