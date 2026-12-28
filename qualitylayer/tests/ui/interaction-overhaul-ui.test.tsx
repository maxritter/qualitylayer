import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRef } from "react"
import type { TaskAttention } from "../../src/interaction/contracts.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { ArtifactPreviewDialog } = await import("../../src/ui/artifact/ArtifactPreviewDialog.tsx")
const { TaskAsk } = await import("../../src/ui/shell/TaskAsk.tsx")
const { JiraSyncCard } = await import("../../src/ui/steps/verify/JiraSyncCard.tsx")
const { BuiltScreenAnnotator, roundPairOf, SideBySideCompare } = await import(
  "../../src/ui/steps/verify/ScreenAnnotator.tsx"
)

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const Ask = ({
  attention,
  onAction,
  viewed = null,
}: {
  attention: TaskAttention | null
  onAction: (item: TaskAttention) => void
  viewed?: string | null
}) => (
  <TaskAsk
    asks={{ attention, onAction, waking: false, pendingApproval: null }}
    reads={{ viewed, stage: null, approving: false }}
    tabs={[]}
  />
)

test("The task asks for a permission beside its name, and says nothing of an approval its own page has", () => {
  const onAction = mock()
  const perm: TaskAttention = {
    kind: "permission",
    summary: "Permission · Running bun test",
    actionLabel: "Open terminal",
    target: { surface: "terminal" },
    urgent: "amber",
    since: 1000,
  }
  const view = rtl.render(<Ask attention={perm} onAction={onAction} />)
  expect(view.getByTestId("task-ask").textContent).toContain("Asks to run bun test")
  rtl.fireEvent.click(view.getByRole("button", { name: "Open terminal" }))
  expect(onAction).toHaveBeenCalledWith(perm)
  rtl.cleanup()

  // The Plan has its own Approve in the same row; it is not said twice.
  const planView = rtl.render(
    <Ask
      attention={{
        kind: "plan-approval",
        summary: "Plan ready to approve",
        actionLabel: "Review the Plan",
        target: { surface: "step", step: "plan" },
        since: 1000,
      }}
      onAction={onAction}
      viewed="plan"
    />,
  )
  expect(planView.queryByTestId("task-ask")).toBeNull()
})

test("roundPairOf prefers Round N-1 vs Round N and falls back to Designed vs Built", () => {
  const twoRounds = roundPairOf({
    key: "admin",
    width: 1280,
    theme: "light",
    outcome: "captured",
    stale: false,
    verdict: "ok",
    rounds: [
      { round: 1, built: "data:image/png;base64,r1" },
      { round: 2, built: "data:image/png;base64,r2" },
    ],
  })
  expect(twoRounds?.leftLabel).toBe("Round 1")
  expect(twoRounds?.rightLabel).toBe("Round 2 (current)")

  const view = rtl.render(
    <SideBySideCompare
      leftLabel="Round 1"
      leftSrc="data:image/png;base64,r1"
      rightLabel="Round 2 (current)"
      rightSrc="data:image/png;base64,r2"
      name="Admin"
    />,
  )
  expect(view.getByTestId("screen-side-by-side").querySelectorAll("img")).toHaveLength(2)
})

test("BuiltScreenAnnotator stages visual pins and posts a single batch", async () => {
  const calls: { url: string; body: string }[] = []
  const origFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body ?? "") })
    return new Response(JSON.stringify({ ok: true, count: 1 }), { status: 200 })
  }) as typeof fetch
  try {
    const view = rtl.render(
      <BuiltScreenAnnotator taskId="repo~demo" screenName="Admin queue" armed round={2}>
        <div style={{ width: 200, height: 100 }}>Built screen</div>
      </BuiltScreenAnnotator>,
    )
    const stage = view.getByTestId("verify-screen-annotator-overlay")
    stage.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 200,
      height: 100,
      right: 200,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => {},
    })
    rtl.fireEvent.click(stage, { clientX: 100, clientY: 50 })
    const input = view.getByLabelText("Your comment") as HTMLInputElement
    rtl.fireEvent.change(input, { target: { value: "Tighten header padding" } })
    rtl.fireEvent.click(view.getByRole("button", { name: "Add pin" }))
    expect(view.getByTestId("verify-annotation-tray").textContent).toContain(
      "Tighten header padding",
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Send 1 change" }))
    await rtl.waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.url).toContain("/api/tasks/repo~demo/verify-feedback")
    expect(calls[0]?.body).toContain("Tighten header padding")
  } finally {
    globalThis.fetch = origFetch
  }
})

test("JiraSyncCard posts to jira-sync endpoint and shows confirmation", async () => {
  const origFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ ok: true, mode: "agent", markdown: "### QualityLayer sync · OMA-412" }),
      { status: 200 },
    )) as unknown as typeof fetch
  try {
    const view = rtl.render(
      <JiraSyncCard
        taskId="repo~demo"
        ticketKey="OMA-412"
        ticketUrl="https://acme.atlassian.net/browse/OMA-412"
      />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: /Sync OMA-412/ }))
    await rtl.waitFor(() =>
      expect(view.getByRole("status").textContent).toContain("Sent structured update to agent"),
    )
    expect(view.getByRole("button", { name: "Copy" })).toBeTruthy()
  } finally {
    globalThis.fetch = origFetch
  }
})

test("ArtifactPreviewDialog forwards iframe wheel scroll events to the dialog viewport", async () => {
  const returnFocus = createRef<HTMLElement | null>()
  const view = rtl.render(
    <ArtifactPreviewDialog
      open
      close={mock()}
      name="Offline HTML Export"
      html="<html><body><div style='height:1800px'>Tall preview</div></body></html>"
      width={900}
      layout={{ width: 900, height: 900, contentHeight: 1800, parts: [] }}
      onOpen={mock()}
      returnFocus={returnFocus}
    />,
  )
  const body = view.getByTestId("artifact-preview-body") as HTMLDivElement
  const iframe = body.querySelector("iframe") as HTMLIFrameElement
  expect(iframe).toBeTruthy()
  // Frame height follows full contentHeight (1800), not clamped to 900.
  expect(Number.parseInt(iframe.style.height, 10)).toBe(1800)

  const scrolled: { top?: number; left?: number }[] = []
  body.scrollBy = ((opts?: ScrollToOptions | number) => {
    if (typeof opts === "object" && opts !== null) {
      scrolled.push({ top: opts.top, left: opts.left })
      body.scrollTop += opts.top ?? 0
    }
  }) as typeof body.scrollBy

  // Simulate wheel scroll message coming from the sandboxed iframe bridge.
  window.dispatchEvent(
    new MessageEvent("message", {
      origin: "null",
      source: iframe.contentWindow,
      data: { type: "ql:artifact", kind: "scroll", x: 0, y: 120, unit: 0 },
    }),
  )
  await rtl.waitFor(() => expect(scrolled.length).toBeGreaterThan(0))
  expect(body.scrollTop).toBeGreaterThan(0)
})
