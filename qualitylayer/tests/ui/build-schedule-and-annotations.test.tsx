import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { PreviewHeader } = await import("../../src/ui/artifact/PreviewControls.tsx")
const { BuildScheduleControl } = await import("../../src/ui/BuildScheduleControl.tsx")
const { ScheduledBuildCard } = await import("../../src/ui/ScheduledBuildCard.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

describe("UI interactions for #267 and #268", () => {
  test("BuildScheduleControl toggles Now/Later and shows date/time controls", () => {
    const modes: string[] = []
    let startAt = Date.now() + 2 * 60 * 60_000
    const view = rtl.render(
      <BuildScheduleControl
        agent="claude-code"
        taskId="r~t1"
        repoId="r"
        works="worktree"
        mode="now"
        startAt={startAt}
        disabled={false}
        onModeChange={(next) => {
          modes.push(next)
        }}
        onStartAtChange={(next) => {
          startAt = next
        }}
      />,
    )
    rtl.fireEvent.click(view.getByTestId("when-later"))
    expect(modes).toEqual(["later"])

    view.rerender(
      <BuildScheduleControl
        agent="claude-code"
        taskId="r~t1"
        repoId="r"
        works="worktree"
        mode="later"
        startAt={startAt}
        disabled={false}
        onModeChange={(next) => {
          modes.push(next)
        }}
        onStartAtChange={(next) => {
          startAt = next
        }}
      />,
    )
    expect(view.getByTestId("when-later-panel")).toBeTruthy()
    expect(view.getByTestId("schedule-date")).toBeTruthy()
    expect(view.getByTestId("schedule-time")).toBeTruthy()
  })

  test("ScheduledBuildCard shows waiting and missed states with Change time form", () => {
    const future = Date.now() + 3_600_000
    const view = rtl.render(
      <ScheduledBuildCard
        schedule={{
          taskId: "r~t1",
          taskSlug: "2026-11-26-oauth",
          taskTitle: "Add OAuth",
          repoId: "r",
          repoRoot: "/tmp/r",
          agent: "antigravity",
          model: "gemini-4-neon-medium",
          effort: "high",
          works: "worktree",
          branch: "ql/oauth",
          startAt: future,
          createdAt: Date.now(),
          state: "scheduled",
        }}
      />,
    )
    expect(view.getByText("Antigravity · Gemini 4 Neon · Medium")).toBeTruthy()
    expect(view.getByText(/Build scheduled for/)).toBeTruthy()
    rtl.fireEvent.click(view.getByTestId("scheduled-change-time"))
    expect(view.getByTestId("scheduled-reschedule-form")).toBeTruthy()

    view.rerender(
      <ScheduledBuildCard
        schedule={{
          taskId: "r~t1",
          taskSlug: "2026-11-26-oauth",
          taskTitle: "Add OAuth",
          repoId: "r",
          repoRoot: "/tmp/r",
          agent: "claude-code",
          model: "opus",
          effort: "high",
          works: "worktree",
          branch: "ql/oauth",
          startAt: Date.now() - 3_600_000,
          createdAt: Date.now() - 7_200_000,
          state: "missed",
          reason: "QualityLayer wasn't awake at 14:00. Nothing started automatically.",
        }}
      />,
    )
    expect(view.getByText(/Missed scheduled build/)).toBeTruthy()
    expect(view.getByText(/Reschedule/)).toBeTruthy()
  })

  test("PreviewHeader exposes the Comment button that opens the preview pointing", () => {
    let clicked = false
    const view = rtl.render(
      <PreviewHeader
        name="Billing settings"
        meta={["Updated 2 min ago"]}
        onCard={() => {}}
        onAnnotate={() => {
          clicked = true
        }}
      />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Comment on Billing settings" }))
    expect(clicked).toBe(true)
  })

  test("DialogPager and resolvePagerScreens step across multi-screen artifacts and hide pager for single-screen", async () => {
    const { DialogPager, resolvePagerScreens } = await import(
      "../../src/ui/artifact/ArtifactPreviewDialog.tsx"
    )
    const screens = [
      { id: "overview", title: "Overview", file: "artifacts/overview.html" },
      { id: "repo", title: "Repository", file: "artifacts/repo.html" },
    ]
    const multi = resolvePagerScreens({
      name: "Overview",
      file: "artifacts/overview.html",
      screens,
      measured: null,
    })
    expect(multi.kind).toBe("files")
    expect(multi.list).toHaveLength(2)

    const single = resolvePagerScreens({
      name: "Single",
      file: "artifacts/single.html",
      measured: null,
    })
    expect(single.list).toHaveLength(1)

    let idx = 0
    const pager = rtl.render(
      <DialogPager
        index={idx}
        total={2}
        label="Overview"
        onPrev={() => {
          idx--
        }}
        onNext={() => {
          idx++
        }}
      />,
    )
    expect(pager.getByTestId("screen-pager-label").textContent).toContain("1 / 2 · Overview")
    expect((pager.getByTestId("screen-pager-prev") as HTMLButtonElement).disabled).toBe(true)
    rtl.fireEvent.click(pager.getByTestId("screen-pager-next"))
    expect(idx).toBe(1)
    rtl.cleanup()

    const hidden = rtl.render(
      <DialogPager index={0} total={1} label="Single" onPrev={() => {}} onNext={() => {}} />,
    )
    expect(hidden.queryByTestId("screen-pager")).toBeNull()
  })

  test("usePreviewAsk keeps Annotate on across re-renders with a new ask each time and across screens", async () => {
    const { useState } = await import("react")
    const { usePreviewAsk } = await import("../../src/ui/artifact/use-preview-ask.ts")
    function Harness({ initialAnnotate }: { initialAnnotate: boolean }) {
      const [page, setPage] = useState(0)
      const point = usePreviewAsk({
        open: true,
        // Deliberately a new object every render: Annotate must not reset.
        ask: {
          task: "pay~billing",
          mark: () => ({
            kind: "artifact",
            place: "",
            quote: "",
            at: { x: 0, y: 0 },
            context: async () => {
              throw new Error("unused")
            },
          }),
        },
        file: `artifacts/screen-${page}.html`,
        title: `Screen ${page}`,
        html: `<p>${page}</p>`,
        initialAnnotate,
        close: () => {},
      })
      return (
        <div>
          <span data-testid="armed-state">{String(point.armed)}</span>
          <button type="button" data-testid="arm-on" onClick={() => point.setArmed(true)}>
            Annotate
          </button>
          <button type="button" data-testid="arm-off" onClick={() => point.setArmed(false)}>
            Use screen
          </button>
          <button type="button" data-testid="next-page" onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      )
    }
    const view = rtl.render(<Harness initialAnnotate={false} />)
    expect(view.getByTestId("armed-state").textContent).toBe("false")
    rtl.fireEvent.click(view.getByTestId("arm-on"))
    expect(view.getByTestId("armed-state").textContent).toBe("true")
    rtl.fireEvent.click(view.getByTestId("next-page"))
    expect(view.getByTestId("armed-state").textContent).toBe("true")
    rtl.fireEvent.click(view.getByTestId("arm-off"))
    expect(view.getByTestId("armed-state").textContent).toBe("false")
    rtl.cleanup()
    const armed = rtl.render(<Harness initialAnnotate />)
    expect(armed.getByTestId("armed-state").textContent).toBe("true")
  })
})
